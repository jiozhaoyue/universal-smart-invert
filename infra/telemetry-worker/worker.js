// infra/telemetry-worker/worker.js
// Zero-server, privacy-stripping telemetry edge gateway with dual hot-standby sinks.
// Conforms to TEL-01..TEL-03:
//   - Never reads or forwards CF-Connecting-IP, X-Forwarded-For, User-Agent, Referer, Cookie, or Authorization.
//   - Enforces strict JSON schema allowlist (anonymous engineering aggregate counters only).
//   - Dual sink routing via env.SINK_MODE:
//       "analytics_engine" (default): Cloudflare Workers Analytics Engine (zero 3rd party, $0 free tier)
//       "posthog"          (standby): PostHog EU/custom capture with daily rotating anon distinct_id & $geoip_disable
//       "both"             (dual)   : Writes to both sinks concurrently via Promise.allSettled

const MAX_BODY_BYTES = 8192;
const KEY_RE = /^[a-z0-9_.:-]{1,40}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const VERSION_RE = /^[0-9a-zA-Z._-]{1,24}$/;
const ALLOWED_VARIANTS = new Set(['full', 'image', 'video']);
const ALLOWED_TARGETS = new Set(['extension', 'userscript']);
const ALLOWED_STRENGTHS = new Set(['conservative', 'standard', 'enhanced', 'aggressive']);

function clampInt(v, max = 1000000) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(max, Math.floor(n));
}

function sanitizeCounterMap(obj, maxKeys = 32) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  let count = 0;
  for (const [rawK, rawV] of Object.entries(obj)) {
    if (count >= maxKeys) break;
    const k = String(rawK).toLowerCase();
    if (!KEY_RE.test(k)) continue;
    const n = clampInt(rawV);
    if (n > 0) {
      out[k] = n;
      count++;
    }
  }
  return out;
}

export function sanitizeTelemetryPayload(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.schema !== 1) return null;
  const day = typeof raw.day === 'string' && DAY_RE.test(raw.day)
    ? raw.day
    : new Date().toISOString().slice(0, 10);

  const rawMeta = (raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta)) ? raw.meta : {};
  const v = typeof rawMeta.v === 'string' && VERSION_RE.test(rawMeta.v) ? rawMeta.v : 'unknown';
  const variant = ALLOWED_VARIANTS.has(rawMeta.variant) ? rawMeta.variant : 'full';
  const target = ALLOWED_TARGETS.has(rawMeta.target) ? rawMeta.target : 'extension';
  const strength = ALLOWED_STRENGTHS.has(rawMeta.strength) ? rawMeta.strength : 'standard';

  const decisions = sanitizeCounterMap(raw.decisions, 32);
  const regrets = sanitizeCounterMap(raw.regrets, 32);
  const rawPerf = (raw.perf && typeof raw.perf === 'object' && !Array.isArray(raw.perf)) ? raw.perf : {};
  const perf = {
    lt10: clampInt(rawPerf.lt10),
    ms10_50: clampInt(rawPerf.ms10_50),
    ms50_200: clampInt(rawPerf.ms50_200),
    gt200: clampInt(rawPerf.gt200),
    fallbacks: sanitizeCounterMap(rawPerf.fallbacks, 16),
  };

  const totalDecisions = Object.values(decisions).reduce((a, b) => a + b, 0);
  const totalRegrets = Object.values(regrets).reduce((a, b) => a + b, 0);
  const totalPerf = perf.lt10 + perf.ms10_50 + perf.ms50_200 + perf.gt200
    + Object.values(perf.fallbacks).reduce((a, b) => a + b, 0);
  if (totalDecisions + totalRegrets + totalPerf === 0) return null;

  return {
    schema: 1,
    day,
    meta: {
      v,
      variant,
      target,
      strength,
      portraitProtect: rawMeta.portraitProtect !== false,
      regionRender: rawMeta.regionRender === true,
    },
    decisions,
    regrets,
    perf,
  };
}

