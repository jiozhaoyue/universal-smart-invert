# Privacy-Stripping Telemetry Edge Gateway (Cloudflare Worker)

Zero-server, privacy-preserving telemetry ingestion gateway for Universal Smart Invert (conforms to `TEL-01..TEL-03`).

## Architecture
- **Edge Privacy Stripping**: Never reads or forwards `CF-Connecting-IP`, `X-Forwarded-For`, `User-Agent`, `Referer`, `Cookie`, or `Authorization`. Validates a strict allowlisted JSON schema (anonymous engineering counters only).
- **Dual Hot-Standby Sinks** (`SINK_MODE` in `wrangler.toml`):
  - `analytics_engine` (**default**): Writes directly to Cloudflare Workers Analytics Engine (`TELEMETRY_AE`). Zero third-party dependency, `$0` free tier.
  - `posthog` (**hot standby**): Forwards to PostHog EU (`/capture/`) with daily rotating anonymous `distinct_id: "anon-YYYY-MM-DD"`, `$geoip_disable: true`, `$ip: null`.
  - `both` (**dual write**): Writes to both sinks concurrently via `Promise.allSettled`.

## Deploy
```bash
cd infra/telemetry-worker
npx wrangler deploy
```

To enable the PostHog hot-standby sink later (zero client code changes):
```bash
npx wrangler secret put POSTHOG_API_KEY
# Then set SINK_MODE = "posthog" (or "both") in wrangler.toml and re-deploy
npx wrangler deploy
```

## Example Analytics Engine SQL Query
```sql
SELECT
  blob4 AS day,
  blob1 AS version,
  blob2 AS variant,
  SUM(double1) AS decisions,
  SUM(double2) AS regrets,
  SUM(double7) AS fallbacks
FROM svi_telemetry
GROUP BY day, version, variant
ORDER BY day DESC
```
