# Grafana dashboard

`minutes.json` is the dashboard ("minutes", uid `minutes-overview`): public traffic per route, feed runs, meetings, and memory, CPU and disk per pod and volume. It reads the cluster's Prometheus (datasource uid `prometheus`) and nothing else.

What feeds it:

| panels | metrics | from |
|---|---|---|
| public traffic, response codes, response time, bandwidth, most viewed meetings, API / MCP / embeds | `minutes_http_*`, `minutes_meeting_page_views_total` | the app, `src/metrics.ts` (routes are patterns such as `/m/:slug`; unknown paths are one route, `other`) |
| feed runs per hour, results, run time, feeds now | `minutes_feed_*` | the app (counted when a run ends; last, next and failures read from the feed table at scrape time) |
| meetings by municipality and stage, with a transcript, recordings, captures, video on disk | `minutes_meetings*`, `minutes_recordings*`, `minutes_captures` | the app, read at scrape time from the public snapshot |
| memory, CPU, network, restarts | `container_*`, `kube_pod_*` | cAdvisor and kube-state-metrics (already scraped) |
| volume used and full, per claim | `kubelet_volume_stats_*` | the kubelet (already scraped) |
| database size, process memory, event loop | `minutes_database_bytes`, `minutes_process` | the app |

## How the app is scraped

The app serves `/metrics` on its own port (`METRICS_PORT=9464`), never through the ingress. The `minutes` Service carries `prometheus.io/scrape`, `prometheus.io/port` and `prometheus.io/path` annotations, which the cluster's `kubernetes-service-endpoints` job picks up; the NetworkPolicy lets only the `monitoring` namespace reach that port. No change to Prometheus is needed.

## How it reaches Grafana

Grafana runs in the `monitoring` namespace and loads dashboards from ConfigMaps, one folder per app. Argo CD makes `grafana-dashboards-minutes` straight from this folder (`kustomization.yaml`, key `overview.json`; Application `minutes-dashboard` in the homelab repo's `argocd/apps/minutes.yaml`), so a merged change to `minutes.json` reaches Grafana within a few minutes; nothing is copied. The homelab repo (`infra/monitoring`) still has the `Minutes` folder in `grafana-dashboard-provisioning.yaml` and the mount in `grafana-deployment.yaml`.

To change a panel, edit it in Grafana, export the JSON, and replace this file. `test/metrics.test.ts` checks that every `minutes_*` metric the dashboard uses exists in the app's output.
