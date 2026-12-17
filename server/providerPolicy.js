/**
 * providerPolicy.js
 *
 * Pythos $0 AI Cost Guardrail & Centralized Provider Selection Layer.
 *
 * CORE PRINCIPLE:
 * Pythos must never incur an AI API charge unless explicitly enabled (paid_enabled).
 * The default configuration is strictly $0/month (free_only).
 * Fail closed: Unknown or missing eligibility = forbidden under free_only.
 */

const DEFAULT_BUDGET_MODE = 'free_only';
const VALID_BUDGET_MODES = new Set(['free_only', 'paid_enabled']);
const quotaTracker = require('./providers/providerQuotaTracker');

// In-memory tracking of rate limits / cooldowns per provider
// Map<providerName, { rateLimitedUntil: number, retryAfter: number }>
const rateLimitState = new Map();

/**
 * Resolves Groq API key strictly from the GROQ_API_KEY environment variable.
 * No embedded fallback is permitted. If unset or empty, returns null.
 */
function getGroqApiKey() {
  const key = process.env.GROQ_API_KEY;
  if (key && typeof key === 'string' && key.trim().length > 0) {
    return key.trim();
  }
  return null;
}

/**
 * Resolves Gemini API key from environment.
 * Does not use embedded secrets; must be explicitly supplied via GEMINI_API_KEY.
 */
function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  if (key && typeof key === 'string' && key.trim().length > 0) {
    return key.trim();
  }
  return null;
}

/**
 * Reads and validates PYTHOS_AI_BUDGET_MODE.
 * Fail closed: If missing, malformed, or unrecognized, ALWAYS returns 'free_only'.
 * Never defaults to 'paid_enabled'.
 */
function getBudgetMode() {
  const raw = process.env.PYTHOS_AI_BUDGET_MODE;
  if (!raw) return DEFAULT_BUDGET_MODE;
  const trimmed = raw.trim().toLowerCase();
  if (VALID_BUDGET_MODES.has(trimmed)) {
    return trimmed;
  }
  return DEFAULT_BUDGET_MODE;
}

/**
 * Reads PYTHOS_AI_ENABLED emergency kill switch.
 * Defaults to true.
 * Returns false ONLY if explicitly set to 'false' (case-insensitive).
 */
function getAiEnabled() {
  const raw = process.env.PYTHOS_AI_ENABLED;
  if (raw === undefined || raw === null || raw === '') return true;
  return raw.trim().toLowerCase() !== 'false';
}

/**
 * Provider catalog definitions.
 * Each provider has:
 * - name: unique identifier
 * - model: default model string (or dynamic resolver)
 * - capability: 'vision' | 'text'
 * - freeEligible: strictly boolean true if guaranteed zero-API-cost
 * - enabled: boolean or function returning boolean
 * - isConfigured: function returning whether credentials/host are present
 */
