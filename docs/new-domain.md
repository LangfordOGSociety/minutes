# Moving the site to minutes.opengovlangford.org

Done 2026-12-11 for the homelab (its settings are now `deploy/homelab`, deployed by Argo CD). The steps
are kept for another installation making the same move.

Goal: the site, admin, API, MCP and embeds live at https://minutes.opengovlangford.org/, and every
address on the old host (here `minutes.example.net`) redirects there. The LAN host
(`minutes.lan.example.net`) stays as it is. The old and LAN hosts are this installation's, so they
live in its gitignored overlay `deploy/k8s-local` (template: `deploy/k8s-local.example`), not in
`deploy/k8s`.

The base (`deploy/k8s`) already has the finished state: only the new host, and `PUBLIC_URL` on it. Until
the move is done, the overlay's patches keep the old host on the route and certificate and keep
`PUBLIC_URL` on the old host; each step below removes one of them. Nothing here restarts a pod until step 4, and step 4 waits for a quiet moment (no
capture running: `minutes ctl list`).

What is tied to the host name, found in the code:

| Thing | Where | Effect of the move |
|---|---|---|
| Public address in emails, sitemap, canonical and Open Graph tags, oEmbed | `PUBLIC_URL` (minutes.yaml; the overlay's env.yaml overrides it until step 4) | change it (step 4) |
| Session cookie, `__Host-` prefixed | per host by design | everyone signs in again on the new host (the old cookie never reaches it); API tokens (`mnt_...`) are not cookies and keep working |
| Same-origin check on writes, page CSP | the request's own Host | follows the host, nothing to change |
| Embed frames of other sites (`/embed/<slug>`), oEmbed URLs, `EMBED_ORIGINS` | iframe `src` on other sites | old addresses redirect and still play; ask whoever embeds to switch |
| MCP and API clients | `docs/mcp.md`, the OpenAPI page | follow the redirect (`curl -L`); a browser script on another site sending `Authorization` to the old host can't (a CORS preflight isn't redirected), so tell those users to switch |
| Mail sender | `MAIL_FROM` (the base's `minutes@opengovlangford.org`) | done 2026-12-11: opengovlangford.org is onboarded for Cloudflare Email Sending in the society's account, and `SMTP_PASSWORD` is a token of that account with Email Sending: Edit (a token of another account is refused with `451 4.7.0 Temporary failure checking authorization`). In the homelab the secret comes from OpenBao (`minutes/minutes`), not `kubectl` |
| Search engines | robots.txt, sitemap, canonical | a permanent redirect plus the new canonical moves them over; add the new host in Search Console |
| TLS | `Certificate minutes-public` (public.yaml), issuer `letsencrypt-prod` | the issuer solves DNS-01 through Cloudflare's API token; the zone `opengovlangford.org` must be reachable by that token (see step 1) |

## Steps

1. **DNS and certificate (no pod restart).**
   - Make `minutes.opengovlangford.org` resolve to the same place as `minutes.example.net` (a DNS-only
     record to the home IP, like the example.net wildcard; Traefik needs the real client address, so no
     Cloudflare proxy / orange cloud unless TRUSTED_PROXIES is extended for it).
   - cert-manager's solver uses the Cloudflare token in secret `cloudflare-api-token`. If that token is
     limited to the example.net zone, either add the opengovlangford.org zone to it, or create a second
     ClusterIssuer for that zone. Check first: `kubectl get clusterissuer letsencrypt-prod -o yaml`.
   - `kubectl apply -k deploy/k8s-local` (the overlay's patches make the route match both hosts and
     give the certificate both names). Applying changes the IngressRoute and Certificate only, not the Deployments.
     Wait for `kubectl -n minutes get certificate minutes-public` to say Ready.
2. **Check the new host.** `curl -sI https://minutes.opengovlangford.org/`, sign in as an admin,
   open a meeting page, play a video (Range), `/api/docs`, `/robots.txt`. Emails and canonical
   tags still say example.net at this point.
3. **Redirect the old host.** In `deploy/k8s-local/kustomization.yaml`, delete the two old-host patches
   and add `redirect-old-host.yaml` to `resources`, then `kubectl apply -k deploy/k8s-local`. Check
   `curl -sI "https://minutes.example.net/m/<slug>?t=90"` is a 301 to the same path and query on the
   new host, that `curl -L .../media/...` plays, and that the LAN host is untouched.
4. **PUBLIC_URL (restarts the web pod).** Delete the `PUBLIC_URL` line from `deploy/k8s-local/env.yaml`
   (the base's is `https://minutes.opengovlangford.org`) and apply the overlay when `minutes ctl list` shows nothing running or about to
   start (a restart stops and stitches a running capture). CI only sets image tags, so a manifest
   change is applied by hand. After it: sitemap, canonical, Open Graph and emails use the new host.
5. **Tell people.** Embed owners (iframe `src`), MCP users (`claude mcp add ... minutes.opengovlangford.org/mcp`),
   API-token holders, anyone with alerts (their email links are made at send time, so they move by
   themselves). Update docs/mcp.md, README.md and the Grafana notes, and the Search Console property.

Rollback: put the overlay's patches back, re-apply it, and delete `minutes-old-host` and
`redirect-to-opengovlangford` (`kubectl -n minutes delete ingressroute minutes-old-host middleware redirect-to-opengovlangford`);
set `PUBLIC_URL` back if step 4 was done.

## Hiding the home IP (Cloudflare Tunnel)

`*.example.net` and a DNS-only `minutes.opengovlangford.org` both put the home IP in public DNS. To keep
it out of DNS for this site, the new host goes through a Cloudflare Tunnel (`deploy/homelab/tunnel.yaml`):
`cloudflared` makes an outbound connection and carries requests to the web Service, so nothing inbound is
needed for it and the DNS record is a proxied CNAME to `<tunnel id>.cfargotunnel.com`.

Replaces step 1's "DNS-only record" (the certificate from step 1 is not used for tunnel traffic:
Cloudflare presents its own certificate to visitors; it only matters for the old host and the LAN).

1. Either `deploy/terraform` (README.md there: tunnel, public hostname and DNS record, the token from
   `terraform output -raw tunnel_token`), or by hand: Cloudflare Zero Trust > Networks > Tunnels > Create a tunnel (cloudflared), name `minutes`. Copy the token.
   Public hostname: `minutes.opengovlangford.org` -> HTTP `minutes.minutes.svc.cluster.local:8080`. Cloudflare
   creates the proxied DNS record itself.
2. `kubectl -n minutes create secret generic cloudflared --from-literal=TUNNEL_TOKEN=<token>`, then
   `kubectl apply -f deploy/homelab/tunnel.yaml`, and the NetworkPolicy that lets the cloudflared pods reach
   port 8080, ALONE: `kubectl kustomize deploy/k8s-local | yq 'select(.kind == "NetworkPolicy")' | kubectl apply -f -`. Not the whole of minutes.yaml or the overlay: that
   would also apply the Deployments (the base's image tags and, without the overlay, its env) and restart
   the web pod, stopping a running capture.
3. Check `https://minutes.opengovlangford.org/`: a page, a video with Range, signing in (the `__Host-` cookie
   needs the app to see https: Cloudflare sends `X-Forwarded-Proto: https`), and that the audit log / a
   rate-limit counter show YOUR address, not a 10.42.x.x one (`kubectl -n minutes logs deploy/minutes -c capture`
   with LOG_USER_AGENT access lines, or the admin audit log after a sign-in).
4. Continue with step 3 (redirect) and step 4 (`PUBLIC_URL`). The old host's redirect can stay on Traefik, or
   be a Cloudflare Redirect Rule on a proxied `minutes.example.net` (no origin involved at all).

What the IP still shows through: any DNS-only `example.net` name (the wildcard, `*.lab`), mail headers if
the server ever mails directly (it submits through Cloudflare Email, so no), and anything that connects
out and publishes its address. Proxy or remove the wildcard for `example.net` to close the first.

Not in this path: Traefik's `public-ratelimit` (20 requests/s per client). The app keeps its own limits
(sign-in, reports, search, MCP, downloads); add a Cloudflare rate limiting rule if the site needs more.
Cloudflare's terms limit serving mostly large video through the free proxy: check them for the plan in use
before sending the video through the tunnel; the alternative is to keep `/media` on a DNS-only host.
