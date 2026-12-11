# Cloudflare Tunnel in Terraform

The Cloudflare side of the tunnel in `docs/new-domain.md` ("Hiding the home IP"): the tunnel
(remotely managed), its public hostname -> the web Service, and the proxied CNAME to
`<tunnel id>.cfargotunnel.com`. The cluster side is `deploy/k8s/tunnel.yaml` (cloudflared) and the
NetworkPolicy rule in `deploy/k8s/minutes.yaml`. The defaults in `variables.tf` are this site's; another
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
never apply while CI is applying.

Then give cloudflared its token, let it reach the web pod and start it. Apply the NetworkPolicy alone, never
all of `minutes.yaml` or the overlay (that would also apply the Deployments and restart the web pod):

    kubectl -n minutes create secret generic cloudflared \
      --from-literal=TUNNEL_TOKEN="$(terraform output -raw tunnel_token)"
    (cd ../.. && kubectl kustomize deploy/k8s-local | yq 'select(.kind == "NetworkPolicy")' | kubectl apply -f -)
    kubectl apply -f ../k8s/tunnel.yaml

and continue with step 3 of "Hiding the home IP" (checks) in `docs/new-domain.md`.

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
