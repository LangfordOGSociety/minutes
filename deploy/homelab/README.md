# The homelab installation

https://minutes.opengovlangford.org (public, through the Cloudflare Tunnel) and
https://minutes.lab.emc2.build (LAN only, with the admin). Deployed by **Argo CD** from `main` of this
repo; nothing here is applied by hand.

| Folder | What | Argo CD Application |
|---|---|---|
| `deploy/homelab` | the base (`deploy/k8s`) plus the LAN host, the old host's redirect, cloudflared, the ExternalSecrets, the operator email setting and the image tags | `minutes` |
| `deploy/homelab/runners` | the CI runners' BuildKit daemon and their GitHub secret (namespace `arc-runners`); `values.yaml` is the runner scale set's Helm values | `minutes-runner-objects`, `arc-minutes-runners` (the chart) |
| `deploy/grafana` | the dashboard ConfigMap (namespace `monitoring`) | `minutes-dashboard` |

The Applications and their AppProject `minutes` are in the homelab repo, `argocd/apps/minutes.yaml`:
the project lets them touch only the `minutes`, `arc-runners` and `monitoring` namespaces (and create
the `minutes` Namespace), from this repo and the runner chart only. Argo CD syncs on its own
(self-heal on, prune off, like the rest of the homelab) about 3 minutes after a merge.

What stays in the homelab repo: Argo CD, OpenBao and its ClusterSecretStore, the ARC controller and
registry mirror, Grafana itself (its `Minutes` folder and the ConfigMap mount), and the Cloudflare DNS
record of the old host (`infra/cloudflare/public-apps.tf`).

## Deploying a new version

CI does it (`.github/workflows/release.yml`): once a push to main passes, it waits until no capture
is running or due within 45 minutes (`scripts/deploy-guard.sh`), then commits the three
`sha-<commit>` tags in `kustomization.yaml` to main ("Deploy abc1234 to the homelab"). Argo CD rolls
that out. Roll back: revert that commit, or run the Release workflow by hand on an older commit.

**Every other change merged here restarts pods too** (an env value, a resource limit), and Argo CD has
no capture guard. Merge those between meetings: `minutes ctl list` shows what's running or scheduled.
A restart during a capture stops it and stitches what was recorded.

## Secrets

All from OpenBao (`homelab` mount) through External Secrets, refreshed hourly:

| Secret | OpenBao key | Holds |
|---|---|---|
| `minutes` | `minutes/minutes` | `SMTP_URL`, `SMTP_PASSWORD` (a Cloudflare Email Sending token of the society's account), `HF_TOKEN`, `OPERATOR_EMAIL` |
| `minutes-zoom-auth` | `minutes/minutes-zoom-auth` | the saved Zoom login |
| `ghcr-pull`, `dev-registry-pull` | `minutes/ghcr-pull`, `minutes/dev-registry-pull` | image pull credentials |
| `minutes-arc-github-secret` (arc-runners) | `arc-runners/minutes-arc-github-secret` | the runners' GitHub App or token |
| `cloudflared` | none: made by hand | the tunnel token (`deploy/terraform`, `terraform output -raw tunnel_token`) |

Change a value in OpenBao (UI at https://openbao.lab.emc2.build, or
`bao kv patch -mount=homelab minutes/minutes KEY=-`), then sync it now instead of within the hour and
restart what reads it (env values are read at start):

    kubectl -n minutes annotate externalsecret minutes force-sync=$(date +%s) --overwrite
    kubectl -n minutes rollout restart deploy/minutes    # between meetings

`kubectl patch` on these Secrets doesn't stick: External Secrets puts the OpenBao value back.

## Moving here from the homelab repo (2026-12-11)

Order, so nothing is deployed twice or left without an owner:

1. Add `OPERATOR_EMAIL` to OpenBao `minutes/minutes` (it was a plain value in the old local overlay).
2. Merge this repo's change. Its own release then commits the tags here; nothing deploys yet.
3. Merge the homelab change (new `argocd/apps/minutes.yaml`; the old copies removed from
   `infra/actions-runner-controller`, `infra/external-secrets/secrets/minutes` and
   `infra/monitoring`) **between meetings**: Argo CD adopts the existing objects, and the web pod
   restarts once (new image, `OPERATOR_EMAIL` from the secret).
4. Check `kubectl -n argocd get application minutes minutes-runner-objects arc-minutes-runners minutes-dashboard`
   (Synced, Healthy).
5. Clean up what nothing deploys any more: `kubectl -n minutes delete sa,role,rolebinding github-deploy`,
   `kubectl -n minutes delete secret github-deploy-token`, and the repo secret `KUBERNETES_SECRET`
   (`gh secret delete KUBERNETES_SECRET -R LangfordOGSociety/minutes`).
