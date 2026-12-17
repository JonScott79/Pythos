/**
 * server/extractors/proofAndDomainExtractors.js
 *
 * Modular claim extractors for:
 * 1. Counterexample refutation claims (e.g. "Prove or disprove: sin(x)+cos(x)=1" -> x = pi/4)
 * 2. Inequality & interval solution-set claims (e.g. "(x-1)(x+3)/(x-2) >= 0" -> [-3,1] U (2,oo))
 */

function stripLatexDelimiters(str) {
  return String(str || '')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCounterexampleRefutationClaims({ text, promptStr, normalizeSymbolicSide }) {
  const out = [];
  if (!text || !promptStr) return out;

  const promptClean = stripLatexDelimiters(promptStr);
  const respClean = stripLatexDelimiters(text);

  // Check if response refutes / disproves an identity or universal equation claim
  const responseRefutes = /\b(?:not\s+an\s+identity|false\b|disprov(?:e|ed|en|ing)|does\s+not\s+hold(?:\s+(?:for\s+all|identically|in\s+general))?|fails?\s+(?:at|for|when)|counterexample|not\s+true\s+(?:for\s+all|in\s+general)|not\s+identically\s+equal)\b/i.test(respClean);
  const promptAsksIdentityOrProve = /\b(?:prove\s+or\s+disprove|is\s+(?:this|the\s+following)?.*identity|true\s+for\s+all|identically\s+equal|verify\s+(?:whether|if)|determine\s+(?:whether|if))\b/i.test(promptClean);

  if (!responseRefutes) return out;

  // Extract candidate equation "LHS = RHS" from prompt
  let eqCandidate = null;
  const delimMatches = [...String(promptStr).matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
  for (const m of delimMatches) {
    const inner = (m[1] || m[2] || m[3] || m[4] || '').trim();
    if (inner.includes('=') && !/[<>≤≥]|\\neq|\\le|\\ge/.test(inner)) {
      eqCandidate = inner;
      break;
    }
  }
  if (!eqCandidate && promptClean.includes('=')) {
    const eqM = promptClean.match(/(?:prove\s+or\s+disprove|verify\s+(?:whether|if)|is)\s*:?\s*([^?.!\n=]+?=[^?.!\n=]+?)(?:\s+(?:an\s+identity|true|valid|for\s+all)|[?.!\n]|$)/i) ||
                promptClean.match(/([a-zA-Z0-9\\{}()^+\-*/\s]+=[a-zA-Z0-9\\{}()^+\-*/\s]+)/);
    if (eqM && eqM[1]) eqCandidate = eqM[1].trim();
  }
  if (!eqCandidate || !promptAsksIdentityOrProve && !/\bcounterexample\b/i.test(respClean)) return out;

  const eqSides = eqCandidate.split('=');
  if (eqSides.length !== 2) return out;
  const lhsRaw = eqSides[0]
    .replace(/^(?:(?:please|can\s+you)\s+)?(?:since|because|given(?:\s+that)?|if|suppose(?:\s+that)?|assuming(?:\s+that)?|assume(?:\s+that)?|let|whether|that|the\s+(?:claim|statement|equation|identity)\s+that|prove\s+or\s+disprove|verify\s+(?:whether|if)|is)\s*:?\s*/i, '')
    .trim();
  const rhsRaw = eqSides[1].trim();
  if (!lhsRaw || !rhsRaw) return out;

  const normLhs = normalizeSymbolicSide(lhsRaw);
  const normRhs = normalizeSymbolicSide(rhsRaw);
  if (!normLhs || !normRhs) return out;

  // Identify all free variables (default x or theta)
  const reserved = new Set(['sin', 'cos', 'tan', 'sec', 'csc', 'cot', 'arcsin', 'arccos', 'arctan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'log', 'ln', 'exp', 'sqrt', 'abs', 'pi', 'e']);
  const varsFound = [...new Set(
    (`${normLhs} ${normRhs}`.match(/\b(?:theta|alpha|beta|gamma|phi|[a-zA-Z])\b/g) || [])
      .filter(v => !reserved.has(v.toLowerCase()))
  )];
  const varList = varsFound.length > 0 ? varsFound : ['x'];
  const varName = varList[0];

  const extractBestPointForVar = (vName) => {
    const vEsc = vName === 'theta' ? '(?:\\\\theta|θ|theta)' : vName;
    const ptPatterns = [
      new RegExp(`(?:counterexample|take|let|try|choose|test|pick|for|at|when|substitut(?:e|ing)|plug(?:ging)?\\s+in|evaluating\\s+at|shown\\s+by)[^\\n]{0,65}\\b${vEsc}\\s*=\\s*([-+]?(?:\\\\(?:d|t)?frac\\{[^{}]+\\}\\{[^{}]+\\}|\\\\pi\\s*(?:\\/\\s*\\d+)?|[-+]?\\d+(?:\\.\\d+)?(?:\\s*\\*?\\s*(?:\\\\pi|pi|π))?(?:\\s*\\/\\s*\\d+)?|\\\\sqrt\\{[^{}]+\\}|sqrt\\([^)]+\\)))`, 'gi'),
      new RegExp(`\\b${vEsc}\\s*=\\s*([-+]?(?:\\\\(?:d|t)?frac\\{[^{}]+\\}\\{[^{}]+\\}|\\\\pi\\s*(?:\\/\\s*\\d+)?|[-+]?\\d+(?:\\.\\d+)?(?:\\s*\\*?\\s*(?:\\\\pi|pi|π))?(?:\\s*\\/\\s*\\d+)?))`, 'gi')
    ];

    const candidatePoints = [];
    const seenPts = new Set();
    for (const pat of ptPatterns) {
      let m;
      while ((m = pat.exec(text)) !== null) {
        const rawPt = (m[1] || '').trim().replace(/[.,;:]+$/, '');
        if (!rawPt) continue;
        // Avoid picking up a solution point when sentence explicitly says "holds at x = 0" or "happens to hold at x = 0"
        const ctxBefore = text.slice(Math.max(0, m.index - 60), m.index).toLowerCase();
        const ctxAfter = text.slice(m.index + m[0].length, Math.min(text.length, m.index + m[0].length + 60)).toLowerCase();
        if (/\b(?:holds?|works?|agrees?|equals?|true|satisf(?:y|ies))\s+(?:at|for|when)\s*$/i.test(ctxBefore) &&
            !/\b(?:counterexample|fails?|false|does\s+not|doesn'?t|disprov)/i.test(ctxAfter)) {
          continue;
        }
        const normPt = normalizeSymbolicSide(rawPt);
        if (normPt && !seenPts.has(normPt) && !/[a-zA-Z]/.test(normPt.replace(/\b(?:pi|sqrt|sin|cos|tan|exp|log|e)\b/gi, ''))) {
          seenPts.add(normPt);
          candidatePoints.push({ rawPt, normPt });
        }
      }
      if (candidatePoints.length > 0) break;
    }
    return candidatePoints[0] || null;
  };

  if (varList.length === 1) {
    const chosen = extractBestPointForVar(varName);
    if (!chosen) return out;
    out.push({
      domain: 'algebra',
      claim_type: 'counterexample_refutation',
      raw_match: `Counterexample ${varName} = ${chosen.rawPt} for ${lhsRaw} = ${rhsRaw}`,
      data: {
        lhs: normLhs,
        rhs: normRhs,
        equation: `${normLhs} = ${normRhs}`,
        variable: varName,
        point: chosen.normPt,
        forceSympy: true,
        userPrompt: promptStr
      },
      userPrompt: promptStr
    });
    return out;
  }

  // Multi-variable counterexample (e.g. a = 9, b = 16 for sqrt(a+b) = sqrt(a) + sqrt(b))
  const pointsMap = {};
  const rawBindings = [];
  for (const v of varList) {
    const chosen = extractBestPointForVar(v);
    if (!chosen) return out; // Must have concrete bindings for all free variables
    pointsMap[v] = chosen.normPt;
    rawBindings.push(`${v} = ${chosen.rawPt}`);
  }
  out.push({
    domain: 'algebra',
    claim_type: 'counterexample_refutation',
    raw_match: `Counterexample ${rawBindings.join(', ')} for ${lhsRaw} = ${rhsRaw}`,
    data: {
      lhs: normLhs,
      rhs: normRhs,
      equation: `${normLhs} = ${normRhs}`,
      variable: varName,
      point: pointsMap[varName],
      points: pointsMap,
      forceSympy: true,
      userPrompt: promptStr
    },
    userPrompt: promptStr
  });
  return out;
}

function normalizeInequalityLatex(raw, normalizeSymbolicSide) {
  let s = String(raw || '').trim();
  s = s
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\left\|([^|]+)\\right\|/g, 'Abs($1)')
    .replace(/\|([^|]+)\|/g, 'Abs($1)')
    .replace(/\\left|\\right|\\bigl|\\bigr|\\Bigl|\\Bigr/g, '')
    .replace(/\\ge(?:q)?\b|≥/g, '>=')
    .replace(/\\le(?:q)?\b|≤/g, '<=')
    .replace(/\\gt\b/g, '>')
    .replace(/\\lt\b/g, '<')
    .replace(/\u2212/g, '-')
    .trim();

  const opM = s.match(/(<=|>=|<|>)/);
  if (!opM) return null;
  const op = opM[1];
  const lhsRaw = s.slice(0, opM.index).trim();
  const rhsRaw = s.slice(opM.index + op.length).trim();
  if (!lhsRaw || !rhsRaw) return null;

  const normLhs = normalizeSymbolicSide(lhsRaw);
  const normRhs = normalizeSymbolicSide(rhsRaw);
  if (!normLhs || !normRhs) return null;
  return `${normLhs} ${op} ${normRhs}`;
}

function cleanProposedIntervalSpec(raw) {
  let s = String(raw || '').trim();
  s = s
    .replace(/\\boxed\{([\s\S]*)\}/, '$1')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, '')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\\text\s*\{\s*or\s*\}/gi, ' U ')
    .replace(/\\cup\b|∪/g, ' U ')
    .replace(/\\infty\b|∞/g, 'oo')
    .replace(/\\ge(?:q)?\b|≥/g, '>=')
    .replace(/\\le(?:q)?\b|≤/g, '<=')
    .replace(/\\ne(?:q)?\b|≠/g, '!=')
    .replace(/\\in\b|∈/g, ' in ')
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)')
    .replace(/\u2212/g, '-')
    .replace(/[.,;:]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function extractInequalitySolutionClaims({ text, promptStr, normalizeSymbolicSide, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  // Skip calculus/derivative/integral/ODE/domain-condition prompts where ">" is a side condition (e.g. "for x > 0")
  if (/\b(?:differentiate|derivative|integrate|integral|limit|lim_|sum_|series|dy\/dx|differential\s+equation|eigenvalue|determinant|prove\s+or\s+disprove)\b/i.test(promptStr)) {
    return out;
  }

  // Extract inequality from prompt
  let rawIneq = null;
  const promptDelims = [...String(promptStr).matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
  for (const m of promptDelims) {
    const inner = (m[1] || m[2] || m[3] || m[4] || '').trim();
    if (/(?:<=|>=|<|>|\\le(?:q)?\b|\\ge(?:q)?\b|≤|≥)/.test(inner) && !/(?<![<>!])=(?!=)/.test(inner)) {
      rawIneq = inner;
      break;
    }
  }
  if (!rawIneq) {
    const stripped = stripLatexDelimiters(promptStr)
      .replace(/^(?:please\s+|can\s+you\s+)?(?:solve|find\s+(?:all\s+(?:real\s+)?)?(?:solutions?\s+(?:to|of|for)|the\s+solution\s+set\s+(?:of|to|for)))\s*(?:the\s+inequality\s*)?:?\s*/i, '')
      .replace(/[?.!]+$/, '')
      .trim();
    if (/(?:<=|>=|<|>|\\le(?:q)?\b|\\ge(?:q)?\b|≤|≥)/.test(stripped) &&
        !/(?<![<>!])=(?!=)/.test(stripped) &&
        !/\b(?:for|with|where|given)\s+[a-zA-Z]\s*(?:>|<|>=|<=)\s*0$/i.test(stripped)) {
      rawIneq = stripped;
    }
  }
  if (!rawIneq) return out;

  const normIneq = normalizeInequalityLatex(rawIneq, normalizeSymbolicSide);
  if (!normIneq) return out;

  const reserved = new Set(['abs', 'sqrt', 'sin', 'cos', 'tan', 'log', 'ln', 'exp', 'pi', 'oo']);
  const varsFound = [...new Set((normIneq.match(/\b[a-zA-Z]\b/g) || []).filter(v => !reserved.has(v.toLowerCase())))];
  if (varsFound.length !== 1) return out;
  const varName = varsFound[0];

  // Extract proposed solution set from response: prefer last \boxed{...}, else final interval/compound inequality
  let proposedSpec = null;
  const boxedMatches = extractBoxedMatches(text);
  if (boxedMatches.length > 0) {
    const lastBox = cleanProposedIntervalSpec(boxedMatches[boxedMatches.length - 1].content);
    if (/(?:[\[\(]\s*[^,\[\(]+,\s*[^\]\)]+[\]\)]|<=|>=|<|>|no\s+solution|empty|all\s+real)/i.test(lastBox)) {
      proposedSpec = lastBox;
    }
  }

  if (!proposedSpec) {
    // Check last delimited math blocks in reverse order for interval union or compound inequality
    const respDelims = [...String(text).matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
    for (let i = respDelims.length - 1; i >= 0; i--) {
      const inner = cleanProposedIntervalSpec(respDelims[i][1] || respDelims[i][2] || respDelims[i][3] || respDelims[i][4] || '');
      if (/(?:[\[\(]\s*[-+]?(?:\d|oo|sqrt|\()[^,\[\(]*,\s*[-+]?(?:\d|oo|sqrt|\()[^\]\)]*[\]\)]|^[-+]?\d+(?:\/\d+)?\s*(?:<=|<)\s*[a-zA-Z]\s*(?:<=|<)\s*[-+]?\d+(?:\/\d+)?$)/i.test(inner)) {
        proposedSpec = inner;
        break;
      }
    }
  }

  if (!proposedSpec) return out;

  out.push({
    domain: 'algebra',
    claim_type: 'inequality_solution',
    raw_match: `${rawIneq} => ${proposedSpec}`,
    data: {
      inequality: normIneq,
      variable: varName,
      proposed_intervals: proposedSpec,
      forceSympy: true,
      userPrompt: promptStr
    },
    userPrompt: promptStr
  });
  return out;
}

module.exports = {
  extractCounterexampleRefutationClaims,
  extractInequalitySolutionClaims
};
