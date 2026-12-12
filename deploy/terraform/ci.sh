#!/usr/bin/env bash
# For CI only (.github/workflows/terraform.yml), run from deploy/terraform:
#   ci.sh plan    plan without a lock, write summary.md
#   ci.sh apply   plan, write summary.md, apply if there are changes
#
# This repo is public, so CI logs are public. Terraform's own output shows attribute values
# (account and zone IDs, settings), so it goes to a temporary file that is never printed. What is
# printed: init, fmt and validate output, errors (Terraform writes them to stderr), and the list
# of resources that change with their action.
set -euo pipefail

mode=${1:-}
case "$mode" in plan|apply) ;; *) echo "usage: $0 plan|apply" >&2; exit 2 ;; esac
: "${TF_STATE_BUCKET:?set the TF_STATE_BUCKET repository variable}"
: "${TF_VAR_cloudflare_api_token:?no Cloudflare token: check the secrets}"
: "${AWS_ACCESS_KEY_ID:?no B2 key: check the secrets}"

umask 077
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT # the plan file holds the tunnel token in plain text

# backend.hcl.example without the laptop's AWS profile: CI uses AWS_ACCESS_KEY_ID / _SECRET_.
sed -e '/^profile/d' -e "s|^bucket .*|bucket = \"$TF_STATE_BUCKET\"|" backend.hcl.example > backend.hcl
terraform init -no-color -backend-config=backend.hcl
terraform fmt -check -recursive
terraform validate -no-color

lock=true
[ "$mode" = plan ] && lock=false # a PR's plan only reads the state
set +e
terraform plan -lock=$lock -no-color -detailed-exitcode -out="$tmp/tfplan" > "$tmp/plan.log"
code=$?
set -e
if [ $code = 1 ]; then
  echo "::error::terraform plan failed. Errors are above; run plan locally for the rest."
  exit 1
fi

changes=$(terraform show -json "$tmp/tfplan" | jq -r '
  .resource_changes[]?
  | (.change.actions | join(",")) as $a
  | select($a != "no-op" and $a != "read")
  | ({"create": "+ create ", "update": "~ update ", "delete": "- delete ",
      "delete,create": "-/+ replace", "create,delete": "+/- replace"}[$a] // $a)
    + "  " + .address')

{
  echo "### Terraform ${mode} (\`deploy/terraform\`)"
  echo
  if [ $code = 0 ]; then
    echo "No changes."
  else
    grep -E '^Plan:' "$tmp/plan.log" || true
    echo
    echo '```'
    echo "$changes"
    echo '```'
    if grep -qE '^(\+ create|-/\+ replace|\+/- replace) +cloudflare_zero_trust_tunnel_cloudflared\.minutes$' <<<"$changes"; then
      echo
      echo "**The tunnel is created or replaced, so its token changes.** After the apply, update the"
      echo "cloudflared Secret in the cluster (deploy/terraform/README.md, \"Apply\")."
    fi
    echo
    echo "This repo is public, so only the resources and actions are shown. For the full diff, run"
    echo "\`terraform plan\` locally."
  fi
} > summary.md
cat summary.md
[ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat summary.md >> "$GITHUB_STEP_SUMMARY"

if [ "$mode" = apply ] && [ $code = 2 ]; then
  if ! terraform apply -no-color "$tmp/tfplan" > "$tmp/apply.log"; then
    echo "::error::terraform apply failed. Errors are above; check the state with plan locally."
    exit 1
  fi
  grep -E '^Apply complete' "$tmp/apply.log"
fi
