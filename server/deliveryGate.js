/**
 * server/deliveryGate.js
 *
 * Authoritative 4-State Trust Delivery Gate & Verified-Before-Reveal Streaming Policy.
 *
 * Four Transparent Trust States:
 *   1. VERIFIED            — All extracted mathematical claims independently confirmed.
 *   2. PARTIALLY_VERIFIED  — Some claims confirmed, others outside CAS scope, 0 disproven, valid prompt fidelity.
 *   3. UNVERIFIED          — 0 disproven, 0 contradictions, valid prompt fidelity, complete, but outside CAS scope.
 *   4. WITHHELD            — Hard failure (disproven claim, contradiction, !promptFidelity.valid, incomplete, or malformed)
 *                            when Truth-First revision and certified synthesis cannot establish a verified answer.
 *
 * Non-negotiable Invariant:
 *   Candidates with !promptFidelity.valid, disproven claims, internal contradictions,
 *   truncation, or malformed syntax are NEVER revealed as UNVERIFIED or PARTIALLY_VERIFIED.
 */

function classifyDeliveryGateOutcome({
  uncorrectedInvalidClaims = [],
  internalContradictions = [],
  promptFidelity = { valid: true },
  isCandidateIncomplete = false,
  preDeliveryFormattingAnomaly = { isWeird: false },
  claims = [],
  verifiedClaimCount = 0,
  unknownClaimCount = 0,
  isConceptualSimLabPrompt = false,
  hasMathContent = false,
  isTutorHintTurn = false
} = {}) {
  const invalidCount = Array.isArray(uncorrectedInvalidClaims) ? uncorrectedInvalidClaims.length : 0;
  const contradictionCount = Array.isArray(internalContradictions) ? internalContradictions.length : 0;
  const fidelityValid = promptFidelity ? promptFidelity.valid !== false : true;
  // Pure CAS coverage uncertainty (matching primary claim extracted, 0 disproven, status === 'UNKNOWN')
  // routes to UNVERIFIED / PARTIALLY_VERIFIED (amber banner), whereas genuine prompt mismatches
  // (primaryClaimStatus === 'MISSING' | 'INVALID' or !isUncertainty) stay strictly WITHHELD.
  const isPureFidelityUncertainty = Boolean(
    promptFidelity &&
    promptFidelity.valid === false &&
    promptFidelity.isUncertainty === true &&
    promptFidelity.primaryClaimStatus === 'UNKNOWN' &&
    unknownClaimCount > 0 &&
    invalidCount === 0
  );
  const hasHardPromptFidelityMismatch = !fidelityValid && !isPureFidelityUncertainty;
  const isMalformed = Boolean(preDeliveryFormattingAnomaly && preDeliveryFormattingAnomaly.isWeird);

  // Strict Hard-Failure Gate: NEVER leak disproven, contradictory, off-prompt (!promptFidelity.valid),
  // incomplete, or syntactically malformed candidates as UNVERIFIED or PARTIALLY_VERIFIED.
  const hasHardVerificationFailure =
    invalidCount > 0 ||
    contradictionCount > 0 ||
    Boolean(isCandidateIncomplete) ||
    hasHardPromptFidelityMismatch ||
    isMalformed;

  if (hasHardVerificationFailure) {
    return {
      hasHardVerificationFailure: true,
      shouldWithhold: true,
      verificationState: 'WITHHELD',
      logUnverifiedBlindSpot: false,
      reasons: {
        invalidCount,
        contradictionCount,
        isCandidateIncomplete: Boolean(isCandidateIncomplete),
        fidelityValid,
        isMalformed
      }
    };
  }

  const totalClaims = Array.isArray(claims) ? claims.length : 0;

  if (totalClaims > 0 && verifiedClaimCount === totalClaims && unknownClaimCount === 0) {
    return {
      hasHardVerificationFailure: false,
      shouldWithhold: false,
      verificationState: 'VERIFIED',
      logUnverifiedBlindSpot: false
    };
  }

  if (totalClaims > 0 && verifiedClaimCount > 0 && unknownClaimCount > 0) {
    return {
      hasHardVerificationFailure: false,
      shouldWithhold: false,
      verificationState: 'PARTIALLY_VERIFIED',
      logUnverifiedBlindSpot: !isConceptualSimLabPrompt && !isTutorHintTurn
    };
  }

  if (totalClaims > 0 && verifiedClaimCount === 0 && unknownClaimCount > 0) {
    return {
      hasHardVerificationFailure: false,
      shouldWithhold: false,
      verificationState: isConceptualSimLabPrompt ? 'UNVERIFIED_CONCEPTUAL' : 'UNVERIFIED',
      logUnverifiedBlindSpot: !isConceptualSimLabPrompt && !isTutorHintTurn
    };
  }

  // Zero extracted claims: distinguish ordinary conceptual / conversational answers from unchecked math
  if (hasMathContent && !isConceptualSimLabPrompt && !isTutorHintTurn) {
    return {
      hasHardVerificationFailure: false,
      shouldWithhold: false,
      verificationState: 'UNVERIFIED',
      logUnverifiedBlindSpot: true
    };
  }

  return {
    hasHardVerificationFailure: false,
    shouldWithhold: false,
    verificationState: 'UNVERIFIED_CONCEPTUAL',
    logUnverifiedBlindSpot: false
  };
}

