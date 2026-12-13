/**
 * errorHandler.js
 * 
 * Centralized Error Classification & Normalization for Pythos API.
 * 
 * Responsibilities:
 * 1. Normalize upstream errors (Groq, Ollama, Verifiers, Network) into consistent taxonomy.
 * 2. Generate honest, reassuring student-facing messages without technical jargon.
 * 3. Safely sanitize errors: prevent leaking API keys, organization IDs, authorization headers,
 *    internal filesystem paths, and base64 payloads.
 * 4. Parse upstream retry headers/bodies to provide approximate wait times when available.
 */

/**
 * Strips sensitive data from error strings and objects.
 * - API keys (Bearer tokens, Groq gsk_, Ollama keys)
 * - Organization IDs (org_...)
 * - Filesystem paths
 * - Base64 image payload fragments
 */
function sanitizeErrorDetail(raw) {
  if (!raw) return '';
  let str = typeof raw === 'string' ? raw : (raw.message || JSON.stringify(raw));
  
  // Strip Bearer tokens & API keys
  str = str.replace(/Bearer\s+[a-zA-Z0-9_\-\.]+/gi, 'Bearer [REDACTED]');
  str = str.replace(/x-goog-api-key:\s*[^,\s\n\r"']+/gi, 'x-goog-api-key: [REDACTED]');
  str = str.replace(/gsk_[a-zA-Z0-9]{20,}/gi, '[REDACTED_API_KEY]');
  str = str.replace(/AIzaSy[a-zA-Z0-9_\-]{30,}/gi, '[REDACTED_API_KEY]');
  str = str.replace(/key=[a-zA-Z0-9_\-]+/gi, 'key=[REDACTED]');

  // Strip Groq/OpenAI Organization IDs
  str = str.replace(/org_[a-zA-Z0-9]+/gi, 'org_[REDACTED]');

  // Strip internal filesystem paths
  str = str.replace(/[A-Za-z]:\\[^"'\n\r<>]+/g, '[INTERNAL_PATH]');
  str = str.replace(/\/(Users|home|app|tmp|root)\/[^"'\n\r<>]+/g, '[INTERNAL_PATH]');

  // Strip base64 image fragments if present
  str = str.replace(/data:image\/[a-zA-Z]+;base64,[A-Za-z0-9+/=]{20,}/g, '[BASE64_IMAGE_PAYLOAD]');
  str = str.replace(/[A-Za-z0-9+/=]{100,}/g, '[BINARY_DATA]');

  return str.trim();
}

/**
 * Extracts approximate retry duration in seconds if present in error message or body.
 */
function extractRetrySeconds(err) {
  if (err && typeof err.retryAfter === 'number' && Number.isFinite(err.retryAfter) && err.retryAfter > 0) {
    return Math.ceil(err.retryAfter);
  }
  const text = (err.body || '') + ' ' + (err.message || '');
  // Groq format: "Please try again in 1m25.968s" or "try again in 50.544s"
  const mMatch = /try again in (?:(\d+)m)?([\d.]+)s/i.exec(text);
  if (mMatch) {
    const mins = mMatch[1] ? parseInt(mMatch[1], 10) : 0;
    const secs = mMatch[2] ? parseFloat(mMatch[2]) : 0;
    return Math.ceil(mins * 60 + secs);
  }
  // Standard format: "try again in X seconds" or "retry after X seconds/s"
  const secMatch = /(?:try again in|retry after)\s*(\d+(?:\.\d+)?)\s*(?:seconds|sec|s)?/i.exec(text);
  if (secMatch && secMatch[1]) {
    return Math.ceil(parseFloat(secMatch[1]));
  }
  return null;
}

/**
 * Formats a friendly human-readable retry notice if duration is known.
 * - Rejects non-finite, negative, or zero values
 * - Uses seconds if under 60
 * - Uses minutes (minimum 1 minute) if 60+ seconds
 */
function formatRetryNotice(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const roundedSecs = Math.round(seconds);
  if (roundedSecs < 60) {
    const s = Math.max(1, roundedSecs);
    return ` Please try again in about ${s} second${s === 1 ? '' : 's'}.`;
  }
  const mins = Math.max(1, Math.ceil(roundedSecs / 60));
  return ` Please try again in about ${mins} minute${mins === 1 ? '' : 's'}.`;
}

const PROVIDER_FAILURE_CATEGORIES = Object.freeze({
  RPM_EXHAUSTION: 'RPM_EXHAUSTION',
  TPM_EXHAUSTION: 'TPM_EXHAUSTION',
  CONTEXT_WINDOW_EXHAUSTED: 'CONTEXT_WINDOW_EXHAUSTED',
  MAX_OUTPUT_TOKENS: 'MAX_OUTPUT_TOKENS',
  REQUEST_PAYLOAD_TOO_LARGE: 'REQUEST_PAYLOAD_TOO_LARGE',
  PROVIDER_TIMEOUT: 'PROVIDER_TIMEOUT',
  MODEL_NOT_FOUND: 'MODEL_NOT_FOUND',
  AUTH_ERROR: 'AUTH_ERROR',
  QUOTA_BILLING: 'QUOTA_BILLING',
  SERVICE_OVERLOADED: 'SERVICE_OVERLOADED',
  BAD_REQUEST: 'BAD_REQUEST',
  NETWORK_UNREACHABLE: 'NETWORK_UNREACHABLE',
  CLIENT_ABORT: 'CLIENT_ABORT',
  EMPTY_RESPONSE: 'EMPTY_RESPONSE',
  UNKNOWN: 'UNKNOWN'
});

/**
 * Classifies raw upstream provider errors by parsing HTTP status codes, JSON error codes,
 * and token/limit diagnostics (e.g. Groq 413 TPM Limit vs byte payload vs context window vs RPM).
 */
function classifyProviderFailure(err) {
  if (!err) {
    return {
      category: PROVIDER_FAILURE_CATEGORIES.UNKNOWN,
      statusCode: null,
      limitTokens: null,
      requestedTokens: null,
      singleRequestExceedsTpmLimit: false,
      retryAfter: undefined
    };
  }

  const rawParts = [err.message || '', err.body || ''];
  const rawText = rawParts.filter(Boolean).join(' ');
  const msg = rawText.toLowerCase();
  const statusCode = err.statusCode || err.status || null;
  const retryAfter = extractRetrySeconds(err);

  let parsedBody = null;
  if (err.body && typeof err.body === 'string') {
    try { parsedBody = JSON.parse(err.body); } catch (_) { parsedBody = null; }
  }
  const errObj = parsedBody?.error || parsedBody || {};
  const bodyCode = String(errObj.code || err.code || '').toLowerCase();
  const bodyType = String(errObj.type || '').toLowerCase();
  const bodyMsg = String(errObj.message || msg).toLowerCase();

  // Parse explicit Limit / Requested token numbers (e.g., "Limit 8000, Requested 10298")
  const limitMatch = rawText.match(/\blimit\s*[:=]?\s*(\d+)\b/i);
  const reqMatch = rawText.match(/\brequested\s*[:=]?\s*(\d+)\b/i);
  const limitTokens = limitMatch ? parseInt(limitMatch[1], 10) : null;
  const requestedTokens = reqMatch ? parseInt(reqMatch[1], 10) : null;
  const singleRequestExceedsTpmLimit = Boolean(
    limitTokens && requestedTokens && Number.isFinite(limitTokens) && Number.isFinite(requestedTokens) && requestedTokens > limitTokens
  );

  const isAbort = err.name === 'AbortError' || msg.includes('aborted') || msg.includes('aborterror');
  const isTimeout = err.code === 'ETIMEDOUT' || err.code === 'ESOCKETTIMEDOUT' || msg.includes('etimedout') || msg.includes('timed out') || msg.includes('timeout');
  const isNetwork = err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND' || msg.includes('econnrefused') || msg.includes('enotfound');
  const isAuth = statusCode === 401 || statusCode === 403 || msg.includes('unauthorized') || msg.includes('forbidden') || bodyCode.includes('invalid_api_key');
  const isBilling = statusCode === 402 || /\b402\b|payment\s+required|insufficient\s+credits|out\s+of\s+credits/i.test(rawText);
  const isModelNotFound = statusCode === 404 || bodyCode.includes('model_not_found') || bodyMsg.includes('not_found') || bodyMsg.includes('no longer available');
  const isEmpty = err.code === 'PRIMARY_EMPTY_RESPONSE' || err.code === 'BACKUP_EMPTY_RESPONSE' || msg.includes('empty candidate response');

  const mentionsTpm = /\b(?:tokens?\s+per\s+minute|tpm|tokens?\s+per\s+day|tpd|token\s+quota)\b/i.test(rawText);
  const mentionsRpm = /\b(?:requests?\s+per\s+minute|rpm|requests?\s+per\s+day|rpd)\b/i.test(rawText);
  const mentionsContextWindow = /\b(?:maximum\s+context\s+length|context_length_exceeded|context\s+window|input\s+token\s+count|reduce\s+the\s+length\s+of\s+the\s+messages|exceeds\s+(?:the\s+)?maximum\s+number\s+of\s+tokens)\b/i.test(rawText);
  const mentionsMaxOutput = /\b(?:max_tokens|max_completion_tokens|maxoutputtokens|output\s+tokens?\s+(?:limit|exceeded))\b/i.test(rawText) || bodyCode === 'max_output_tokens';
  const mentionsPayloadBytes = /\b(?:entity\s+too\s+large|payload\s+too\s+large|body\s+size|content[-\s]length|image\s+(?:too\s+large|size))\b/i.test(rawText);
  const isRateLimitSignal = statusCode === 429 || bodyCode === 'rate_limit_exceeded' || bodyType === 'tokens' || bodyType === 'requests' || err.code === 'UPSTREAM_RATE_LIMITED' || msg.includes('rate_limit') || msg.includes('rate limit') || msg.includes('resource_exhausted') || msg.includes('quota');

  let category = PROVIDER_FAILURE_CATEGORIES.UNKNOWN;
  if (isAbort) category = PROVIDER_FAILURE_CATEGORIES.CLIENT_ABORT;
  else if (isBilling) category = PROVIDER_FAILURE_CATEGORIES.QUOTA_BILLING;
  else if (isAuth) category = PROVIDER_FAILURE_CATEGORIES.AUTH_ERROR;
  else if (isTimeout) category = PROVIDER_FAILURE_CATEGORIES.PROVIDER_TIMEOUT;
  else if (isModelNotFound) category = PROVIDER_FAILURE_CATEGORIES.MODEL_NOT_FOUND;
  else if (mentionsContextWindow && !mentionsTpm) category = PROVIDER_FAILURE_CATEGORIES.CONTEXT_WINDOW_EXHAUSTED;
  else if (mentionsMaxOutput && statusCode === 400) category = PROVIDER_FAILURE_CATEGORIES.MAX_OUTPUT_TOKENS;
  else if (mentionsTpm || (statusCode === 413 && (bodyCode === 'rate_limit_exceeded' || isRateLimitSignal))) category = PROVIDER_FAILURE_CATEGORIES.TPM_EXHAUSTION;
  else if (statusCode === 413 || (mentionsPayloadBytes && !isRateLimitSignal)) category = PROVIDER_FAILURE_CATEGORIES.REQUEST_PAYLOAD_TOO_LARGE;
  else if (mentionsRpm || isRateLimitSignal) category = PROVIDER_FAILURE_CATEGORIES.RPM_EXHAUSTION;
  else if (isEmpty) category = PROVIDER_FAILURE_CATEGORIES.EMPTY_RESPONSE;
  else if (isNetwork) category = PROVIDER_FAILURE_CATEGORIES.NETWORK_UNREACHABLE;
  else if (statusCode === 503 || (statusCode >= 500 && statusCode < 600) || /high\s+demand|overloaded|unavailable/i.test(rawText)) category = PROVIDER_FAILURE_CATEGORIES.SERVICE_OVERLOADED;
  else if (statusCode === 400 || msg.includes('bad request') || msg.includes('invalid request')) category = PROVIDER_FAILURE_CATEGORIES.BAD_REQUEST;

  return {
    category,
    statusCode,
    bodyCode: bodyCode || null,
    limitTokens,
    requestedTokens,
    singleRequestExceedsTpmLimit,
    retryAfter
  };
}

/**
 * Classifies any upstream or internal error into the standardized Pythos taxonomy.
 * 
 * @param {Error|object} err The caught error
 * @param {string} context Context indicator ('vision', 'text', 'verification', 'internal')
 * @returns {object} { status: number, error: string, message: string, retryAfter?: number, sanitizedDetail?: string }
 */
function classifyUpstreamError(err, context = 'text') {
  if (!err) {
    return {
      status: 500,
      error: 'INTERNAL_ERROR',
      message: '❌ Something unexpected went wrong on my end (an unexpected error occurred). Please try sending your question again.'
    };
  }

  const failureDiag = classifyProviderFailure(err);
  const msg = (err.message || '').toLowerCase();
  const statusCode = failureDiag.statusCode;
  const isTimeout = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.PROVIDER_TIMEOUT;
  const isAbort = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.CLIENT_ABORT;
  const isNetworkRefused = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.NETWORK_UNREACHABLE;
  const isRateLimit = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.RPM_EXHAUSTION || failureDiag.category === PROVIDER_FAILURE_CATEGORIES.TPM_EXHAUSTION;
  const isContextExhausted = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.CONTEXT_WINDOW_EXHAUSTED;
  const isMaxOutputViolation = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.MAX_OUTPUT_TOKENS;
  const isPayloadTooLarge = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.REQUEST_PAYLOAD_TOO_LARGE;
  const isModelNotFound = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.MODEL_NOT_FOUND;
  const isEmptyResponse = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.EMPTY_RESPONSE;
  const isAuthError = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.AUTH_ERROR;
  const isBadRequest = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.BAD_REQUEST;
  const isServerError = failureDiag.category === PROVIDER_FAILURE_CATEGORIES.SERVICE_OVERLOADED || isEmptyResponse;

  const retrySeconds = failureDiag.retryAfter;
  const effectiveRetrySeconds = retrySeconds || (isRateLimit && context === 'vision' ? 15 : undefined);
  const retryNotice = formatRetryNotice(effectiveRetrySeconds);

  // 1. Rate Limit (RPM / TPM Exhaustion — including Groq 413 TPM exceedances)
  if (isRateLimit) {
    const isVision = context === 'vision' || msg.includes('vision') || msg.includes('qwen') || msg.includes('gemini');
    return {
      status: 429,
      error: 'UPSTREAM_RATE_LIMITED',
      failureCategory: failureDiag.category,
      message: isVision
        ? `⏳ The vision reasoning service is temporarily busy with high demand.${retryNotice || ' Please try again in a few moments.'}`
        : `⏳ Pythos is temporarily handling many queries.${retryNotice || ' Please wait a moment and try again.'}`,
      retryAfter: effectiveRetrySeconds,
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 1a. Context Window / Max Output Token violations
  if (isContextExhausted || isMaxOutputViolation) {
    return {
      status: 400,
      error: isContextExhausted ? 'CONTEXT_WINDOW_EXHAUSTED' : 'MAX_OUTPUT_TOKENS',
      failureCategory: failureDiag.category,
      message: isContextExhausted
        ? '⚠️ This conversation exceeded the model context limit. Please start a fresh chat or shorten the prompt.'
        : '⚠️ Output length limit was reached. Please try again.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 1b. Payload / Image Request Too Large (true byte/image HTTP 413)
  if (isPayloadTooLarge) {
    return {
      status: 413,
      error: 'UPSTREAM_PAYLOAD_TOO_LARGE',
      failureCategory: failureDiag.category,
      message: '⚠️ That request payload was too large to process at once. Please crop or trim it and try again.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 1c. Deprecated / Missing Model Endpoint (HTTP 404)
  if (isModelNotFound) {
    return {
      status: 502,
      error: 'UPSTREAM_MODEL_UNAVAILABLE',
      message: '⚙️ The configured AI model is temporarily unavailable. Please try sending your question again shortly.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 2. Gateway / Connection Timeout (HTTP 504)
  if (isTimeout) {
    const isVision = context === 'vision';
    return {
      status: 504,
      error: 'UPSTREAM_TIMEOUT',
      message: isVision
        ? "⏳ Image analysis took longer than expected. Please try again with a tighter crop of the problem."
        : "⏳ That problem took longer than expected to analyze. Please try asking again or breaking it into smaller steps.",
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 3. Client Abort (499 or clean cancellation)
  if (isAbort) {
    return {
      status: 499,
      error: 'CLIENT_CLOSED_REQUEST',
      message: 'The request was cancelled.',
      sanitizedDetail: 'Client cancelled request before completion'
    };
  }

  // 4. Authentication / Credential Error (HTTP 502)
  if (isAuthError) {
    return {
      status: 502,
      error: 'UPSTREAM_AUTH_ERROR',
      message: '⚙️ Pythos is undergoing scheduled maintenance. Our team has been notified.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 5. Upstream Bad Request (HTTP 400)
  if (isBadRequest) {
    return {
      status: 400,
      error: 'UPSTREAM_BAD_REQUEST',
      message: '⚠️ I had trouble reading that request cleanly — please rephrase your question or try uploading a clearer photo.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 6. Network Connection Refused / Unreachable (HTTP 503)
  if (isNetworkRefused) {
    return {
      status: 503,
      error: 'UPSTREAM_UNAVAILABLE',
      message: '🔌 Connection to the reasoning service could not be established right now. Please check your internet connection and try again.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 7. Upstream Server Error (HTTP 502/503)
  if (isServerError) {
    return {
      status: 502,
      error: 'UPSTREAM_SERVER_ERROR',
      message: '🌩️ Pythos is experiencing high load or a brief hiccup right now. Please try sending your question again shortly.',
      sanitizedDetail: sanitizeErrorDetail(err)
    };
  }

  // 8. Default Internal Error (HTTP 500)
  return {
    status: 500,
    error: 'INTERNAL_ERROR',
    message: '❌ Something unexpected went wrong on my end (an unexpected error occurred). Please try sending your question again.',
    sanitizedDetail: sanitizeErrorDetail(err)
  };
}

module.exports = {
  PROVIDER_FAILURE_CATEGORIES,
  classifyProviderFailure,
  sanitizeErrorDetail,
  extractRetrySeconds,
  classifyUpstreamError
};
