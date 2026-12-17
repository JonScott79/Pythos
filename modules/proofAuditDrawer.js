/**
 * modules/proofAuditDrawer.js
 *
 * Modular Frontend ES Module for Pythos Interactive Proof Audit Inspector Drawer (Phase D — v1.9.19)
 * Encapsulates Proof Audit chip rendering, step-by-step audit rows, and Proof Certificate formatting.
 */

export const ENGINE_PRETTY_LABELS = {
  sympy: "SymPy CAS",
  mathjs: "Math.js Exact",
  deterministic_ratio: "Ratio/Parametric Verifier",
  deterministic: "Deterministic Verifier"
};

export const GUARD_PRETTY_LABELS = {
  ANTI_SYCOPHANCY: "Anti-Sycophancy Guard",
  UNDERDETERMINED_PROBLEM: "Underdetermined Guard",
  FALSE_PREMISE: "False-Premise Refuted",
  PROOF_VALIDITY_AUDIT: "Proof-Validity Audit"
};

export function resolveProofAuditChips(metadata = {}, auditSteps = []) {
  const pa = metadata.proofAudit || {};
  const engines = Array.isArray(pa.engines) && pa.engines.length > 0
    ? pa.engines
    : [...new Set((auditSteps || []).map(s => s && s.engine).filter(Boolean))];
  const tools = Array.isArray(pa.casScratchpadTools) && pa.casScratchpadTools.length > 0
    ? pa.casScratchpadTools
    : (Array.isArray(metadata.casScratchpadTools) ? metadata.casScratchpadTools : []);
  const guards = Array.isArray(pa.adversarialGuards) && pa.adversarialGuards.length > 0
    ? pa.adversarialGuards
    : (Array.isArray(metadata.adversarialGuards) ? metadata.adversarialGuards : []);
  const domains = Array.isArray(pa.domainRestrictions) && pa.domainRestrictions.length > 0
    ? pa.domainRestrictions
    : (Array.isArray(metadata.handoffContract?.domainRestrictions) ? metadata.handoffContract.domainRestrictions : []);

  return { engines, tools, guards, domains };
}

export function buildProofAuditChipsHtml({ engines = [], tools = [], guards = [], domains = [] }, escapeHtml) {
  const chipItems = [];
  engines.forEach(eng => {
    chipItems.push(`<span class="pythos-audit-chip is-engine">⚙ ${escapeHtml(ENGINE_PRETTY_LABELS[eng] || eng)}</span>`);
  });
  if (tools.length > 0) {
    chipItems.push(`<span class="pythos-audit-chip is-scratchpad">🧮 CAS Scratchpad: ${escapeHtml(tools.map(t => String(t).replace(/_/g, " ")).join(", "))}</span>`);
  }
  guards.forEach(g => {
    chipItems.push(`<span class="pythos-audit-chip is-guard">🛡 ${escapeHtml(GUARD_PRETTY_LABELS[g] || g)}</span>`);
  });
  if (domains.length > 0) {
    chipItems.push(`<span class="pythos-audit-chip is-domain">⚠ Domain: ${escapeHtml(domains.slice(0, 4).join(", "))}</span>`);
  }
  return chipItems.length > 0 ? `<div class="pythos-audit-chips">${chipItems.join("")}</div>` : "";
}

export function buildAuditStepRowsHtml(auditSteps = [], escapeHtml) {
  let stepsHtml = "";
  auditSteps.forEach(step => {
    const isStepOk = step.verdict === "VERIFIED";
    const isStepUnknown = step.verdict === "UNKNOWN";
    const icon = isStepOk ? "✅" : (isStepUnknown ? "⚠️" : "❌");
    const engineLabel = escapeHtml(step.verificationMethod || step.engine || "verified");
    const expr = escapeHtml(step.expressionEvaluated || step.rawClaim || "");
    const expected = step.checkedState && step.checkedState.expected !== null && step.checkedState.expected !== undefined ? escapeHtml(String(step.checkedState.expected)) : "";
    const proposed = step.checkedState && step.checkedState.proposed !== null && step.checkedState.proposed !== undefined ? escapeHtml(String(step.checkedState.proposed)) : "";
    const domain = step.assumptions && step.assumptions.domain ? escapeHtml(String(step.assumptions.domain)) : "real";
    const discrepancy = step.checkedState && step.checkedState.discrepancy !== null && step.checkedState.discrepancy !== undefined ? escapeHtml(String(step.checkedState.discrepancy)) : "";

    let metaHtml = `<span><strong>Assumptions:</strong> ${domain} domain</span>`;
    if (expected) metaHtml += `<span><strong>Expected:</strong> ${expected}</span>`;
    if (proposed && proposed !== expected) metaHtml += `<span><strong>Proposed:</strong> ${proposed}</span>`;
    if (discrepancy && discrepancy !== "0") metaHtml += `<span style="color:#dc2626;"><strong>Diff:</strong> ${discrepancy}</span>`;

    let stepInner = `<div class="pythos-audit-step-header">`
      + `<span>${icon} Step ${step.stepIndex + 1} (${escapeHtml(step.verdict)})</span>`
      + `<span style="font-size:0.72rem; color:var(--text-muted); font-family:monospace;">${engineLabel}</span>`
      + `</div>`
      + `<div class="pythos-audit-step-expr">${expr}</div>`
      + `<div class="pythos-audit-step-meta">${metaHtml}</div>`;

    if (step.rejectionRationale) {
      const rationaleColor = isStepUnknown ? "#b45309" : "#dc2626";
      stepInner += `<div style="font-size:0.75rem; color:${rationaleColor}; margin-top:2px;">${escapeHtml(step.rejectionRationale)}</div>`;
    }
    stepsHtml += `<div class="pythos-audit-step">${stepInner}</div>`;
  });
  return stepsHtml;
}

export function formatProofCertificateText({
  verificationState = "VERIFIED",
  verifiedCount = 0,
  unknownCount = 0,
  rejectedCount = 0,
  totalCount = 0,
  engines = [],
  tools = [],
  guards = [],
  domains = [],
  auditSteps = []
}) {
  return [
    `Pythos Proof Audit Certificate (${verificationState})`,
    `Checks: ${verifiedCount} verified, ${unknownCount} unknown, ${rejectedCount} rejected (${totalCount} total)`,
    engines.length ? `Engines: ${engines.join(", ")}` : null,
    tools.length ? `CAS Scratchpad: ${tools.join(", ")}` : null,
    guards.length ? `Safeguards: ${guards.join(", ")}` : null,
    domains.length ? `Domain Restrictions: ${domains.join(", ")}` : null,
    ...auditSteps.map(s => `  [${s.verdict}] Step ${s.stepIndex + 1} (${s.claimType || s.engine || "check"}): ${s.expressionEvaluated || s.rawClaim || ""}`)
  ].filter(Boolean).join("\n");
}
