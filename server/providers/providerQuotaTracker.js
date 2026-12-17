/**
 * server/providers/providerQuotaTracker.js
 *
 * Rolling Per-Provider RPM / TPM / RPD Quota Tracker & Proactive Budget Guard (Phase D — v1.9.19)
 *
 * Tracks rolling 60-second (RPM/TPM) and 24-hour (RPD) usage per AI provider in memory,
 * synchronizes real-time upstream rate-limit headers (Groq x-ratelimit-*), and exposes
 * proactive headroom checks so providerPolicy.selectProvider() can route around quota
 * cliffs BEFORE paying a 429 round-trip penalty.
 *
 * Security / Cost Guarantee:
 * - Stores ONLY numeric counters, durations, and timestamps — NEVER API keys or headers.
 */

const ONE_MINUTE_MS = 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Default conservative soft ceilings per provider bucket.
 * Overridable via environment variables if Jon upgrades tiers (e.g. GROQ_TEXT_TPM_LIMIT).
 */
function getDefaultLimitsForProvider(providerName) {
  const envNum = (key, fallback) => {
    const raw = process.env[key];
    if (!raw) return fallback;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  switch (providerName) {
    case 'groq-text':
      return {
        rpm: envNum('GROQ_TEXT_RPM_LIMIT', 28),
        tpm: envNum('GROQ_TEXT_TPM_LIMIT', 7600),
        rpd: envNum('GROQ_TEXT_RPD_LIMIT', 98),
        fastTier: false
      };
    case 'groq-text-fallback':
      return {
        rpm: envNum('GROQ_FALLBACK_RPM_LIMIT', 28),
        tpm: envNum('GROQ_FALLBACK_TPM_LIMIT', 7600),
        rpd: envNum('GROQ_FALLBACK_RPD_LIMIT', 950),
        fastTier: true
      };
    case 'groq-qwen-vision':
      return {
        rpm: envNum('GROQ_VISION_RPM_LIMIT', 28),
        tpm: envNum('GROQ_VISION_TPM_LIMIT', 14000),
        rpd: envNum('GROQ_VISION_RPD_LIMIT', 950),
        fastTier: false
      };
    case 'gemini-text':
      return {
        rpm: envNum('GEMINI_TEXT_RPM_LIMIT', 14),
        tpm: envNum('GEMINI_TEXT_TPM_LIMIT', 240000),
        rpd: envNum('GEMINI_TEXT_RPD_LIMIT', 1400),
        fastTier: false
      };
    case 'gemini-text-fallback':
      return {
        rpm: envNum('GEMINI_FALLBACK_RPM_LIMIT', 28),
        tpm: envNum('GEMINI_FALLBACK_TPM_LIMIT', 240000),
        rpd: envNum('GEMINI_FALLBACK_RPD_LIMIT', 1400),
        fastTier: true
      };
    case 'ollama-text':
      return {
        rpm: Infinity,
        tpm: Infinity,
        rpd: Infinity,
        fastTier: true
      };
    default:
      return {
        rpm: 60,
        tpm: 60000,
        rpd: 2000,
        fastTier: false
      };
  }
}

// Map<providerName, { minuteEvents: Array<{ts, tokens}>, dayTimestamps: number[], latencies: number[], headerSnapshot: object|null }>
const providerBuckets = new Map();

function getOrCreateBucket(providerName) {
  let b = providerBuckets.get(providerName);
  if (!b) {
    b = {
      minuteEvents: [],
      dayTimestamps: [],
      latencies: [],
      headerSnapshot: null
    };
    providerBuckets.set(providerName, b);
  }
  return b;
}

function pruneBucket(bucket, now = Date.now()) {
  const minCutoff = now - ONE_MINUTE_MS;
  const dayCutoff = now - ONE_DAY_MS;
  if (bucket.minuteEvents.length > 0) {
    bucket.minuteEvents = bucket.minuteEvents.filter(e => e.ts > minCutoff);
  }
  if (bucket.dayTimestamps.length > 0) {
    bucket.dayTimestamps = bucket.dayTimestamps.filter(ts => ts > dayCutoff);
  }
  if (bucket.latencies.length > 25) {
    bucket.latencies = bucket.latencies.slice(-25);
  }
}

/**
 * Estimates total token budget needed for a chat payload (prompt + completion headroom).
 * Accounts for cloud provider system-prompt compaction so uncompacted local Ollama system prompts
 * (~25k chars) do not inflate Groq/Gemini token estimates.
 */
function estimateMessagesTokens(messages = [], completionHeadroom = 650) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return Math.max(100, completionHeadroom);
  }
  let charCount = 0;
  for (const m of messages) {
    if (!m) continue;
    const rawLen = typeof m.content === 'string' ? m.content.length : 0;
    // Cloud providers compact oversized system prompts (>3000 chars) to PYTHOS_COMPACT_VOICE_CORE (~1.8k chars + directives)
    const effectiveLen = (m.role === 'system' && rawLen > 3500) ? 2600 : rawLen;
    charCount += effectiveLen + 24;
  }
  const promptEst = Math.ceil(charCount / 3.6);
  return promptEst + Math.max(0, completionHeadroom);
}

