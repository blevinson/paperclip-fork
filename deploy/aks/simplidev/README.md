# Paperclip on SimpliDev (AKS)

Single-replica deployment of Paperclip into the `simplidev` namespace of
the `simpligov-dev-aks` AKS cluster, with persistent state on an Azure
Disk PVC and access via `kubectl port-forward` (no public Ingress for v1).

This directory is a self-contained set of manifests for one specific
deployment target. The generic upstream sample lives at
[`../../../k8s/paperclip.yaml`](../../../k8s/paperclip.yaml).

Tracked under SimpliDev Jira **SID-1394** (epic **SID-1389** -
"Bring Paperclip into SimpliDev").

## Files

| File | What it is |
|---|---|
| `00-pvc.yaml` | 20Gi RWO Azure Disk PVC (`paperclip-data`), via the cluster's `default` StorageClass. Mounts at `/paperclip`. |
| `10-service.yaml` | ClusterIP Service `paperclip`, port `80` -> targetPort `3100`. |
| `20-deployment.yaml` | The Paperclip Deployment. 1 replica, `Recreate` strategy, init container that chowns the PVC, env wiring from in-cluster Secrets/ConfigMap, probes with `Host: localhost`. |
| `apply.sh` | Idempotent apply script with preflight checks and rollout wait. |

## Prerequisites in the cluster

These must already exist in `simplidev` (created by earlier tickets):

| Resource | Provides | Provisioned by |
|---|---|---|
| `Secret/paperclip-db` | `DATABASE_URL` to in-cluster Postgres | SID-1393 |
| `Secret/paperclip-secrets` | `BETTER_AUTH_SECRET`, `PAPERCLIP_AGENT_JWT_SECRET` | SID-1395 (`infra/scripts/sync-paperclip-secrets.sh` in the SimpliDev repo) |
| `ConfigMap/paperclip-llm-config` | `OPENAI_*` and `ANTHROPIC_*` env pointing at the in-cluster `azure-anthropic-proxy` | SID-1396 (`infra/scripts/apply-paperclip-llm-config.sh` in the SimpliDev repo) |
| `simplidevacr.azurecr.io/paperclip:latest` | Container image | SID-1392 (mirrored from upstream `ghcr.io/paperclipai/paperclip:latest`) |

`apply.sh` checks all of these and aborts with a useful error if any
are missing.

## Apply

```bash
bash deploy/aks/simplidev/apply.sh
```

To target a different kube context:

```bash
KUBE_CONTEXT=other-cluster bash deploy/aks/simplidev/apply.sh
```

## Access the UI from your Mac

There is no public Ingress for v1. Use `kubectl port-forward` (or kftray):

```bash
kubectl --context simpligov-dev-aks -n simplidev port-forward svc/paperclip 3200:80
open http://localhost:3200
```

`PAPERCLIP_PUBLIC_URL` is set to `http://localhost:3200` so Better Auth's
callback URLs match what your browser actually hits.

**Why 3200 and not 3100:** 3100 is the default Paperclip port and is
typically already in use by a local Paperclip instance on the operator's
Mac. Using 3200 for the cluster instance avoids the collision and makes
it visually obvious which Paperclip you're hitting.

## Why probes need `Host: localhost`

Paperclip's `privateHostnameGuard` middleware rejects any HTTP request
whose `Host` header is not loopback or in `PAPERCLIP_ALLOWED_HOSTNAMES`.
Kubelet's HTTP probes default the `Host` header to the pod's IP, which
the guard rejects with HTTP 403. The Deployment sets:

```yaml
readinessProbe:
  httpGet:
    httpHeaders:
      - name: Host
        value: localhost
```

on both probes so kubelet's probes look like loopback traffic and pass.
This was discovered and verified during the SID-1395 smoke pod.

`PAPERCLIP_ALLOWED_HOSTNAMES` is set to:

```
localhost:3200,localhost,127.0.0.1,paperclip.simplidev.svc.cluster.local
```

which covers Better Auth's port-aware trusted-origin check
(`localhost:3200`), the privateHostnameGuard's port-stripped match
(`localhost`/`127.0.0.1`), and any in-cluster service calling Paperclip
via service DNS.

## Storage

`paperclip-data` is a RWO Azure Disk PVC (20Gi) using the cluster's
`default` StorageClass (`disk.csi.azure.com`). The Deployment uses
`strategy: Recreate` so only one pod ever mounts the disk.

The PVC is *not* deleted by `apply.sh` re-runs and survives Deployment
deletion. To wipe state explicitly:

```bash
kubectl --context simpligov-dev-aks -n simplidev delete pvc paperclip-data
```

## ServiceAccount / cluster API access

The Deployment uses the namespace's `default` ServiceAccount with no
custom Role or RoleBinding. v1 Paperclip on SimpliDev does not spawn
AKS pods from inside Paperclip; when v2 needs that, attach a dedicated
SA + projected token volume here.

## Rollback

```bash
# revert to the previous ReplicaSet
kubectl --context simpligov-dev-aks -n simplidev rollout undo deploy/paperclip

# remove deploy + svc but keep the PVC (data preserved)
kubectl --context simpligov-dev-aks -n simplidev delete deploy/paperclip svc/paperclip

# nuclear: lose all Paperclip data on the PVC
kubectl --context simpligov-dev-aks -n simplidev delete pvc/paperclip-data
```
