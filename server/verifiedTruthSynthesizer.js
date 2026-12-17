/**
 * server/verifiedTruthSynthesizer.js
 *
 * Truth-First Answer Synthesis Engine ("Prove Wrong -> Produce Right") for Pythos.
 *
 * Core Architectural Principle:
 * Never withhold a verified mathematical answer merely because the LLM's draft
 * explanation slipped or failed verification. Whenever ANY deterministic oracle
 * (ProblemModel, specialistAssist CAS, preflightToolResult, preflightFacts, or the
 * verification engine's own disproof payload: actual_derivative, actual_integral,
 * actual_limit, true_solutions, exact_value, expected_value, true_posterior, exact_time)
 * has PROVEN the exact mathematical answer:
 *   1. Feed that exact proven truth into the Truth-Guided Revision Pass so the LLM
 *      rewrites a fluent, natural, mathematically certified explanation.
 *   2. If the LLM still fails revision or truncates, synthesize a clean, student-friendly,
 *      LaTeX-formatted certified response directly from the proven truth (subject to the
 *      exact same mandatory re-verification gate).
 *   3. Fail closed (return null -> safe withholding) ONLY when no deterministic oracle
 *      or verifier possesses a proven answer (UNKNOWN / missing info / malformed / outage).
 */

function convertParenExponentsToLatexBraces(expr) {
  let s = String(expr || '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s[i] === '^' && s[i + 1] === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')') {
          depth--;
          if (depth === 0) break;
        }
      }
      if (depth === 0 && j < s.length) {
        const inner = convertParenExponentsToLatexBraces(s.slice(i + 2, j));
        out += `^{${inner}}`;
        i = j + 1;
        continue;
      }
    }
    out += s[i];
    i++;
  }
  return out;
}

function replaceBalancedAsciiFnToLatex(str, fnName, latexCmd) {
  let s = String(str || '');
  const re = new RegExp(`(?<![\\\\a-zA-Z0-9_])${fnName}\\s*\\(`, 'g');
  let safety = 0;
  while (safety++ < 25) {
    re.lastIndex = 0;
    const m = re.exec(s);
    if (!m) break;
    const openIdx = m.index + m[0].length - 1;
    let depth = 0;
    let closeIdx = -1;
    for (let i = openIdx; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx === -1) break;
    const inner = s.slice(openIdx + 1, closeIdx).trim();
    s = s.slice(0, m.index) + `${latexCmd}{${inner}}` + s.slice(closeIdx + 1);
  }
  return s;
}

function replaceParenDivisionWithFrac(str) {
  let s = String(str || '');
  let safety = 0;
  while (safety++ < 15) {
    let replaced = false;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === ')' && s[i + 1] && /^\s*\/\s*\(/.test(s.slice(i + 1))) {
        const slashMatch = s.slice(i + 1).match(/^\s*\/\s*\(/);
        const denOpen = i + 1 + slashMatch[0].length - 1;
        let depthBack = 0;
        let numOpen = -1;
        for (let l = i; l >= 0; l--) {
          if (s[l] === ')') depthBack++;
          else if (s[l] === '(') {
            depthBack--;
            if (depthBack === 0) {
              numOpen = l;
              break;
            }
          }
        }
        let depthFwd = 0;
        let denClose = -1;
        for (let r = denOpen; r < s.length; r++) {
          if (s[r] === '(') depthFwd++;
          else if (s[r] === ')') {
            depthFwd--;
            if (depthFwd === 0) {
              denClose = r;
              break;
            }
          }
        }
        if (numOpen !== -1 && denClose !== -1) {
          let leftBound = numOpen;
          let rightBound = denClose + 1;
          const numInner = s.slice(numOpen + 1, i).trim();
          const denInner = s.slice(denOpen + 1, denClose).trim();
          // Peel redundant outer paren pair wrapping ((num)/(den)), keeping function call parens (e.g. \ln(...))
          if (leftBound > 0 && s[leftBound - 1] === '(' && s[rightBound] === ')' && !(leftBound >= 2 && /[a-zA-Z]/.test(s[leftBound - 2]))) {
            leftBound -= 1;
            rightBound += 1;
          }
          s = s.slice(0, leftBound) + `\\frac{${numInner}}{${denInner}}` + s.slice(rightBound);
          replaced = true;
          break;
        }
      }
    }
    if (!replaced) break;
  }
  return s;
}

function toCleanMathDisplay(str) {
  if (str === null || str === undefined) return '';
  let s = String(str)
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\*\*/g, '^')
    .replace(/(\d)\s*\*\s*([a-zA-Z(])/g, '$1$2')
    .replace(/([a-zA-Z0-9)])\s*\*\s*\(/g, '$1(')
    .replace(/\*/g, ' \\cdot ')
    .replace(/\\log(?!\s*_)\s*\(/g, '\\ln(')
    .replace(/(?<![\\a-zA-Z])log(?!\s*_)\s*\(/g, '\\ln(')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*\^\s*/g, '^')
    .trim();
  while (/\bAbs\(([^()]+)\)/.test(s)) {
    s = s.replace(/\bAbs\(([^()]+)\)/g, '|$1|');
  }
  s = convertParenExponentsToLatexBraces(s);
  s = replaceBalancedAsciiFnToLatex(s, 'sqrt', '\\sqrt');
  s = replaceBalancedAsciiFnToLatex(s, 'cbrt', '\\sqrt[3]');
  s = replaceParenDivisionWithFrac(s);
  return s;
}

function isFiniteExactScalar(val) {
  if (val === null || val === undefined || val === '') return false;
  if (typeof val === 'number') return Number.isFinite(val);
  const s = String(val).trim();
  if (!s || /^(?:NaN|Infinity|-Infinity|undefined|null|zoo|oo|-oo)$/i.test(s)) return false;
  return true;
}

/**
 * Formats a numeric value cleanly without ugly IEEE floating-point tails.
 */
function formatCleanNumber(val) {
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    if (Number.isInteger(val)) return String(val);
    const rounded = Math.round(val);
    if (Math.abs(val - rounded) < 1e-10) return String(rounded);
    return String(parseFloat(val.toFixed(6)));
  }
  return String(val).trim();
}

/**
 * Harvests all deterministically proven ground-truth items across preflight oracles
 * and verifier rejection payloads in strict priority order.
 */