/**
 * Parses upstream rate-limit reset duration strings such as:
 *   "12.5s", "1m24.3s", "2h15m4s", "450ms", "30"
 * into milliseconds. Returns null if unparseable.
 */
function parseRateLimitResetToMs(rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  const s = String(rawVal).trim();
  if (!s) return null;

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.ceil(parseFloat(s) * 1000);
  }
  const msOnly = s.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (msOnly) return Math.ceil(parseFloat(msOnly[1]));

  const compound = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (compound && (compound[1] || compound[2] || compound[3])) {
    const hrs = parseInt(compound[1] || '0', 10);
    const mins = parseInt(compound[2] || '0', 10);
    const secs = parseFloat(compound[3] || '0');
    return Math.ceil((hrs * 3600 + mins * 60 + secs) * 1000);
  }
  return null;
}

/**
 * Synchronizes real-time rate-limit headers from an upstream provider HTTP response.
 * Stores strictly numeric counters and reset timestamps — never raw headers or secrets.
 */
function syncProviderHeaders(providerName, headers = {}, now = Date.now()) {
  if (!providerName || !headers || typeof headers !== 'object') return;
  const getH = (name) => {
    const direct = headers[name];
    if (direct !== undefined) return direct;
    const lower = name.toLowerCase();
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === lower) return headers[k];
    }
    return undefined;
  };

  const limitReq = parseInt(getH('x-ratelimit-limit-requests'), 10);
  const remReq = parseInt(getH('x-ratelimit-remaining-requests'), 10);
  const limitTok = parseInt(getH('x-ratelimit-limit-tokens'), 10);
  const remTok = parseInt(getH('x-ratelimit-remaining-tokens'), 10);
  const resetReqMs = parseRateLimitResetToMs(getH('x-ratelimit-reset-requests'));
  const resetTokMs = parseRateLimitResetToMs(getH('x-ratelimit-reset-tokens'));

  if (!Number.isFinite(remReq) && !Number.isFinite(remTok)) return;

  const bucket = getOrCreateBucket(providerName);
  bucket.headerSnapshot = {
    recordedAt: now,
    limitRequests: Number.isFinite(limitReq) ? limitReq : null,
    remainingRequests: Number.isFinite(remReq) ? remReq : null,
    limitTokens: Number.isFinite(limitTok) ? limitTok : null,
    remainingTokens: Number.isFinite(remTok) ? remTok : null,
    resetRequestsAt: resetReqMs ? now + resetReqMs : now + ONE_MINUTE_MS,
    resetTokensAt: resetTokMs ? now + resetTokMs : now + ONE_MINUTE_MS
  };
}

/**
 * Records completed request usage into the rolling 60s and 24h windows.
 */
