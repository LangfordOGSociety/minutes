output "tunnel_id" {
  value = cloudflare_zero_trust_tunnel_cloudflared.minutes.id
}

output "hostname" {
  value = cloudflare_dns_record.minutes.name
}

# For the cluster's secret: terraform output -raw tunnel_token (README.md).
output "tunnel_token" {
  value     = data.cloudflare_zero_trust_tunnel_cloudflared_token.minutes.token
  sensitive = true
}
