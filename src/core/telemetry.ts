// src/core/telemetry.ts — Privacy-first, Opt-in (default OFF) local-aggregate telemetry client (TEL-01..TEL-03)
// - Default OFF across all platforms: zero network requests when telemetryEnabled !== true or endpoint is empty.
// - Collects ONLY allowlisted anonymous engineering counters (decision funnel, regret_from, latency buckets, runtime meta).
// - Zero PII, zero URLs, zero hostnames, zero cookies, zero user IDs, zero pixel/content data.
import { SCRIPT_VERSION, SVI_BUILD_VARIANT } from './config-constants.ts';
import { state } from './state-prefs.ts';

declare const __SVI_TARGET__: string | undefined;

export const TELEMETRY_SCHEMA_VERSION = 1;
const TELEMETRY_KEY_RE = /^[a-z0-9_.:-]{1,40}$/;
const TELEMETRY_FLUSH_THRESHOLD = 50;
const TELEMETRY_MIN_INTERVAL_MS = 60_000;
const TELEMETRY_MAX_MAP_KEYS = 32;

export function isValidTelemetryEndpoint(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return false;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeKey(raw: unknown): string {
  const k = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_.:-]+/g, '_').slice(0, 40);
  return TELEMETRY_KEY_RE.test(k) ? k : '';
}

function incMap(map: Record<string, number>, rawKey: unknown, maxKeys = TELEMETRY_MAX_MAP_KEYS): boolean {
  const k = sanitizeKey(rawKey);
  if (!k) return false;
  if (!Object.prototype.hasOwnProperty.call(map, k)) {
    if (Object.keys(map).length >= maxKeys) return false;
    map[k] = 0;
  }
  map[k] += 1;
  return true;
}

export interface TelemetryPayload {
  schema: number;
  day: string;
  meta: {
    v: string;
    variant: string;
    target: string;
    strength: string;
    portraitProtect: boolean;
    regionRender: boolean;
  };
  decisions: Record<string, number>;
  regrets: Record<string, number>;
  perf: {
    lt10: number;
    ms10_50: number;
    ms50_200: number;
    gt200: number;
    fallbacks: Record<string, number>;
  };
}

let decisions: Record<string, number> = {};
let regrets: Record<string, number> = {};
let perf = {
  lt10: 0,
  ms10_50: 0,
  ms50_200: 0,
  gt200: 0,
  fallbacks: {} as Record<string, number>,
};
let pendingCount = 0;
let lastFlushAt = 0;
let lifecycleInstalled = false;

function currentTarget(): string {
  try {
    if (typeof __SVI_TARGET__ === 'string' && (__SVI_TARGET__ === 'extension' || __SVI_TARGET__ === 'userscript')) {
      return __SVI_TARGET__;
    }
  } catch { /* ignore */ }
  return 'userscript';
}

export const Telemetry = {
  isEnabled(): boolean {
    return Boolean(state && state.telemetryEnabled === true);
  },

  isActive(): boolean {
    return this.isEnabled() && isValidTelemetryEndpoint(state && state.telemetryEndpoint);
  },

  reset(): void {
    decisions = {};
    regrets = {};
    perf = { lt10: 0, ms10_50: 0, ms50_200: 0, gt200: 0, fallbacks: {} };
    pendingCount = 0;
  },

  recordDecision(reason: unknown): void {
    if (!this.isEnabled()) return;
    if (incMap(decisions, reason)) {
      pendingCount += 1;
      if (pendingCount >= TELEMETRY_FLUSH_THRESHOLD) this.flush();
    }
  },

  recordRegret(fromReason: unknown): void {
    if (!this.isEnabled()) return;
    if (incMap(regrets, fromReason || 'unknown')) {
      pendingCount += 1;
      if (pendingCount >= TELEMETRY_FLUSH_THRESHOLD) this.flush();
    }
  },

  recordLatency(ms: number): void {
    if (!this.isEnabled() || !Number.isFinite(ms) || ms < 0) return;
    if (ms < 10) perf.lt10 += 1;
    else if (ms < 50) perf.ms10_50 += 1;
    else if (ms < 200) perf.ms50_200 += 1;
    else perf.gt200 += 1;
    pendingCount += 1;
    if (pendingCount >= TELEMETRY_FLUSH_THRESHOLD) this.flush();
  },

  recordFallback(kind: unknown): void {
    if (!this.isEnabled()) return;
    if (incMap(perf.fallbacks, kind, 16)) {
      pendingCount += 1;
      if (pendingCount >= TELEMETRY_FLUSH_THRESHOLD) this.flush();
    }
  },

  pendingEvents(): number {
    return pendingCount;
  },

  buildPayload(): TelemetryPayload | null {
    if (pendingCount <= 0) return null;
    const day = new Date().toISOString().slice(0, 10);
    return {
      schema: TELEMETRY_SCHEMA_VERSION,
      day,
      meta: {
        v: SCRIPT_VERSION,
        variant: SVI_BUILD_VARIANT,
        target: currentTarget(),
        strength: String((state && state.invertStrength) || 'standard'),
        portraitProtect: !state || state.portraitProtect !== false,
        regionRender: Boolean(state && state.regionRender === true),
      },
      decisions: { ...decisions },
      regrets: { ...regrets },
      perf: {
        lt10: perf.lt10,
        ms10_50: perf.ms10_50,
        ms50_200: perf.ms50_200,
        gt200: perf.gt200,
        fallbacks: { ...perf.fallbacks },
      },
    };
  },

  flush(opts?: { force?: boolean; transport?: (endpoint: string, body: string) => boolean }): boolean {
    if (!this.isActive()) return false;
    const payload = this.buildPayload();
    if (!payload) return false;
    const now = Date.now();
    if (!opts?.force && lastFlushAt > 0 && now - lastFlushAt < TELEMETRY_MIN_INTERVAL_MS) {
      return false;
    }
    const endpoint = String(state.telemetryEndpoint).trim();
    const body = JSON.stringify(payload);
    let sent = false;
    try {
      if (opts && typeof opts.transport === 'function') {
        sent = opts.transport(endpoint, body) !== false;
      } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        const blob = typeof Blob !== 'undefined'
          ? new Blob([body], { type: 'application/json' })
          : body;
        sent = navigator.sendBeacon(endpoint, blob as any);
      } else if (typeof fetch === 'function') {
        void fetch(endpoint, {
          method: 'POST',
          credentials: 'omit',
          mode: 'cors',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body,
        }).catch(() => { /* ignore */ });
        sent = true;
      }
    } catch {
      sent = false;
    }
    if (sent) {
      lastFlushAt = now;
      this.reset();
    }
    return sent;
  },

  installLifecycle(): void {
    if (lifecycleInstalled) return;
    lifecycleInstalled = true;
    try {
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.hidden && this.isActive()) {
            this.flush({ force: true });
          }
        });
      }
    } catch { /* ignore */ }
  },
};
