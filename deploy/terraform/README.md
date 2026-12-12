# Cloudflare Tunnel in Terraform

The Cloudflare side of the tunnel in `docs/new-domain.md` ("Hiding the home IP"): the tunnel
(remotely managed), its public hostname -> the web Service, and the proxied CNAME to
`<tunnel id>.cfargotunnel.com`. The cluster side is `deploy/homelab/tunnel.yaml` (cloudflared) and the
NetworkPolicy rule in `deploy/k8s/minutes.yaml`, both deployed by Argo CD (`deploy/homelab/README.md`). The defaults in `variables.tf` are this site's; another
installation sets its own in `terraform.tfvars` (template: `terraform.tfvars.example`).

Who may run this and with which credentials is the society's access plan (`ACCESS-PLAN.md` in the
society's folder, next to this repo). In short: every person uses their own Cloudflare token, CI uses
one account-owned token, and state is in a Backblaze B2 bucket until the society's Google
organization exists.

**Don't edit these resources in the Cloudflare dashboard.** The next `apply` puts them back.

## Files you make (gitignored)

| File | From | Holds |
|---|---|---|
| `backend.hcl` | `backend.hcl.example` | the B2 bucket, key, endpoint and AWS profile name |
| `secrets.auto.tfvars` | `secrets.auto.tfvars.example` | your own Cloudflare API token (`chmod 600`) |
| `terraform.tfvars` | `terraform.tfvars.example` | only to change a default |

The B2 application key (scoped to the state bucket, Read and Write) goes in the `minutes-tfstate`
profile of `~/.aws/credentials`:

    [minutes-tfstate]
    aws_access_key_id = <keyID>
    aws_secret_access_key = <applicationKey>

## Your Cloudflare token

Signed in to Cloudflare as yourself (a member of the society's account): My Profile > API Tokens >
Create Custom Token:

- Account > Cloudflare Tunnel > Edit
- Zone > Zone > Read, and Zone > DNS > Edit, for `opengovlangford.org` only

It is yours: Cloudflare's audit log names you, and it goes away when you leave the account. Keep it in
your own vault, never in a shared one.

## Apply

    cd deploy/terraform
    terraform init -backend-config=backend.hcl
    terraform plan
    terraform apply

State is not locked (B2 has no conditional writes): say in the devs' channel before an apply, and
never apply while CI is applying. Normally you don't apply from a laptop at all: merge to `main`
and let CI do it (next section).

Then give cloudflared its token. Argo CD runs cloudflared and the NetworkPolicy from `deploy/homelab`;
the token is the one Secret it doesn't make:

    kubectl -n minutes create secret generic cloudflared \
      --from-literal=TUNNEL_TOKEN="$(terraform output -raw tunnel_token)"
    kubectl -n minutes rollout restart deploy/cloudflared   # only if it was already running with an old token

and continue with step 3 of "Hiding the home IP" (checks) in `docs/new-domain.md`.

## From GitHub Actions

`.github/workflows/terraform.yml` runs `ci.sh` on changes under `deploy/terraform/`:

- **Pull request** (from this repo, not a fork): `fmt -check`, `validate`, and `plan` without a lock,
  with **read-only** credentials, posted as a PR comment (edited on each push). A PR can change the
  workflow, so the PR job must not hold anything that can write.
- **Push to `main`:** the same plan, then `apply` if it has changes, in the `production`
  environment, one run at a time, never cancelled halfway.

The gate is the PR review: what merges to `main` is applied.

This repo is public, so CI logs and comments are public. `ci.sh` keeps Terraform's own output (it
shows account and zone IDs and settings) in a temporary file and prints only which resources change
and how (`~ update  cloudflare_dns_record.minutes`) plus the `Plan:` line. Run `terraform plan`
locally for the full diff. When the tunnel is created or replaced, the summary says so: its token
changes, and the cloudflared Secret has to be updated by hand ("Apply" above).

Setup, once (an owner of the repo and of the Cloudflare account):

1. Cloudflare, account-owned tokens (Manage Account > Account API Tokens), both for
   `opengovlangford.org` only:
   - **plan:** Account > Cloudflare Tunnel > Read, Zone > Zone > Read, Zone > DNS > Read.
     Not yet tried: whether Read is enough for the tunnel token data source. If the first PR plan
     fails on reading the token, that is why.
   - **apply:** the scopes in "Your Cloudflare token" above.
2. B2, two application keys limited to the state bucket:

       b2 key create --bucket <bucket> minutes-tf-plan  listBuckets,listFiles,readFiles
       b2 key create --bucket <bucket> minutes-tf-apply listBuckets,listFiles,readFiles,writeFiles,deleteFiles

3. GitHub (Settings > Environments): environment `production`, deployment branches **`main`
   only**. Its secrets are then released only to runs from `main`, so a PR can't get them even by
   naming the environment.
4. Secrets and the variable:

       gh variable set TF_STATE_BUCKET --body <bucket>
       gh secret set TF_PLAN_CLOUDFLARE_API_TOKEN        # plan token
       gh secret set TF_PLAN_STATE_KEY_ID                # minutes-tf-plan keyID
       gh secret set TF_PLAN_STATE_KEY                   # its applicationKey
       gh secret set --env production CLOUDFLARE_API_TOKEN
       gh secret set --env production TF_STATE_KEY_ID    # minutes-tf-apply
       gh secret set --env production TF_STATE_KEY

`gh secret set` reads the value from the prompt, so it stays out of shell history.

## The state holds the tunnel token

Anyone who can read the state can run a connector for this hostname. The bucket is a secret store:
private, encrypted, its key only in people's own `~/.aws/credentials` and the CI environment. If it
leaks, replace the tunnel (`terraform apply -replace=cloudflare_zero_trust_tunnel_cloudflared.minutes`)
and the cluster secret.

## Already made in the dashboard?

Import instead of making a second tunnel and a clashing DNS record (ID formats not yet tried):

    terraform import cloudflare_zero_trust_tunnel_cloudflared.minutes '<account id>/<tunnel id>'
    terraform import cloudflare_zero_trust_tunnel_cloudflared_config.minutes '<account id>/<tunnel id>'
    terraform import cloudflare_dns_record.minutes '<zone id>/<record id>'

A tunnel made with `cloudflared tunnel create` (locally managed, config file) is a different kind: make a
new one here instead.