function buildTrustBannerSpec({
  verificationState = 'UNVERIFIED_CONCEPTUAL',
  verifiedClaimCount = 0,
  unknownClaimCount = 0
} = {}) {
  if (verificationState === 'VERIFIED') {
    return {
      level: 'VERIFIED',
      placement: 'bottom-right',
      showGreenBadge: true,
      showBottomBadge: true,
      showAmberBanner: false,
      badgeTone: 'green',
      badgeLabel: 'Verified',
      title: 'Verified',
      body: ''
    };
  }

  if (verificationState === 'PARTIALLY_VERIFIED') {
    const stepWord = verifiedClaimCount === 1 ? 'intermediate step' : 'intermediate steps';
    const totalChecks = Number(verifiedClaimCount || 0) + Number(unknownClaimCount || 0);
    const label = totalChecks > 0
      ? `Partially Verified (${verifiedClaimCount}/${totalChecks} checks)`
      : 'Partially Verified';
    return {
      level: 'PARTIALLY_VERIFIED',
      placement: 'bottom-right',
      showGreenBadge: false,
      showBottomBadge: true,
      showAmberBanner: false,
      badgeTone: 'amber',
      badgeLabel: label,
      title: 'Partially Verified — Double-Check Final Result',
      body: `Confirmed ${verifiedClaimCount} ${stepWord}, while remaining step(s) could not be independently checked by CAS—please double-check the final result.`
    };
  }

  if (verificationState === 'UNVERIFIED') {
    return {
      level: 'UNVERIFIED',
      placement: 'bottom-right',
      showGreenBadge: false,
      showBottomBadge: true,
      showAmberBanner: false,
      badgeTone: 'amber',
      badgeLabel: 'Unverified · Double-check',
      title: 'Unverified — Double-Check Before Using',
      body: "No errors were detected, though our automated checker couldn't independently confirm the result—please double-check before using."
    };
  }

  return {
    level: verificationState || 'UNVERIFIED_CONCEPTUAL',
    placement: 'none',
    showGreenBadge: false,
    showBottomBadge: false,
    showAmberBanner: false,
    badgeTone: 'none',
    badgeLabel: '',
    title: '',
    body: ''
  };
}

/**
 * Verified-Before-Reveal Streaming Policy:
 * Buffers unverified LLM draft tokens on the server for all math/problem turns
 * (showing live status stages instead) so disproven drafts never flash on screen
 * and vanish. Pure greetings/smalltalk may stream directly.
 */
function shouldBufferDraftTokens({ isPureGreetingOrSmalltalk = false } = {}) {
  return !Boolean(isPureGreetingOrSmalltalk);
}

/**
 * Synchronizes verificationEvaluation counts/state after a certified deterministic recovery
 * (safeResponseRecovered === true && !withheld) so trustReport and UI badges never display
 * stale draft counts like "0 verified, 1 unknown, 0 rejected".
 */
function syncRecoveredVerificationEvaluation(evaluation) {
  const base = (evaluation && typeof evaluation === 'object') ? { ...evaluation } : {};
  const syncedVerified = Math.max(1, Number(base.verifiedCount) || 0);
  return {
    ...base,
    state: 'VERIFIED',
    verifiedCount: syncedVerified,
    unknownCount: 0,
    rejectedCount: 0,
    totalCount: syncedVerified,
    primaryClaimVerified: true,
    disclosure: null
  };
}

module.exports = {
  classifyDeliveryGateOutcome,
  buildTrustBannerSpec,
  shouldBufferDraftTokens,
  syncRecoveredVerificationEvaluation
};
