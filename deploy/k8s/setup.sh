#!/usr/bin/env bash
# One-time setup of minutes on the homelab cluster, run from the repo root:
#   deploy/k8s/setup.sh [tag]     (default: main, the last release)
# Creates the namespace and secrets (values never printed), applies the
# manifests with the given image tag, and copies the saved Zoom login in.
# Images come from ghcr.io/langfordogsociety, built by CI; routine deploys
# are .github/workflows/release.yml, not this script.
set -euo pipefail
cd "$(dirname "$0")/../.."
K="kubectl --context ${KUBE_CONTEXT:-homelab}"
NS=minutes
TAG="${1:-main}"

$K get namespace $NS >/dev/null 2>&1 || $K create namespace $NS

# Pull secret for ghcr.io, copied from belay.
$K get secret ghcr-pull -n belay -o json | python3 -c '
import json, sys
s = json.load(sys.stdin)
s["metadata"] = {"name": s["metadata"]["name"], "namespace": "minutes"}
print(json.dumps(s))' | $K apply -f -

# App secret from .env: HF_TOKEN, and CAPTURE_NOTIFY_URL / CAPTURE_EMAIL if set.
# SMTP_PASSWORD (a Cloudflare API token with Email Sending) turns on
# sign-up mail through Cloudflare Email Service; the user is "api_token".
set -a; . ./.env; set +a
args=(--from-literal=HF_TOKEN="${HF_TOKEN:-}")
[ -n "${CAPTURE_NOTIFY_URL:-}" ] && args+=(--from-literal=CAPTURE_NOTIFY_URL="$CAPTURE_NOTIFY_URL")
[ -n "${CAPTURE_EMAIL:-}" ] && args+=(--from-literal=CAPTURE_EMAIL="$CAPTURE_EMAIL")
if [ -n "${SMTP_PASSWORD:-}" ]; then
  args+=(--from-literal=SMTP_URL="${SMTP_URL:-smtps://api_token@smtp.mx.cloudflare.net:465}")
  args+=(--from-literal=SMTP_PASSWORD="$SMTP_PASSWORD")
fi
$K create secret generic minutes -n $NS "${args[@]}" --dry-run=client -o yaml | $K apply -f -

# Saved Zoom login (live session tokens). The pod copies it onto its volume
# only when the volume has none; REPLACE_LOGIN=1 overwrites the pod's copy.
if [ -f auth/zoom-auth.json ]; then
  $K create secret generic minutes-zoom-auth -n $NS --from-file=zoom-auth.json=auth/zoom-auth.json \
    --dry-run=client -o yaml | $K apply -f -
fi

# Manifests, pinned to this tag. This installation's overlay (deploy/k8s-local,
# gitignored; template deploy/k8s-local.example) wins over the plain base.
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/k8s"; cp deploy/k8s/*.yaml "$tmp/k8s"/
sed -i.bak "s/newTag: .*/newTag: \"$TAG\"/" "$tmp/k8s/kustomization.yaml"
if [ -d deploy/k8s-local ]; then
  cp -R deploy/k8s-local "$tmp/k8s-local"
  $K apply -k "$tmp/k8s-local"
else
  echo "no deploy/k8s-local overlay: applying the base only (no LAN host, no OPERATOR_EMAIL)"
  $K apply -k "$tmp/k8s"
fi
$K rollout status deploy/minutes -n $NS --timeout=10m

if [ "${REPLACE_LOGIN:-0}" = 1 ] && [ -f auth/zoom-auth.json ]; then
  pod=$($K get pod -n $NS -l app=minutes -o jsonpath='{.items[0].metadata.name}')
  $K exec -i -n $NS -c capture "$pod" -- sh -c 'umask 077; cat > /auth/zoom-auth.json' < auth/zoom-auth.json
  echo "replaced the pod's Zoom login; press Check now on the page"
fi
echo "open https://minutes.opengovlangford.org/ (or your LAN host)"