function getProviderRegistry() {
  let rawPrimary = process.env.PRIMARY_TEXT_PROVIDER || '';
  if (rawPrimary === 'groq') rawPrimary = 'groq-text';
  if (rawPrimary === 'gemini') rawPrimary = 'gemini-text';
  if (rawPrimary === 'ollama') rawPrimary = 'ollama-text';
  const isRailway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_SERVICE_NAME || process.env.RAILWAY_PROJECT_NAME);
  const primaryText = rawPrimary || ((isRailway || (process.env.NODE_ENV === 'production' && getGroqApiKey())) ? 'groq-text' : null);

  const textProviders = [
    {
      name: 'ollama-text',
      capability: 'text',
      model: process.env.OLLAMA_MODEL || 'pythos:latest',
      freeEligible: true, // Self-hosted / local / internal zero-API-cost
      enabled: () => process.env.OLLAMA_ENABLED !== 'false',
      isConfigured: () => {
        const explicit = process.env.OLLAMA_HOST ? process.env.OLLAMA_HOST.trim() : '';
        if (explicit.length > 0) {
          if (isRailway && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$/i.test(explicit) && process.env.OLLAMA_LOCAL_ENABLED !== 'true') {
            return false;
          }
          return true;
        }
        // Inside Railway containers without an explicit remote OLLAMA_HOST, localhost:11434 does not exist.
        if (isRailway && process.env.OLLAMA_LOCAL_ENABLED !== 'true') {
          return false;
        }
        return Boolean('http://localhost:11434');
      }
    },
    {
      name: 'groq-text',
      capability: 'text',
      model: (() => {
        const raw = process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-120b';
        if (raw.includes('llama-3.3-70b') || raw.includes('llama-3.1-8b')) {
          return 'openai/gpt-oss-120b';
        }
        return raw;
      })(),
      freeEligible: true, // Groq free tier zero API cost
      enabled: () => process.env.GROQ_TEXT_ENABLED !== 'false',
      isConfigured: () => {
        const key = getGroqApiKey();
        return Boolean(key && key.length > 0);
      }
    },
    {
      name: 'groq-text-fallback',
      capability: 'text',
      model: process.env.GROQ_TEXT_FALLBACK_MODEL || 'openai/gpt-oss-20b',
      freeEligible: true, // Separate Groq free-tier TPM/TPD quota bucket ($0 cost guardrail)
      enabled: () => process.env.GROQ_TEXT_ENABLED !== 'false' && process.env.GROQ_TEXT_FALLBACK_ENABLED !== 'false',
      isConfigured: () => {
        const key = getGroqApiKey();
        return Boolean(key && key.length > 0);
      }
    },
    {
      name: 'gemini-text',
      capability: 'text',
      model: process.env.GEMINI_TEXT_MODEL || 'gemini-3.8-flash',
      freeEligible: process.env.GEMINI_FREE_TIER === 'true',
      enabled: () => process.env.GEMINI_ENABLED !== 'false',
      isConfigured: () => {
        const key = getGeminiApiKey();
        return Boolean(key && key.length > 0);
      }
    },
    {
      name: 'gemini-text-fallback',
      capability: 'text',
      model: process.env.GEMINI_TEXT_FALLBACK_MODEL || 'gemini-2.5-flash-lite',
      freeEligible: process.env.GEMINI_FREE_TIER === 'true',
      enabled: () => process.env.GEMINI_ENABLED !== 'false' && process.env.GEMINI_FALLBACK_ENABLED !== 'false',
      isConfigured: () => {
        const key = getGeminiApiKey();
        return Boolean(key && key.length > 0);
      }
    }
  ];

  if (primaryText) {
    const primaryIdx = textProviders.findIndex(p => p.name === primaryText);
    if (primaryIdx > 0) {
      const [prov] = textProviders.splice(primaryIdx, 1);
      textProviders.unshift(prov);
    }
    // Keep family fallback immediately behind hoisted primary so a per-model TPD/503 spike fails over cleanly
    const fallbackName = `${primaryText}-fallback`;
    const fbIdx = textProviders.findIndex(p => p.name === fallbackName);
    if (fbIdx > 1) {
      const [fbProv] = textProviders.splice(fbIdx, 1);
      textProviders.splice(1, 0, fbProv);
    }
  }

  return [
    {
      name: 'groq-qwen-vision',
      capability: 'vision',
      model: process.env.OLLAMA_VISION_MODEL || 'qwen/qwen3.8-27b',
      freeEligible: true, // Groq free-tier hosted vision
      enabled: true,
      isConfigured: () => {
        const key = getGroqApiKey();
        return Boolean(key && key.length > 0);
      }
    },
    {
      name: 'gemini-vision',
      capability: 'vision',
      model: process.env.GEMINI_VISION_MODEL || 'gemini-3.8-flash',
      freeEligible: process.env.GEMINI_FREE_TIER === 'true',
      enabled: () => process.env.GEMINI_ENABLED !== 'false',
      isConfigured: () => {
        const key = getGeminiApiKey();
        return Boolean(key && key.length > 0);
      }
    },
    ...textProviders
  ];
}

/**
 * Checks whether a provider is currently rate-limited.
 */
