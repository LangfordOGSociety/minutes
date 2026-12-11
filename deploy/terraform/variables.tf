variable "cloudflare_api_token" {
  description = "Cloudflare API token: your own on a laptop (secrets.auto.tfvars), the account-owned one in CI."
  type        = string
  sensitive   = true
}

variable "zone_name" {
  description = "The Cloudflare zone the public host is in. The account is the zone's own."
  type        = string
  default     = "opengovlangford.org"
}

variable "hostname" {
  description = "The site's public host, served through the tunnel (deploy/k8s/public.yaml has the same name)."
  type        = string
  default     = "minutes.opengovlangford.org"
}

variable "tunnel_name" {
  description = "The tunnel's name in Zero Trust > Networks > Tunnels."
  type        = string
  default     = "minutes"
}

variable "origin" {
  description = "Where cloudflared sends the requests: the web Service, skipping Traefik."
  type        = string
  default     = "http://minutes.minutes.svc.cluster.local:8080"
}
