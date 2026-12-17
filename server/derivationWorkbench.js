/**
 * server/derivationWorkbench.js
 *
 * Deterministic Line-by-Line "Check My Work" Derivation Workbench (Phase C — v1.9.18)
 *
 * Audits a student's multi-line derivation step-by-step against SymPy + Math.js:
 *  - Preserves original domain restrictions extracted BEFORE any simplification.
 *  - Flags each step as:
 *      * EQUIVALENT (green): Algebraically equivalent / verified solution.
 *      * DOMAIN_WARNING (amber): Algebraically matches on reduced domain, but cancelled a restricted factor without preserving the domain exclusion (e.g. x != 2).
 *      * WARNING (amber): Valid superset step (e.g. squaring introduced extraneous candidate) or incomplete root set.
 *      * INVALID (red): Non-equivalent step, sign/algebra blunder, or domain-violating root.
 *      * UNKNOWN (slate): Outside deterministic verification scope (never forced to EQUIVALENT).
 */

const { runDeterministicVerification } = require('./verificationBridge');
const { extractOriginalDomainProfile } = require('./mathIR');
const { toCanonicalMath } = require('./mathCanonical');

const MAX_STEPS = 25;
const MAX_LINE_LEN = 320;

function stripStepDecorations(rawLine) {
  let s = String(rawLine || '').trim();
  // Remove leading step markers: "1.", "Step 1:", "=>", "⇒", "\implies", "\therefore", bullets
  s = s
    .replace(/^(?:step\s*\d+\s*[:.)-]|\d+\s*[.):]|[-*•])\s*/i, '')
    .replace(/^(?:\\implies|\\Longrightarrow|\\Rightarrow|\\therefore|⇒|=>|->|∴)\s*/i, '')
    .replace(/^\\\(|\\\)$|^\\\[|\\\]$|^\$\$|\$\$$|^\$|\$$/g, '')
    .replace(/\\boxed\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '$1')
    .replace(/\\(?:left|right|bigl|bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\u2212/g, '-')
    .trim();

  // Extract inline domain restriction annotation on this step (e.g. ", x != 2" or "(x ≠ 2)")
  let statedCondition = '';
  const condM = s.match(/(?:[,;]\s*|\s*\(\s*|\s+\b(?:for|where|with|provided)\s+)([a-zA-Z]\s*(?:!=|\\neq|≠|>=|<=|>|<|\\ge|\\geq|\\le|\\leq|≥|≤)\s*[-+]?\d+(?:\.\d+)?(?:\s*(?:,|and)\s*[a-zA-Z]\s*(?:!=|\\neq|≠|>=|<=|>|<|\\ge|\\geq|\\le|\\leq|≥|≤)\s*[-+]?\d+(?:\.\d+)?)*)\s*\)?\s*\.?$/i);
  if (condM) {
    statedCondition = condM[1]
      .replace(/\\neq|≠/g, '!=')
      .replace(/\\geq|\\ge|≥/g, '>=')
      .replace(/\\leq|\\le|≤/g, '<=')
      .trim();
    s = s.slice(0, condM.index).trim();
  }

  return {
    mathText: s.replace(/[.,;]+$/, '').trim(),
    statedCondition
  };
}

function normalizeMathForCas(raw) {
  return toCanonicalMath(String(raw || '').trim())
    .replace(/\*\*/g, '^')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferPrimaryVariable(exprStr, fallback = 'x') {
  const cleaned = String(exprStr || '')
    .replace(/\\(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|ln|log|exp|sqrt|cbrt|abs|pi|frac|dfrac|tfrac|text|mathrm|left|right|neq|ge|geq|le|leq)\b/gi, ' ')
    .replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|ln|log|exp|sqrt|cbrt|abs|pi|mod|for|where|and|or)\b/gi, ' ');
  const m = cleaned.match(/\b([a-zA-Z])\b/);
  return m ? m[1] : fallback;
}

