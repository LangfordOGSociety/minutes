# Security review

28 Nov 2026. Two audiences: anyone on the public site, and a signed-in admin. The boundary between them holds. The gaps are a file the admin API tried not to expose, and requests the server makes on behalf of a feed.

Signed-in non-admins exist (API tokens, email alerts). They are a public account plus a confirmed email. They are not a third role with admin powers.

## Who can do what

**Public visitors** have capability `watch` and no session. They get meetings, video, transcripts, search, and stored city documents. Hidden, duplicate, and unreviewed meetings 404 on the page, the API, and `/media`. Join links that are published are the city's own: a Zoom URL with the passcode removed, or a Teams URL while the meeting is upcoming or live. A bearer token is not a session. Invalid `Authorization` on `/api/v1` is 401 even for public reads.

Sign-up, when mail is configured, creates a `user`, never an admin. Tokens and alerts wait for a confirmed email. Forgot-password answers the same whether the account exists. Login spends a dummy scrypt when the email is unknown.

**Admins** are one role. `admin.view` and `admin.manage` are not separate people. They can schedule captures, edit feeds, change users, read the capture screen and log, and hide a meeting. They cannot read the passcode through the JSON API, demote the last admin, or disable themselves. Every admin write is audited, and the audit log redacts links, emails, passwords, and tokens.

A one-time password has public capabilities only until it is changed. A user who must change their password, or whose email is unverified, cannot mint a token.

## What already holds

Sessions are 32 random bytes, `HttpOnly`, `SameSite=Lax`, and `Secure` with the `__Host-` prefix in production (`COOKIE_SECURE` defaults on). Only the sha256 is stored. Writes require a JSON body, and a cross-site `Origin` is refused. Pages use a hashed script CSP and `textContent`. Public media names cannot contain a slash. Speaker names reject `<`, `>`, and `&`. Reset codes are 6 digits, hashed, single use, five tries, 15 minutes. `PUBLIC_URL` is set, so oEmbed does not follow the `Host` header.

## Findings

### High: admin media serves the manifest

`GET /admin/media/:slug/manifest.json` returns the capture manifest. `runner.ts` writes the raw join link into that file, passcode included (`link: this.cfg.link`). The admin JSON API does not: `adminJob` drops `link` and `email`, and `adminMeeting` sends `shownLink` (platform plus meeting number) and a `publicUrl` with the `pwd` stripped.

`serve.ts` allows every file whose name matches `FILE_RE`, and `.json` is a served type. Any signed-in admin can read every stored passcode with one GET. Public `/media` does not: it serves only `publicFiles()`.

Use the same allowlist as the public player, plus the files an admin actually needs (the live log is already a separate route). Refuse `manifest.json` and anything else that holds a link or a passcode.

### Medium: feed and document fetches

`feeds/context.ts` accepts any `http(s)` URL, follows redirects, and never checks that the address is public. The document mirror (`docfetch.ts`) fetches whatever URL a feed listed, from a headed browser on the pod network. It checks that the URL string's origin matches the batch, then the page `fetch` follows redirects, including to a private or link-local address. Agenda fetch (`agendavocab.ts` `isPublicAddress`) does the check once, then follows redirects without looking again.

A public visitor cannot set these URLs. An admin feed, or a city page that lists a document URL, can make the pod request cluster addresses (the API, link-local metadata, Ceph).

Resolve every hop, refuse private, loopback, and link-local results, and do it again on each redirect. Apply that to feed HTTP, the headless page, and the document browser. Keep the agenda check, and re-check after redirects.

### Medium: who counts as the client

`TRUSTED_PROXIES` is `10.42.0.0/16`, the whole pod network (`deploy/k8s/minutes.yaml`), so any workload in that range can set `X-Forwarded-For` and choose the client address used for login limits, search limits, and the audit log. Limits live in one process (`FailureLimiter` in `accounts.ts`) and, past 10,000 keys, drop the oldest key. A caller who can vary the address can push a locked account out of the map. From the public internet this depends on Traefik being the only peer. From inside the cluster it does not.

Trust only the ingress pod's addresses, and keep other pods off the app's port. Count login failures in the database, or stop evicting a key that is currently blocked.

### Low: mirrored PDFs

The public meeting JSON strips `pwd` from the join link. The stored copy of a city PDF is served at `/doc/:id/:name` to anyone who can watch, and those PDFs are where the dial-in passcode is printed. That matches a document the city already publishes. It stops matching if a later feed starts listing files that are not public on the city's site.

Keep serving city documents. Before mirroring a new source, confirm an anonymous browser can already fetch each file. Do not treat the stripped join link as the only copy of the passcode.

### Low: embed framing

`EMBED_ORIGINS` defaults to `frame-ancestors *`. `/embed` has no cookie actions and no admin calls, so framing it does not clickjack a signed-in session. Other pages send `X-Frame-Options: DENY`. A framed player can still be skinned to look like a different control.

Set `EMBED_ORIGINS` to the sites that actually embed meetings when that list is known.

## Order of work

1. **Close the manifest.** Stop `/admin/media` from serving `manifest.json`. Confirm with a request as an admin that the file 404s, and that the player, subtitles, and poster still load.
2. **Refuse private addresses on every hop.** Share `isPublicAddress` with the feed client and the document browser, and run it after each redirect. A feed pointed at a public city site should keep working. A feed pointed at `10.42.0.0/16`, or a redirect to it, should fail.
3. **Narrow the trusted proxy.** Set `TRUSTED_PROXIES` to the ingress addresses only, and confirm a request from another pod cannot supply `X-Forwarded-For`.

Sources: `src/serve.ts`, `src/accounts.ts`, `src/net.ts`, `src/runner.ts`, `src/site.ts`, `src/feeds/context.ts`, `src/docfetch.ts`, `src/agendavocab.ts`, `deploy/k8s/minutes.yaml`.

## Status

Worked through on 28 Nov 2026.

**Done**
- Manifest closed. `/admin/media` serves media, subtitles and the transcript's own JSON (`*.transcript.json`, `*.speakers.json`, `*.zoom-captions.json`, `live.json`, `speaker-names.json`) and 404s every other `.json`, including `manifest.json` (`adminMediaOk` in `serve.ts`; test in `test/public.test.ts`).
- Private addresses refused on every hop (`src/netguard.ts`). Feed HTTP resolves each host, refuses private, loopback, link-local, unique-local and mapped addresses, and follows redirects itself, checking each one (`guardedFetch`). The headless feed page and the document browser run behind `guardBrowser`, which aborts any request, redirect hops included, to a non-public address (checked: a page pointed at 127.0.0.1 never reached the server). The agenda fetch uses the same check and now re-checks after redirects. Tests: `test/netguard.test.ts`. The suite sets `MINUTES_ALLOW_PRIVATE_HOSTS=1` because its fixtures are servers on 127.0.0.1; never set it on a deployment.
- Trusted proxy: kept `TRUSTED_PROXIES=10.42.0.0/16` (Traefik's pod addresses change when it restarts) and added a NetworkPolicy, `minutes-web-from-ingress`, so only the `traefik-system` namespace can open a connection to the web pod's port 8080. Other pods can no longer send `X-Forwarded-For` at all.
- Login-failure map: when it is full it drops the oldest key that is not locked out, so spraying new addresses cannot evict a blocked account (`FailureLimiter`, tested).

**Not changed**
- Mirrored PDFs: still served, matching what the city publishes. Rule for any new document source: open each file in an anonymous browser before mirroring it.
- `EMBED_ORIGINS` stays `*` until the list of embedding sites is known. Set it then.
- Failure limits still live in one process, which is correct for the one-replica deployment.
