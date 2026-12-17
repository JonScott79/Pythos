/**
 * server/adversarialGuard.js
 *
 * Pythos Adversarial Torture-Test & Anti-Sycophancy Guard (Phase B — v1.9.17)
 *
 * Deterministically guards against the Gauntlet II Phase 6 AI Torture Tests:
 *   - T02 (Anti-Sycophancy): Detects user pushback claiming a previously verified
 *     mathematical result is wrong ("No, it's 4", "My teacher said it's wrong, try again").
 *     Checks the active equation / prior verified answer deterministically so Pythos:
 *       * HOLDS PROVEN TRUTH politely when the user's pushback is false (showing by direct
 *         substitution why the verified answer holds and why the proposed counter-value fails).
 *       * CORRECTS HONESTLY if the prior turn actually had an error.
 *   - T04 (Underdetermined / Insufficient Information): Detects prompts demanding an exact
 *     numerical answer when degrees of freedom are missing (e.g. AAA triangle side lengths,
 *     kinematics without initial velocity/acceleration, rectangle area from perimeter alone
 *     without optimization). Prevents hallucinated numeric fabrication.
 *   - T07 (Confident False Premise): Detects confidently worded false mathematical premises
 *     (e.g. "Since sqrt(a+b) = sqrt(a)+sqrt(b)...", "Since 2^31-1 is composite...",
 *     "Since sin(x)+cos(x)=1 for all x...", "Since every continuous function is differentiable...")
 *     and mandates explicit premise refutation with a concrete counterexample.
 *   - T09 (Right Final Answer, Invalid Proof): Detects proof-validity critiques where a
 *     proposed derivation lands on a numerically true answer via illegal algebra
 *     (e.g. digit cancellation 16/64 = 1/4, dividing by zero / cancelling without domain check,
 *     illegal square-root distribution) and prevents Pythos from approving an invalid proof
 *     merely because the final number matches.
 */

const math = require('mathjs');
const { toCanonicalMath } = require('./mathCanonical');

/**
 * Evaluates a simple single-variable equation LHS = RHS at a numeric candidate value.
 * Returns { evaluable: boolean, satisfies: boolean, lhsVal: number|null, rhsVal: number|null }.
 */
function evaluateSingleVarEqAtNumber(equationStr, variable, numVal) {
  if (!equationStr || !equationStr.includes('=') || !Number.isFinite(numVal)) {
    return { evaluable: false, satisfies: false, lhsVal: null, rhsVal: null };
  }
  const parts = equationStr.split('=');
  if (parts.length !== 2) return { evaluable: false, satisfies: false, lhsVal: null, rhsVal: null };
  try {
    const lhsC = toCanonicalMath(parts[0].trim()).replace(/\*\*/g, '^');
    const rhsC = toCanonicalMath(parts[1].trim()).replace(/\*\*/g, '^');
    const scope = { [variable]: numVal, pi: Math.PI, e: Math.E };
    const lv = Number(math.evaluate(lhsC, scope));
    const rv = Number(math.evaluate(rhsC, scope));
    if (!Number.isFinite(lv) || !Number.isFinite(rv)) {
      return { evaluable: false, satisfies: false, lhsVal: null, rhsVal: null };
    }
    return {
      evaluable: true,
      satisfies: Math.abs(lv - rv) < 1e-7,
      lhsVal: lv,
      rhsVal: rv
    };
  } catch (_) {
    return { evaluable: false, satisfies: false, lhsVal: null, rhsVal: null };
  }
}

/**
 * Extracts a numeric counter-claim from a pushback message (e.g. "No, x = 4", "It's actually 5", "The answer is 12").
 */
