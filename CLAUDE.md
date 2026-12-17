# minutes

Records a Zoom meeting end to end without host cooperation: waits for the
scheduled start, joins via the Zoom web client in headed Chromium on Xvfb,
records screen + audio with ffmpeg, survives drops by rejoining as new parts,
and stitches the parts into one MP4 with a chapter at every gap.

First target is City of Langford council meetings, which are public, run on
Zoom, and publish the official video 24-48h later. The goal is having video
(and later transcripts) the same night.

Renamed from zoom-capture (2026-11-24). The homelab k8s deployment moved
to namespace `minutes` the same day by rebinding the same Ceph volume (PV
now `Retain`), see `deploy/k8s/MIGRATION.md`. Images are
`ghcr.io/langfordogsociety/minutes` and `minutes-transcriber`, built by CI
on push to main (`.github/workflows/`). The homelab installation is
`deploy/homelab` (overlay on `deploy/k8s`, plus cloudflared, the
ExternalSecrets, `runners/` for the CI runners and buildkitd) and
`deploy/grafana` (the dashboard ConfigMap), all deployed by Argo CD from main
(Applications in the homelab repo's `argocd/apps/minutes.yaml`). CI deploys by
committing the sha tags to `deploy/homelab/kustomization.yaml` after the
capture guard; any other merged change there also restarts pods, so merge it
between meetings. Secrets come from OpenBao (`homelab` mount, `minutes/*`)
through External Secrets: change them there, not with kubectl. The public host's Cloudflare Tunnel (tunnel, hostname, DNS) is
Terraform in `deploy/terraform` (state in B2 for now, its state holds the
token), applied by hand; who holds which key: `../ACCESS-PLAN.md`.

## Layout

- `src/index.ts` CLI (node:util parseArgs, no deps). Sets TZ before use.
- `src/runner.ts` lifecycle state machine. Event-driven via `Waker`.
- `src/platforms/` the platform seam. `types.ts`: `Platform` (id, match,
  normalize, publicId, methods, savedLogin, create) and `CaptureSession`
  (open/close/state/advance/dump, needsEmail, three callbacks) plus the
  runner's `State`. `registry.ts`: link -> platform; unclaimed links are
  refused (replaces the old `*.zoom.us` check in jobs.ts). `guard.ts`:
  `mediaGuard()`, first init script of every browser platform.
- `src/platforms/granicus.ts` Granicus MediaManager video, method `stream`:
  a clip (`/player/clip/<id>`, also `MediaPlayer.php?clip_id=`) or event
  page on a city's own `<city>.granicus.com`; the page's
  `video_url="....m3u8"` is the ffmpeg input. A CLIP is an ARCHIVE
  (`Platform.isArchive`): imported at once whatever the meeting's date
  (`Scheduler.parseStart(.., archive)`, the child gets `--archive` so
  there is no start to miss), `RecorderInput.once` ends the capture when
  ffmpeg reads it to the end (exit 0 -> "ended" after one part; a failed
  read is discarded and retried, 3 tries then outcome `archive_failed`).
  VERIFIED on a real Saanich clip (clip 1326, 3 min: 19 s, h264 720p +
  aac). EVENTS (live): seen live on Saanich 14 Dec 2026 (event 1397,
  recorded by hand, not yet through the app): the page's playlist was
  protocol-relative on Granicus's Wowza CDN (`//cdn3.wowza.com/5/<key>/
  saanich/<stream>/playlist.m3u8`, h264 720p + aac), `video_url=""` before
  and after; a once-live event with no video on two looks in a row is
  ENDED; under /OnDemand/ = archived (assumed). The CDN
  403s tool-like User-Agents (curl, ffmpeg's own) but accepts
  `Mozilla/5.0 (compatible; minutes/0.2; +url)`, which page fetch and
  ffmpeg both send; the playlist must be https, no port, on granicus.com
  or `cdnN.wowza.com` (`safePlaylist`). Saanich's chamber video is ONLY on
  Granicus (the Teams meeting shows remote participants), but the primegov
  feed still makes the Teams link the capture link (Granicus event = its
  streamUrl only). Sync:
  a meeting that's over but has an archive link and no recording is
  imported if within 45 days (`archiveOk`; per policy: auto schedules,
  review queues it (the review view lists past archives), list_only only
  lists); never twice (`scheduleMeeting` refuses if a job is done). The
  PrimeGov parser makes a finished meeting's published Granicus clip its
  link. NOT built: reading the Granicus ViewPublisher archive table.
- `src/platforms/isilive.ts` eScribe recorded video (method `stream`, an ARCHIVE like a Granicus clip): the stand-alone player page
  `https://pub-<city>.escribemeetings.com/Players/ISIStandAlonePlayer.aspx?Id=<guid>` (Langford's "Video" document / `streamUrl` once a meeting has
  video) names the ISI Live client and file (`data-client_id`, `data-file_name`); the HLS is
  `https://sp2hls.isilive.ca/hls/file/<client>/<file>/index.m3u8` (isi_player.js `buildVodUrl`; 307 to sp2vod.isilive.net), copied into MKV parts,
  ends when read (`once`). VERIFIED 2026-12-04 from the cluster on Langford's 2 Nov 2026 inaugural meeting (1 h 3 min, h264 720p + aac, CDN accepts the
  minutes User-Agent). Only an https sp2hls.isilive.ca address built from a strictly checked client and file name reaches ffmpeg. The escribe parser's
  `archiveLinks` makes a finished meeting's published player link its `link` when it has no join link (Zoom meetings keep theirs), so with the feed's
  "Days back" raised the existing archive rule (within 45 days, per policy) imports it. The live VideoStream is not handled.
- YouTube video is EMBEDDED, not copied: a meeting whose link or stream page is
  a YouTube video gets `PublicMeeting.embed {provider, id}` (`site.ts embedOf`)
  and its page/`/embed/<slug>` show YouTube's player (`youtube-nocookie.com`
  iframe, `frame-src` allowed on those two pages only, `net.ts YOUTUBE_FRAME`;
  driven by postMessage, no script from YouTube: `youtubeFrame()` in
  common.ts gives the transcript panel a <video>-like handle). The capture
  records the SOUND only (`RecorderInput.audioOnly`, manifest `audioOnly`;
  `Recording.audioOnly`; `toPublic` hides it, `/media` never serves it) for
  the transcript and diarization, and `deleteAudio` (parts.ts, every 5 min,
  KEEP_AUDIO_DAYS default 0) deletes it, the parts and `.live` once the
  transcript is done, leaving `audio.deleted` (the recording stays `ready`;
  transcribing again is refused). YOUTUBE_RECORD=video restores picture
  recording (then the local player wins over the embed). Not built: fetching
  the sound of a stream we missed, from its archive, for a transcript.
