# Cloudflare Tunnel for the public host (docs/new-domain.md, "Hiding the home IP"): the tunnel, its
# public hostname and the proxied DNS record. cloudflared itself runs in the cluster
# (deploy/homelab/tunnel.yaml, deployed by Argo CD) with the token this outputs. README.md in this folder for the steps.

data "cloudflare_zone" "site" {
  filter = { name = var.zone_name }
}

locals {
  account_id = data.cloudflare_zone.site.account.id
}

# Remotely managed (config_src "cloudflare"): the routes below live in Cloudflare, so the pod needs
# only the token. Cloudflare makes the tunnel secret.
resource "cloudflare_zero_trust_tunnel_cloudflared" "minutes" {
  account_id = local.account_id
  name       = var.tunnel_name
  config_src = "cloudflare"
}

resource "cloudflare_zero_trust_tunnel_cloudflared_config" "minutes" {
  account_id = local.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.minutes.id
  config = {
    ingress = [
      { hostname = var.hostname, service = var.origin },
      # Anything else that reaches the tunnel (it shouldn't) is refused.
      { service = "http_status:404" },
    ]
  }
}

# Unlike the dashboard, the API does not add the DNS record for a public hostname.
resource "cloudflare_dns_record" "minutes" {
  zone_id = data.cloudflare_zone.site.zone_id
  name    = var.hostname
  type    = "CNAME"
  content = "${cloudflare_zero_trust_tunnel_cloudflared.minutes.id}.cfargotunnel.com"
  proxied = true
  ttl     = 1 # automatic, required for a proxied record
  comment = "minutes: Cloudflare Tunnel (deploy/terraform)"
}

data "cloudflare_zero_trust_tunnel_cloudflared_token" "minutes" {
  account_id = local.account_id
  tunnel_id  = cloudflare_zero_trust_tunnel_cloudflared.minutes.id
}