/**
 * Checks whether a step looks like a final variable assignment / root list:
 * e.g. "x = 3", "x = 3, -2", "x = 3 or x = -2", "x = 1/2"
 */
function parseFinalRootAssignment(mathText, variable) {
  const v = variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Split multiple roots: "x = 3 or x = -2" or "x = 3, x = -2" or "x = 3, -2"
  const multiRe = new RegExp(`^${v}\\s*=\\s*([^,;]+?)(?:\\s*(?:,|;|\\bor\\b|\\band\\b)\\s*(?:${v}\\s*=\\s*)?([^,;]+?))*$`, 'i');
  if (!multiRe.test(mathText)) return null;

  const rhsList = [];
  const pieces = mathText.split(/\s*(?:,|;|\bor\b|\band\b)\s*/i).map(p => p.trim()).filter(Boolean);
  for (const piece of pieces) {
    const cleanedPiece = piece.replace(new RegExp(`^${v}\\s*=\\s*`, 'i'), '').trim();
    // Final root assignment must NOT contain the variable itself on the RHS
    if (!cleanedPiece || new RegExp(`\\b${v}\\b`).test(cleanedPiece)) return null;
    // Must be a numeric / symbolic constant (e.g. 3, -2, 1/2, (5+sqrt(21))/2, pi/6)
    const normPiece = normalizeMathForCas(cleanedPiece);
    if (!normPiece || /[=]/.test(normPiece)) return null;
    rhsList.push(normPiece);
  }
  return rhsList.length > 0 ? rhsList : null;
}