function extractVerifiedGroundTruth({
  userPrompt = '',
  activeProblemModel = null,
  activeProblemState = null,
  specialistEval = null,
  adversarialGuardEval = null,
  taskClassification = null,
  originalDomainProfile = null,
  preflightToolResult = null,
  preflightFacts = [],
  invalidClaims = [],
  claims = [],
  verificationResults = []
} = {}) {
  const truthItems = [];

  // 1. Active Deterministic ProblemModel (e.g. General Oblique Triangle SAS/SSS/ASA/AAS/SSA)
  if (activeProblemModel && activeProblemModel.status === 'VERIFIED' && activeProblemModel.verifiedSolution?.exactResult) {
    truthItems.push({
      source: 'PROBLEM_MODEL',
      kind: activeProblemModel.subtype || 'GEOMETRY',
      expression: activeProblemModel.sourceText || userPrompt,
      exactAnswer: activeProblemModel.verifiedSolution.exactResult,
      exactLatex: activeProblemModel.verifiedSolution.exactResult,
      derivationSteps: activeProblemModel.verifiedSolution.derivationSteps || [],
      premiseConflict: Boolean(activeProblemModel.premiseAudit?.hasPremiseConflict),
      summary: activeProblemModel.verifiedSolution.formattedResult || activeProblemModel.verifiedSolution.exactResult
    });
  }

  // 2. Preflight Specialist Assist CAS Result (Calculus, Geometry, Root Solving, Symbolic Simplification)
  const specRes = specialistEval && specialistEval.matched && specialistEval.result ? specialistEval.result : null;
  const specTask = specialistEval && specialistEval.task ? specialistEval.task : null;
  if (specRes && specRes.status === 'VERIFIED' && !specRes.isDomainViolation) {
    const exactAns = specRes.exactResult !== undefined && specRes.exactResult !== null && String(specRes.exactResult).trim() !== ''
      ? String(specRes.exactResult).trim()
      : (specRes.formattedResult ? String(specRes.formattedResult).trim() : null);

    if (exactAns && !/^(?:NaN|Infinity|-Infinity|undefined)$/i.test(exactAns)) {
      const op = specTask?.operation || specRes.operation || 'SPECIALIST';
      const resolvedTaskCls = taskClassification || specTask?.taskClassification || activeProblemState?.active?.taskClassification || null;
      const mergedOrigDomain = Array.from(new Set([
        ...(Array.isArray(specTask?.originalDomainProfile?.restrictions) ? specTask.originalDomainProfile.restrictions : []),
        ...(Array.isArray(originalDomainProfile?.restrictions) ? originalDomainProfile.restrictions : []),
        ...(Array.isArray(activeProblemState?.active?.originalDomainRestrictions?.restrictions) ? activeProblemState.active.originalDomainRestrictions.restrictions : []),
        ...(Array.isArray(activeProblemState?.active?.canonicalRestrictions) ? activeProblemState.active.canonicalRestrictions : [])
      ].filter(Boolean)));
      truthItems.push({
        source: 'SPECIALIST_CAS',
        kind: op,
        domain: specTask?.domain || specRes.domain || 'math',
        expression: specTask?.expression || specTask?.equation || activeProblemState?.active?.originalEquation || specRes.expression || userPrompt,
        lhs: specTask?.lhs || specRes.lhs || null,
        rhs: specTask?.rhs || specRes.rhs || null,
        isIdentityValid: typeof specRes.isIdentityValid === 'boolean' ? specRes.isIdentityValid : null,
        counterexample: specRes.counterexample || null,
        details: specRes.details || '',
        variable: specTask?.variable || specRes.variable || 'x',
        order: specTask?.order || specRes.order || 1,
        target: specTask?.target ?? specRes.target ?? null,
        isDefinite: Boolean(specTask?.isDefinite || specRes.isDefinite),
        lowerLimit: specTask?.lowerLimit ?? specRes.lowerLimit ?? null,
        upperLimit: specTask?.upperLimit ?? specRes.upperLimit ?? null,
        exactAnswer: exactAns,
        exactLatex: specRes.latexResult || toCleanMathDisplay(exactAns),
        formattedResult: specRes.formattedResult || exactAns,
        realDomain: specRes.realDomain || null,
        realDomainLatex: specRes.realDomainLatex || null,
        excludedCandidates: Array.isArray(specRes.excludedCandidates) ? specRes.excludedCandidates : [],
        piecewiseAnalysis: specRes.piecewiseAnalysis || null,
        domainRestrictions: Array.isArray(specRes.domainRestrictions) ? specRes.domainRestrictions : [],
        originalDomainRestrictions: mergedOrigDomain,
        taskClassification: resolvedTaskCls,
        derivationSteps: Array.isArray(specRes.derivationSteps) ? specRes.derivationSteps : [],
        summary: `${op}: ${specRes.formattedResult || exactAns}`
      });
    }
  }

  // 3. Preflight Deterministic Facts (Bayes, Coterminal Angles, Kinematics, Statistics, Unit Conversions)
  if (Array.isArray(preflightFacts) && preflightFacts.length > 0) {
    for (const fact of preflightFacts) {
      if (!fact || typeof fact !== 'object') continue;
      if (fact.result === 'IMPOSSIBLE' || fact.result === 'UNDEFINED' || fact.result === 'DIV_BY_ZERO' || fact.result === 'AMBIGUOUS') continue;
      const ans = fact.formattedAnswer || fact.exactResult || fact.result || fact.answer || fact.value;
      if (isFiniteExactScalar(ans)) {
        truthItems.push({
          source: 'PREFLIGHT_FACTS',
          kind: fact.type || fact.domain || 'DETERMINISTIC_FACT',
          expression: fact.expression || fact.label || userPrompt,
          exactAnswer: String(ans),
          exactLatex: String(ans),
          derivationSteps: Array.isArray(fact.steps) ? fact.steps : (fact.explanation ? [fact.explanation] : []),
          summary: fact.summary || fact.explanation || `${fact.type || 'Result'} = ${ans}`
        });
      }
    }
  }

  // 4. Verifier-Proven Ground Truth from Disproven Claims ("Prove Wrong -> Produce Right")
  const pairs = [];
  if (Array.isArray(invalidClaims) && invalidClaims.length > 0) {
    for (const item of invalidClaims) {
      if (item && item.verification) {
        pairs.push({ claim: item.claim || {}, verification: item.verification });
      }
    }
  } else if (Array.isArray(verificationResults) && verificationResults.length > 0) {
    for (let i = 0; i < verificationResults.length; i++) {
      const v = verificationResults[i];
      if (v && v.verified === false) {
        pairs.push({ claim: (Array.isArray(claims) && claims[i]) ? claims[i] : {}, verification: v });
      }
    }
  }

  for (const { claim, verification } of pairs) {
    if (!verification || typeof verification !== 'object') continue;
    // Skip genuine impossibility / domain violation / undefined / unknown errors — those belong to fail-closed safety!
    const status = String(verification.status || '').toUpperCase();
    const errType = String(verification.error_type || '').toUpperCase();
    if (
      status === 'UNKNOWN' ||
      status === 'ABORTED' ||
      status === 'ERROR' ||
      status === 'DIVISION_BY_ZERO' ||
      status === 'DOMAIN_ERROR' ||
      status === 'MATHEMATICAL_UNDEFINED' ||
      status === 'UNDERFLOW_ERROR' ||
      errType === 'MATHEMATICAL_UNDEFINED' ||
      errType === 'DOMAIN_VIOLATION' ||
      errType === 'NON_FINITE_RESULT' ||
      errType === 'FLOATING_POINT_UNDERFLOW' ||
      errType === 'PROMPT_CLAIM_FIDELITY_MISMATCH'
    ) {
      continue;
    }

    const cData = claim.data || {};

    // 4a. Derivative disproven with exact actual_derivative
    if (verification.actual_derivative && (status === 'INCORRECT_DERIVATIVE' || errType === 'INCORRECT_DERIVATIVE')) {
      const expr = cData.expression || cData.function || '';
      const variable = cData.variable || 'x';
      const order = verification.order || cData.order || 1;
      const rawDeriv = String(verification.actual_derivative).trim();
      const latexDeriv = verification.actual_derivative_latex || toCleanMathDisplay(rawDeriv);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'DERIVATIVE',
        expression: expr,
        variable,
        order,
        exactAnswer: rawDeriv,
        exactLatex: latexDeriv,
        summary: `Exact ${order === 2 ? 'second ' : ''}derivative of ${expr} with respect to ${variable} is ${rawDeriv}`
      });
      continue;
    }

    // 4b. Integral / Antiderivative disproven with exact actual_integral (or omitted + C on valid antiderivative!)
    // Guard: never recover an auxiliary substitution integral (e.g. \int e^u du in variable u)
    // as the final answer when the user prompt requests an integral in a different variable (e.g. dx).
    const promptIntVarMatch = String(cData.userPrompt || userPrompt || '').match(/(?:\\[,;! ]|\s)*d([a-zA-Z])\b/);
    const promptIntVar = promptIntVarMatch ? promptIntVarMatch[1] : null;
    if (verification.actual_integral && (status === 'INCORRECT_INTEGRAL' || errType === 'INCORRECT_INTEGRAL')) {
      const integrand = cData.integrand || cData.expression || cData.function || '';
      const variable = cData.variable || 'x';
      if (promptIntVar && variable !== promptIntVar) {
        continue;
      }
      const rawInt = String(verification.actual_integral).trim();
      const latexInt = verification.actual_integral_latex || toCleanMathDisplay(rawInt);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'INTEGRAL',
        expression: integrand,
        variable,
        exactAnswer: rawInt,
        exactLatex: latexInt,
        summary: `Exact indefinite integral of ${integrand} d${variable} is ${rawInt}`
      });
      continue;
    }
    if (status === 'MISSING_INTEGRATION_CONSTANT' && cData.proposed_antiderivative) {
      const integrand = cData.integrand || cData.expression || '';
      const variable = cData.variable || 'x';
      if (promptIntVar && variable !== promptIntVar) {
        continue;
      }
      const fixedAnti = `${String(cData.proposed_antiderivative).trim()} + C`;
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'INTEGRAL',
        expression: integrand,
        variable,
        exactAnswer: fixedAnti,
        exactLatex: toCleanMathDisplay(fixedAnti),
        summary: `Indefinite integral of ${integrand} d${variable} is ${fixedAnti} (including constant of integration + C)`
      });
      continue;
    }

    // 4c. Limit disproven with exact actual_limit
    if (verification.actual_limit !== undefined && verification.actual_limit !== null &&
        (status === 'INCORRECT_LIMIT' || errType === 'INCORRECT_LIMIT' || errType === 'LIMIT_DOES_NOT_EXIST')) {
      const expr = cData.expression || cData.function || '';
      const variable = cData.variable || 'x';
      const target = cData.target ?? cData.point ?? cData.approaches ?? '';
      const rawLim = String(verification.actual_limit).trim();
      const latexLim = verification.actual_limit_latex || (rawLim === 'DNE' ? '\\text{Does Not Exist (DNE)}' : toCleanMathDisplay(rawLim));
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'LIMIT',
        expression: expr,
        variable,
        target: String(target),
        exactAnswer: rawLim,
        exactLatex: latexLim,
        summary: `Exact limit lim_{${variable} -> ${target}} [${expr}] = ${rawLim}`
      });
      continue;
    }

    // 4d. Improper integral closed form disproven with exact correct_closed_form
    if (verification.correct_closed_form) {
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'IMPROPER_INTEGRAL',
        expression: cData.expression || userPrompt,
        exactAnswer: String(verification.correct_closed_form),
        exactLatex: toCleanMathDisplay(verification.correct_closed_form),
        domainRestrictions: verification.correct_domain ? [verification.correct_domain] : [],
        summary: `Exact closed form is ${verification.correct_closed_form}${verification.correct_domain ? ` for ${verification.correct_domain}` : ''}`
      });
      continue;
    }

    // 4e. Equation solution set disproven with exact true_solutions (OR proven no_solution: true!)
    // Guard (Conceptual Anti-Hijack): Never hijack a conceptual / premise-challenge / proof prompt
    // (e.g. "My professor says 0.999... < 1. Explain why he's right." or "Prove ...") with an
    // intermediate algebraic scratch sub-equation (like "9x = 9") that did not come from the prompt!
    const isConceptualOrPremisePrompt =
      /\b(?:explain\s+why|my\s+(?:professor|teacher|textbook)\s+says|prove\s+(?:that|this|every)|confirm\s+my\s+answer|does\s+that\s+always\s+mean|correct\?|0\.999)\b/i.test(userPrompt) &&
      !/^\s*(?:please\s+)?solve\b/i.test(userPrompt);
    const isEqGroundedInPrompt = (eqStr) => {
      if (!eqStr || !userPrompt) return false;
      const pCompact = String(userPrompt).replace(/\s+/g, '').toLowerCase();
      const eCompact = String(eqStr).replace(/\s+/g, '').toLowerCase();
      if (pCompact.includes(eCompact)) return true;
      const eqNums = [...new Set((String(eqStr).match(/\d+(?:\.\d+)?/g) || []))];
      const pNums = new Set((String(userPrompt).match(/\d+(?:\.\d+)?/g) || []));
      if (eqNums.length > 0 && eqNums.every(n => pNums.has(n))) return true;
      return false;
    };
    if (Array.isArray(verification.true_solutions) && verification.true_solutions.length > 0) {
      const eq = cData.equation || '';
      if (isConceptualOrPremisePrompt && !isEqGroundedInPrompt(eq)) {
        continue;
      }
      const variable = cData.variable || 'x';
      const solsStr = verification.true_solutions.map(s => String(s).trim()).join(', ');
      const latexList = Array.isArray(verification.true_solutions_latex) && verification.true_solutions_latex.length === verification.true_solutions.length
        ? verification.true_solutions_latex
        : verification.true_solutions.map(s => toCleanMathDisplay(s));
      const latexSols = latexList.map(s => `${variable} = ${s}`).join(',\\; ');
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'EQUATION_SOLUTION',
        expression: eq,
        variable,
        solutions: verification.true_solutions,
        exactAnswer: solsStr,
        exactLatex: latexSols,
        summary: `Complete exact solution set for ${eq || 'the equation'}: ${variable} = ${solsStr}`
      });
      continue;
    }
    if (verification.no_solution === true && (
      (Array.isArray(verification.true_solutions) && verification.true_solutions.length === 0) ||
      (!Array.isArray(verification.true_solutions) && Array.isArray(verification.solutions) && verification.solutions.length === 0)
    )) {
      const eq = cData.equation || '';
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'EQUATION_NO_SOLUTION',
        expression: eq,
        variable: cData.variable || 'x',
        exactAnswer: 'No solution',
        exactLatex: '\\text{No solution}',
        summary: `No real solution exists for ${eq || 'the equation'} (any algebraic candidate is excluded by domain restrictions or fails substitution).`
      });
      continue;
    }

    // 4f. Bound-variable substitution or function evaluation disproven with exact expected_value
    if (isFiniteExactScalar(verification.expected_value) && (errType === 'SUBSTITUTION_VARIABLE_MISMATCH' || status === 'INCORRECT_SUBSTITUTION')) {
      const valStr = formatCleanNumber(verification.expected_value);
      const targetExpr = cData.target_expression || cData.expression || '';
      const bindings = cData.bindings || {};
      const bindStr = Object.entries(bindings).map(([k, v]) => `${k} = ${v}`).join(', ');
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'SUBSTITUTION',
        expression: targetExpr,
        bindings,
        exactAnswer: valStr,
        exactLatex: valStr,
        summary: `Evaluating ${targetExpr}${bindStr ? ` at ${bindStr}` : ''} gives exactly ${valStr}`
      });
      continue;
    }

    // 4g. Probability Bayes posterior disproven with true_posterior
    if (isFiniteExactScalar(verification.true_posterior)) {
      const postStr = formatCleanNumber(verification.true_posterior);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'PROBABILITY',
        expression: userPrompt,
        exactAnswer: postStr,
        exactLatex: postStr,
        summary: `Exact Bayes posterior probability is ${postStr} (${(Number(verification.true_posterior) * 100).toFixed(2)}%)`
      });
      continue;
    }

    // 4h. Physics kinematics time disproven with exact_time
    if (isFiniteExactScalar(verification.exact_time)) {
      const tStr = formatCleanNumber(verification.exact_time);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'PHYSICS',
        expression: userPrompt,
        exactAnswer: `${tStr} s`,
        exactLatex: `${tStr}\\text{ s}`,
        summary: `Exact kinematic time is ${tStr} s`
      });
      continue;
    }

    // 4i. Exact arithmetic / trig numeric evaluation disproven with exact_value
    // Guard: ensure the disproven arithmetic expression is genuinely grounded in the user's prompt
    // (so an unrelated hallucinated scratch step like "1 + 1 = 999999" on a missing-info or word
    // problem never hijacks the response).
    if (isFiniteExactScalar(verification.exact_value)) {
      const expr = cData.expression || claim.raw_match || '';
      const promptStr = String(userPrompt || '');
      const hasNonMathQuestion = /\bwhat\s+(?:is|are|was|were)\s+the\s+(?:color|colour|name|gender|mood|favorite|breed|brand|weather|flavor|taste)\b/i.test(promptStr);
      if (hasNonMathQuestion) continue;

      const exprNums = (String(expr).match(/\d+(?:\.\d+)?/g) || []);
      const promptNumsArr = (promptStr.match(/\d+(?:\.\d+)?/g) || []);
      const promptNums = new Set(promptNumsArr);
      const distinctExprNums = [...new Set(exprNums)];
      const normalizedPromptCompact = promptStr.replace(/\s+/g, '');
      const normalizedExprCompact = String(expr).replace(/=.*$/, '').replace(/\s+/g, '');
      const literalMatch = normalizedExprCompact.length >= 3 && normalizedPromptCompact.includes(normalizedExprCompact);

      let isPromptGrounded = false;
      if (literalMatch) {
        isPromptGrounded = true;
      } else if (promptNums.size > 0 && distinctExprNums.length > 0) {
        const allExprFromPrompt = distinctExprNums.every(n => promptNums.has(n) || (cData.is_percent && n === '100'));
        const coveredPromptNums = distinctExprNums.filter(n => promptNums.has(n)).length;
        // Require all expression numbers to come from the prompt AND cover at least half of prompt's distinct numbers
        // (or >= 2 distinct numbers for multi-number word problems)
        const minCoverage = promptNums.size >= 2 ? Math.min(2, promptNums.size) : 1;
        isPromptGrounded = allExprFromPrompt && coveredPromptNums >= minCoverage;
      } else if (promptNums.size === 0 && /\b(?:sin|cos|tan|pi|sqrt|log|ln)\b/i.test(promptStr) && /\b(?:sin|cos|tan|pi|sqrt|log|ln)\b/i.test(String(expr))) {
        isPromptGrounded = true;
      }

      if (!isPromptGrounded) continue;
      const valStr = formatCleanNumber(verification.exact_value);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'ARITHMETIC',
        expression: expr,
        isPercent: Boolean(cData.is_percent),
        exactAnswer: valStr,
        exactLatex: valStr,
        summary: expr ? `${expr} = ${valStr}` : `Exact verified value is ${valStr}`
      });
      continue;
    }

    // 4j. Algebraic simplification disproven with simplified_lhs (only when prompt asks to simplify
    // AND is NOT a false-premise refutation or proof-validity critique where simplifying a quoted false clause would hijack the refutation)
    const isAdversarialCritiqueTurn = Boolean(
      adversarialGuardEval?.falsePremise?.triggered ||
      adversarialGuardEval?.proofValidity?.triggered
    );
    if (!isAdversarialCritiqueTurn && verification.simplified_lhs && /\b(?:simplify|reduce|rewrite|factor|expand)\b/i.test(userPrompt)) {
      const rawSimp = String(verification.simplified_lhs).trim();
      const latexSimp = verification.simplified_lhs_latex || toCleanMathDisplay(rawSimp);
      truthItems.push({
        source: 'VERIFIER_CAS',
        kind: 'SIMPLIFICATION',
        expression: cData.expr1 || userPrompt,
        exactAnswer: rawSimp,
        exactLatex: latexSimp,
        domainRestrictions: Array.isArray(verification.domain_restrictions) ? verification.domain_restrictions : [],
        summary: `Exact simplified form of ${cData.expr1 || 'the expression'} is ${rawSimp}`
      });
    }
  }

  return truthItems;
}