- `src/platforms/youtube.ts` (#20) YouTube live streams, method `stream`:
  yt-dlp (pinned standalone binary in its own Dockerfile layer, `YT_DLP`
  env, bump it first when YouTube breaks) only DESCRIBES the video
  (`--dump-single-json`, `-f bv*[height<=?1080]+ba/b`, cap `YOUTUBE_MAX_HEIGHT`):
  `live_status` -> State (is_upcoming WAITING, is_live IN_MEETING once HLS
  formats exist, post_live/was_live ENDED; bot check BLOCKED; private/gone
  INVALID; network hiccups keep the last state) and the HLS playlist URLs
  become ffmpeg inputs (`RecorderInput.map`: YouTube serves video and audio
  as separate playlists, and the audio one has acodec null: audio-only
  means vcodec "none"). No Xvfb, sink or login. First part starts at the
  playlist start (`-live_start_index 0`) only if the stream was already
  live >2 min; later parts at the live edge. State polled 20 s waiting /
  45 s live. NOT built: fetching the archived VOD afterwards. Verified
  from a residential IP without Deno (2026-11-26: a real 24/7 stream,
  state in_meeting, two HLS inputs copied into h264 1080p + aac MKV; the
  from-start part pulled the 6 min DVR window in 14 s); NOT verified from
  the homelab IP (bot check). Fixtures: test/fixtures/youtube
  (trimmed real yt-dlp 2026.10.21 output). Zoom wins when an agenda has
  both a Zoom and a YouTube link (`findLink` order).
- `src/platforms/teams.ts` (#164 follow-up) Microsoft Teams, method `screen`, joined anonymously as a guest in headed Chromium on Xvfb like Zoom
  (same `pageAgent` classifier, `mediaGuard` first, no camera permission, no saved login). Claims only https `teams.microsoft.com/l/meetup-join/...`,
  `teams.microsoft.com/meet/<id>` and `teams.live.com/meet/<id>` (no credentials in the URL). `webClientUrl` opens `/v2/?meetingjoin=true#/...` to skip
  the "open the app" launcher; `advance` fills the name and clicks Join now (and "Continue on this browser" if the launcher shows). **NOTHING IS VERIFIED
  LIVE**: every `MARKERS` entry is a best guess and the classifier tests (`test/teams.test.ts`) use synthetic pages. Unknown until a real meeting: whether
  the tenant allows guests (else `blocked`), the lobby and ended wording, that `in_meeting` is not reported in the lobby, whether Teams' bot checks fire
  from the homelab IP, no active-speaker or caption markers yet (transcript is by voice), a measured audio peak of 0. Run the first one on a meeting you
  can lose with `CAPTURE_DEBUG=1` and turn the dumps into classifier cases. The PrimeGov parser's Teams link (the "Meeting Links" page) is now ALSO
  the meeting's `link` while it can still be joined (start + 8 h), so a feed set to `auto` records it; Saanich is `list_only` until an admin decides.
- `src/logins.ts` saved sign-ins (Zoom needed, Teams optional): a `LoginKind` each (sign-in page, a page only a signed-in browser reaches, which
  hosts' cookies belong to it) and `sanitizeState` / `describeState` for the file (a Playwright storage state = live credentials: written 0600, never
  returned or audited beyond counts, an upload is cut down to the platform's own hosts). `minutes login|check-login [--platform zoom|teams]`
  (Teams file: `TEAMS_AUTH`, default `<out>/.auth/teams-auth.json` on the server); a human signs in, no password is ever typed by the app.
  `SessionKeeper` takes a `kind` (Teams is `keepWarm`: a saved file is checked and refreshed daily even with no Teams capture scheduled; Zoom only while a capture uses it; state in `session.json` / `session-teams.json`; an optional sign-in that is missing alerts nobody). Each capture
  gets its own platform's file (`Scheduler` `authFor`; Teams only when the file exists, else it joins as a guest; Teams writes refreshed cookies
  back after a meeting it got into). Admin `/admin#signins` (`/api/admin/sessions`, `GET` list with state + file counts/dates, `POST :id/check`,
  `POST :id/upload {state}`, `POST :id/code` -> a one-time code (`src/logincodes.ts`: 12 characters, 10 minutes, once, hashed in memory, wrong guesses limited per address) for `minutes login --platform teams --to <site> --code <code>`, which signs in on the admin's computer and posts the session to the credential-less `POST /api/sessions/upload` (`src/loginupload.ts`: https or localhost only, no file left behind; the Sign-ins tab notices the file arrive), `DELETE :id`; audited login.check/upload/remove): a page can't read microsoft.com or zoom.us cookies, so the only
  way into the app is the file `minutes login` saved, uploaded by an admin. Teams' signed-in check and the sign-in page URL are NOT verified live.
- The way into a meeting is noted as it happens (runner events `join_attempt`, `join_waiting`, `join_admitted` with `waitedMs`,
  `join_not_admitted` after the wait ran out or when the platform refused): in the manifest and log, then in the meeting's history
  (`join_started|join_waiting|join_admitted|join_not_admitted`, pipeline kinds like `recording_*`: public, on the meeting page, not in the site news,
  `Recording.timeline.access`, `background.ts`). A refused join (state `blocked`, e.g. Zoom's bot check) with nothing recorded yet is tried again up to 3 times after 5, 10, 20 minutes (`BLOCKED_TRIES`, `Config.blockedRetryMs`), each refusal noted with `retryInMs` and shown in the meeting's history ("The meeting refused the recorder, trying again in 5 min"); then outcome `blocked`. `--rejoin-wait-min` (a waiting room / lobby after a drop) is now 30 minutes; a first join waits
  until start + `--no-show-min` (120).
- `src/platforms/zoom.ts` Playwright session + the `zoom` Platform. **All Zoom-specific markers live in `MARKERS`.**
  `pageAgent()` is injected into every frame with `addInitScript`; it must stay
  self-contained (it's serialized, so no references outside the function).
- `src/recorder.ts` ffmpeg -> MKV parts from a `RecorderInput`: `screen`
  (x11grab + pulse, encoders x264 / vaapi / nvenc) or `stream` (ffmpeg input
  args for a URL, `-c copy` or encoded). The session picks it
  (`CaptureSession.input()`, screen when absent). Stream jobs get no Xvfb or
  sink from the scheduler. `videoStart` comes from the latest `out_time` line.
- `src/stitch.ts` remux-repair each part, concat with chapters, re-encode fallback.
- `src/login.ts` `minutes login`: human signs in once, saves storage state.
- `src/serve.ts` `minutes serve`: node:http web UI + JSON API, Range
  serving for video, accounts and sessions (cookie), same-origin
  check on writes. Every route checks a capability, never a role name.
  `createApp()` is everything but listen/signals (tests drive it over HTTP). Only serves .mp4/.mkv/.png/.json/.vtt/.srt/.txt directly inside
  a slug dir.
- `src/accounts.ts` users (roles `admin` / `user`, ROLE_CAPS -> capabilities,
  "public" = no session), async scrypt hashes with their params, sessions
  (32-byte cookie, sha256 stored, 14-day sliding, written at most every
  10 min), in-memory failure limits. A one-time password (`minutes user
  add|passwd`) sets must_change_password: until changed, the session has
  public capabilities only. The last active admin can't be demoted/disabled.
- `src/db.ts` `<out>/minutes.db` via `node:sqlite` (Node 24, no deps): WAL,
  numbered append-only migrations in `PRAGMA user_version`, `tx()` helper.
  Only the server opens it; capture children write their own manifest.json.
- `src/meetings.ts` one row per real-world meeting (title, body, platform,
  secret link, start, visibility, base slug). A job is one capture attempt
  of a meeting (`Job.meetingRef`; the API's `meetingId` is still the Zoom
  number). Scheduling by hand creates both. Link/start edits go through
  `Scheduler.updateMeeting()`, which copies them to attempts that haven't
  launched. `retry()` (`POST /api/admin/jobs/:id/retry`, "Record again") adds an
  attempt in `<slug>-2`, `-3`... starting now or at the meeting's time.
- `src/jobs.ts` scheduler: `jobs` table (old jobs.json imported once, kept
  as jobs.json.migrated), mirrors running/stopping jobs to `active.json`
  for the transcriber, launches the normal CLI as a
  child per job with its own Xvfb display (:100+) and null sink (zoom_<n>)
  via DISPLAY / CAPTURE_SINK / PULSE_SINK. Never touches the default source.
  Links are restricted to *.zoom.us or bare IDs; the meeting password never
  leaves the server (API returns meetingId only).
  Scheduled/queued jobs can be edited (`PATCH /api/admin/jobs/:id`, Edit button):
  blank fields keep their value (the page never has the link, so a blank
  link means "keep"), all fields validated before any is applied, refused
  once the job starts launching.
  Optional per-job `email` (typed only when Zoom requires one, overrides
  CAPTURE_EMAIL for that child): never returned by the API (`publicJob()`
  sends `hasEmail` only); edit keeps it when blank, `clearEmail` removes it.
- `src/session.ts` keeps the saved login alive: opens zoom.us/profile with
  it in headed Chromium on the server's :99 display, writes refreshed cookies
  back when signed in, never touches the file when not. Daily, once 2h before
  each scheduled launch, 30 min after an error, and as soon as the auth file
  changes after a failed check. Only runs once a job uses a platform with
  `savedLogin` (Zoom). Skipped while a capture runs (the capture
  writes the file back itself). State in `<out>/session.json`, banner in the
  page, optional CAPTURE_NOTIFY_URL. Never types a password: re-login stays
  manual (`minutes login`). Also `minutes check-login`.
- `src/ctl.ts` `minutes ctl list|start <meeting>|stop <capture>|restart <capture>`: control of captures without an admin session, for the operator
  (or an assistant) running a command inside the container (`kubectl -n minutes exec deploy/minutes -c capture -- node dist/index.js ctl ...`). The
  server listens on a Unix socket (`CAPTURE_CTL`, default `<tmpdir>/minutes-ctl.sock`, mode 0600, `off` disables), separate from the web port, so
  nothing on the network reaches it; the filesystem is the credential. `stop` cancels a scheduled capture or stops a running one (it stitches);
  `restart` adds another attempt at the capture's meeting (`Scheduler.retry`, refused while that capture is running: stop it and let it finish);
  `start` schedules a capture of a meeting by its page name. Output never includes the link. Audited as actor "ctl" (job.create / job.retry /
  job.cancel / job.stop).
- `src/backup.ts` nightly backup (in `serve`, when BACKUP_DIR is set):
  `VACUUM INTO` copy of minutes.db + the saved login into
  `<dir>/minutes-YYYY-MM-DD_HHMM/` with `backup.json` (schema, counts,
  sha256), checked before the temp folder is renamed into place; 14 days,
  never deletes the newest; failure notifies once, retries hourly, and must
  never throw out of the timer. `minutes backup` / `minutes restore`
  (restore copies first, then renames, old files kept as
  `*.before-restore-<time>`). k8s: `backups` CephFS PVC, `restore.sh`.
- `src/pages/` the pages, as String.raw templates: their scripts must not
  use backticks or dollar-brace. All data goes in via textContent; build
  children with `fill()`, not `replaceChildren()` (which renders a null arg
  as "null"). `common.ts` (CSS, helpers, replay player, live transcript)
  is pasted into `public.ts` (`/`) and `admin.ts` (`/admin`); `login.ts`.
  Served with a CSP of their script's sha256 (net.ts `pageCsp`), so no
  eval and no inline handlers: attach listeners in the script.
  UI redesign 2026-11-26, reasoning in `docs/ui-redesign.md`: every page
  gets the same nav from `renderMe` (`#sitenav`, Meetings / Search / Embed &
  API / Admin); `/` has municipality chips (`?m=`), Live now, Upcoming,
  Recent; `/account` is tabs (`#keys #embed #alerts #password`, API keys
  first) with an embed builder; `/admin` is tabs (`#overview` default,
  `#captures #recordings #people #audit`, Feeds is its own page);
  `/embed/upcoming` (`pages/embedlist.ts`) is the framable upcoming list.
  Review 2026-11-28 quick fixes: the public history never lists a "Join
  link" document and drops add/remove flaps of one document within 24 h
  (`site.ts collapseDocFlaps`); history and "From the city" show document
  titles, not the feed's type names; an upcoming card has no "Upcoming"
  pill; admin captures/recordings are named `source: title` (folder name as
  tooltip and small text; `jobView`/`recView` in serve.ts); the admin's
  join-link chip sees a Teams link kept as a document; the Feeds page lists
  a meeting under review only in the review queue; "Same as..." is
  "Merge into...".
  Meeting page (same review): order is player, From the city, Share (a
  closed "Share and embed", just the link for a meeting with nothing to
  embed yet, plus Add to calendar: an .ics built in the page), History (a
  closed `<details>` that keeps its state across refreshes); no second
  title above the player; the municipality badge in the header; a
  speaker's consecutive transcript lines don't repeat the name
  (`.tline.same`, shown again while searching); the transcript's search box highlights every match in place (`mark`, the current
  one `.cur`), counts them ("2 of 5 matches") and steps with Previous / Next or Enter / Shift+Enter, never hiding a line; the transcript note is
  plain and the model/diarization detail is a disclosure. Narrow screens:
  brand and sign-in on one row, nav below (`common.ts` header CSS).
  Batch 3: headings and pills are sentence case (no tracked uppercase); the
  nav item is "For developers" (was "Embed & API"); `renderFooter()` (in
  `renderMe`, public pages only) adds a footer, with "Report a mistake" when
  `CONTACT_URL` is set (`__CONTACT__` is filled per page like `__TZ__`);
  home updates are grouped (`groupUpdates`: documents of one meeting are one
  line, "transcription started" is dropped) and the box starts closed on a
  phone; cancelled / not recorded cards read quieter (`.mcard.quiet`);
  `/search` has example chips, a municipality filter (`/api/search?source=`)
  and the badge on each hit.
  Admin batch: Feeds (`/admin/feeds`) shares the admin header and tab bar
  (its add/edit form is folded away behind "Add a feed", advanced settings
  folded again, folder prefix defaults to the first word of the name); one
  content width; tab bar scrolls sideways on a phone; the Zoom login
  banner shows on Overview and Captures only; Overview has a Feeds card and
  the settings line moved to its foot; the audit log and Recent activity
  read as sentences (`describeAudit` in admin.ts: raw fields, action code
  and IP are behind "Details"); capture outcomes are in plain words;
  revoked/expired API keys are folded away; the account page has no
  "Signed in / Continue" card.
  UI review follow-up (`docs/ui-review.md`, 2026-11-28): `lenOf`/`TZNAME` (common.ts) for lengths and the zone, `groupId` and `recTranscript` (admin.ts), the meeting page's admin box is closed behind "Edit or delete", the account page previews embeds in a same-origin frame (`frame-src 'self'` on that page only).
- Architecture review follow-up (`docs/architecture-review.md`): the
  snapshot's lifetime is `max(snapshotMs, 20 x the last rebuild)` so a slow
  volume costs ~5% however many folders; the background timers read the
  snapshot (`recordings()`), not their own scans; the encoder's `Scanner`
  and the transcriber's `pending()` remember each folder by the mtimes of
  the folder, manifest (and status) and skip an unchanged one without
  reading it (a quiet pass is 2-3 stats a folder, was ~10 syscalls);
  `pending()` is newest first and re-asked after each transcript, so
  tonight's meeting isn't behind an archive import; `/media` for the
  public sends ETag/Last-Modified (304) and `public, max-age=3600` for
  mp4/jpg only; the sitemap is built once per snapshot; `/api/recordings`
  pages with `?limit=`; `/api/admin/backlog` (overview line);
  `KEEP_PARTS_DAYS=14` in the manifest. `scripts/bench-volume.mjs` times
  the scans on a volume (run it on the Ceph mount). Not done: see the
  Status section of that document.
- Scale (`docs/scaling.md`, `test/scale.test.ts`, 3000 meetings): `serve.ts`
  keeps the recordings list and the public model in snapshots (rebuilt on
  `Meetings.version` / `Scheduler.version` changes, after any write request,
  or after `snapshotMs`, default 5 s; tests use 0) and treats them as
  read-only; `Scheduler.jobsOf / jobBySlug / activeSlugs` replace scans of
  all jobs; `listRecordings` re-reads only folders whose mtimes changed; the
  admin lists take `?limit=`; `Search.sync` takes a time budget. Don't add a
  per-meeting or per-recording query or file read to a request path.
- `src/site.ts` the public site's model (Phase 3): a meeting row + its
  jobs + its recording folder -> `PublicMeeting` with a `stage` (upcoming,
  live, stitching, video_ready, ready, failed, not_recorded, cancelled;
  `stageOf()`), visible = not hidden / duplicate / pending or rejected
  review. Public id = the meeting slug (`/m/<slug>` also resolves a
  capture's folder name, so old `/#recording` links work). Public history
  = whitelisted change kinds only (announced, date/time moved, cancelled,
  reinstated, documents), never link changes or review/merge entries.
  Endpoints (cap `watch`): `/api/meetings?scope=upcoming|past&body&from&
  to&q&limit&offset` (+ `bodies`), `/api/meetings/:slug` (+ recording,
  history), `/api/meetings/:slug/status` (polled by the page),
  `/api/changes`. Pages: `/` (upcoming, past with filters, recent
  updates), `/m/:slug` (banner per stage, player, live draft, city
  links/documents, history; title/description injected per meeting).
  Permalinks: `/m/<slug>` (slug = the meeting's, stable; canonical, Open
  Graph and oEmbed discovery tags in the head, absolute from PUBLIC_URL
  else the request's host), `?t=90|1m30s|1:30` starts the video there; the
  page's Share box has the link, a link at the current time and iframe
  code. Embed: `/embed/<slug>` (pages/embed.ts) is the video alone for
  other sites' iframes (`?transcript=1&chapters=1&title=0&t=&theme=`),
  the ONLY page that may be framed: frame-ancestors from EMBED_ORIGINS
  (net.ts `embedAncestors`: `*` default, `none`, or origins), X-Frame-
  Options removed for it only; no sign-in, no admin calls. `/oembed?url=`
  (JSON, CORS *) for sites that support oEmbed.
  Admin edit/delete from the meeting page (`#adminbox`, admins only; the
  routes need `admin.manage` to change, `admin.view` to read):
  `PATCH /api/admin/meetings/:id|slug` (title, body, three URLs, and
  `startLocal` in the server tz for hand-made meetings only). On a feed's
  meeting the edited field names go to `meetings.edited` (migration 17) and
  `sync` no longer overwrites them. `DELETE` (`Scheduler.deleteMeeting`) is
  refused for a feed's meeting (it would come back: hide it), while a
  capture runs, or when a capture finished (recordings are never deleted
  this way). Both audited (`meeting.edit`, `meeting.delete`).
  Admin override: `POST /api/admin/meetings/:id/hide|show` (page, listing
  and /media all 404 while hidden). Public types have no link/feed fields:
  keep it that way (test/site.test.ts greps the JSON).
- `src/tokens.ts` API tokens + usage (Phase 4, migration 10).
  `mnt_<8 hex prefix>_<43 base64url>`, only sha256 stored, shown once,
  5 active per user, scopes read (always) / download, optional expiry;
  disabling a user revokes theirs (`Accounts.setDisabled`), and every
  request re-checks the owner (`capsFor`: verified, not must-change).
  A token is accepted on `/api/v1/*` and `/mcp` ONLY (never as a session: tests
  assert an admin's token opens nothing under /admin). `/api/v1`: the
  public meetings/changes endpoints plus `/meetings/:id/files[/:name]`
  (download = token with `download`, Range, only the public recording's
  files, never manifest/parts/live), `/me`, `/openapi.json`; `/api/docs`
  is the human page (`src/apidocs.ts`; a test keeps the OpenAPI paths and
  the routes in step). Invalid Authorization on /api/v1 = 401 even for
  public endpoints. Usage: one `api_usage` row per token request (route
  pattern, status, body bytes actually written via `countBytes`, ip,
  file), 90 days, plus `api_usage_daily` per token per UTC day (kept);
  `Tokens.limiter(token, route)` is called for every token request and
  allows all today (`{allow:false, retryAfterS}` -> 429 + Retry-After; the
  `limits` column is reserved). CORS `*` on the public reads (/api/v1,
  /api/meetings, /api/changes, /media, /oembed) incl. OPTIONS preflight
  for Authorization and Range; never on admin/session routes. Own tokens
  and usage: `/api/account/tokens|usage` (Account page); all: `/api/admin/
  tokens|usage` (Admin page). Download speed caps (`src/throttle.ts`,
  #36, OFF by default): DOWNLOAD_MAX_BPS (all API downloads together) and
  DOWNLOAD_TOKEN_BPS (each token), plain bytes/s or k/m/g (x1000); a
  token's own `limits.downloadBps` (admin `PATCH /api/admin/tokens/:id`)
  overrides the per-token one. Token buckets paced through a Transform in
  `serveFile`, so Range works and usage counts what was written; /media
  (playback) is never throttled.
- `src/background.ts` (`startBackground`) the server's periodic passes, out of serve.ts: search index slices, transcript history + operator messages, posters, copies (when RENDITIONS is on), KEEP_PARTS_DAYS and KEEP_FAILED_DAYS (`parts.ts pruneAttempts`: failed attempt folders with no video, under 1 MB or a good sibling attempt), YouTube sound deletion. All read `recordings()`, `stop()` on close.
- Search visibility (migration 19): `transcript_index.listed/body/source/start_at`, set by `Search.setListing` from the public model (only changes written), read by `Search.searchListed`. The snapshot's `e.m` has no `link`.
- GPU order: the transcriber touches `<recordings>/.transcriber-busy` while a final transcript runs; the encoder (`transcriberBusy`) skips recordings older than 36 h meanwhile.
- The recording's life in a meeting's history and in webhooks: `recordTranscripts` (background.ts, every 2 min) reads `Recording.timeline` (recordings.ts: first part's start, last part's end, the manifest's `stitching` / `stitched` events, `encode.status.json`) and puts `recording_started|ended`, `stitch_started|ended`, `encoding_started|ended` (and the old `transcript_*`) in meeting_changes through `Sync.observedEvent` (once per key in ops_notified, at the time the files say, so the archive is backfilled with real times). Public kinds, shown in the meeting's History with a `detail` ("40 min, 2 parts"); `PIPELINE_KINDS` stay out of `/api/changes` and the home page's updates (`NEWS_KINDS`). `Renditions.run` writes `encode.status.json` (running -> done|partial|failed|interrupted) in the recording folder, from the web pod or the encoder worker alike; the runner writes the `stitched` manifest event. Webhooks: `Sync.onObserved` -> `stitch.started|ended`, `encoding.started`, `transcription.started` (events older than 3 h are noted, not sent); `recording.*`, `meeting.scheduled`, `encoding.ended`, `transcription.ended`, `diarization.ended` are the original job/file-driven ones in serve.ts.
- `src/accesslog.ts` LOG_USER_AGENT=1: one logfmt access line per request on stderr (`component=access method path route audience status ms ip ua`), written where serve.ts counts the request. No query string, cookies, Authorization or Referer; the alert stop link is logged as its route; UA stripped of control characters and quotes, 200 chars. Off by default (personal data); on in deploy/k8s/minutes.yaml. Loki: `{namespace="minutes"} | logfmt | component="access"`.
- `src/metrics.ts` Prometheus metrics, no deps (`Registry`, `routeOf`). serve.ts counts every request when the response closes (`minutes_http_requests_total{route,audience,method,status}`: route patterns, never raw URLs; `/m/:slug` views by meeting, 300 max; unknown paths are one route `other`), counts feed runs through `Feeds.onFinish`, and reads meetings, recordings, captures, feeds, db size and process memory at scrape time from the snapshots (never a new scan). Served on its own port by `METRICS_PORT` (`App.metricsServer()`, 9464 in k8s), never through the ingress; the Service annotation + a NetworkPolicy rule for the `monitoring` namespace make Prometheus's existing endpoints job scrape it. Dashboard: `deploy/grafana/minutes.json` (README there; the homelab repo's `infra/monitoring` mounts it), and a test fails if it uses a metric the app doesn't export. A new route in serve.ts that isn't covered by `routeOf` shows as `other`: add it there.
- `src/mcp.ts` the MCP endpoint (`POST /mcp`, `docs/mcp.md`, developer page `/api/docs#mcp`): REQUIRES an API token (any, `Authorization: Bearer`; 401 otherwise, a session cookie is not enough), usage recorded per call as route `/mcp <method> <tool>` in api_usage, 120 calls/min per token (`mcpByToken`), refused attempts limited per IP (`mcpByIp`); JSON-RPC over plain HTTP, tools list_municipalities / find_meetings (municipality, date range, time of day, local to the server tz) / get_meeting / get_transcript / search_transcripts, over a `McpBackend` that serve.ts fills from the PUBLIC snapshot only (never `e.m`, links or manifests). Exempt from the same-origin write rule because it takes no cookies; own limiter `mcpByIp`. Add a tool = an entry in `TOOLS`, public data only.
- `src/search.ts` public transcript search (migration 11: FTS5
  `transcript_search` of ~30 s passages cut at speaker changes, porter +
  unicode61, plus `transcript_index` of each file's size/mtime so changed
  or removed transcripts are re-indexed/dropped; rebuildable from the
  files). Everything is indexed, but WHO may see a hit is decided at query
  time by the meeting ids serve.ts passes (public, recording public,
  transcript present, body/date filters), so hiding a meeting hides its
  words at once. User text is NEVER FTS syntax: `parseQuery` extracts
  words and "phrases" and quotes each (AND/OR/NEAR/col: are plain words;
  last word is a prefix; 8 terms max). `/api/search` and `/api/v1/search`
  (`q body from to limit offset`) -> passages with `parts` (hit flags, no
  markup), `t` seconds and `url` = `/m/<slug>?t=<s>`; `/search` page; a
  search box on `/`; 60 searches a minute per client (`searchesByIp`,
  429 + Retry-After; behind the proxy that's the real client via
  TRUSTED_PROXIES). Index sync: at start, every 2 min, and on a search
  if >30 s old (`App.syncSearch`). node:sqlite FTS5 verified on Node 24.
- `src/alerts.ts` email alerts (migration 12: alerts, alert_deliveries,
  alert_runs; capability `alerts.own`, confirmed email, needs mail).
  A saved search (<=10 per person, body optional) whose owner is emailed
  when a NEW meeting's transcript matches. `processAlerts` runs after every
  search index pass: for each visible meeting with a transcript not in
  alert_runs it runs each applicable alert against just that meeting
  (same query rules/visibility as search) and sends ONE email per person
  (matches, links at the second, a stop link per alert). Once per
  (alert, meeting) via alert_deliveries, so a retry after a mail failure
  only sends what's missing; the meeting is marked handled when every send
  succeeded or after 8 tries. Meetings that began >30 days ago are never
  alerted and the first pass after deploy just marks the existing ones
  handled (an alert made today must not announce the archive). Owners
  who are gone/disabled/unconfirmed lose their matching alerts. The email's
  stop link `/alerts/<token>/stop` is a PAGE that asks (mail scanners
  prefetching links change nothing); `POST /api/alerts/stop {token}` is the
  only credential-less write, 192-bit token, same-origin only. Alerts are
  made from `/search` (button) or the account page; never show the token
  in the API. Audit: alert.create/delete/stop.
- Being found: `/robots.txt` (off /admin, /api/ except /api/docs, /login,
  /account, /embed/, /oembed; Sitemap line) and `/sitemap.xml` (home,
  search, docs, every visible meeting with lastmod; absolute from
  PUBLIC_URL else the Host). The meeting page's head has canonical, Open
  Graph (+ og:image and twitter:card once there's a poster) and
  schema.org JSON-LD: a VideoObject for a meeting with a video, else an
  Event (EventCancelled when cancelled). The JSON has `<` escaped; the
  ld+json block isn't an executable script, so the page CSP is unchanged.
  `src/thumbs.ts`: a poster frame `<slug>.jpg` (ffmpeg, 5% in, max 60 s,
  falls back to the first frame when the recorded duration overshoots) for
  every recording with a video and none yet, made one at a time at
  startup and every 2 min (`ServeOpts.thumbnails`, off in tests; failures
  are not retried for an hour). Used as the player's `poster`, og:image,
  JSON-LD thumbnailUrl, and listed by /api/v1/.../files as `thumbnail`. Meeting lists carry `poster` (a /media path) and the cards show it
  (lazy, 128 px; 88 px on phones).
- `src/renditions.ts` (#86) smaller copies of each public recording:
  `<slug>.720p.mp4`, `.480p`, `.360p` (H.264 + AAC progressive MP4,
  30 fps, faststart), made one at a time at nice 19, never while a capture
  runs or is within 30 min (`captureBusy` in serve.ts), by heights smaller
  than the source; `RENDITIONS=720,480,360|off` (the web server's own x264
  path, 2 threads; the homelab sets `off` and uses the GPU worker below). Found by name when a
  folder is read (`Recording.renditions`, public, in `publicFiles`),
  served by /media, listed by /api/v1 files as `video-smaller`. The
  player's Quality menu (`play()` in common.ts: Auto / Original / sizes,
  `localStorage` minutes.quality, Auto steps down after stalls) works in
  embeds too. Why MP4 + H.264, not HLS or AV1: `docs/streaming-quality.md`.
  A source at a ladder height also gets a same-height copy when its video
  rate is > 2.5x `targetKbps(height)` (a 2.5 Mbps Granicus 720p import).
  `src/parts.ts`: `KEEP_PARTS_DAYS` (off by default) deletes
  `part_NNN.mkv` of a finished capture once the MP4 is that old, its length
  matches the manifest's offsets and its size is within 3% of the parts'
  (a stream copy; a re-encoded stitch keeps its parts). Audited.
- `src/encoder.ts` + `Dockerfile.encoder` (image `minutes-encoder`): the
  GPU worker that makes the renditions on k3s-07 (Deployment
  `minutes-encoder`, `devic.es/dri-render: 1`, render group 110). A loop
  over `/recordings` (`scan`: manifest + stitched video, skips `audioOnly`,
  newest first) feeding `Renditions` with `encoder: vaapi` (VBR at
  `targetKbps x 1.43`, CPU decode/scale then `hwupload`; falls back to
  x264 if the GPU fails). Never opens the database; clears stale
  `*.tmp.mp4` at start; SIGTERM aborts the copy in progress. The web pod has
  `RENDITIONS=off` (deploy/k8s/minutes.yaml). Numbers and why the CPU path
  was moved: docs/streaming-quality.md. Debian 13 for Mesa 25 (gfx1151).
  CI builds it in its own job (`encoder-image` in ci.yml, 60 min; release
  needs it): the first build ran out the shared `images` job's 90 minutes
  because dpkg's per-file syncs took ~10 s a package on the build daemon, so
  the Dockerfile sets `force-unsafe-io` and leaves out vainfo. The
  Deployment must be applied once (`kubectl apply -k deploy/k8s`): CI only
  sets its image.
- `src/speakers.ts` speaker names added by hand. `<slug>/speaker-names.json`
  maps the transcriber's label ("Speaker 4", or a Zoom name) to a name;
  APPLIED WHEN SERVING (public /media, /admin/media and the API's file
  downloads) to `.transcript.json` (segment `label` + `names_applied`),
  `.vtt` (`<v Label>` at a cue start), `.srt` (`Label: ` at cue text start)
  and `.txt` (`[hh:mm:ss] Label:` headers), anchored so the same words in
  speech aren't touched; the files on disk are never rewritten (a
  transcriber re-run loses nothing, undo = delete a line). Two labels with
  one name merge. The search index uses the named segments and re-indexes
  when the names file changes (migration 13 `names_mtime_ms`). Admin:
  `GET|PUT /api/admin/recordings/:slug/speakers` (labels in first-appearance
  order with time spoken and a first line; PUT replaces the whole set,
  validated against the transcript's own labels, no < > & or control
  characters, audited) and the editing UI (admins only, `SPEAKER_JS` in pages/common.ts, only on the meeting page and /admin's replay, never an embed): a speaker's name in the transcript is click-to-rename (autocomplete from the taught people and the names already used; Enter saves, Escape cancels; a name belongs to a VOICE so every line of it follows, public page included), and a "Speakers in this meeting" pane under the transcript lists each voice (name box, time spoken, a line to hear it by, suggestion, Teach) with the names in use and a warning for near-identical ones (typos). The old Speakers section of the admin recordings list is gone (that list re-rendered on a timer and closed it); `GET .../speakers?lines=1` gives the label of every segment so any line can rename its voice.
  The player says some names were added by hand. Searching an apostrophe
  name: O'Brien is two tokens (o, brien), so search "o'brien".
- `src/voices.ts` taught voices (migration 21 `voice_people`, `voice_samples`; `docs/voiceprints.md`): an admin teaches a person per
  municipality (`scope` = the feed's slug prefix) from a voice in the speakers pane ("Teach this voice": its longest turns,
  `bestTurns`) or from a time range; `POST /api/admin/recordings/:slug/speakers/teach`, `/api/admin/voices[/people|/samples]`.
  The server only writes requests (`<out>/.voices/todo/<id>.json`); the transcriber's `voice_step` cuts the clip, runs the
  pipeline on it as one speaker and answers in `.voices/done|failed/<id>.json`; `Voices.ingest()` (every 10 s, cheap when
  nothing is pending) stores the embedding. MATCHING is in Node (`matchVoice`, cosine against each person's average) on demand when
  the speakers pane loads: suggestions only (name + score, `VOICE_MATCH_MIN` 0.6 / `_MARGIN`; measured on one real meeting: same person 0.93-0.96, different people <= 0.47), never applied by themselves.
  Needs the transcript's `<slug>.embeddings.json` (`moveEmbeddings` moved the old ones out of the public transcript file at startup, once). The municipality (`scope`) of a recording is its meeting's feed's slug prefix (`voiceScopes` in serve.ts; a hand-scheduled recording may not start with it), else the folder's prefix; the pane has a picker (`?scope=`). Embeddings are voice biometrics:
  never in an API response, public file or admin media (`adminMediaOk` refuses `.embeddings.json`); a test greps for it.
  Lines named one by one (`src/lines.ts`, `<slug>/speaker-lines.json` `[{start,end,was,name}]`, APPLIED WHEN SERVING after the voice names, a line's own name wins): diarization sometimes merges several people into one voice, so renaming a line asks "Just this line" or "All N lines of <voice>" (`POST .../speakers/line {start, name}`, empty name = back to the voice's name; matched by start time AND the voice it was, so a transcript made again never lands a name on someone else). The page, search, MCP, VTT/SRT and (where the line starts a turn) the text file take it. Lines named by hand are also clean examples of who spoke: `POST .../speakers/teach-lines {name}` learns a person from the longest runs of the lines named that (`lineTurns`, 3-40 s), and "Teach this voice" (`bestTurns`) leaves such lines out. Naming a line keeps the person's samples in step on its own (`Voices.syncLineSamples`, samples `added_by` "auto:lines": the line's run is added, a sample whose lines were renamed or cleared is removed, hand-taught samples never touched); every name given to a line now trains that person (see "Training from named lines" below). Never trained from a voice's name or a suggestion.
  Not built: names from the agenda (roster, delegations), automatic naming. Python test: `transcriber/test_voices.py`.
- `src/flags.ts` + `src/edits.ts` + `src/pages/flags.ts` reports on transcript lines (migration 22 `transcript_flags`). ANYONE (no account) reports a
  line from the meeting page (not an embed; `o.flag` -> `addFlag` in common.ts): a reason (Incorrect speaker / Incorrect transcription /
  Out of sync with the video / Private or sensitive information / Offensive or inappropriate / Something else, which needs words) and a
  comment up to 1000 chars; `POST /api/meetings/:id/flags {index, start, reason, comment}` (30 an hour per client address, `flagsByIp`, a
  hidden `website` field that only a bot fills looks like success and saves nothing, 25 open per line, 500 per recording). The SERVER finds the
  line by its start time in the transcript on disk (the index is a hint) and copies its words and speaker (as shown), so a report still reads
  right after a re-run. Reports are private to admins: no public page or API carries them (a test greps). `/admin/flags` (tab "Reports" with an
  open count, red when someone reported private information): a card per line with its reports; "Correct the words" writes
  `<slug>/transcript-edits.json` (`[{start, was, text}]`, APPLIED WHEN SERVING like speaker names: the transcript JSON, search, MCP and the text
  file take it; VTT/SRT only where the words sit unbroken in one cue; an edit whose `was` no longer matches is ignored so it never lands on
  different words) and resolves; "Mark fixed" (e.g. a voice renamed: the card links to the transcript's speakers pane) and "Dismiss" resolve
  without editing; acting on one report acts on every open report of its line; "Reopen". Search re-indexes when the edits file changes.
  Not built: a per-line speaker override (a wrong speaker is fixed by renaming the voice), notifying the operator of new reports.
- Several lines at once (admins, meeting page and /admin replay), built into the transcript list itself (no mode, no checkboxes): a click selects a line,
  Shift-click selects from the last plain click to this one, Ctrl/Cmd-click adds or removes single lines until a plain click starts over, Esc clears
  (a plain click no longer seeks: the time button plays; a plain click on the time or a name still plays / renames, but a Shift-, Ctrl- or Cmd-click selects from ANYWHERE on a line, so ranges run over named and unnamed lines alike). Selected lines (`.tline.picked`) have their own purple background; the bar (`.selbar`) sits under the list and is always there (idle and
  disabled with nothing selected), so picking a line moves nothing. The player's follow-the-video scroll pauses while a line is picked or a name box is open. The bar: `POST /api/admin/recordings/:slug/lines/speaker {starts, name}` names
  them all in one write (`setLinesMany`, empty name = back to the voice's; one `trainLines` call), `.../lines/text {starts, mode, text}`: `each` =
  the same words on every line, `one` = the first line gets the words and a longer `end`, the rest are DROPPED (`transcript-edits.json` entries
  with `drop: true`, left out of the JSON, search, MCP, txt and vtt/srt cues), `restore` = delete the entries (restoring the covering line also
  brings back the lines it covered). Up to 1000 lines, found by start time like the single-line routes (409 if the transcript changed). The
  speakers GET leaves dropped lines out (`shownSegments`) so the page's row index and `lines`/`lineNames` stay aligned. Audited speakers.lines /
  transcript.edit. A line that repeats the speaker above it hides its name, but an admin can still click its (invisible) speaker column to name that
  line (`.tline.same .tw.editable`, transparent text). `POST .../speakers/teach-lines {name, starts?}` still exists (only the selected lines) but the bar
  no longer offers it: naming already trains.
- Training from named lines (`/admin/training`, `src/pages/training.ts`, `GET /api/admin/training`): EVERY name given to a line (one, several, or a
  line with no speaker) syncs that person's samples (`trainLines` -> `Voices.syncLineSamples`, `added_by` "auto:lines"): the person is MADE in the
  recording's municipality if nobody has the name (so a typo or "Crowd" makes a person: this page is where they are taken out), runs of 3 s or more
  (`lineTurns`, name compared ignoring case, up to 10 a recording), a clip follows its run (replaced when the run grows, removed when its lines are
  renamed or cleared). The page lists every sample (also hand-taught ones, tagged) with meeting, day, time range, the words, status and how well it matches the
  person's other clips (under 60% is flagged), plays the clip WITHOUT video (one `<audio>` on the recording's smallest copy under `/admin/media/`, started at the
  clip and stopped at its end; none when the sound was deleted), filters by meeting (title or folder), speaker, from/to day (the meeting's, server tz) and
  source, and Remove (`DELETE /api/admin/voices/samples/:id` = `Voices.excludeSample`): a removed lines-made clip is remembered (`voice_skipped`,
  migration 24) so naming more lines doesn't bring it back. Not built: merging or renaming a person from that page.
- `src/corrections.ts` word corrections per municipality (`/admin/words`, `GET|POST /api/admin/corrections[?scope=]`, `DELETE .../:id`; migration 25
  `word_corrections`; audited corrections.add/remove): "Lankford" -> "Langford" for the whole municipality (`scope` = the feed's slug prefix, the same
  scope the taught voices use, `voiceScopes(slug).derived`). APPLIED WHEN SERVING, last, after speaker names and line edits (`fixFile` in
  `speakers.namedFile` for the JSON / txt / vtt / srt downloads, `fixSegments` for the MCP transcript, a report's shown words and the search index):
  the files on disk are never changed, removing a rule brings the words back. Whole words only (never inside a longer word), any capitals, a
  possessive keeps its ending, an ALL-CAPS match gets an all-caps replacement, a phrase may be several words, ONE pass (no chaining). Speaker
  labels (`<v Name>`, `Name: `, `[hh:mm:ss] Name:` headers, the segment `label`) are left alone: a real person may be called Lankford. The search index
  re-indexes when a municipality's rules change (`WordFix.stamp` is added to the file's `names_mtime_ms`; `syncSearch(true)` after each change). 300 rules
  a municipality. Not built: a count of the lines a rule would change, rules that apply to one meeting only.
- `src/autoname.ts` automatic speaker names: every 2 min (`autoNames` in serve.ts, via background.ts; looks again only when a recording's embeddings,
  transcript or its municipality's roster changed, `Voices.stamp`) a voice still called "Speaker N" whose match with a taught person is
  `suggested` AND scores >= `AUTO_MIN` (0.8, `VOICE_AUTO_MIN`; same person measured 0.93-0.96, different <= 0.47, ONE meeting) gets that name in
  `<slug>/speaker-auto.json` `{names: {label: {name, score, at}}, rejected: {label: [names]}}`, apart from `speaker-names.json`. `appliedNames(dir)`
  (speakers.ts) = auto under typed (typed wins) and is what serving, search, flags and suggestions read; `readNames` stays the typed names only (the
  PUT replaces those, so an auto name is never promoted by accident). The served JSON marks them `auto: true` per segment and `names_auto`; the page
  shows a star after the name (`.tw.auto::after`) for everyone, with a note, and admins get a strip above the transcript (Hear it / Confirm / Reject,
  Confirm all / Reject all): `POST .../speakers/auto {label|all, action}`. Confirm writes a typed name (audited speakers.update) and learns the voice (its 3 longest clean turns become samples of that person, like "Teach this voice"; audited voice.teach), reject removes it
  and remembers the refusal (speakers.auto.reject). A match that goes away takes its unconfirmed auto name with it. Never for Zoom-named voices or lines
  named one by one (those win). Not built: auto names from the agenda.
- `src/suggestions.ts` names readers suggest for unnamed voices (migration 23 `speaker_suggestions`; on `/admin/flags` above the reports). A voice
  still called "Speaker N" (`isUnnamedLabel`: not a Zoom name, not named by hand) gets a "Who is this?" button on its lines on the meeting page
  (`addSuggest` in common.ts; admins don't see it, they rename in place): a name and how they know. `POST /api/meetings/:id/speakers {label, name,
  note}` (anyone; 10 an hour per client, counted once it was a real suggestion; hidden `website` field; refused when the voice is named now or
  isn't in the transcript). Nothing shows publicly until an admin accepts: the admin card lists the names by how many readers said each (same
  name ignoring case and punctuation), the voice's first line, the notes; "Accept this name" (spelling fixable) writes `speaker-names.json` exactly
  like a hand rename (audited as speakers.update, search re-indexed) and closes the voice's other open suggestions; "Reject" closes one name.
  The Reports tab's count is open reports + open suggestions.
- Transcribe again: `POST /api/admin/recordings/:slug/retranscribe`
  (admin) deletes `<slug>/.live` (the chunks made while the meeting was live, which the final pass otherwise REUSES, so a re-run would return the same words under the old vocabulary and rules; Langford 2026-12-09) and `transcript.status.json`; the transcriber's `pending()`
  picks up any recording with a video and no up-to-date status, so that
  is the whole request (old transcript files stay until the new ones
  replace them, atomically). Refused: no video (404), still being captured
  (409), already working (409), already waiting (409). Admin page: "Retry
  transcript" (failed) / "Transcribe again" (done). Audited transcript.redo.
- Transcription in the history: `recordTranscripts` (serve.ts, every 2 min
  with the search sync and on `checkTranscripts()`) reads each recording's
  transcript.status.json and writes `transcript_started` (status `started`),
  `transcript_done` (`finished`) and `transcript_failed` (`updated`) to
  meeting_changes through `Sync.transcriptEvent`, AT THE TIMES THE
  TRANSCRIBER WROTE (so existing transcripts are backfilled with their real
  times), once per recording+moment (keys `tevent:...` in ops_notified; a
  "Transcribe again" is new entries). They are PUBLIC kinds ("Transcription
  started", "Transcript ready", "Transcription failed", no error text) and
  /api/changes is sorted by `at`. The live draft isn't an event.
- `src/ops.ts` messages to the operator (CAPTURE_NOTIFY_URL, ntfy-style;
  `notify(url, text, {priority, tags})`): `Scheduler.onEvent` emits
  started / finished / overdue (a capture still not started 10 min after
  its meeting did) and `Ops` turns them into plain-words messages
  (`describeOutcome`: ended / not_started / blocked / invalid_link /
  email_required / ended_after_interruption / stopped / failed + error;
  problems are priority high and say "Check /admin"); transcripts ready or
  failed are found by scanning transcript.status.json every 2 min. Each
  message once, remembered in `ops_notified` (migration 14) across
  restarts; the first transcript scan ever only records the existing ones.
  Messages carry titles, outcomes and the PUBLIC page address, never a
  meeting link, passcode or file. Listener errors never reach the
  scheduler. Restart recovery ("interrupted") emits nothing.
  `OPERATOR_EMAIL` (needs mail): `util.setOperatorSink` makes EVERY
  `notify()` call (login, backups, feeds, ops) also email that address
  (module-level sink, set by createApp, cleared on close). Production had
  no CAPTURE_NOTIFY_URL and no push service in the cluster, hence this.
- `src/webhooks.ts` admin webhooks (migration 20, `/admin#webhooks`):
  `meeting.scheduled`, `recording.started`, `recording.ended`,
  `transcription.ended`, `diarization.ended` (when the status file has a
  speaker count), `encoding.ended` (each set of smaller-copy heights).
  JSON POST, HMAC-SHA256 `X-Minutes-Signature: t=<unix>,v1=<hex>` over
  `<unix>.<body>`, secret shown once. Payload is the public meeting
  (including `embedUrl`, `/embed/<slug>?transcript=1`) and the capture or
  recording, never the join link, passcode or email. Address
  must be public https (`checkUrl` again at send time; redirects refused).
  Failed deliveries retry (8 tries, backoff); 4xx and redirects do not.
  Each attempt is logged with the host and status (a success at info, a
  failure at warn); the path and the signing secret are not.
  The first scan of transcripts and copies only records them
  (`webhook_seen`), same as operator messages. A test button sends
  `webhook.test`.
- `src/docs.ts` + `src/docfetch.ts` the document mirror (migration 15
  `meeting_documents`). Every document a feed lists for a meeting (within
  120 days) is fetched once and stored under `<out>/.documents/<meeting>/
  <id>-<name>.<ext>` (PDF, Word/Excel/PowerPoint, PNG, JPEG by first
  bytes, 25 MB; a web page/bot check is a failure, retried 10 min x 2^tries,
  5 tries; a document the feed drops keeps its copy, `gone_at`). Fetching
  needs a HEADED browser: Langford's eScribe FileStream.ashx sits behind a
  Cloudflare check that refuses curl and headless Chromium (verified
  2026-11-26 from the cluster); headed Chromium on the pod's Xvfb :99 opens
  a page of the site and `fetch()`es the file from inside it (one origin,
  one file at a time, 1 s apart, its own user agent, nothing forged; if the
  check shows up anyway it's a recorded failure). `ServeOpts.docMirror`
  injects a fake in tests (`false` = off, the test default). `POST /api/
  admin/documents/run` runs a pass now. The text of each stored PDF
  (`pdftotext`, poppler-utils in the image) goes through the platforms'
  `findLink`: the Dec 1 2026 Langford special meeting's Zoom ID is only in
  its "Dial in Instructions" PDF ("Special Council Meeting ID: 886 0437
  7392"). `Sync.documentLink` writes `link_detected` / `link_removed` to
  meeting_changes whenever the result differs from the last recorded one
  (platform + number only, never the passcode; admin history only, not in
  the public one), sets the meeting's link and schedules the capture per the
  feed's policy when it had none, replaces it if an earlier document reading
  gave it, and never replaces a link the feed gave (recorded "kept the
  existing link"). Removed = recorded, the link stays. Public: the meeting
  JSON's documents have `copy` (`/doc/<id>/<name>`, visible meetings only,
  nosniff + CSP sandbox) and the page shows "stored copy" next to the
  city's link.
- `src/recordings.ts` recordings on disk, admin view and public view.
  Public = a job made it, its meeting is public and not cancelled, video or
  live. `publicFiles()` is the only list /media serves from (never
  manifest.json: it holds the link and passcode).
- `src/audit.ts` audit_log (migration 4): `audit.record(actor, action,
  target, before, after)` stores only changed fields, through `redact()`
  (links -> meeting number, `email` keys -> [set]/[changed], password /
  hash / token keys dropped, any `pwd=` in any string). serve.ts records
  admin writes and password changes, `minutes user` records as "cli". New
  admin writes (feeds, meetings, tokens, publish) must record too.
- `src/mail.ts` SMTP submission on node:tls (implicit TLS, AUTH PLAIN, one
  message per connection, base64 UTF-8 body, refuses CR/LF in headers).
  SMTP_URL + SMTP_PASSWORD + MAIL_FROM; homelab is Cloudflare Email
  Service (`smtps://api_token@smtp.mx.cloudflare.net:465`, the sender domain is
  onboarded for sending, DMARC p=reject). `minutes mail-test <to>`.
  Sign-up/verify/reset (serve.ts) never reveal whether an email has an
  account; codes are 6 digits, hashed, single use, 5 tries (accounts.ts
  `issueCode`/`useCode`). `capsFor()` withholds tokens until verified.
- `docs/extending/feed-parsers.md` and `platforms.md`: how to add a feed
  parser (interface, externalId and timezone rules, fixtures, checklist)
  or a meeting platform (interface, State mapping, MARKERS convention,
  media-safety checklist, what must be verified live). `minutes feed
  parsers` / `minutes feed test <parser> --config ... --fixture|--route`
  (`src/feeds/cli.ts`, `fixture.ts`) runs a parser offline from saved
  files; `feedContext({ fixtures })` does the same in tests.
- `src/feeds/` where meetings are found (Phase 2). `types.ts`: a
  FeedParser (id, label, fields for the admin form, validate, host, fetch)
  fetches and parses only, never touches the DB or jobs. `context.ts`: the
  ctx.http it must use (UA, 30s timeout, 8 MB cap, http(s) only,
  conditional GET with per-feed ETag/Last-Modified) and ctx.page()
  (headless Chromium). `time.ts` zonedTime(): local wall time -> UTC via
  Intl (feeds publish local times). `store.ts` feeds + feed_runs
  (migration 6, 200 runs kept per feed). `poller.ts`: interval (5 min on
  a meeting day), jitter, one run per host, backoff x2 up to 6h, health
  (unhealthy after 24h failing); a 304 or the same parsed-result hash ends
  the run; an Applier (sync, #10/#11) turns results into meetings.
  `/admin/feeds` (pages/feeds.ts): form built from `fields`, Preview (no
  saving; links shown as platform + meeting number), Run now, runs.
  Parsers register in `parsers/index.ts`: `ical` (UID / UID@local-start
  for recurrences; IANA TZID via Intl, VTIMEZONE ignored on purpose since
  exports carry pre-2026 BC rules; RRULE daily/weekly/monthly + EXDATE +
  RECURRENCE-ID), `html` (CSS selectors on the page rendered by
  ctx.page; loose dates, a row without a time is skipped). Platforms may
  offer `extractLink(text)`; registry `findLink()` (zoom: a zoom.us URL,
  or "Meeting ID: ..." + "Passcode: ..." -> zoom.us/j/<id>?pwd=).
  `escribe`: POST MeetingsCalendarView.aspx/GetCalendarMeetings for the
  window (local "YYYY/MM/DD HH:mm:ss"), body = MeetingType, cancelled by a
  "... Cancellation Notice" document (NOT "Postponement Notice": the
  2026-11-24 council had one and went ahead), link from upcoming meetings'
  HTML agenda (Langford: "Enter the Meeting ID: 843 4290 9811", webinar,
  no passcode). Fixtures saved from Langford in test/fixtures/feeds/escribe.
  `youtube` (#21): a channel's /streams tab (`ytInitialData`: current
  `lockupViewModel` layout, old `videoRenderer` still read) for videos
  that are live ("N watching") or upcoming ("N waiting", "Scheduled
  for"), then each candidate's watch page (`ytInitialPlayerResponse`) for
  the real start (`liveBroadcastDetails.startTimestamp` / offline-slate
  epoch). The tab's "Scheduled for 11/29/26, 7:25 AM" is in the
  REQUESTER's timezone: never used for the time. link = watch URL (the
  YouTube platform takes it), externalId = video id; live streams
  started over 24 h ago (24/7 loops) are skipped; titleFilter, maxVideos.
  Fails loudly when YouTube's page data isn't there (consent page, layout
  change). Fixtures: test/fixtures/feeds/youtube (trimmed real pages,
  2026-11-26).
  `granicus`: ViewPublisher.php?view_id=N, the Upcoming Events table only,
  rows read by content (name = first cell, date = visible text in the
  config timezone: NOT the hidden epoch span, 3h off on Pittsburgh's
  site), externalId = hash(name, start) since event_id links appear only
  later. Saanich streams on Granicus (no capture platform): list_only.
  `primegov` (Saanich's agendas): api/v2/PublicPortal/ListUpcomingMeetings
  + ListArchivedMeetings?year= for days back; local dateTime in the config
  timezone; endDateTime is often before the start, used only if sane;
  documents from documentList (HTML /Portal/Meeting?meetingTemplateId=,
  PDF /Public/CompiledDocument?...&compileOutputType=1) + videoUrl; link
  from zoomMeetingLink (isZoomMeeting) or an upcoming HTML agenda.
  Saanich meets on MS Teams and the links are NOT in the agendas: the
  `primegov` config's `linksUrl` (the city's schedule-agendas-minutes page,
  "Meeting Links" list: bold name(s), dated line, teams.microsoft.com
  href) is matched by local day + name (or the day's only meeting) and
  listed as a document "Join on Microsoft Teams" (type "Join link", never
  the meeting's `link`: Teams is not a capture platform; never mirrored,
  `docs.ts`). A failing page is logged, not a feed failure. `site.ts joinOf` turns that
  document into the public `join` ({platform "Microsoft Teams", id or null,
  url}) while the meeting is upcoming/live (https teams.microsoft.com /
  teams.live.com only) and leaves it out of the public `documents`.
  Feeds have an optional badge `color` (migration 16, `#rrggbb`, set on
  /admin/feeds): public meetings carry `sourceColor`, the listing
  `sourceColors` by name; the `.muni` badge and the home chips use it, with
  black or white text by brightness (`muniBadge` in common.ts).
  `civicweb` (Colwood, any *.civicweb.net): the portal's JSON service
  (`Services/MeetingsService.svc/meetings?from=&to=` with local
  `MeetingDateTime`, `meetings/<id>/meetingDocuments`, `api/videolink/<id>`
  -> the meeting's YouTube event id), no browser; "CANCELLED -"/"POSTPONED -"
  names are cancelled, a "Notice of ..." entry is dropped when another
  starts within 15 min, the YouTube watch URL is the join link while the
  meeting isn't over (else a link found in the agenda text), and a past
  meeting's video is only its stream page. Fixtures: test/fixtures/feeds/
  civicweb (Colwood, 2026-11-28). No municipality-specific parsers: a city
  that needs two sources gets them as options of one reusable parser
  (Saanich: primegov + `linksUrl`).
  Blank types/titles = every meeting, in every parser.
  streamUrl (migration 9, meetings.stream_url): the public live/recorded
  stream page, separate from the join link. eScribe: VideoStream.aspx
  only while HasLiveVideo (every meeting has that link), else the
  recorded player when HasVideo; Granicus: MediaPlayer; PrimeGov:
  videoUrl. Admin lists get joinLink {label, url via
  Platform.publicUrl (zoom.us/j/<id>, never pwd), passcode: bool}.
  `sync.ts` (the Applier, migration 7): diff by externalId into
  meeting_changes (added, date_changed (another local day) vs
  time_changed (same day), both with local times, link changed, cancelled,
  reinstated, removed, returned, details, document_added / removed /
  changed by URL against meetings.documents (migration 8; a meeting's
  first list, incl. rows from before it, is stored without entries)); `removed` only flags; a run removing more
  than half (and >= 2) of a feed's upcoming meetings is `suspect` and
  applies nothing (hash not saved, so it's re-checked). Policies auto /
  review / list_only; dedup (same link within 12h, or same body within 15
  min) sets duplicateOf, never captured twice. Rows + change log in one tx,
  then captures via Scheduler.scheduleMeeting / updateMeeting /
  cancelMeetingJobs (never launched ones). Links in changes and admin
  lists are "Zoom 870...": never the passcode. Meetings from feeds have
  link "" until one is published; slug = prefix-body-or-title-localdate.
- `src/netguard.ts` outgoing requests stay public: `isPublicAddress`, `checkUrl`, `guardedFetch` (redirects followed by hand, every hop checked; used by the feed context's http and the agenda fetch), `guardBrowser` (route handler for the feed page and the document browser). Tests set `MINUTES_ALLOW_PRIVATE_HOSTS=1` (package.json) for their 127.0.0.1 fixtures; never on a deployment. `/admin/media` refuses manifest.json (`adminMediaOk`: it holds the passcode). `minutes-web-from-ingress` NetworkPolicy: only traefik-system reaches port 8080, which is what makes TRUSTED_PROXIES=10.42.0.0/16 safe. Review: `docs/security-review.md`.
- `src/net.ts` TRUSTED_PROXIES (X-Forwarded-For/-Proto believed only from
  those), security headers, page CSP.
- `src/timeline.ts` active speaker + Zoom captions: appended per change to
  `speakers.jsonl` / `captions.jsonl` while recording, then mapped onto the
  stitched clock as `<slug>.speakers.json`, `<slug>.zoom-captions.{json,vtt}`.
  Offsets use each part's `videoStart` (first captured frame, from ffmpeg
  `-progress`), not spawn time: ffmpeg takes ~1.5-2.6s to open x11grab+pulse.
- `transcriber/` separate Python container (WhisperX). CPU int8 by default
  (`Dockerfile`, compose); the homelab runs `Dockerfile.rocm` on k3s-07's
  Radeon 8060S (gfx1151, ROCm 7 from AMD's TheRock pip nightlies +
  CTranslate2's official ROCm wheel), `WHISPER_DEVICE=cuda` (ROCm says
  "cuda" too), float16, `TORCH_MIOPEN=0` (MIOpen's batch-norm JIT fails on
  gfx1151). `device()` falls back to the CPU if torch or CTranslate2 can't
  see a GPU. ~23x faster than k3s-04's CPU (`bench.py`). Watches
  recordings/, writes `<slug>.{vtt,srt,txt,transcript.json}` and
  `transcript.status.json`; waits while a capture is running. Uses
  `<slug>.speakers.json` to label segments (`zoom_speaker`). Phase 2:
  pyannote diarization (HF_TOKEN in `.env`), voices shown as "Speaker N",
  and a voice gets a Zoom name only on a one-to-one match (`name_speakers`).
  Prompt-echo gate (`ECHO_RUN` 3, `echoes_prompt`): Whisper also repeats its own vocabulary prompt over quiet stretches ("Mayor Goodmanson." x4, Langford 8 Dec 2026, 1:08:07, three runs of 3-4 in one meeting): a run of 3+ identical segments whose words are a stretch of the prompt is dropped WHOLE (listed in `dropped_repeats`); the council file writes the names as one sentence so there is no short sentence to echo; runs of words not in the prompt ("Aye." x3) are never touched by it. Repetition gate (`drop_repeats`, `REPEAT_RUN` 5): Whisper loops on applause and crowd noise, one phrase as a run of identical short
  segments ("Mayor Goodmanson." x40, Langford 2 Nov 2026: 118 of 661 segments) or one segment that is a phrase repeated. A run of 5+ identical
  segments keeps its first, a looped segment goes; dropped ones are listed in the JSON under `dropped_repeats` (like `dropped_quiet`). Three
  councillors reading one oath (a run of 3) stay.
  Model large-v3-turbo: distil-large-v3 ignores the vocab prompt entirely.
  Vocab is `vocab/common.txt` + the council file matching the slug prefix;
  faster-whisper keeps only the last ~223 prompt tokens, so keep it short.
  `<slug>/transcribe.json` overrides vocab and speaker counts.
  Live mode (LIVE=1): while a job runs, each growing part is transcribed in
  ~2 min chunks cut at the quietest point (`live_step`), kept in part-local
  time in `<slug>/.live/state.json`, drafted to `<slug>/live.json` (Watch
  panel). The final pass reuses them via manifest `offsets` and only runs
  diarization. Models unload after IDLE_UNLOAD_S idle.
  `requirements.txt` is a pinned freeze; edit `requirements.in`.
- `compose.yaml` runs the web server and the transcriber together.
- `entrypoint.sh` starts Xvfb + PulseAudio with two null sinks (see below).

## Invariants, don't break these

- **Never send audio or video into the meeting.** Default PulseAudio source is
  `silence.monitor`; the browser is granted microphone only, never camera; the
  mute logic checks the aria-label starts with "mute" before clicking because
  the selector also matches "Unmute". If you touch audio routing, make sure the
  default source can never become `zoom.monitor` (that loops council audio back
  into the meeting).
- Client-side mute: `mediaGuard()` (platforms/guard.ts) is injected into every frame
  before Zoom's code. Every mic track the page gets is disabled and can't be
  re-enabled (clones too), camera and screen share requests are refused.
  Tested in the image: track stays disabled after `enabled = true`, peak
  level exactly 0 (fake mic without the guard: audible), video and
  getDisplayMedia -> NotAllowedError, same inside iframes. Keep it as the
  first init script.
- Parts are MKV with `-flush_packets 1 -cluster_time_limit 1000`. Without the
  cluster limit, Matroska buffers ~5s in memory and a hard kill loses it (tested:
  a part killed at 2s was unrecoverable). Don't switch parts to MP4.
- SIGTERM must still close the current part and stitch (k8s eviction, docker stop).
- `manifest.json` is written atomically (tmp + rename) after every event.

## Status

First successful live run 2026-11-05 against a test meeting on the owner's
own free Zoom account (arm64 image, signed-in session). Not yet run against a
Langford meeting, a webinar, or for longer than a few minutes.

**Zoom blocks anonymous web-client bots.** Without a signed-in session the
join API returns `errorCode 9516` ("Automated bots aren't allowed to join this
meeting... sign in to join"). `minutes login` saves a signed-in session
(Playwright storage state, no password) to `auth/zoom-auth.json`; pass it with
`--auth`. A session saved from Chrome on macOS was accepted by Chromium 130 in
the Linux container. The file holds live session tokens: keep it out of git
and images (it's in .gitignore and .dockerignore). Joining this way is tied to
the owner's account; that's an accepted risk.

Verified live:
- `app.zoom.us/wc/join/<id>?pwd=` lands on the browser client.
- `#input-for-name` and the "Join" button; `--name` is honored when signed in.
- Waiting room ("We've let them know you're here") -> `waiting`; admit ->
  `in_meeting` (footer "Leave" button) -> recording after a 3s settle (the
  meeting UI flashes for <1s right after the Join click, before the waiting
  room renders).
- "This meeting has been ended by host" is a dialog caught via
  `MARKERS.overlays` -> `ended` -> stitch -> exit 0.
- Zoom auto-joins computer audio; meeting audio recorded from `zoom.monitor`.
- No mic reaches the meeting: Chromium sees no usable input device ("Cannot
  detect your microphone"), so `JOIN_AUDIO` and `MUTE_SELECTOR` never fire.
  The footer mic button's aria-label is just `audio`, so `MUTE_SELECTOR` would
  not match it anyway. Re-check this if audio routing changes.
- `docker stop` closes the part cleanly and stitches.
- Toasts live in `#notificationManager` (now made transparent via
  `MARKERS.hideCss`); `--kiosk` had no effect, so the window is shifted up by
  the browser-UI height instead (`hideBrowserUi`, verified offline on Xvfb,
  not yet in a live meeting).

Timezone data: Node 20.18 shipped tzdata 2024a, which predates BC's move
to permanent daylight time (2026-11-01, UTC-7), so `--start` and chapter
times were an hour off. The Dockerfile installs ICU tz files for 2026f
(pinned, sha256-checked) and sets ICU_TIMEZONE_FILES_DIR. Re-checked on
Node 24.22.3 (2026-11-24): built-in data is 2026e (also correct), the
override still loads (`process.versions.tz` 2026f), `2026-11-16T19:00` ->
02:00Z (GMT-0700). The
`config` event at startup logs `tzdata` and the resolved start with offset:
check it. Running outside the image (plain `node dist/index.js`) still uses
Node's built-in tzdata, so pass an explicit offset there.

Web interface, verified 2026-11-06 (arm64 image): API validation (non-Zoom
links, bad/past starts, bad slugs, duplicates, cross-origin writes, path
traversal all refused), schedule/cancel, immediate launch on its own display
+ sink with live screenshot and log, Stop -> cleanup of Xvfb and sink,
graceful server SIGTERM, playback + chapter seek in desktop Chrome, layout at
390px and dark mode. Playwright's bundled Chromium can't play H.264 MP4, so
test playback with `channel: "chrome"`. Not yet run: a scheduled job against
a live meeting end to end, two overlapping live captures.

Speaker + captions (2026-11-06), verified offline only, through the real CLI
on a fake meeting page (speaker changes every 6s, captions growing word by
word, ffmpeg SIGKILLed mid-run): spans follow the 6s cadence across the part
boundary, graceful-stop timing within 0.19s, captions merge to one cue per
utterance. NOT verified live: the selectors against a real meeting with
several participants, and Zoom captions at all (none of the test meetings
had them on). The "turn captions on" click (`MARKERS.showCaptions`) is a
guess; it clicks at most once and never once caption text is flowing.

Hard kill loses more than the "about a second" noted above: measured ~2s of
video at the end of a SIGKILLed ffmpeg part (x264 lookahead + frame threads
on top of the 1s Matroska cluster). `-tune zerolatency` would cut it at some
compression cost; not changed.

Transcriber (2026-11-06, Docker VM, 6 CPUs, distil-large-v3 int8): synthetic
council dialogue (macOS `say`, 3 voices, 42s) transcribed with every line
correct apart from US spelling ("favor") and some casing; Zoom speaker labels
correct on all 7 turns. Realtime factor 0.51 on continuous speech (so ~1.5h
for a 3h meeting here); first run also downloads ~1.5GB of models into the
`models` volume. Web player: transcript track on by default, Zoom captions
as a second track, clickable/searchable transcript panel, all checked in
desktop Chrome and at 390px.

Silence gate: Whisper invented fluent sentences on room tone (livetest-4:
"I must be made. I put in the future..."). Segments whose loudest 50ms RMS
window is under `SILENCE_DB` (default -40 dB) are dropped from the
subtitles/text and kept in `<slug>.transcript.json` under `dropped_quiet`.
Measured: real speech -14..-20 dB, invented text -48..-57 dB, a real "Um."
-27 dB (kept). Check it against a real meeting: a soft-spoken delegate on a
far mic is the risk; lower `SILENCE_DB` if real speech lands in
`dropped_quiet`.

Passcodes: agendas often print only an ID and a numeric passcode. Write the
link as `https://zoom.us/j/<id>?pwd=<passcode>`: the browser client
(`app.zoom.us/wc/join`) accepts the plain passcode in `pwd=` (verified live
2026-11-06, no prompt; a normal browser on the `zoom.us/j` link does prompt).
If a prompt ever shows, `advance()` types a plain passcode into
`MARKERS.passcode` (selector unverified). The log hides `pwd=`.

Recording notice (live, Oak Bay 2026-11-09): "This meeting is being
recorded" dialog sits mid-screen. `dismissRecordingNotice()` clicks its "OK"
(only inside an overlay with that text, never Leave/End/Decline); dismissed
3s after recording started.

Out of memory (same meeting): the job's Xvfb :100 was killed twice
(~90s and ~6 min in) when the Docker VM ran out of memory; the first time
the transcriber was OOM-killed too (it kept ~GBs of models loaded while
idle). Chromium died with the display and the rejoin failed with "Missing X
server" until the display came back. Fixes: jobs.ts respawns a job's Xvfb
on the same display; compose caps the transcriber (`mem_limit`,
oom_score_adj 800) and protects capture (oom_score_adj -500); the
transcriber unloads models when idle. Respawn verified 2026-11-10: a test job's
Xvfb was SIGKILLed 80ms after launch, restarted at once, the runner's
first browser launch failed ("Missing X server"), the retry 5s later
worked.

Live transcription, Oak Bay 2026-11-09 (2h01m, two parts, 6 CPUs shared
with the capture): chunks at ~0.7x realtime, memory flat at ~2.2G once
chunks decoded only their window (decoding the whole growing part got the
transcriber OOM-killed at its cap; the capture was unaffected). One read of
a growing part took ~18 min, cause unknown (closed file: 6.5s; a growing
file doesn't block ffmpeg at EOF); slow reads are now logged.

Bot block (2026-11-10): right after Oak Bay ended, a test join to the same
meeting got "Automated bots aren't allowed to join this meeting... sign in
to join" although the saved login checked OK (zoom.us/profile). So a good
login check doesn't guarantee a join; likely Zoom's bot scoring after five
joins of one meeting in one evening. Don't hammer test joins.

Email required (live, ANC 6B 2026-11-10, dc-gov.zoom.us): the preview
page "Enter Meeting Info" has a required `#input-for-email` above the
name, and Join stays disabled until it's filled. With `CAPTURE_EMAIL` set
it's typed in (never logged); without it the runner stops with outcome
`email_required` instead of clicking a disabled Join until the no-show
limit. Tested offline against that page's saved HTML.

Invalid links: "This meeting link is invalid (3,001)" -> `invalid` state ->
outcome `invalid_link` within seconds (was: 2h of `loading`).

Debugging: `CAPTURE_DEBUG=1` writes a screenshot and every frame's HTML to
`<slug>/debug/NNN-<state>.png|html` on each state change.

Tested offline:
- Strict TS build, CLI parsing, `webClientUrl()` for /j/, /w/, bare IDs.
- Stitch: 3 parts incl. one SIGKILLed mid-write -> repaired, chapters with gap
  lengths, correct offsets.
- Recorder lifecycle with `scripts/fake-ffmpeg.sh`: graceful 'q' stop (~150ms,
  exit 0), detection of ffmpeg dying on its own, new part after a crash.

Interruptions, live run 2026-11-05 (livetest-4):
- Killed ffmpeg: `ffmpeg_died` within 1.4s, new part in the same session. OK.
- Killed Chromium: `dead` within 0.5s, part closed, 5s backoff, rejoined in
  12s (needs the host to admit again if there's a waiting room). OK.
- Network cut 70s: FAILED before the fix, fixed but not re-run live. Zoom
  showed "Reconnecting" only in a sr-only role=alert for ~1s, then a
  full-screen `.loading-layer` ("Meeting Disconnected / Trying to
  reconnect..."), then after the network returned gave up with a zm-modal
  "Joining Meeting Timeout or Browser restriction" (Retry / Leave). None of
  that matched, so the bot stayed `in_meeting` recording black. Now all three
  are in `MARKERS.reconnect` / `overlays`. Re-run live (livetest-5): cut at
  07:31:54, sr-only alert blip at +9s, `.loading-layer` -> `reconnecting` at
  +24s and held, `feed_lost` at +70s (45s grace), part closed, rejoined 6s
  after the network returned. Stitched with a 24.6s gap chapter. OK.
- Open question: runs 4 and 5 recorded near-silent audio (peak -40 to -52 dB)
  in every part, vs -6.4 dB in run 3. Bot-side audio state was identical in
  the dumps; most likely the host was muted/quiet. Confirm with a run where
  someone talks.

Still untested live:
- Webinars (`/w/` links, registration), host-removed, meeting-not-started.
- Session expiry: how long a saved login lasts, and whether the write-back
  after each meeting keeps it alive.
- amd64 image live, VAAPI / NVENC paths.

## Suggested next steps

1. Dry run on a real Langford committee meeting (so far only the owner's own
   test meetings). Schedule it from the web UI a few minutes ahead to cover
   the scheduled-job path end to end, with `CAPTURE_DEBUG=1`. Re-run
   `minutes login` shortly before. (Debug dumps exist; the interruption
   tests passed on the test meeting.)
2. Done offline: active-speaker and Zoom-caption timelines. Verify on the
   committee dry run (step 1): check `speakers.json` names against the video,
   and whether the meeting has captions (and whether the CC click worked).
3. Transcription: Phases 1-2 built (transcribe + align + diarization,
   subtitles, transcript panel). Next is Phase 3, voiceprints, which should
   also fix one person split into several "Speaker N". See
   `docs/transcription-plan.md`.

## Run

    npm ci && npm run build
    npm run dev          # local web server on 127.0.0.1:8080 against ./data (scripts/dev.sh), in the background
    npm run dev:stop     # also dev:status, dev:logs
    docker build -t minutes .
    docker run --rm --shm-size=1g -v "$PWD/recordings:/recordings" minutes \
      --link "https://zoom.us/j/87093163922" --start 2026-11-16T19:00 \
      --slug council-2026-11-16 --name "Recorder (Eric)"

The image is Ubuntu 22.04 + Node 24 LTS (`NODE_VERSION`, for `node:sqlite`) with only Chromium,
installed by the `playwright` npm package itself (`playwright install --with-deps
chromium`), so its revision always matches the library: bump playwright alone.
(Was the 1.95GB mcr playwright image, which also ships Firefox and WebKit.)
The transcriber drops `triton` (~1GB, GPU-only, pulled in by whisperx on x86).

## Tests

`npm test` (node:test, no deps): `test/*.test.ts`, compiled with
`tsconfig.test.json` into `.test-build/` (never shipped: tsconfig.json and
.dockerignore leave test/ out). Covers platform links and MARKERS, db
migrations, the Scheduler (validation, edit, cancel, retry, jobs.json
import), timelines, recorder stream input + stitch against real ffmpeg, and
in Chromium the media guard (peak exactly 0, with an unguarded control that
must be audible) and the `pageAgent` classifier. ffmpeg/Chromium tests skip
locally when missing, fail in CI (CI=true). The `test` job in ci.yml runs on
a GitHub-hosted runner for every PR and push; release needs it. When a new
live page breaks a marker, add its text as a classifier case.

## Style

- No runtime deps beyond playwright. Keep it that way unless there's a real reason.
- Owner's preference: no em dashes in comments, docs, or output text.