function recordRequestUsage(providerName, usage = {}, now = Date.now()) {
  if (!providerName) return;
  const bucket = getOrCreateBucket(providerName);
  pruneBucket(bucket, now);

  const promptTokens = Number(usage.promptTokens ?? usage.prompt_tokens ?? 0) || 0;
  const completionTokens = Number(usage.completionTokens ?? usage.completion_tokens ?? 0) || 0;
  const totalTokens = Number(usage.totalTokens ?? usage.total_tokens ?? (promptTokens + completionTokens)) || 0;

  bucket.minuteEvents.push({ ts: now, tokens: Math.max(0, totalTokens) });
  bucket.dayTimestamps.push(now);

  if (Number.isFinite(usage.latencyMs) && usage.latencyMs >= 0) {
    bucket.latencies.push(usage.latencyMs);
  }
}

/**
 * Checks whether a provider has proactive headroom for an upcoming request of `estimatedTokens`.
 */
function canAcceptRequest(providerName, estimatedTokens = 0, now = Date.now()) {
  const limits = getDefaultLimitsForProvider(providerName);
  const bucket = getOrCreateBucket(providerName);
  pruneBucket(bucket, now);

  const rpmUsed = bucket.minuteEvents.length;
  const tpmUsed = bucket.minuteEvents.reduce((acc, e) => acc + e.tokens, 0);
  const rpdUsed = bucket.dayTimestamps.length;

  // 1. Live upstream header snapshot takes priority while still fresh (before reset time)
  const snap = bucket.headerSnapshot;
  if (snap) {
    if (snap.remainingRequests !== null && snap.remainingRequests <= 0 && now < snap.resetRequestsAt) {
      const retryAfter = Math.max(1, Math.ceil((snap.resetRequestsAt - now) / 1000));
      return {
        allowed: false,
        reason: 'PROACTIVE_RPM_HEADROOM',
        retryAfter,
        utilizationPct: 100,
        remainingTokens: snap.remainingTokens,
        remainingRequests: 0
      };
    }
    if (
      snap.remainingTokens !== null &&
      estimatedTokens > 0 &&
      snap.remainingTokens < estimatedTokens &&
      now < snap.resetTokensAt
    ) {
      const retryAfter = Math.max(1, Math.ceil((snap.resetTokensAt - now) / 1000));
      return {
        allowed: false,
        reason: 'PROACTIVE_TPM_HEADROOM',
        retryAfter,
        utilizationPct: 100,
        remainingTokens: snap.remainingTokens,
        remainingRequests: snap.remainingRequests
      };
    }
  }

  // 2. Local rolling window soft-ceiling check
  if (Number.isFinite(limits.rpd) && rpdUsed >= limits.rpd) {
    const oldestDay = bucket.dayTimestamps[0] || now;
    const retryAfter = Math.max(1, Math.ceil((oldestDay + ONE_DAY_MS - now) / 1000));
    return {
      allowed: false,
      reason: 'PROACTIVE_RPD_HEADROOM',
      retryAfter: Math.min(retryAfter, 3600),
      utilizationPct: 100,
      remainingTokens: 0,
      remainingRequests: 0
    };
  }
  if (Number.isFinite(limits.rpm) && rpmUsed >= limits.rpm) {
    const oldestMin = bucket.minuteEvents[0]?.ts || now;
    const retryAfter = Math.max(1, Math.ceil((oldestMin + ONE_MINUTE_MS - now) / 1000));
    return {
      allowed: false,
      reason: 'PROACTIVE_RPM_HEADROOM',
      retryAfter,
      utilizationPct: 100,
      remainingTokens: Math.max(0, limits.tpm - tpmUsed),
      remainingRequests: 0
    };
  }
  // Only trigger local-window proactive TPM skip when the bucket actually has recorded rolling usage
  // (never self-block a cold bucket with tpmUsed === 0 on a rough heuristic before upstream headers sync).
  if (Number.isFinite(limits.tpm) && tpmUsed > 0 && estimatedTokens > 0 && (tpmUsed + estimatedTokens) > limits.tpm) {
    const oldestMin = bucket.minuteEvents[0]?.ts || now;
    const retryAfter = Math.max(1, Math.ceil((oldestMin + ONE_MINUTE_MS - now) / 1000));
    return {
      allowed: false,
      reason: 'PROACTIVE_TPM_HEADROOM',
      retryAfter,
      utilizationPct: Math.min(100, Math.round((tpmUsed / limits.tpm) * 100)),
      remainingTokens: Math.max(0, limits.tpm - tpmUsed),
      remainingRequests: Number.isFinite(limits.rpm) ? Math.max(0, limits.rpm - rpmUsed) : null
    };
  }

  // Compute max utilization % across RPM, TPM, RPD
  const utilRpm = Number.isFinite(limits.rpm) ? (rpmUsed / limits.rpm) : 0;
  const utilTpm = Number.isFinite(limits.tpm) ? (tpmUsed / limits.tpm) : 0;
  const utilRpd = Number.isFinite(limits.rpd) ? (rpdUsed / limits.rpd) : 0;
  let maxUtil = Math.max(utilRpm, utilTpm, utilRpd);

  if (snap && snap.limitTokens && snap.remainingTokens !== null && now < snap.resetTokensAt) {
    maxUtil = Math.max(maxUtil, 1 - (snap.remainingTokens / snap.limitTokens));
  }
  if (snap && snap.limitRequests && snap.remainingRequests !== null && now < snap.resetRequestsAt) {
    maxUtil = Math.max(maxUtil, 1 - (snap.remainingRequests / snap.limitRequests));
  }

  return {
    allowed: true,
    reason: 'OK',
    retryAfter: 0,
    utilizationPct: Math.min(100, Math.max(0, Math.round(maxUtil * 100))),
    remainingTokens: snap && now < snap.resetTokensAt && snap.remainingTokens !== null
      ? snap.remainingTokens
      : (Number.isFinite(limits.tpm) ? Math.max(0, limits.tpm - tpmUsed) : null),
    remainingRequests: snap && now < snap.resetRequestsAt && snap.remainingRequests !== null
      ? snap.remainingRequests
      : (Number.isFinite(limits.rpm) ? Math.max(0, limits.rpm - rpmUsed) : null)
  };
}