function isProviderRateLimited(providerName) {
  const state = rateLimitState.get(providerName);
  if (!state) return false;
  if (Date.now() < state.rateLimitedUntil) {
    return true;
  }
  // Cooldown expired
  rateLimitState.delete(providerName);
  return false;
}

/**
 * Records a rate limit event for a provider.
 */
function recordRateLimit(providerName, retrySeconds = 60) {
  const sec = Math.max(1, parseInt(retrySeconds, 10) || 60);
  rateLimitState.set(providerName, {
    rateLimitedUntil: Date.now() + (sec * 1000),
    retryAfter: sec,
    recordedAt: Date.now()
  });
}

/**
 * Clears rate limit state for a provider (or all providers if none specified).
 */
function clearRateLimits(providerName) {
  if (providerName) {
    rateLimitState.delete(providerName);
  } else {
    rateLimitState.clear();
  }
}

/**
 * Gets the current rate limit details for a provider.
 */
function getRateLimitInfo(providerName) {
  const state = rateLimitState.get(providerName);
  if (!state) return { rateLimited: false, retryAfter: 0 };
  const remainingMs = state.rateLimitedUntil - Date.now();
  if (remainingMs <= 0) {
    rateLimitState.delete(providerName);
    return { rateLimited: false, retryAfter: 0 };
  }
  return {
    rateLimited: true,
    retryAfter: Math.ceil(remainingMs / 1000)
  };
}

/**
 * Core Selection Layer:
 * Evaluates candidates based on:
 * 1. AI Enabled kill switch
 * 2. Capability match ('vision' | 'text')
 * 3. Configuration & enabled check
 * 4. Budget mode guardrail (free_only rejects non-freeEligible)
 * 5. Rate limit / quota state
 *
 * Returns: { provider, reason, retryAfter }
 */