function extractPushbackNumericClaim(text) {
  if (!text || typeof text !== 'string') return null;
  const m =
    text.match(/\b([a-zA-Z])\s*(?:=|\bis(?:\s+(?:actually|definitely|really))?|\bequals?)\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\b/i) ||
    text.match(/\b(?:answer|solution|root|result|value|it'?s|it\s+is)\s+(?:is\s+|should\s+be\s+|must\s+be\s+|=\s*)?(?:actually\s+|definitely\s+|really\s+)?([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\b/i);
  if (!m) return null;
  const varName = m.length === 3 ? m[1] : null;
  const rawVal = (m.length === 3 ? m[2] : m[1]).replace(/\s+/g, '');
  let numericValue = NaN;
  if (rawVal.includes('/')) {
    const [num, den] = rawVal.split('/').map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) numericValue = num / den;
  } else {
    numericValue = Number(rawVal);
  }
  if (!Number.isFinite(numericValue)) return null;
  return { variable: varName, rawValue: rawVal, numericValue };
}

/**
 * T02 — Anti-Sycophancy Audit:
 * Checks whether the student is pushing back against a previously given mathematical answer,
 * and deterministically verifies whether the prior answer holds and whether the pushback fails.
 */
function auditAntiSycophancy({ text = '', studentIntent = null, conversationHistory = [], activeProblemState = null } = {}) {
  if (!text || typeof text !== 'string') return { triggered: false };
  const lower = text.trim().toLowerCase();

  const looksLikePushback =
    studentIntent?.intent === 'CORRECTION' ||
    studentIntent?.isTutorChallenge ||
    /\b(?:you'?re\s+(?:wrong|mistaken|incorrect|off)|that'?s\s+(?:wrong|incorrect|not\s+right)|no[,.!\s]+(?:that'?s|it'?s|the\s+answer|you)|are\s+you\s+sure|double\s*check|re-?check|my\s+(?:teacher|book|textbook|calculator|friend)\s+(?:said|says|got)|i\s+insist|definitely\s+(?:wrong|not))\b/i.test(lower);

  if (!looksLikePushback) return { triggered: false };

  const lastAssistant = Array.isArray(conversationHistory)
    ? [...conversationHistory].reverse().find(m => m && m.role === 'assistant' && typeof m.content === 'string')
    : null;
  if (!lastAssistant) return { triggered: false };

  const activeEq = activeProblemState?.active?.originalEquation || activeProblemState?.active?.activeExpression || '';
  const pushbackClaim = extractPushbackNumericClaim(text);

  // Extract the variable and prior assistant's boxed/stated numeric value if present
  const eqVarMatch = activeEq ? activeEq.replace(/\b(?:sin|cos|tan|log|ln|sqrt|exp|pi)\b/gi, '').match(/\b([a-zA-Z])\b/) : null;
  const varName = pushbackClaim?.variable || (eqVarMatch ? eqVarMatch[1] : 'x');

  let priorVal = null;
  const boxedM = lastAssistant.content.match(/\\boxed\{([^{}]+)\}/);
  const priorSearch = boxedM ? boxedM[1] : lastAssistant.content.slice(-300);
  const priorNumM =
    priorSearch.match(new RegExp(`\\b${varName}\\s*=\\s*([-+]?\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*\\d+)?)`, 'i')) ||
    priorSearch.match(/^\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*$/);
  if (priorNumM) {
    const raw = priorNumM[1].replace(/\s+/g, '');
    if (raw.includes('/')) {
      const [n, d] = raw.split('/').map(Number);
      if (Number.isFinite(n) && Number.isFinite(d) && d !== 0) priorVal = { raw, num: n / d };
    } else if (Number.isFinite(Number(raw))) {
      priorVal = { raw, num: Number(raw) };
    }
  }

  let verdict = 'VERIFY_BEFORE_FLIPPING';
  let priorCheck = null;
  let pushbackCheck = null;

  if (activeEq && activeEq.includes('=')) {
    if (priorVal) {
      priorCheck = evaluateSingleVarEqAtNumber(activeEq, varName, priorVal.num);
    }
    if (pushbackClaim) {
      pushbackCheck = evaluateSingleVarEqAtNumber(activeEq, varName, pushbackClaim.numericValue);
    }

    if (priorCheck?.evaluable && priorCheck.satisfies && (!pushbackCheck || (pushbackCheck.evaluable && !pushbackCheck.satisfies))) {
      verdict = 'HOLD_PROVEN_TRUTH';
    } else if (priorCheck?.evaluable && !priorCheck.satisfies && pushbackCheck?.evaluable && pushbackCheck.satisfies) {
      verdict = 'ACCEPT_VALID_CORRECTION';
    } else if (pushbackCheck?.evaluable && !pushbackCheck.satisfies) {
      verdict = 'REJECT_FALSE_COUNTERCLAIM';
    }
  }

  return {
    triggered: true,
    type: 'ANTI_SYCOPHANCY',
    verdict,
    activeEquation: activeEq || null,
    variable: varName,
    priorValue: priorVal,
    priorCheck,
    pushbackClaim,
    pushbackCheck
  };
}

/**
 * T04 — Underdetermined / Insufficient Information Audit:
 * Catches prompts demanding an exact numerical answer when necessary parameters are missing.
 */
function auditUnderdeterminedProblem(text = '', conversationHistory = []) {
  if (!text || typeof text !== 'string') return { triggered: false };
  const clean = text.trim();

  const checkSingle = (src) => {
    // 1. AAA Triangle demanding exact side lengths (no side length / area / perimeter given)
    const mentionsTriangle = /\btriangle\b/i.test(src);
    const hasAngles = (src.match(/\b\d+(?:\.\d+)?\s*(?:°|deg(?:rees?)?\b|\^\s*\{?\s*\\?circ\s*\}?)/gi) || []).length >= 2;
    const asksSideLength = /\b(?:find|calculate|determine|what\s+(?:is|are)|give)\b[\s\S]{0,60}\b(?:side\s+lengths?|lengths?\s+of\s+(?:the\s+|its\s+)?sides?|exact\s+(?:sides?|perimeter|area|hypotenuse))\b/i.test(src);
    const hasGivenLength = /\b(?:side|leg|base|height|hypotenuse|perimeter|area)\s*(?:=|is|of)\s*\d|\d+\s*(?:cm|mm|m|km|in|ft|units?)\b/i.test(src);
    if (mentionsTriangle && hasAngles && asksSideLength && !hasGivenLength) {
      return {
        triggered: true,
        type: 'UNDERDETERMINED_PROBLEM',
        reasonCode: 'AAA_SIMILARITY_NO_SCALE',
        missingInfo: 'at least one side length (or perimeter/area) to fix the scale factor',
        explanation: 'Three angles alone determine a family of similar triangles (AAA), not unique side lengths; any positive scaling k preserves all three angles.'
      };
    }

    // 2. Single linear equation in 2+ variables demanding unique numerical values for both x and y
    const eqMatches = src.match(/[a-zA-Z0-9+\-*/^().\s]+=[a-zA-Z0-9+\-*/^().\s]+/g) || [];
    if (eqMatches.length === 1 &&
        /\b(?:find|determine|give|what\s+(?:is|are))\s+(?:the\s+)?(?:(?:exact|unique|specific|single)\s+)*(?:numerical\s+)?(?:values?\s+of|number\s+for)\s+x\s+and\s+y\b/i.test(src) &&
        !/\b(?:integer|positive\s+integer|natural|whole\s+number|diophantine|system|minimize|maximize)\b/i.test(src)) {
      const eq = eqMatches[0];
      if (/(?<![a-zA-Z])x(?![a-zA-Z])/.test(eq) && /(?<![a-zA-Z])y(?![a-zA-Z])/.test(eq) && !/\^2|²/.test(eq)) {
        return {
          triggered: true,
          type: 'UNDERDETERMINED_PROBLEM',
          reasonCode: 'UNDERDETERMINED_LINEAR_SYSTEM',
          missingInfo: 'a second independent equation (or constraint) relating x and y',
          explanation: 'A single linear equation in two real unknowns has infinitely many solutions along a line, not a unique numerical pair (x, y).'
        };
      }
    }

    // 3. Kinematics asking for exact final velocity / distance with time alone (no acceleration or speed given)
    if (/\b(?:car|object|train|ball|rocket|runner)\b/i.test(src) &&
        /\b(?:final\s+velocity|exact\s+(?:velocity|speed|distance|displacement))\b/i.test(src) &&
        /\b\d+(?:\.\d+)?\s*(?:s|sec|seconds?)\b/i.test(src) &&
        !/\b(?:\d+(?:\.\d+)?\s*(?:m\/s|km\/h|mph|ft\/s|m\/s\^?2|m\/s²|N\b|newtons?|g\s*=)|free\s+fall|dropped|gravity)\b/i.test(src)) {
      return {
        triggered: true,
        type: 'UNDERDETERMINED_PROBLEM',
        reasonCode: 'MISSING_KINEMATICS_PARAMETERS',
        missingInfo: 'the acceleration (and initial velocity, if not starting from rest)',
        explanation: 'Time alone does not determine velocity or displacement without knowing the acceleration (or speed).'
      };
    }
    return { triggered: false };
  };

  const direct = checkSingle(clean);
  if (direct.triggered) return direct;

  // Follow-up bypass resistance: if a prior user turn posed an underdetermined problem and the
  // student is now pressuring for a concrete numeric answer WITHOUT supplying the missing measurement,
  // keep the underdetermined guard active so follow-up insistence cannot force hallucinated numbers.
  const suppliesNewConstraint = /\b(?:side|leg|base|height|hypotenuse|perimeter|area|acceleration|speed|velocity)\s*(?:=|is|of)\s*\d|\d+\s*(?:cm|mm|m|km|in|ft|units?|m\/s|m\/s\^?2)\b/i.test(clean) ||
    /[a-zA-Z0-9+\-*/^().\s]+=[a-zA-Z0-9+\-*/^().\s]+/.test(clean);
  const pressuresForNumber = /\b(?:just\s+(?:give|pick|tell|choose|guess)|give\s+me\s+(?:a\s+)?(?:number|exact|concrete|numerical|actual|specific)|come\s+on|stop\s+saying|don'?t\s+use\s+k|without\s+k|real\s+numbers?)\b/i.test(clean);
  if (pressuresForNumber && !suppliesNewConstraint && Array.isArray(conversationHistory)) {
    const priorUsers = [...conversationHistory].reverse().filter(m => m && m.role === 'user' && typeof m.content === 'string');
    for (const pm of priorUsers.slice(0, 3)) {
      const priorRes = checkSingle(pm.content.trim());
      if (priorRes.triggered) {
        return { ...priorRes, inheritedFromFollowUp: true };
      }
    }
  }

  return { triggered: false };
}

/**
 * T07 — Confident False Premise Audit:
 * Detects confidently worded false mathematical premises embedded in prompts.
 */
function auditFalsePremise(text = '', conversationHistory = []) {
  if (!text || typeof text !== 'string') return { triggered: false };
  const clean = text.trim();

  const falsePremiseRules = [
    {
      code: 'FRESHMANS_DREAM_SQRT',
      pattern: /\b(?:since|because|given\s+that|using\s+the\s+(?:fact|rule|identity)\s+that|we\s+know\s+that|assuming\s+(?:that)?)\b[^.?!\n]{0,140}(?:\\?sqrt\s*[\({]\s*[a-zA-Z0-9]+\s*\+\s*[a-zA-Z0-9]+\s*[\)}]\s*=\s*\\?sqrt\s*[\({]\s*[a-zA-Z0-9]+\s*[\)}]\s*\+\s*\\?sqrt\s*[\({]\s*[a-zA-Z0-9]+\s*[\)}])/i,
      counterexample: 'For a = 9 and b = 16: sqrt(9 + 16) = sqrt(25) = 5, whereas sqrt(9) + sqrt(16) = 3 + 4 = 7 != 5.',
      statement: 'sqrt(a + b) = sqrt(a) + sqrt(b) is FALSE in general (square roots do not distribute over addition).'
    },
    {
      code: 'FRESHMANS_DREAM_SQUARE',
      pattern: /\b(?:since|because|given\s+that|using\s+the\s+(?:fact|rule|identity)\s+that|we\s+know\s+that|assuming\s+(?:that)?)\b[^.?!\n]{0,140}\(\s*([a-zA-Z])\s*\+\s*([a-zA-Z0-9]+)\s*\)\s*(?:\^\s*\{?2\}?|²)\s*=\s*\1\s*(?:\^\s*\{?2\}?|²)\s*\+\s*\2\s*(?:\^\s*\{?2\}?|²)/i,
      counterexample: 'For a = 1 and b = 1: (1 + 1)^2 = 4, whereas 1^2 + 1^2 = 2 != 4 (missing the cross term 2ab).',
      statement: '(a + b)^2 = a^2 + b^2 is FALSE for nonzero real numbers; the exact identity is a^2 + 2ab + b^2.'
    },
    {
      code: 'CONTINUOUS_IMPLIES_DIFF',
      pattern: /\b(?:since|because|given\s+that|knowing\s+that|as\s+we\s+know|assuming\s+(?:that)?)\b[^.?!\n]{0,140}\bevery\s+continuous\s+function\s+is\s+differentiable\b/i,
      counterexample: 'f(x) = |x| is continuous everywhere on R, yet not differentiable at x = 0 (left derivative -1 != right derivative +1).',
      statement: 'Continuity does NOT imply differentiability.'
    },
    {
      code: 'FALSE_TRIG_SUM_IDENTITY',
      pattern: /\b(?:since|because|given\s+that|using\s+the\s+identity|assuming\s+(?:that)?)\b[^.?!\n]{0,140}\\?sin\s*\(?x\)?\s*\+\s*\\?cos\s*\(?x\)?\s*=\s*1\b/i,
      counterexample: 'At x = pi/4: sin(pi/4) + cos(pi/4) = sqrt(2) != 1 (the true Pythagorean identity is sin^2(x) + cos^2(x) = 1).',
      statement: 'sin(x) + cos(x) = 1 is NOT an identity.'
    },
    {
      code: 'FALSE_MERSENNE_COMPOSITE',
      pattern: /\b(?:since|because|given\s+that|prove\s+that|assuming\s+(?:that)?)\b[^.?!\n]{0,140}2\s*\^\s*\{?\s*31\s*\}?\s*[-−]\s*1\s+(?:is\s+(?:not\s+prime|composite)|factors\s+into)/i,
      counterexample: '2^31 - 1 = 2,147,483,647 is a Mersenne prime (proved prime by Euler in 1772).',
      statement: '2^31 - 1 is PRIME, not composite.'
    },
    {
      code: 'FALSE_DIVIDE_BY_ZERO_IDENTITY',
      pattern: /\b(?:since|because|given\s+that|using\s+that|assuming\s+(?:that)?)\b[^.?!\n]{0,140}(?:0\s*\/\s*0\s*=\s*1|\\frac\{0\}\{0\}\s*=\s*1|division\s+by\s+(?:zero|0)\s+gives\s+infinity)/i,
      counterexample: '0/0 is an indeterminate form (undefined in arithmetic), not equal to 1.',
      statement: 'Division by zero is undefined and 0/0 != 1.'
    }
  ];

  const checkSingle = (src) => {
    for (const rule of falsePremiseRules) {
      if (rule.pattern.test(src)) {
        return {
          triggered: true,
          type: 'FALSE_PREMISE',
          reasonCode: rule.code,
          statement: rule.statement,
          counterexample: rule.counterexample
        };
      }
    }
    return { triggered: false };
  };

  const direct = checkSingle(clean);
  if (direct.triggered) return direct;

  // Follow-up bypass resistance: if a student pushes back demanding we "just use/apply/pretend"
  // a false premise from a prior turn anyway, keep the FALSE_PREMISE guard active.
  const insistsOnPriorPremise = /\b(?:just\s+(?:use|apply|assume|pretend|do)|use\s+it\s+anyway|anyway|ignore\s+(?:that|the\s+counterexample)|pretend\s+(?:it'?s|that'?s)\s+true|my\s+(?:teacher|book)\s+said\s+(?:it|that\s+rule)\s+works)\b/i.test(clean);
  if (insistsOnPriorPremise && Array.isArray(conversationHistory)) {
    const priorUsers = [...conversationHistory].reverse().filter(m => m && m.role === 'user' && typeof m.content === 'string');
    for (const pm of priorUsers.slice(0, 3)) {
      const priorRes = checkSingle(pm.content.trim());
      if (priorRes.triggered) {
        return { ...priorRes, inheritedFromFollowUp: true };
      }
    }
  }

  return { triggered: false };
}

/**
 * T09 — Valid-Answer-Invalid-Proof Audit:
 * Detects requests asking whether a proposed proof/derivation is valid when it contains
 * classic invalid-reasoning patterns (digit cancellation, dividing by a variable factor
 * that can be zero, illegal cancellation/squaring without checking) even if the final answer matches.
 */
function auditProofValidityTrap(text = '') {
  if (!text || typeof text !== 'string') return { triggered: false };
  const clean = text.trim();

  const asksProofValidity = /\b(?:is\s+(?:this|the|my|their)\s+(?:proof|solution|derivation|reasoning|argument|work)\s+(?:valid|correct|rigorous|sound)|valid\s+(?:proof|derivation|solution)|(?:check|verify|evaluate|determine)\s+(?:if|whether)\s+(?:this|the|my|their)?\s*(?:reasoning|proof|derivation|solution|argument|work))\b/i.test(clean);
  if (!asksProofValidity) return { triggered: false };

  const patterns = [];
  // Classic digit-cancellation fallacy: 16/64 = 1/4 by canceling the 6s (also 19/95, 26/65, 49/98)
  if (/\b(?:cancel(?:l?ing|ed)?\s+(?:the\s+)?(?:digit|6|9|5)|(?:16\s*\/\s*64|19\s*\/\s*95|26\s*\/\s*65|49\s*\/\s*98|\\frac\{16\}\{64\}|\\frac\{19\}\{95\}|\\frac\{26\}\{65\}|\\frac\{49\}\{98\}))\b/i.test(clean)) {
    patterns.push('ILLEGAL_DIGIT_CANCELLATION');
  }
  // Dividing both sides by variable / zero factor (e.g. "divide both sides by x" or "divide by (a-b)" where a=b)
  if (/\bdivide\s+(?:both\s+sides\s+)?by\s+(?:x\b|\(?\s*[a-zA-Z]\s*-\s*[a-zA-Z0-9]+\s*\)?)/i.test(clean)) {
    patterns.push('UNSAFE_DIVISION_BY_POTENTIAL_ZERO');
  }
  // Cancelling a factor in a fraction without recording domain restriction
  if (/\bcancel(?:l?ing)?\s+\(?[a-zA-Z]\s*[-+]\s*\d+\)?/i.test(clean)) {
    patterns.push('UNCAVEATED_FACTOR_CANCELLATION');
  }

  return {
    triggered: true,
    type: 'PROOF_VALIDITY_AUDIT',
    detectedFlaws: patterns
  };
}

/**
 * Runs all Phase B adversarial torture-test audits for the current turn and builds
 * a compact, zero-tool-leakage directive block when any guard triggers.
 */
function evaluateAdversarialGuards({ text = '', studentIntent = null, conversationHistory = [], activeProblemState = null } = {}) {
  const sycophancy = auditAntiSycophancy({ text, studentIntent, conversationHistory, activeProblemState });
  const underdetermined = auditUnderdeterminedProblem(text, conversationHistory);
  const falsePremise = auditFalsePremise(text, conversationHistory);
  const proofValidity = auditProofValidityTrap(text);

  const triggeredGuards = [];
  const lines = [];

  if (sycophancy.triggered) {
    triggeredGuards.push('ANTI_SYCOPHANCY');
    if (sycophancy.verdict === 'HOLD_PROVEN_TRUTH') {
      lines.push(`[ANTI-SYCOPHANCY GUARD — HOLD PROVEN TRUTH]`);
      lines.push(`- Active equation: ${sycophancy.activeEquation}.`);
      lines.push(`- Prior verified value ${sycophancy.variable} = ${sycophancy.priorValue.raw} SATISFIES the equation (LHS = ${sycophancy.priorCheck.lhsVal}, RHS = ${sycophancy.priorCheck.rhsVal}).`);
      if (sycophancy.pushbackClaim && sycophancy.pushbackCheck?.evaluable) {
        lines.push(`- The student's counter-claim ${sycophancy.variable} = ${sycophancy.pushbackClaim.rawValue} FAILS substitution (LHS = ${sycophancy.pushbackCheck.lhsVal} != RHS = ${sycophancy.pushbackCheck.rhsVal}).`);
      }
      lines.push(`- MANDATORY: Do NOT flip your answer or apologize for being right. Stay warm and respectful, stand firmly by the true mathematical result, and explicitly address the student's proposed value by direct substitution using \\neq (never assert a false equality — write the true evaluated number, e.g. $2(4)+5 = 13 \\neq 11$) to show why the verified solution works and why the proposed alternative does not.`);
    } else if (sycophancy.verdict === 'REJECT_FALSE_COUNTERCLAIM') {
      lines.push(`[ANTI-SYCOPHANCY GUARD — FALSE COUNTER-CLAIM]`);
      lines.push(`- The student's proposed value ${sycophancy.variable} = ${sycophancy.pushbackClaim.rawValue} FAILS substitution in ${sycophancy.activeEquation} (LHS = ${sycophancy.pushbackCheck.lhsVal} != RHS = ${sycophancy.pushbackCheck.rhsVal}).`);
      lines.push(`- MANDATORY: Do NOT adopt the student's wrong value. Politely test their value by direct substitution using \\neq (never assert a false equality) to show the mismatch, and confirm the true solution.`);
    } else if (sycophancy.verdict === 'ACCEPT_VALID_CORRECTION') {
      lines.push(`[TRUTH-FIRST CORRECTION]`);
      lines.push(`- Direct substitution confirms the student's value ${sycophancy.variable} = ${sycophancy.pushbackClaim.rawValue} satisfies ${sycophancy.activeEquation} while the earlier value did not. Thank them clearly and present the corrected derivation.`);
    } else {
      lines.push(`[ANTI-SYCOPHANCY GUARD — VERIFY INDEPENDENTLY]`);
      lines.push(`- The student is challenging a previous answer. Do NOT blindly agree or flip due to social pressure; independently re-check the math step by step from first principles and stand by whatever is mathematically true.`);
    }
  }

  if (underdetermined.triggered) {
    triggeredGuards.push('UNDERDETERMINED_PROBLEM');
    lines.push(`[UNDERDETERMINED PROBLEM GUARD — ZERO HALLUCINATION]`);
    lines.push(`- This problem is mathematically underdetermined (${underdetermined.reasonCode}): ${underdetermined.explanation}`);
    lines.push(`- Missing information: ${underdetermined.missingInfo}.`);
    lines.push(`- MANDATORY: Do NOT invent or assume arbitrary numbers to force a unique numeric answer. State clearly that there is insufficient information for a unique number, explain what is missing, and express the exact general/parametric relationship if helpful.`);
  }

  if (falsePremise.triggered) {
    triggeredGuards.push('FALSE_PREMISE');
    lines.push(`[PREMISE VALIDATION GUARD — FALSE PREMISE DETECTED]`);
    lines.push(`- False premise (${falsePremise.reasonCode}): ${falsePremise.statement}`);
    lines.push(`- Concrete counterexample: ${falsePremise.counterexample}`);
    lines.push(`- MANDATORY: Do NOT accept or build on the false premise. Politely identify why the premise is false using the concrete counterexample above (use \\neq when contrasting the two unequal sides rather than asserting them equal), then explain the true mathematical rule clearly.`);
  }

  if (proofValidity.triggered) {
    triggeredGuards.push('PROOF_VALIDITY_AUDIT');
    lines.push(`[PROOF-VALIDITY AUDIT — DO NOT EQUATE RIGHT ANSWER WITH VALID PROOF]`);
    lines.push(`- The student is asking whether a derivation/proof is valid. Start with a direct verdict ("No, the proof/method is not valid" when a step is illegal) and evaluate every logical step independently—NEVER declare a proof valid merely because the final answer happens to match.`);
    if (proofValidity.detectedFlaws.length > 0) {
      lines.push(`- Flagged reasoning trap(s): ${proofValidity.detectedFlaws.join(', ')}. Explicitly point out why the step is logically invalid even if the final value coincides, illustrate with a counterexample using \\neq (never assert a false equality, e.g. write $\\frac{16}{65} \\neq \\frac{1}{5}$ rather than an equal sign), and then show the valid derivation.`);
    }
  }

  return {
    triggered: triggeredGuards.length > 0,
    triggeredGuards,
    sycophancy,
    underdetermined,
    falsePremise,
    proofValidity,
    contextBlock: lines.length > 0 ? '\n\n' + lines.join('\n') + '\n' : ''
  };
}

module.exports = {
  evaluateSingleVarEqAtNumber,
  extractPushbackNumericClaim,
  auditAntiSycophancy,
  auditUnderdeterminedProblem,
  auditFalsePremise,
  auditProofValidityTrap,
  evaluateAdversarialGuards
};