function stepMentionsExclusion(condText, excludedNum) {
  if (!condText) return false;
  const nStr = String(excludedNum).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:!=|≠|\\\\neq)\\s*${nStr}(?![0-9.])`).test(condText);
}

function exprStillHasDenominator(exprStr, excludedNum) {
  if (!exprStr || !exprStr.includes('/')) return false;
  const n = Number(excludedNum);
  if (!Number.isFinite(n)) return true;
  // Heuristic: check if denominator factor vanishes near excludedNum
  const slashIdx = exprStr.indexOf('/');
  if (slashIdx === -1) return false;
  const absN = Math.abs(n);
  if (n === 0) return /\/\s*\(?[a-zA-Z]/.test(exprStr);
  const signOp = n > 0 ? '-' : '\\+';
  return new RegExp(`\\(?[a-zA-Z]\\s*${signOp}\\s*${absN}\\b`).test(exprStr.slice(slashIdx));
}

async function auditDerivationSteps({ problem = '', steps = [], variable = '' } = {}) {
  const cleanProblemRaw = String(problem || '').trim();
  if (!cleanProblemRaw || cleanProblemRaw.length > 600) {
    return {
      ok: false,
      error: 'Please enter an original equation or expression (up to 600 characters).'
    };
  }
  if (!Array.isArray(steps) || steps.length === 0) {
    return {
      ok: false,
      error: 'Please enter at least one derivation step to audit.'
    };
  }

  const trimmedSteps = steps
    .map(s => String(s || '').trim())
    .filter(Boolean)
    .slice(0, MAX_STEPS);

  if (trimmedSteps.length === 0) {
    return { ok: false, error: 'Please enter at least one non-empty step.' };
  }
  if (trimmedSteps.some(s => s.length > MAX_LINE_LEN)) {
    return { ok: false, error: `Each step must be ${MAX_LINE_LEN} characters or fewer.` };
  }

  const { mathText: problemMath, statedCondition: problemStatedCond } = stripStepDecorations(cleanProblemRaw);
  const varName = (typeof variable === 'string' && /^[a-zA-Z]$/.test(variable.trim()))
    ? variable.trim()
    : inferPrimaryVariable(problemMath, 'x');

  const isEquationProblem = problemMath.includes('=');
  const normalizedProblem = isEquationProblem
    ? problemMath.split('=').map(normalizeMathForCas).join(' = ')
    : normalizeMathForCas(problemMath);

  const origDomainProfile = extractOriginalDomainProfile(cleanProblemRaw);
  const origRestrictions = Array.isArray(origDomainProfile?.restrictions) ? origDomainProfile.restrictions : [];
  const excludedNums = Array.isArray(origDomainProfile?.excludedNumbers) ? origDomainProfile.excludedNumbers : [];

  let prevValidMath = normalizedProblem;
  let preservedConditions = problemStatedCond ? [problemStatedCond] : [];
  const auditedSteps = [];

  for (let i = 0; i < trimmedSteps.length; i++) {
    const rawStep = trimmedSteps[i];
    const { mathText, statedCondition } = stripStepDecorations(rawStep);
    if (statedCondition) preservedConditions.push(statedCondition);

    if (!mathText) {
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'UNKNOWN',
        badge: 'Unverifiable',
        reason: 'Could not extract a mathematical equation or expression from this line.',
        hint: 'Write this step as a clear algebraic expression or equation (for example, 2x = 6 or x = 3).',
        domainRestrictions: origRestrictions
      });
      continue;
    }

    // Check if the user simply restated the original problem on Step 1
    const normStep = mathText.includes('=')
      ? mathText.split('=').map(normalizeMathForCas).join(' = ')
      : normalizeMathForCas(mathText);

    if (i === 0 && normStep.replace(/\s+/g, '') === normalizedProblem.replace(/\s+/g, '')) {
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'EQUIVALENT',
        badge: 'Starting Problem',
        reason: 'Matches the original problem statement cleanly.',
        hint: null,
        domainRestrictions: origRestrictions
      });
      continue;
    }

    // CASE 1: Equation Problem
    if (isEquationProblem) {
      // 1a. Final root assignment (e.g. "x = 3" or "x = 3, -2")
      const proposedRoots = parseFinalRootAssignment(mathText, varName);
      if (proposedRoots) {
        // Check if any proposed root violates an original excluded domain value!
        const violatedNums = excludedNums.filter(ex =>
          proposedRoots.some(pr => {
            const numPr = Number(pr);
            return Number.isFinite(numPr) && Math.abs(numPr - Number(ex)) < 1e-7;
          })
        );
        if (violatedNums.length > 0) {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'INVALID',
            badge: 'Domain Violation',
            reason: `${varName} = ${violatedNums.join(', ')} makes the original expression undefined (${origRestrictions.join(', ') || `${varName} != ${violatedNums.join(', ')}`}).`,
            hint: `Always test candidate solutions back in the original equation before simplification — ${varName} = ${violatedNums[0]} is excluded from the domain.`,
            domainRestrictions: origRestrictions
          });
          continue;
        }

        const solRes = await runDeterministicVerification({
          domain: 'algebra',
          claim_type: 'equation_solution',
          raw_match: rawStep,
          data: {
            equation: normalizedProblem,
            variable: varName,
            proposed_solutions: proposedRoots,
            originalDomainRestrictions: origRestrictions,
            forceSympy: true,
            userPrompt: `Solve ${normalizedProblem}`
          }
        }, `Solve ${normalizedProblem}`);

        if (solRes?.verified === true) {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'EQUIVALENT',
            badge: 'Verified Solution',
            reason: solRes.details || `Confirmed ${rawStep} satisfies the original equation and domain.`,
            hint: null,
            domainRestrictions: origRestrictions
          });
        } else if (solRes?.status === 'INCOMPLETE_ROOT_SET') {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'WARNING',
            badge: 'Incomplete Solution',
            reason: solRes.details || 'This solution works, but the original equation has at least one additional valid solution.',
            hint: 'Check whether a quadratic, absolute-value, or trigonometric branch produced another valid root.',
            domainRestrictions: origRestrictions
          });
        } else if (solRes?.status === 'UNKNOWN') {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'UNKNOWN',
            badge: 'Could Not Confirm',
            reason: solRes.reason || 'Could not independently confirm this candidate solution.',
            hint: 'Try writing the candidate root as an exact fraction or radical (for example, (5 + sqrt(21))/2).',
            domainRestrictions: origRestrictions
          });
        } else {
          const rawReason = solRes?.details || '';
          const friendlyReason = /Prompt-to-claim fidelity mismatch/i.test(rawReason) || !rawReason
            ? `${rawStep} does not satisfy the original equation (${cleanProblemRaw}).`
            : rawReason;
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'INVALID',
            badge: 'Incorrect Solution',
            reason: friendlyReason,
            hint: `Substitute ${rawStep} directly into ${cleanProblemRaw} to check both sides (or look for an extraneous root introduced by squaring).`,
            domainRestrictions: origRestrictions
          });
        }
        continue;
      }

      // 1b. Intermediate equation transformation (LHS = RHS)
      if (!mathText.includes('=')) {
        auditedSteps.push({
          index: i + 1,
          raw: rawStep,
          status: 'UNKNOWN',
          badge: 'Not an Equation',
          reason: 'This line has no "=" sign, so it could not be compared to the previous equation.',
          hint: 'Keep both sides of the equation on each line (for example, 2x = 12).',
          domainRestrictions: origRestrictions
        });
        continue;
      }

      const eqvRes = await runDeterministicVerification({
        domain: 'algebra',
        claim_type: 'equation_equivalence',
        raw_match: `${prevValidMath} => ${normStep}`,
        data: {
          eq1: prevValidMath,
          eq2: normStep,
          variable: varName,
          originalDomainRestrictions: origRestrictions,
          forceSympy: true,
          userPrompt: `Solve ${normalizedProblem}`
        }
      }, `Solve ${normalizedProblem}`);

      // Check whether a restricted denominator factor was cancelled without recording the domain restriction
      const allStatedCond = preservedConditions.join(' and ');
      const droppedExclusions = excludedNums.filter(ex =>
        exprStillHasDenominator(prevValidMath, ex) &&
        !exprStillHasDenominator(normStep, ex) &&
        !stepMentionsExclusion(allStatedCond, ex)
      );

      if (eqvRes?.verified === true) {
        prevValidMath = normStep;
        if (droppedExclusions.length > 0) {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'DOMAIN_WARNING',
            badge: `Domain Alert (${varName} ≠ ${droppedExclusions.join(', ')})`,
            reason: `Algebraically valid on the reduced domain, but cancelling the denominator hides ${droppedExclusions.map(n => `${varName} != ${n}`).join(', ')}.`,
            hint: `Record ${droppedExclusions.map(n => `${varName} ≠ ${n}`).join(', ')} before cancelling so you don't accidentally accept an excluded root at the end.`,
            domainRestrictions: origRestrictions
          });
        } else {
          auditedSteps.push({
            index: i + 1,
            raw: rawStep,
            status: 'EQUIVALENT',
            badge: 'Equivalent',
            reason: eqvRes.details || 'Exact solution-set equivalence confirmed by SymPy CAS.',
            hint: null,
            domainRestrictions: origRestrictions
          });
        }
      } else if (eqvRes?.status === 'EXTRANEOUS_ROOTS_INTRODUCED' || eqvRes?.status === 'SUPERSET_EQUATION') {
        prevValidMath = normStep;
        auditedSteps.push({
          index: i + 1,
          raw: rawStep,
          status: 'WARNING',
          badge: 'Check for Extraneous Roots',
          reason: eqvRes.details || 'This transformation preserves all valid roots but introduces extraneous candidate(s).',
          hint: 'Non-reversible moves (like squaring both sides or multiplying by a variable) require plugging final roots back into the original equation.',
          domainRestrictions: origRestrictions
        });
      } else if (eqvRes?.status === 'UNKNOWN') {
        auditedSteps.push({
          index: i + 1,
          raw: rawStep,
          status: 'UNKNOWN',
          badge: 'Unverifiable',
          reason: eqvRes.reason || 'Symbolic checker could not decide equivalence for this step.',
          hint: 'Break this transformation into smaller single-operation steps.',
          domainRestrictions: origRestrictions
        });
      } else {
        auditedSteps.push({
          index: i + 1,
          raw: rawStep,
          status: 'INVALID',
          badge: 'Algebra Error',
          reason: eqvRes?.details || 'This equation is not equivalent to the previous valid step.',
          hint: 'Double-check signs, distribution, and operations applied to both sides of the equation.',
          domainRestrictions: origRestrictions
        });
      }
      continue;
    }

    // CASE 2: Expression Simplification / Factoring / Identity Problem (no '=' in original problem)
    const targetExpr = normStep.includes('=')
      ? normStep.slice(normStep.lastIndexOf('=') + 1).trim()
      : normStep;

    const symRes = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      raw_match: `${prevValidMath} = ${targetExpr}`,
      data: {
        expr1: prevValidMath,
        expr2: targetExpr,
        variable: varName,
        ...(preservedConditions.length > 0 ? { condition: preservedConditions.join(' and ') } : {}),
        originalDomainRestrictions: origRestrictions,
        forceSympy: true,
        userPrompt: `Simplify ${normalizedProblem}`
      }
    }, `Simplify ${normalizedProblem}`);

    if (symRes?.verified === true) {
      prevValidMath = targetExpr;
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'EQUIVALENT',
        badge: 'Equivalent',
        reason: symRes.details || 'Exact symbolic equivalence confirmed by SymPy CAS.',
        hint: null,
        domainRestrictions: origRestrictions
      });
    } else if (symRes?.error_type === 'DOMAIN_RESTRICTION_MISMATCH' || symRes?.status === 'DOMAIN_RESTRICTION_MISMATCH') {
      prevValidMath = targetExpr;
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'DOMAIN_WARNING',
        badge: 'Domain Restriction Dropped',
        reason: symRes.details || 'Expressions match algebraically only when excluded denominator values are stated.',
        hint: `Keep the domain exclusion explicit (e.g. ${origRestrictions.join(', ') || `${varName} ≠ excluded value`}).`,
        domainRestrictions: origRestrictions
      });
    } else if (symRes?.status === 'UNKNOWN') {
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'UNKNOWN',
        badge: 'Unverifiable',
        reason: symRes.reason || 'Could not confirm symbolic equivalence for this step.',
        hint: 'Check syntax and try writing out the intermediate algebraic step explicitly.',
        domainRestrictions: origRestrictions
      });
    } else {
      auditedSteps.push({
        index: i + 1,
        raw: rawStep,
        status: 'INVALID',
        badge: 'Not Equivalent',
        reason: symRes?.details || 'This expression is not algebraically equivalent to the previous valid step.',
        hint: 'Test a quick sample number (like x = 5) in both the previous line and this line to spot where the values diverge.',
        domainRestrictions: origRestrictions
      });
    }
  }

  const equivalentCount = auditedSteps.filter(s => s.status === 'EQUIVALENT').length;
  const warningCount = auditedSteps.filter(s => s.status === 'WARNING' || s.status === 'DOMAIN_WARNING').length;
  const invalidCount = auditedSteps.filter(s => s.status === 'INVALID').length;
  const unknownCount = auditedSteps.filter(s => s.status === 'UNKNOWN').length;
  const overallStatus = invalidCount > 0
    ? 'HAS_ERRORS'
    : (warningCount > 0 ? 'HAS_WARNINGS' : (unknownCount > 0 ? 'PARTIAL' : 'ALL_VALID'));

  return {
    ok: true,
    problem: cleanProblemRaw,
    variable: varName,
    originalDomainRestrictions: origRestrictions,
    summary: {
      total: auditedSteps.length,
      equivalentCount,
      warningCount,
      invalidCount,
      unknownCount,
      overallStatus
    },
    steps: auditedSteps
  };
}

module.exports = {
  auditDerivationSteps,
  stripStepDecorations,
  parseFinalRootAssignment
};