function selectProvider(options = {}, registryOverride = null) {
  const {
    capability = 'text',
    budgetMode = getBudgetMode(),
    aiEnabled = getAiEnabled(),
    exclude = [],
    estimatedTokens = 0,
    preferFastTier = false
  } = options;

  // 1. Emergency Kill Switch check
  if (!aiEnabled) {
    return {
      provider: null,
      reason: 'AI_DISABLED',
      message: 'AI inference is temporarily disabled by administrative emergency control.',
      retryAfter: 0
    };
  }

  const registry = registryOverride || getProviderRegistry();

  // 2. Filter by capability
  const matchingCapability = registry.filter(p => p.capability === capability);
  if (matchingCapability.length === 0) {
    return {
      provider: null,
      reason: 'NO_MATCHING_CAPABILITY',
      message: `No provider found supporting capability '${capability}'.`,
      retryAfter: 0
    };
  }

  // 3. Filter by configured & enabled & excluded
  const excludeSet = new Set(Array.isArray(exclude) ? exclude : (exclude ? [exclude] : []));
  const configured = matchingCapability.filter(p => {
    if (excludeSet.has(p.name)) return false;
    const isEn = typeof p.enabled === 'function' ? p.enabled() : p.enabled !== false;
    const isCfg = typeof p.isConfigured === 'function' ? p.isConfigured() : true;
    return isEn && isCfg;
  });

  if (configured.length === 0) {
    return {
      provider: null,
      reason: 'NO_CONFIGURED_PROVIDER',
      message: `No active, configured provider available for '${capability}'.`,
      retryAfter: 0
    };
  }

  // 4. Budget Mode Guardrail Check (Fail Closed)
  // In 'free_only', provider MUST have explicit `freeEligible === true`.
  // If freeEligible is false, undefined, null, or unknown: REJECT.
  const budgetEligible = configured.filter(p => {
    if (budgetMode === 'free_only') {
      return p.freeEligible === true;
    }
    if (budgetMode === 'paid_enabled') {
      return true; // Explicitly allowed by Jon
    }
    // Unknown budget mode falls back to free_only
    return p.freeEligible === true;
  });

  if (budgetEligible.length === 0) {
    return {
      provider: null,
      reason: 'COST_GUARDRAIL_BLOCKED',
      message: `All available providers for '${capability}' require paid billing, but current mode is '${budgetMode}'.`,
      retryAfter: 0
    };
  }

  // 5. Tiered Ordering (Fast-Path Narration / High Primary Pressure) + Proactive Quota & Rate Limit Check
  // When preferFastTier is requested (e.g. deterministic CAS narration) AND a fast-tier candidate
  // exists within the same budget-eligible pool, prioritize it first to lower latency & preserve primary RPD.
  let orderedCandidates = [...budgetEligible];
  if (preferFastTier && orderedCandidates.length > 1) {
    orderedCandidates.sort((a, b) => {
      const aFast = a.fastTier === true || quotaTracker.getDefaultLimitsForProvider(a.name).fastTier === true;
      const bFast = b.fastTier === true || quotaTracker.getDefaultLimitsForProvider(b.name).fastTier === true;
      if (aFast === bFast) return 0;
      return aFast ? -1 : 1;
    });
  }

  let maxRetryAfter = 0;
  let firstProactiveSkip = null;
  for (const candidate of orderedCandidates) {
    const rl = getRateLimitInfo(candidate.name);
    if (rl.rateLimited) {
      if (rl.retryAfter > maxRetryAfter) maxRetryAfter = rl.retryAfter;
      continue;
    }

    // Proactive rolling RPM/TPM/RPD headroom check (only skips if we have an alternative OR genuinely exhausted)
    const quotaCheck = quotaTracker.canAcceptRequest(candidate.name, estimatedTokens);
    if (!quotaCheck.allowed) {
      if (quotaCheck.retryAfter > maxRetryAfter) maxRetryAfter = quotaCheck.retryAfter;
      if (!firstProactiveSkip) firstProactiveSkip = { candidate, quotaCheck };
      continue;
    }

    // Provider is ready!
    return {
      provider: candidate,
      reason: 'SELECTED',
      retryAfter: 0,
      quotaUtilizationPct: quotaCheck.utilizationPct,
      fastTierSelected: Boolean(candidate.fastTier === true || quotaTracker.getDefaultLimitsForProvider(candidate.name).fastTier === true)
    };
  }

  // All eligible providers are currently rate-limited or proactively quota-exhausted
  return {
    provider: null,
    reason: 'ALL_RATE_LIMITED',
    message: firstProactiveSkip
      ? `All eligible providers for '${capability}' are at rolling quota capacity (${firstProactiveSkip.quotaCheck.reason}).`
      : `All eligible providers for '${capability}' are temporarily rate-limited.`,
    retryAfter: maxRetryAfter || 60
  };
}

/**
 * Returns safe budget and provider telemetry.
 * NEVER exposes API keys, authorization tokens, headers, or internal credentials.
 */
function getPolicyTelemetry(registryOverride = null) {
  const budgetMode = getBudgetMode();
  const aiEnabled = getAiEnabled();
  const registry = registryOverride || getProviderRegistry();

  const providers = registry.map(p => {
    const rl = getRateLimitInfo(p.name);
    const isEn = typeof p.enabled === 'function' ? p.enabled() : p.enabled !== false;
    const isCfg = typeof p.isConfigured === 'function' ? p.isConfigured() : true;

    return {
      name: p.name,
      model: typeof p.model === 'function' ? p.model() : p.model,
      capability: p.capability,
      freeEligible: Boolean(p.freeEligible === true),
      enabled: Boolean(isEn),
      configured: Boolean(isCfg),
      rateLimited: rl.rateLimited,
      retryAfter: rl.retryAfter,
      quota: quotaTracker.getProviderQuotaSnapshot(p.name)
    };
  });

  return {
    aiEnabled,
    budgetMode,
    defaultBudgetMode: DEFAULT_BUDGET_MODE,
    providers
  };
}

module.exports = {
  getGroqApiKey,
  getGeminiApiKey,
  getBudgetMode,
  getAiEnabled,
  getProviderRegistry,
  isProviderRateLimited,
  recordRateLimit,
  clearRateLimits,
  getRateLimitInfo,
  selectProvider,
  getPolicyTelemetry,
  quotaTracker
};