/**
 * Returns a safe, sanitized quota snapshot for telemetry & /health.
 */
function getProviderQuotaSnapshot(providerName, now = Date.now()) {
  const limits = getDefaultLimitsForProvider(providerName);
  const bucket = getOrCreateBucket(providerName);
  pruneBucket(bucket, now);

  const rpmUsed = bucket.minuteEvents.length;
  const tpmUsed = bucket.minuteEvents.reduce((acc, e) => acc + e.tokens, 0);
  const rpdUsed = bucket.dayTimestamps.length;
  const headroom = canAcceptRequest(providerName, 0, now);
  const avgLatencyMs = bucket.latencies.length > 0
    ? Math.round(bucket.latencies.reduce((a, b) => a + b, 0) / bucket.latencies.length)
    : null;

  return {
    rpmUsed,
    tpmUsed,
    rpdUsed,
    rpmLimit: Number.isFinite(limits.rpm) ? limits.rpm : null,
    tpmLimit: Number.isFinite(limits.tpm) ? limits.tpm : null,
    rpdLimit: Number.isFinite(limits.rpd) ? limits.rpd : null,
    fastTier: Boolean(limits.fastTier),
    utilizationPct: headroom.utilizationPct,
    remainingTokens: headroom.remainingTokens,
    remainingRequests: headroom.remainingRequests,
    avgLatencyMs
  };
}

function resetQuotaState(providerName = null) {
  if (providerName) {
    providerBuckets.delete(providerName);
  } else {
    providerBuckets.clear();
  }
}

module.exports = {
  getDefaultLimitsForProvider,
  estimateMessagesTokens,
  parseRateLimitResetToMs,
  syncProviderHeaders,
  recordRequestUsage,
  canAcceptRequest,
  getProviderQuotaSnapshot,
  resetQuotaState
};