/**
 * Formats proven ground truth items into an authoritative Truth-Guided Revision block
 * so the LLM rewrites a fluent, correct explanation anchored to exact verified answers.
 */
function formatTruthForRevisionPrompt(truthItems = [], { tutorMode = false } = {}) {
  if (!Array.isArray(truthItems) || truthItems.length === 0) return '';

  const lines = [
    '\n[PROVEN EXACT GROUND TRUTH FOR REVISION — USE THESE EXACT VALUES]:'
  ];
  for (const item of truthItems.slice(0, 4)) {
    lines.push(`- (${item.kind}) ${item.summary}`);
    if (Array.isArray(item.domainRestrictions) && item.domainRestrictions.length > 0) {
      lines.push(`  * Required Domain Restrictions: ${item.domainRestrictions.join(', ')}`);
    }
  }
  if (tutorMode) {
    lines.push('- TUTOR MODE: Keep your revised guidance aligned 100% with the exact truth above without spoiling the final boxed answer unless the student requested the full solution.');
  } else {
    lines.push('- Anchor every algebraic step and the final \\boxed{...} answer directly to the exact verified truth above. Do NOT mention internal checkers or verifiers.');
  }
  return lines.join('\n');
}

/**
 * Constructs a clean, mathematically certified response directly from a proven
 * Specialist CAS, Preflight Fact, or Verifier-Proven Ground Truth item when the
 * LLM fails revision or truncates.
 *
 * Returns { content, source, title } or null if no certified response can be built safely.
 */