function sumValues(map) {
  let s = 0;
  for (const v of Object.values(map)) s += v;
  return s;
}

async function writeAnalyticsEngine(env, payload) {
  if (!env || !env.TELEMETRY_AE || typeof env.TELEMETRY_AE.writeDataPoint !== 'function') {
    return { sink: 'analytics_engine', ok: false, reason: 'binding-missing' };
  }
  const totalDecisions = sumValues(payload.decisions);
  const totalRegrets = sumValues(payload.regrets);
  const totalFallbacks = sumValues(payload.perf.fallbacks);
  env.TELEMETRY_AE.writeDataPoint({
    blobs: [
      payload.meta.v,
      payload.meta.variant,
      payload.meta.target,
      payload.day,
      payload.meta.strength,
      payload.meta.portraitProtect ? 'pp1' : 'pp0',
      payload.meta.regionRender ? 'rr1' : 'rr0',
    ],
    doubles: [
      totalDecisions,
      totalRegrets,
      payload.perf.lt10,
      payload.perf.ms10_50,
      payload.perf.ms50_200,
      payload.perf.gt200,
      totalFallbacks,
    ],
    indexes: [payload.day],
  });
  return { sink: 'analytics_engine', ok: true };
}

async function writePostHog(env, payload, fetchImpl = fetch) {
  const apiKey = env && env.POSTHOG_API_KEY ? String(env.POSTHOG_API_KEY).trim() : '';
  if (!apiKey) return { sink: 'posthog', ok: false, reason: 'api-key-missing' };
  const host = (env.POSTHOG_HOST ? String(env.POSTHOG_HOST).trim() : 'https://eu.i.posthog.com').replace(/\/+$/, '');
  const body = JSON.stringify({
    api_key: apiKey,
    event: 'svi_daily_aggregate',
    distinct_id: 'anon-' + payload.day,
    properties: {
      $geoip_disable: true,
      $ip: null,
      schema: payload.schema,
      day: payload.day,
      ...payload.meta,
      decisions: payload.decisions,
      regrets: payload.regrets,
      perf: payload.perf,
    },
  });
  const res = await fetchImpl(host + '/capture/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  return { sink: 'posthog', ok: res.ok, status: res.status };
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export async function handleTelemetryRequest(request, env = {}, fetchImpl = fetch) {
  const headers = corsHeaders();
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }
  const url = new URL(request.url);
  const sinkMode = String(env.SINK_MODE || 'analytics_engine').toLowerCase();

  if (request.method === 'GET' && url.pathname === '/health') {
    return new Response(JSON.stringify({ ok: true, sinkMode }), {
      status: 200,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  if (request.method !== 'POST' || url.pathname !== '/v1/collect') {
    return new Response(JSON.stringify({ ok: false, error: 'not-found' }), {
      status: 404,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  const rawText = await request.text();
  if (rawText.length > MAX_BODY_BYTES) {
    return new Response(JSON.stringify({ ok: false, error: 'payload-too-large' }), {
      status: 413,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  let parsed = null;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'invalid-json' }), {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  const clean = sanitizeTelemetryPayload(parsed);
  if (!clean) {
    return new Response(JSON.stringify({ ok: false, error: 'invalid-payload' }), {
      status: 400,
      headers: { ...headers, 'Content-Type': 'application/json' },
    });
  }

  const tasks = [];
  if (sinkMode === 'analytics_engine' || sinkMode === 'both') {
    tasks.push(writeAnalyticsEngine(env, clean));
  }
  if (sinkMode === 'posthog' || sinkMode === 'both') {
    tasks.push(writePostHog(env, clean, fetchImpl));
  }
  if (!tasks.length) {
    tasks.push(writeAnalyticsEngine(env, clean));
  }

  await Promise.allSettled(tasks);
  return new Response(null, { status: 204, headers });
}

export default {
  async fetch(request, env) {
    return handleTelemetryRequest(request, env);
  },
};
