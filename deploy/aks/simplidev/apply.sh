#!/usr/bin/env bash
#
# Idempotent apply for Paperclip in the simplidev namespace
# of the simpligov-dev-aks AKS cluster.
#
# Verifies prerequisites (Secrets + ConfigMap from SID-1393/1395/1396)
# before applying the manifests, then waits for rollout and prints
# port-forward instructions.
#
# Usage:
#   bash deploy/aks/simplidev/apply.sh                # apply
#   KUBE_CONTEXT=other bash deploy/aks/simplidev/apply.sh
#
set -euo pipefail

NS=simplidev
CTX="${KUBE_CONTEXT:-simpligov-dev-aks}"
HERE="$(cd "$(dirname "$0")" && pwd)"

echo "==> Target: context=${CTX}, namespace=${NS}"
echo

echo "==> Preflight: prerequisite Secrets and ConfigMap"
for s in paperclip-db paperclip-secrets; do
  if ! kubectl --context "$CTX" -n "$NS" get secret "$s" >/dev/null 2>&1; then
    echo "ERROR: missing Secret/${s} in ${NS}"
    case "$s" in
      paperclip-db)      echo "       provision via SID-1393 (Postgres + DB Secret)";;
      paperclip-secrets) echo "       provision via SID-1395 (sync-paperclip-secrets.sh)";;
    esac
    exit 2
  fi
  echo "    ok  Secret/${s}"
done

if ! kubectl --context "$CTX" -n "$NS" get cm paperclip-llm-config >/dev/null 2>&1; then
  echo "ERROR: missing ConfigMap/paperclip-llm-config in ${NS}"
  echo "       provision via SID-1396 (apply-paperclip-llm-config.sh)"
  exit 2
fi
echo "    ok  ConfigMap/paperclip-llm-config"

echo
echo "==> Applying manifests"
kubectl --context "$CTX" -n "$NS" apply -f "$HERE/00-pvc.yaml"
kubectl --context "$CTX" -n "$NS" apply -f "$HERE/10-service.yaml"
kubectl --context "$CTX" -n "$NS" apply -f "$HERE/20-deployment.yaml"

echo
echo "==> Waiting for rollout (timeout 180s)"
kubectl --context "$CTX" -n "$NS" rollout status deploy/paperclip --timeout=180s

echo
echo "==> Pod status"
kubectl --context "$CTX" -n "$NS" get pods -l app=paperclip -o wide

cat <<EOF

==> Done.

To use the Paperclip UI from this Mac:

  kubectl --context ${CTX} -n ${NS} port-forward svc/paperclip 3200:80
  open http://localhost:3200

  (3200 is intentional: 3100 is reserved for a local FinTorch Paperclip
  instance; the manifest's PAPERCLIP_PUBLIC_URL and ALLOWED_HOSTNAMES
  are pinned to 3200 to keep Better Auth happy.)

To check health from inside the cluster (via a sibling pod):

  kubectl --context ${CTX} -n ${NS} run -i --rm probe --image=curlimages/curl --restart=Never -- \\
    curl -s -o /dev/null -w '%{http_code}\\n' \\
    -H 'Host: localhost' http://paperclip.simplidev.svc.cluster.local/api/health

EOF