function buildCertifiedResponseFromTruth(truthItems = [], { userPrompt = '', tutorMode = false } = {}) {
  if (!Array.isArray(truthItems) || truthItems.length === 0) return null;

  // Prefer Specialist CAS, then Preflight Facts, then Verifier CAS
  const ordered = [
    ...truthItems.filter(t => t.source === 'SPECIALIST_CAS'),
    ...truthItems.filter(t => t.source === 'PREFLIGHT_FACTS'),
    ...truthItems.filter(t => t.source === 'VERIFIER_CAS')
  ];
  const primary = ordered[0];
  if (!primary) return null;

  const lines = [];

  // Format Specialist CAS verified solution cleanly
  if (primary.source === 'SPECIALIST_CAS') {
    const op = String(primary.kind || '').toUpperCase();
    const expr = primary.expression || '';
    const v = primary.variable || 'x';

    if (tutorMode) {
      lines.push(`Let's work through this step by step using the verified setup:`);
      lines.push('');
      if (op === 'DIFFERENTIATION') {
        lines.push(`We need the ${primary.order === 2 ? 'second ' : ''}derivative of $${toCleanMathDisplay(expr)}$ with respect to $${v}$.`);
        lines.push(`Apply the differentiation rules term by term (power, product, quotient, or chain rule as needed) and share your first step!`);
      } else if (op === 'INTEGRATION') {
        lines.push(`We need to integrate $${toCleanMathDisplay(expr)}$ with respect to $${v}$${primary.isDefinite ? ` from $${primary.lowerLimit}$ to $${primary.upperLimit}$` : ''}.`);
        lines.push(`Start by identifying the antiderivative rule for each term and let me know what you get!`);
      } else if (op === 'ROOT_SOLVING') {
        lines.push(`Let's solve $${toCleanMathDisplay(expr)}$ for $${v}$.`);
        lines.push(`Start by rearranging into standard form or factoring, and share your first algebraic step!`);
      } else if (op === 'EXPRESSION_SIMPLIFICATION') {
        lines.push(`Let's simplify $${toCleanMathDisplay(expr)}$${primary.domainRestrictions?.length ? ` (keeping track of the domain restrictions: ${primary.domainRestrictions.join(', ')})` : ''}.`);
        lines.push(`What common factor, identity, or denominator step do you see first?`);
      } else {
        lines.push(`Let's set up the verified relationship for this ${primary.domain} problem and work through the first step together. What formula applies first?`);
      }
      return {
        content: lines.join('\n'),
        source: 'SPECIALIST_CAS_TUTOR_RECOVERY',
        title: `Verified Guided Setup (${op})`
      };
    }

    if (op === 'ROOT_SOLVING' && /^NO_REAL_SOLUTION$/i.test(String(primary.exactAnswer || ''))) {
      lines.push("Here's the verified result:");
      lines.push('');
      const hasRichDomainDetail = Boolean(
        primary.realDomain ||
        primary.realDomainLatex ||
        (Array.isArray(primary.excludedCandidates) && primary.excludedCandidates.length > 0) ||
        primary.piecewiseAnalysis
      );
      if (hasRichDomainDetail) {
        if (expr) {
          lines.push(`Evaluating the real domain and original equation $${toCleanMathDisplay(expr)}$:`);
          lines.push('');
        }
        if (primary.realDomainLatex || primary.realDomain) {
          const domDisplay = primary.realDomainLatex
            ? `$${primary.realDomainLatex}$`
            : `$${toCleanMathDisplay(primary.realDomain)}$`;
          const asciiNote = primary.realDomain && primary.realDomainLatex && primary.realDomain !== primary.realDomainLatex
            ? ` ($${toCleanMathDisplay(primary.realDomain)}$)`
            : '';
          lines.push(`- **Real domain:** ${domDisplay}${asciiNote}`);
        }
        if (Array.isArray(primary.excludedCandidates) && primary.excludedCandidates.length > 0) {
          const exclText = primary.excludedCandidates
            .map(c => `$${primary.variable || 'x'} = ${toCleanMathDisplay(c.value)}$ (${c.reason})`)
            .join('; ');
          lines.push(`- **Why algebraic candidates fail:** ${exclText}.`);
        } else if (expr) {
          lines.push(`- **Candidate check:** No algebraic candidate simultaneously satisfies all original domain restrictions and the unsimplified equation.`);
        }
        const pw = primary.piecewiseAnalysis;
        if (pw && pw.point !== undefined && pw.point !== null) {
          const vName = pw.variable || 'x';
          const limDisp = pw.limitValue !== undefined && pw.limitValue !== null ? toCleanMathDisplay(String(pw.limitValue)) : '';
          let pwText = `- **Piecewise auxiliary function:** At $${vName} = ${pw.point}$, the rational branch has a removable discontinuity (limit $= ${limDisp}$).`;
          if (pw.definedValue !== null && pw.definedValue !== undefined) {
            pwText += pw.holeFilledByPiecewise
              ? ` Because $f(${pw.point}) = ${pw.definedValue}$ equals that limit, the piecewise rule fills the hole at $(${pw.point}, ${pw.definedValue})$, making $f$ continuous there (while the unsimplified rational expression itself remains undefined at $${vName} = ${pw.point}$).`
              : ` Since $f(${pw.point}) = ${pw.definedValue}$ differs from the limit, the discontinuity is not filled.`;
          }
          lines.push(pwText);
        }
      } else if (expr) {
        lines.push(`Checking the domain restrictions and original equation $${toCleanMathDisplay(expr)}$ shows that no real value satisfies the equation (any algebraic candidate is excluded from the domain or extraneous).`);
      }
      lines.push('');
      lines.push('Therefore, there is **no solution**.');
      lines.push('');
      lines.push(`$$\\boxed{\\text{No solution}}$$`);
      return {
        content: lines.join('\n'),
        source: 'SPECIALIST_CAS_RECOVERY',
        title: `Verified No Solution (${op})`
      };
    }

    lines.push("Here's the verified step-by-step solution:");
    lines.push('');
    if (op === 'LIMIT' && expr) {
      lines.push(`$$\\lim_{${v} \\to ${primary.target || '0'}} ${toCleanMathDisplay(expr)} = ${primary.exactLatex}$$`);
    } else if (op === 'DIFFERENTIATION' && expr) {
      const dOp = primary.order === 2 ? `\\frac{d^2}{d${v}^2}` : `\\frac{d}{d${v}}`;
      lines.push(`$$${dOp}\\left[${toCleanMathDisplay(expr)}\\right] = ${primary.exactLatex}$$`);
    } else if (op === 'INTEGRATION' && expr) {
      const intSym = primary.isDefinite ? `\\int_{${primary.lowerLimit}}^{${primary.upperLimit}}` : '\\int';
      const suffix = primary.isDefinite ? '' : (String(primary.exactLatex).includes('+ C') ? '' : ' + C');
      lines.push(`$$${intSym} ${toCleanMathDisplay(expr)}\\, d${v} = ${primary.exactLatex}${suffix}$$`);
    } else if (op === 'IDENTITY_VERIFICATION' && primary.lhs && primary.rhs) {
      lines.pop();
      lines.pop();
      const fmtIdentityTex = (s) => toCleanMathDisplay(String(s || ''))
        .replace(/!=/g, '\\neq')
        .replace(/n\s*∈\s*Z/g, 'n \\in \\mathbb{Z}')
        .replace(/\bpi\*n\/2\b/g, '\\frac{n\\pi}{2}')
        .replace(/\bn\*pi\/2\b/g, '\\frac{n\\pi}{2}')
        .replace(/\bpi\/2\s*\+\s*(?:n\*pi|pi\*n)\b/g, '\\frac{\\pi}{2} + n\\pi')
        .replace(/\b(?:n\*pi|pi\*n)\b/g, 'n\\pi')
        .replace(/(?<![\\a-zA-Z])(sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan)\b/g, '\\$1')
        .replace(/(\d)\*([a-zA-Z\\])/g, '$1$2');
      const cleanLhs = fmtIdentityTex(primary.lhs);
      const cleanRhs = fmtIdentityTex(primary.rhs);
      if (primary.isIdentityValid === true) {
        lines.push("Here is the verified trigonometric identity result:");
        lines.push('');
        const restrList = Array.isArray(primary.domainRestrictions) ? primary.domainRestrictions : [];
        if (restrList.length > 0) {
          const restrLatex = restrList.map(r => `$${fmtIdentityTex(r)}$`).join(', ');
          lines.push(`- **Domain restrictions (excluded poles):** ${restrLatex}`);
        }
        lines.push(`- **Exact symbolic equivalence:** Rewriting both sides in terms of $\\sin$ and $\\cos$ shows that the difference simplifies identically to $0$ wherever both sides are defined:`);
        lines.push('');
        if (restrList.length > 0) {
          const primaryCond = restrList.filter(r => !/n\s*∈\s*Z/.test(String(r))).slice(0, 3).map(r => fmtIdentityTex(r)).join(',\\; ');
          lines.push(`$$${cleanLhs} = ${cleanRhs}${primaryCond ? `,\\quad \\text{for } ${primaryCond}` : ''}$$`);
        } else {
          lines.push(`$$${cleanLhs} = ${cleanRhs}$$`);
        }
        lines.push('');
        lines.push(`$$\\boxed{${cleanLhs} = ${cleanRhs}}$$`);
      } else {
        lines.push("This statement is **not an identity**.");
        lines.push('');
        lines.push(`- **Claimed relation:** $${cleanLhs} \\neq ${cleanRhs}$ in general.`);
        const ce = primary.counterexample;
        if (ce && ce.point_latex) {
          lines.push(`- **Exact counterexample:** Substituting $${ce.variable || v} = ${ce.point_latex}$ gives $\\text{LHS} = ${ce.lhs_latex}$ while $\\text{RHS} = ${ce.rhs_latex}$, so $${ce.lhs_latex} \\neq ${ce.rhs_latex}$.`);
        } else if (primary.details) {
          lines.push(`- **Refutation:** ${primary.details}`);
        }
        lines.push('');
        lines.push(`$$\\boxed{\\text{Not an identity}}$$`);
      }
      return {
        content: lines.join('\n'),
        source: 'SPECIALIST_CAS_RECOVERY',
        title: primary.isIdentityValid === true ? 'Verified Identity Result' : 'Verified Identity Refutation'
      };
    } else if (op === 'EXPRESSION_SIMPLIFICATION' && expr) {
      lines.push(`$$${toCleanMathDisplay(expr)} = ${primary.exactLatex}$$`);
      if (primary.domainRestrictions && primary.domainRestrictions.length > 0) {
        lines.push('');
        lines.push(`Domain restrictions: ${primary.domainRestrictions.map(r => `$${r.replace(/!=/g, '\\neq')}$`).join(' and ')}.`);
      }
    } else if (op === 'ROOT_SOLVING' && expr) {
      const tCls = primary.taskClassification || {};
      const hasExcl = Array.isArray(primary.excludedCandidates) && primary.excludedCandidates.length > 0;
      const origRestr = Array.isArray(primary.originalDomainRestrictions) ? primary.originalDomainRestrictions : [];
      const isRichRootExplanation = Boolean(
        tCls.requiresCritique ||
        tCls.requiresExplanation ||
        tCls.preserveDomainRequired ||
        ['CRITIQUE', 'IDENTIFY_ERRORS', 'EXPLAIN', 'VERIFY', 'COMPARE'].includes(tCls.primaryTask) ||
        hasExcl ||
        origRestr.length > 0
      );
      if (isRichRootExplanation) {
        lines.pop(); // replace default header
        lines.pop();
        lines.push(tCls.requiresCritique || tCls.primaryTask === 'IDENTIFY_ERRORS'
          ? "Here is the domain-preserving audit and verified solution:"
          : "Here is the complete domain and candidate-root verification:");
        lines.push('');
        lines.push(`- **Original equation:** $${toCleanMathDisplay(expr)}$`);
        if (primary.realDomainLatex || origRestr.length > 0) {
          const domParts = [];
          if (primary.realDomainLatex) domParts.push(`$${primary.realDomainLatex}$`);
          const cleanRestr = origRestr.filter(r => !/\b(?:radicand|logarithm\s+argument|for\s+real\s+values)\b/i.test(String(r || '')));
          if (cleanRestr.length > 0) {
            domParts.push(cleanRestr.map(r => `$${String(r).replace(/!=/g, '\\neq').replace(/>=/g, '\\ge').replace(/<=/g, '\\le')}$`).join(', '));
          }
          lines.push(`- **Original domain restrictions (must be fixed before simplifying):** ${domParts.join(' — requiring ')}`);
        }
        if (tCls.requiresCritique || tCls.primaryTask === 'IDENTIFY_ERRORS' || origRestr.some(r => r.includes('!='))) {
          const factorHint = origRestr.find(r => r.includes('!='));
          const factorNote = factorHint ? ` (such as $${String(factorHint).replace(/!=/g, '\\neq')}$)` : '';
          lines.push(`- **Why factor cancellation cannot restore excluded points:** Factoring or canceling a common factor${factorNote} is algebraically valid only where the factor is nonzero. At any point where the original denominator is $0$, the original expression involves division by zero and remains permanently undefined.`);
        }
        if (tCls.requiresCritique || tCls.primaryTask === 'IDENTIFY_ERRORS') {
          lines.push(`- **Non-reversible step check (squaring):** Squaring both sides of an equation ($A = B \\implies A^2 = B^2$) is not an equivalence transformation; it also introduces extraneous solutions satisfying $A = -B$ unless verified directly in the unsimplified original equation.`);
        }
        if (hasExcl) {
          for (const c of primary.excludedCandidates) {
            const rawValStr = String(c.value || '');
            const alreadyAssigned = rawValStr.includes('=');
            const cDisp = c.latex
              ? (alreadyAssigned ? `$${c.latex}$` : `$${v} = ${c.latex}$`)
              : (alreadyAssigned ? `$${toCleanMathDisplay(rawValStr)}$` : `$${v} = ${toCleanMathDisplay(rawValStr)}$`);
            let cleanReason = String(c.reason || '').replace(/!=/g, '\\neq').replace(/<=/g, '\\le').replace(/>=/g, '\\ge');
            cleanReason = cleanReason.replace(/substitution yields\s+(.+?)(\)?)$/i, (_, exprPair, closeP) => `substitution yields $${toCleanMathDisplay(exprPair.trim())}$${closeP || ''}`);
            lines.push(`- **Rejected candidate ${cDisp}:** ${cleanReason}.`);
          }
        }
        if (primary.derivationSteps && primary.derivationSteps.length > 0) {
          for (const st of primary.derivationSteps) {
            lines.push(`- ${st}`);
          }
        }
        lines.push(`- **Verified solution in the original equation:** $${primary.exactLatex}$ satisfies every domain restriction and yields equality on both sides.`);
      } else {
        lines.push(`Solving $${toCleanMathDisplay(expr)}$ for $${v}$:`);
        if (primary.derivationSteps && primary.derivationSteps.length > 0) {
          lines.push('');
          for (const st of primary.derivationSteps) {
            lines.push(`- ${st}`);
          }
        } else if (primary.formattedResult && primary.formattedResult !== primary.exactAnswer) {
          lines.push('');
          lines.push(`- ${primary.formattedResult}`);
        }
      }
    } else if (primary.derivationSteps && primary.derivationSteps.length > 0) {
      for (const st of primary.derivationSteps) {
        lines.push(`- ${st}`);
      }
    } else {
      lines.push(`- ${primary.formattedResult || primary.exactAnswer}`);
    }
    lines.push('');
    lines.push(`$$\\boxed{${primary.exactLatex}}$$`);

    return {
      content: lines.join('\n'),
      source: 'SPECIALIST_CAS_RECOVERY',
      title: `Verified ${primary.domain || 'Mathematical'} Solution (${op})`
    };
  }

  // Format Preflight Deterministic Facts cleanly
  if (primary.source === 'PREFLIGHT_FACTS') {
    lines.push("Here's the verified calculation:");
    lines.push('');
    if (primary.derivationSteps && primary.derivationSteps.length > 0) {
      for (const st of primary.derivationSteps) {
        lines.push(`- ${st}`);
      }
      lines.push('');
    } else {
      lines.push(`- ${primary.summary}`);
      lines.push('');
    }
    if (!tutorMode) {
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
    }
    return {
      content: lines.join('\n'),
      source: 'PREFLIGHT_FACTS_RECOVERY',
      title: `Verified Result (${primary.kind})`
    };
  }

  // Format Verifier-Proven Ground Truth cleanly ("Prove Wrong -> Produce Right")
  if (primary.source === 'VERIFIER_CAS') {
    if (primary.kind === 'DERIVATIVE') {
      const v = primary.variable || 'x';
      const dOp = primary.order === 2 ? `\\frac{d^2}{d${v}^2}` : `\\frac{d}{d${v}}`;
      lines.push("Here's the verified derivative:");
      lines.push('');
      if (primary.expression) {
        lines.push(`$$${dOp}\\left[${toCleanMathDisplay(primary.expression)}\\right] = ${primary.exactLatex}$$`);
        lines.push('');
      }
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Derivative'
      };
    }

    if (primary.kind === 'INTEGRAL') {
      const v = primary.variable || 'x';
      lines.push("Here's the verified antiderivative:");
      lines.push('');
      if (primary.expression) {
        lines.push(`$$\\int ${toCleanMathDisplay(primary.expression)}\\, d${v} = ${primary.exactLatex}$$`);
        lines.push('');
      }
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Integral'
      };
    }

    if (primary.kind === 'LIMIT') {
      const v = primary.variable || 'x';
      lines.push("Here's the verified limit:");
      lines.push('');
      if (primary.expression) {
        lines.push(`$$\\lim_{${v} \\to ${primary.target}} ${toCleanMathDisplay(primary.expression)} = ${primary.exactLatex}$$`);
        lines.push('');
      }
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Limit'
      };
    }

    if (primary.kind === 'EQUATION_SOLUTION') {
      // Never overwrite an inequality prompt with a single auxiliary critical-point root (e.g. x - 1 = 0 -> x = 1)
      const isInequalityUserPrompt = Boolean(
        userPrompt &&
        /(?:<=|>=|<|>|\\le(?:q)?\b|\\ge(?:q)?\b|≤|≥)/.test(userPrompt) &&
        !/(?<![<>!])=(?!=)/.test(userPrompt)
      );
      if (isInequalityUserPrompt) {
        return null;
      }
      lines.push("Here's the complete verified solution set:");
      lines.push('');
      if (primary.expression) {
        lines.push(`For $${toCleanMathDisplay(primary.expression)}$:`);
        lines.push('');
      }
      lines.push(`$$${primary.exactLatex}$$`);
      lines.push('');
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Equation Solution'
      };
    }

    if (primary.kind === 'EQUATION_NO_SOLUTION') {
      lines.push("Here's the verified result:");
      lines.push('');
      if (primary.expression) {
        lines.push(`Checking the domain and original equation $${toCleanMathDisplay(primary.expression)}$ shows that no real value satisfies the equation (any algebraic candidate is excluded by the domain or extraneous).`);
        lines.push('');
      }
      lines.push(`Therefore, there is **no solution**.`);
      lines.push('');
      lines.push(`$$\\boxed{\\text{No solution}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified No Solution'
      };
    }

    if (primary.kind === 'SUBSTITUTION') {
      const bindStr = Object.entries(primary.bindings || {}).map(([k, v]) => `$${k} = ${v}$`).join(', ');
      lines.push("Here's the verified substitution evaluation:");
      lines.push('');
      if (primary.expression) {
        lines.push(`Substituting ${bindStr} into $${toCleanMathDisplay(primary.expression)}$ gives:`);
        lines.push('');
      }
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Substitution'
      };
    }

    if (primary.kind === 'ARITHMETIC') {
      const exprClean = String(primary.expression || '').replace(/=.*$/, '').trim();
      lines.push("Here's the verified calculation:");
      lines.push('');
      if (exprClean) {
        lines.push(`$$${toCleanMathDisplay(exprClean)} = ${primary.exactLatex}$$`);
        lines.push('');
      }
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: 'Verified Arithmetic Calculation'
      };
    }

    if (primary.kind === 'PROBABILITY' || primary.kind === 'PHYSICS' || primary.kind === 'IMPROPER_INTEGRAL' || primary.kind === 'SIMPLIFICATION') {
      lines.push("Here's the verified result:");
      lines.push('');
      lines.push(`- ${primary.summary}`);
      if (primary.domainRestrictions && primary.domainRestrictions.length > 0) {
        lines.push(`- Domain restrictions: ${primary.domainRestrictions.join(', ')}`);
      }
      lines.push('');
      lines.push(`$$\\boxed{${primary.exactLatex}}$$`);
      return {
        content: lines.join('\n'),
        source: 'VERIFIER_GROUND_TRUTH_RECOVERY',
        title: `Verified ${primary.kind}`
      };
    }
  }

  return null;
}

module.exports = {
  toCleanMathDisplay,
  extractVerifiedGroundTruth,
  formatTruthForRevisionPrompt,
  buildCertifiedResponseFromTruth
};
