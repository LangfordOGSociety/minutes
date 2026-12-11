terraform {
  required_version = ">= 1.10"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }

  # State in a private Backblaze B2 bucket through B2's S3-compatible API. Bucket, key, endpoint
  # and the AWS profile holding the B2 key come from backend.hcl (gitignored; backend.hcl.example).
  # Temporary: moves to a Google Cloud Storage bucket once the society's Google organization
  # exists (ACCESS-PLAN.md in the society folder, "Later").
  backend "s3" {}
}

# Token from secrets.auto.tfvars (gitignored), or TF_VAR_cloudflare_api_token in CI. README.md: scopes.
provider "cloudflare" {
  api_token = var.cloudflare_api_token
}
