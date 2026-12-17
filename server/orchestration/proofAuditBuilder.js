/**
 * server/orchestration/proofAuditBuilder.js
 *
 * Unified Proof Audit Certificate Builder (Phase D — v1.9.19)
 *
 * Centralizes structured `proofAudit` certificate construction for both:
 *  - Full LLM + CAS verification turns
 *  - Deterministic fast-path turns (visualizer / calculator / direct router)
 */

function buildProofAuditCertificate({
  requestId,
  verificationEvaluation,
  verificationSummary,
  verificationAudit = [],
  casScratchpadEval = null,
  adversarialGuardEval = null,
  handoffContract = null,
  turnOriginalDomainProfile = null,
  turnActiveAssumptionProfile = null,
  specialistEval = null
}) {
  return {
    version: '1.0',
    requestId,
    state: verificationEvaluation?.state || verificationSummary?.state || 'UNVERIFIED',
    verifiedCount: verificationSummary?.verifiedCount || 0,
    unknownCount: verificationSummary?.unknownCount || 0,
    rejectedCount: verificationSummary?.rejectedCount || 0,
    totalCount: verificationSummary?.totalCount || 0,
    engines: [...new Set((verificationAudit || []).map(s => s && s.engine).filter(Boolean))],
    casScratchpadUsed: Boolean(casScratchpadEval?.matched),
    casScratchpadTools: casScratchpadEval?.matched
      ? (casScratchpadEval.results || []).filter(r => r && r.ok).map(r => r.tool)
      : [],
    adversarialGuards: adversarialGuardEval?.triggered ? (adversarialGuardEval.triggeredGuards || []) : [],
    domainRestrictions: (handoffContract?.domainRestrictions || turnOriginalDomainProfile?.restrictions || []).slice(0, 8),
    activeAssumptions: (turnActiveAssumptionProfile?.assumptions || []).slice(0, 8).map(a => ({
      equation: a.equation,
      provenance: a.provenance,
      scope: a.scope?.type || 'GLOBAL'
    })),
    excludedCandidates: (specialistEval?.result?.excludedCandidates || []).slice(0, 6),
    steps: (verificationAudit || []).slice(0, 20).map(s => ({
      stepIndex: s.stepIndex,
      claimType: s.claimType,
      engine: s.engine,
      verificationMethod: s.verificationMethod,
      verdict: s.verdict,
      expressionEvaluated: s.expressionEvaluated || s.rawClaim || '',
      proposed: s.checkedState?.proposed ?? null,
      expected: s.checkedState?.expected ?? null,
      discrepancy: s.checkedState?.discrepancy ?? null,
      domain: s.assumptions?.domain || 'real',
      rejectionRationale: s.rejectionRationale || null
    })),
    verifiedAt: new Date().toISOString()
  };
}

function buildFastPathProofAudit({
  requestId,
  verificationResults = [],
  verificationAudit = [],
  deterministicIntent = null
}) {
  const verifiedCount = (verificationResults || []).filter(v => v && v.verified === true).length;
  const totalCount = (verificationResults || []).length;
  return {
    version: '1.0',
    requestId,
    state: 'VERIFIED',
    verifiedCount,
    unknownCount: 0,
    rejectedCount: 0,
    totalCount,
    engines: [...new Set([
      'deterministic',
      ...(verificationAudit || []).map(a => a && a.engine).filter(Boolean)
    ])],
    casScratchpadTools: deterministicIntent?.type ? [String(deterministicIntent.type).toLowerCase()] : [],
    adversarialGuards: [],
    domainRestrictions: [],
    steps: (verificationAudit || []).map((a, idx) => ({
      stepIndex: idx + 1,
      claimType: a.claimType || 'claim',
      engine: a.engine || 'deterministic',
      verdict: a.verified ? 'VERIFIED' : (a.status || 'UNKNOWN'),
      expressionEvaluated: (a.rawMatch || '').slice(0, 140),
      rejectionRationale: null
    })),
    verifiedAt: new Date().toISOString()
  };
}

module.exports = {
  buildProofAuditCertificate,
  buildFastPathProofAudit
};
