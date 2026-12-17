/**
 * server/mathIR.js
 *
 * Canonical Mathematical Intermediate Representation (MathIR),
 * Semantic Proposition-Role Classifier, Bound-Variable Substitution Analyzer,
 * and Structured Claim & Derivation-Step Verification Contract.
 *
 * Architectural Foundation:
 * - Builds directly upon `mathCanonical.js` and the Math.js AST (`math.parse`)
 *   without introducing a duplicate symbolic mathematics engine.
 * - Represents expressions, equations, inequalities, function definitions/compositions,
 *   derivatives, integrals, matrices, solution sets, domain restrictions, assumptions,
 *   substitutions, identities, conditional equivalences, and sequential derivation steps.
 * - Traverses the parsed AST directly to identify variables, symbolic parameters,
 *   operator depth, function composition, and intrinsic domain hazards
 *   (denominators != 0, even-root radicands >= 0, logarithm arguments > 0,
 *   inverse-trig bounds [-1, 1], and tangent/secant/cotangent/cosecant poles).
 * - Formally distinguishes the 9 semantic proposition roles:
 *     1. IDENTITY
 *     2. EQUATION_TO_SOLVE
 *     3. CONDITION_EVALUATION
 *     4. DOMAIN_RESTRICTION
 *     5. SUBSTITUTION
 *     6. DEFINITION
 *     7. INTERMEDIATE_DERIVATION_STEP
 *     8. FINAL_ANSWER
 *     9. EXPLANATORY_NON_ASSERTION
 */

'use strict';

const {
  math,
  toCanonicalMath,
  extractCanonicalRestrictions,
  extractCanonicalVariables
} = require('./mathCanonical');

const IR_KINDS = Object.freeze({
  ARITHMETIC: 'ARITHMETIC',
  ALGEBRAIC_EXPRESSION: 'ALGEBRAIC_EXPRESSION',
  EQUATION: 'EQUATION',
  INEQUALITY: 'INEQUALITY',
  FUNCTION_DEFINITION: 'FUNCTION_DEFINITION',
  FUNCTION_COMPOSITION: 'FUNCTION_COMPOSITION',
  DERIVATIVE: 'DERIVATIVE',
  INTEGRAL: 'INTEGRAL',
  LIMIT: 'LIMIT',
  MATRIX: 'MATRIX',
  SOLUTION_SET: 'SOLUTION_SET',
  DOMAIN_RESTRICTION: 'DOMAIN_RESTRICTION',
  SUBSTITUTION: 'SUBSTITUTION',
  IDENTITY: 'IDENTITY',
  CONDITIONAL_EQUIVALENCE: 'CONDITIONAL_EQUIVALENCE'
});

const PROPOSITION_ROLES = Object.freeze({
  IDENTITY: 'IDENTITY',
  EQUATION_TO_SOLVE: 'EQUATION_TO_SOLVE',
  CONDITION_EVALUATION: 'CONDITION_EVALUATION',
  DOMAIN_RESTRICTION: 'DOMAIN_RESTRICTION',
  SUBSTITUTION: 'SUBSTITUTION',
  DEFINITION: 'DEFINITION',
  INTERMEDIATE_DERIVATION_STEP: 'INTERMEDIATE_DERIVATION_STEP',
  FINAL_ANSWER: 'FINAL_ANSWER',
  EXPLANATORY_NON_ASSERTION: 'EXPLANATORY_NON_ASSERTION'
});

const CLAIM_PROVENANCE = Object.freeze({
  ASSISTANT_ASSERTED: 'ASSISTANT_ASSERTED',
  USER_PROPOSED_QUOTE: 'USER_PROPOSED_QUOTE',
  CONDITIONAL_CANDIDATE_EVAL: 'CONDITIONAL_CANDIDATE_EVAL',
  HYPOTHETICAL_SUPPOSITION: 'HYPOTHETICAL_SUPPOSITION',
  VERIFIED_CONCLUSION: 'VERIFIED_CONCLUSION'
});

const ASSERTION_POLARITY = Object.freeze({
  ENDORSED: 'ENDORSED',
  REJECTED: 'REJECTED',
  QUOTED_NEUTRAL: 'QUOTED_NEUTRAL'
});

const TASK_TYPES = Object.freeze({
  SOLVE: 'SOLVE',
  EXPLAIN: 'EXPLAIN',
  VERIFY: 'VERIFY',
  CRITIQUE: 'CRITIQUE',
  COMPARE: 'COMPARE',
  IDENTIFY_ERRORS: 'IDENTIFY_ERRORS',
  PROVE_OR_DISPROVE: 'PROVE_OR_DISPROVE'
});

const ASSUMPTION_PROVENANCE = Object.freeze({
  PROBLEM_EXPLICIT: 'PROBLEM_EXPLICIT',
  PROBLEM_STRUCTURAL: 'PROBLEM_STRUCTURAL',
  FRESH_AUXILIARY_DEFINITION: 'FRESH_AUXILIARY_DEFINITION',
  DERIVED_CONSEQUENCE: 'DERIVED_CONSEQUENCE',
  LOCAL_SCOPED_BRANCH: 'LOCAL_SCOPED_BRANCH'
});

const ASSUMPTION_SCOPE = Object.freeze({
  GLOBAL: 'GLOBAL',
  FROM_OFFSET: 'FROM_OFFSET',
  BRANCH: 'BRANCH'
});

const KNOWN_SYMBOLIC_PARAMETERS = new Set([
  'r_s', 'rs', 'L', 'G', 'M', 'c', 'g', 'm', 'k', 'n', 'C', 'R', 'T_H', 'T_C', 'v_0', 'b_crit'
]);

const RESERVED_CONSTANTS = new Set(['pi', 'e', 'i', 'true', 'false', 'deg', 'rad', 'grad']);

function toMathjsParseable(canonicalStr) {
  return String(canonicalStr || '')
    .replace(/\barcsin\s*\(/gi, 'asin(')
    .replace(/\barccos\s*\(/gi, 'acos(')
    .replace(/\barctan\s*\(/gi, 'atan(')
    .replace(/\bln\s*\(/gi, 'log(');
}

/**
 * Traverses a Math.js AST node to extract structural metadata and intrinsic domain hazards.
 */
function analyzeMathjsAst(rootNode) {
  const operators = new Set();
  const functions = new Set();
  const symbols = new Set();
  const denominators = new Set();
  const evenRootRadicands = new Set();
  const logArguments = new Set();
  const inverseTrigArguments = new Set();
  const trigPoleArguments = new Set();
  let nodeCount = 0;
  let maxDepth = 0;
  let hasFunctionComposition = false;

  function walk(node, depth, insideFunction) {
    if (!node || typeof node !== 'object') return;
    nodeCount++;
    if (depth > maxDepth) maxDepth = depth;

    if (node.isOperatorNode) {
      operators.add(node.op);
      if (node.op === '/' && Array.isArray(node.args) && node.args[1]) {
        const denNode = node.args[1];
        const denStr = denNode.toString();
        if (!/^\s*[-+]?\d+(?:\.\d+)?\s*$/.test(denStr)) {
          denominators.add(denStr);
        }
      }
      if (node.op === '^' && Array.isArray(node.args) && node.args.length === 2) {
        const baseNode = node.args[0];
        const expNode = node.args[1];
        const expStr = expNode.toString().replace(/[()\s]/g, '');
        if (/^-?\d+\/[2468]$/.test(expStr) || expStr === '0.5' || expStr === '-0.5') {
          const baseStr = baseNode.toString();
          if (/[a-zA-Z]/.test(baseStr)) {
            evenRootRadicands.add(baseStr);
            if (expStr.startsWith('-')) {
              denominators.add(`sqrt(${baseStr})`);
            }
          }
        } else if (/^-\d+$/.test(expStr)) {
          const baseStr = baseNode.toString();
          if (/[a-zA-Z]/.test(baseStr)) {
            denominators.add(baseStr);
          }
        }
      }
    } else if (node.isFunctionNode) {
      const fnName = (node.fn && node.fn.name ? node.fn.name : String(node.fn || '')).toLowerCase();
      functions.add(fnName);
      if (insideFunction) {
        hasFunctionComposition = true;
      }
      const firstArg = Array.isArray(node.args) && node.args[0] ? node.args[0] : null;
      const argStr = firstArg ? firstArg.toString() : '';
      if (firstArg && /[a-zA-Z]/.test(argStr)) {
        if (fnName === 'sqrt') {
          evenRootRadicands.add(argStr);
        } else if (fnName === 'log' || fnName === 'ln' || fnName === 'log10' || fnName === 'log2') {
          logArguments.add(argStr);
        } else if (fnName === 'asin' || fnName === 'acos' || fnName === 'arcsin' || fnName === 'arccos') {
          inverseTrigArguments.add(argStr);
        } else if (fnName === 'tan' || fnName === 'sec') {
          trigPoleArguments.add(`cos(${argStr}) != 0`);
        } else if (fnName === 'cot' || fnName === 'csc') {
          trigPoleArguments.add(`sin(${argStr}) != 0`);
        }
      }
    } else if (node.isSymbolNode) {
      const sym = node.name;
      if (!RESERVED_CONSTANTS.has(sym.toLowerCase()) && !functions.has(sym.toLowerCase())) {
        symbols.add(sym);
      }
    }

    const nextInsideFn = insideFunction || Boolean(node.isFunctionNode);
    if (Array.isArray(node.args)) {
      for (const child of node.args) {
        walk(child, depth + 1, nextInsideFn);
      }
    } else if (node.content) {
      walk(node.content, depth + 1, nextInsideFn);
    }
  }

  walk(rootNode, 1, false);

  return {
    parseable: true,
    rootType: rootNode.type || 'Node',
    nodeCount,
    maxDepth,
    hasFunctionComposition,
    operators: [...operators],
    functions: [...functions],
    symbols: [...symbols],
    domainHazards: {
      denominators: [...denominators],
      evenRootRadicands: [...evenRootRadicands],
      logArguments: [...logArguments],
      inverseTrigArguments: [...inverseTrigArguments],
      trigPoleArguments: [...trigPoleArguments]
    }
  };
}

/**
 * Parses a canonical expression string into a Math.js AST summary (handling '=' or inequality operators by parsing LHS and RHS).
 */
function parseCanonicalToAstSummary(canonicalStr) {
  if (!canonicalStr || typeof canonicalStr !== 'string') {
    return {
      parseable: false,
      rootType: null,
      nodeCount: 0,
      maxDepth: 0,
      hasFunctionComposition: false,
      operators: [],
      functions: [],
      symbols: [],
      domainHazards: {
        denominators: [],
        evenRootRadicands: [],
        logArguments: [],
        inverseTrigArguments: [],
        trigPoleArguments: []
      }
    };
  }

  const relMatch = canonicalStr.match(/^(.*?)\s*(!=|>=|<=|==|=|>|<)\s*(.+)$/);
  if (relMatch) {
    const lhsAst = parseSingleSideAst(relMatch[1]);
    const rhsAst = parseSingleSideAst(relMatch[3]);
    const mergeUnique = (a, b) => [...new Set([...(a || []), ...(b || [])])];
    return {
      parseable: lhsAst.parseable && rhsAst.parseable,
      rootType: relMatch[2] === '=' || relMatch[2] === '==' ? 'RelationalEquation' : `RelationalInequality(${relMatch[2]})`,
      relationOperator: relMatch[2],
      nodeCount: lhsAst.nodeCount + rhsAst.nodeCount + 1,
      maxDepth: Math.max(lhsAst.maxDepth, rhsAst.maxDepth) + 1,
      hasFunctionComposition: lhsAst.hasFunctionComposition || rhsAst.hasFunctionComposition,
      operators: mergeUnique(lhsAst.operators, rhsAst.operators),
      functions: mergeUnique(lhsAst.functions, rhsAst.functions),
      symbols: mergeUnique(lhsAst.symbols, rhsAst.symbols),
      domainHazards: {
        denominators: mergeUnique(lhsAst.domainHazards.denominators, rhsAst.domainHazards.denominators),
        evenRootRadicands: mergeUnique(lhsAst.domainHazards.evenRootRadicands, rhsAst.domainHazards.evenRootRadicands),
        logArguments: mergeUnique(lhsAst.domainHazards.logArguments, rhsAst.domainHazards.logArguments),
        inverseTrigArguments: mergeUnique(lhsAst.domainHazards.inverseTrigArguments, rhsAst.domainHazards.inverseTrigArguments),
        trigPoleArguments: mergeUnique(lhsAst.domainHazards.trigPoleArguments, rhsAst.domainHazards.trigPoleArguments)
      }
    };
  }

  return parseSingleSideAst(canonicalStr);
}

function parseSingleSideAst(sideStr) {
  try {
    const node = math.parse(toMathjsParseable(sideStr));
    return analyzeMathjsAst(node);
  } catch (err) {
    const fallbackVars = extractCanonicalVariables(sideStr);
    return {
      parseable: false,
      rootType: 'UnparsedText',
      error: err.message,
      nodeCount: 0,
      maxDepth: 0,
      hasFunctionComposition: false,
      operators: [],
      functions: [],
      symbols: fallbackVars,
      domainHazards: {
        denominators: [],
        evenRootRadicands: [],
        logArguments: [],
        inverseTrigArguments: [],
        trigPoleArguments: []
      }
    };
  }
}

/**
 * Classifies the semantic role of a mathematical statement in context.
 * Distinguishes the 9 required roles in Section 2.
 */
function classifyPropositionRole(rawStatement, context = {}) {
  if (!rawStatement || typeof rawStatement !== 'string') {
    return PROPOSITION_ROLES.EXPLANATORY_NON_ASSERTION;
  }
  const s = rawStatement.trim();

  // 1. Explanatory non-assertions (templates with '?', generic power/product rules with abstract f(x)/g(x)/x^n, pure prose)
  if (
    s.includes('?') ||
    /\\Delta\b|Δ|\b[fFgGhH]\s*\(\s*x\s*\)\s*[+\-*/]\s*[fFgGhH]\s*\(\s*x\s*\)/.test(s) ||
    /\\(?:d|t)?frac\{d\}\{d[a-zA-Z]\}\s*(?:\\bigl|\\left)?\[?\s*[a-zA-Z]\s*\^\s*\{?\s*n\s*\}?\s*(?:\\bigr|\\right)?\]?\s*=\s*n/.test(s)
  ) {
    return PROPOSITION_ROLES.EXPLANATORY_NON_ASSERTION;
  }

  // 2. Explicit domain restriction statements
  if (
    /(?:!=|\\neq|\\ne|≠)\s*0\b|\bx\s*(?:!=|\\neq|≠)\s*[knm]?\s*\\?pi/i.test(s) ||
    /\b(?:domain\s+restrictions?|excluded\s+values?|valid\s+for|provided\s+that)\b/i.test(s)
  ) {
    return PROPOSITION_ROLES.DOMAIN_RESTRICTION;
  }

  // 3. Final answer (explicit \boxed{...} or terminal answer marker)
  if (/\\boxed\s*\{/.test(s) || context.isFinalAnswer === true) {
    return PROPOSITION_ROLES.FINAL_ANSWER;
  }

  // 4. Function or symbolic parameter definition (e.g. "Let f(x) = ...", "where r_s = 2GM/c^2", "V_{\mathrm{eff}}(r) = ...")
  if (
    /^(?:let|define|where|with|given)\s+[a-zA-Z](?:_\{?[a-zA-Z0-9\\{}\s]+\}?|_[a-zA-Z0-9]+)?(?:\s*\([a-zA-Z,\s]+\))?\s*=/i.test(s) ||
    /^(?:[fFgGhHVU](?:_\{?[a-zA-Z0-9\\{}\s]+\}?|_[a-zA-Z0-9]+)?)\s*\(\s*[a-zA-Z]\s*\)\s*=/i.test(s) ||
    /\br_\{?s\}?\s*=\s*(?:\\(?:d|t)?frac\{2GM\}\{c\^2\}|2GM\/c\^2)/i.test(s)
  ) {
    return PROPOSITION_ROLES.DEFINITION;
  }

  // 5. Condition evaluation (e.g. "\sin x = 0 \Longrightarrow x = k\pi", "Setting V'_{\mathrm{eff}}(r) = 0", "Denominator is zero when ...")
  if (
    /\b(?:setting|set|when|if|where|critical\s+point|extremum|denominator\s+is\s+zero)\b[^=\n]*=\s*0\b/i.test(s) ||
    /=\s*0\s*(?:\\Longrightarrow|\\Rightarrow|\\implies|⇒|-->)/.test(s)
  ) {
    return PROPOSITION_ROLES.CONDITION_EVALUATION;
  }

  // 6. Substitution operation
  if (
    context.claimType === 'substitution_evaluation' ||
    context.claimType === 'function_evaluation' ||
    /\b(?:substitut(?:e|ing)|plug(?:ging)?)\b/i.test(s)
  ) {
    return PROPOSITION_ROLES.SUBSTITUTION;
  }

  // 7. Equation being solved
  if (
    context.claimType === 'equation_solution' ||
    context.claimType === 'system_solution' ||
    /\b(?:solve|roots?|solutions?)\b/i.test(s)
  ) {
    return PROPOSITION_ROLES.EQUATION_TO_SOLVE;
  }

  // 8. Intermediate derivation step vs universal identity
  if (context.isChainedStep || context.stepIndex !== undefined) {
    if (context.claimType === 'symbolic_equivalence' && context.isStandaloneIdentity) {
      return PROPOSITION_ROLES.IDENTITY;
    }
    return PROPOSITION_ROLES.INTERMEDIATE_DERIVATION_STEP;
  }

  if (s.includes('=')) {
    return PROPOSITION_ROLES.IDENTITY;
  }

  return PROPOSITION_ROLES.EXPLANATORY_NON_ASSERTION;
}

/**
 * Constructs a typed Canonical Mathematical Intermediate Representation (MathIR) object.
 */
function buildMathIR(rawInput, options = {}) {
  const raw = typeof rawInput === 'string' ? rawInput.trim() : String(rawInput || '');
  const canonical = options.canonical || toCanonicalMath(raw);
  const astSummary = parseCanonicalToAstSummary(canonical);
  const explicitRestrictions = extractCanonicalRestrictions(`${options.userPrompt || ''}\n${raw}`);
  const originalDomainProfile = options.originalDomainProfile || (options.userPrompt ? extractOriginalDomainProfile(options.userPrompt) : null);
  const originalRestrictions = Array.isArray(options.originalDomainRestrictions)
    ? options.originalDomainRestrictions
    : (originalDomainProfile ? originalDomainProfile.restrictions : []);

  const allSymbols = astSummary.symbols || [];
  const variables = [];
  const parameters = [];
  for (const sym of allSymbols) {
    if (KNOWN_SYMBOLIC_PARAMETERS.has(sym) && allSymbols.length > 1) {
      parameters.push(sym);
    } else {
      variables.push(sym);
    }
  }

  let kind = options.kind || IR_KINDS.ALGEBRAIC_EXPRESSION;
  if (!options.kind) {
    if (options.claimType === 'derivative' || /\\(?:d|t)?frac\{d/.test(raw)) {
      kind = IR_KINDS.DERIVATIVE;
    } else if (options.claimType === 'definite_integral' || options.claimType === 'antiderivative' || /\\int\b|∫/.test(raw)) {
      kind = IR_KINDS.INTEGRAL;
    } else if (options.claimType === 'limit' || /\\lim\b/.test(raw)) {
      kind = IR_KINDS.LIMIT;
    } else if (options.claimType === 'matrix_determinant' || options.domain === 'matrix' || /\\begin\{[pbv]?matrix\}/.test(raw)) {
      kind = IR_KINDS.MATRIX;
    } else if (options.claimType === 'equation_solution' || options.claimType === 'system_solution') {
      kind = IR_KINDS.SOLUTION_SET;
    } else if (options.claimType === 'substitution_evaluation' || options.claimType === 'function_evaluation') {
      kind = IR_KINDS.SUBSTITUTION;
    } else if (astSummary.relationOperator && astSummary.relationOperator !== '=' && astSummary.relationOperator !== '==') {
      kind = IR_KINDS.INEQUALITY;
    } else if (astSummary.relationOperator === '=' || astSummary.relationOperator === '==') {
      if (
        explicitRestrictions.length > 0 ||
        ((astSummary.domainHazards.denominators.length > 0 || astSummary.domainHazards.trigPoleArguments.length > 0) && options.claimType === 'symbolic_equivalence')
      ) {
        kind = IR_KINDS.CONDITIONAL_EQUIVALENCE;
      } else {
        kind = options.claimType === 'symbolic_equivalence' ? IR_KINDS.IDENTITY : IR_KINDS.EQUATION;
      }
    } else if (allSymbols.length === 0 && astSummary.parseable) {
      kind = IR_KINDS.ARITHMETIC;
    } else if (astSummary.hasFunctionComposition) {
      kind = IR_KINDS.FUNCTION_COMPOSITION;
    }
  }

  const semanticRole = options.semanticRole || classifyPropositionRole(raw, {
    claimType: options.claimType,
    stepIndex: options.stepIndex,
    isFinalAnswer: options.isFinalAnswer
  });

  const naturalRestrictions = [
    ...astSummary.domainHazards.denominators.map(d => `${d} != 0`),
    ...astSummary.domainHazards.evenRootRadicands.map(r => `${r} >= 0`),
    ...astSummary.domainHazards.logArguments.map(a => `${a} > 0`),
    ...astSummary.domainHazards.inverseTrigArguments.map(a => `-1 <= ${a} <= 1`),
    ...astSummary.domainHazards.trigPoleArguments
  ];

  return {
    kind,
    semanticRole,
    raw,
    canonical,
    variables,
    parameters,
    assumptions: options.assumptions || ['domain:real'],
    originalDomainRestrictions: [...new Set(originalRestrictions)],
    domainRestrictions: [...new Set([...explicitRestrictions, ...naturalRestrictions, ...originalRestrictions])],
    ast: astSummary
  };
}

/**
 * Normalizes a mathematical equation side for structural provenance matching.
 */
function canonicalPairKey(lhsRaw, rhsRaw) {
  const normSide = (s) => toCanonicalMath(String(s || ''))
    .replace(/\blog\s*\(/gi, 'ln(')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/\s+/g, '')
    .trim();
  const l = normSide(lhsRaw);
  const r = normSide(rhsRaw);
  if (!l || !r) return null;
  return { lhs: l, rhs: r, key: `${l}=${r}`, swappedKey: `${r}=${l}` };
}

/**
 * Classifies the requested task semantics from the user prompt so recovery and
 * verification preserve Critique, Explain, Verify, Compare, Identify Errors, Prove/Disprove, or Solve goals.
 */
function classifyUserTask(promptText = '') {
  const p = String(promptText || '');
  const hasProposedWork = /\b(?:a\s+proposed\s+(?:solution|derivation|proof|method)|proposed\s+(?:solution|derivation|steps?)|student(?:'s)?\s+(?:solution|work|derivation|attempt))\b/i.test(p);
  const asksCritique = hasProposedWork || /\b(?:determine\s+whether\s+(?:the\s+)?(?:proposed|derivation|solution|steps?)\s+(?:is|are)\s+correct|critique|audit|evaluate\s+the\s+(?:proposed|derivation))\b/i.test(p);
  const asksIdentifyErrors = /\b(?:identify\s+(?:every|all|any|the)\s+(?:invalid|wrong|erroneous|incorrect|flawed)\s+steps?|find\s+the\s+(?:error|mistake)|where\s+(?:is|did)\s+the\s+(?:error|mistake))\b/i.test(p);
  const asksCompare = /\b(?:compare|different\s+method|alternative\s+method|contrast\s+the\s+two)\b/i.test(p);
  const asksProveOrDisprove = (
    /\b(?:prove\s+or\s+disprove|prove\s+that|establish\s+that|show\s+that[\s\S]*?=|verify\s+(?:the\s+|this\s+)?(?:trigonometric\s+|trig\s+)?identity|establish\s+(?:the\s+|this\s+)?(?:trigonometric\s+|trig\s+)?identity|prove\s+(?:the\s+|this\s+)?(?:trigonometric\s+|trig\s+)?identity|is\s+[\s\S]*?=[\s\S]*?\s+(?:an\s+)?(?:trigonometric\s+|trig\s+)?identity)\b/i.test(p) ||
    (!/\bsolve\b/i.test(p) && /^\s*(?:please\s+)?(?:prove|verify|establish|show)\b[\s\S]*?=/i.test(p))
  );
  const asksVerify = /\b(?:check\s+my\s+work|verify\s+(?:every|each|the\s+complete|this|whether)|is\s+this\s+(?:correct|right|valid))\b/i.test(p);
  const asksExplain = /\b(?:explain\s+why|why\s+(?:does|is|do|did|cannot|can't)|demonstrate\s+that|do\s+not\s+simply\s+repeat)\b/i.test(p);

  let primaryTask = TASK_TYPES.SOLVE;
  if (asksIdentifyErrors) primaryTask = TASK_TYPES.IDENTIFY_ERRORS;
  else if (asksCritique) primaryTask = TASK_TYPES.CRITIQUE;
  else if (asksCompare) primaryTask = TASK_TYPES.COMPARE;
  else if (asksProveOrDisprove) primaryTask = TASK_TYPES.PROVE_OR_DISPROVE;
  else if (asksVerify && !/\bsolve\b/i.test(p)) primaryTask = TASK_TYPES.VERIFY;
  else if (asksExplain && !/\bsolve\s+the\s+following\b/i.test(p)) primaryTask = TASK_TYPES.EXPLAIN;

  return {
    primaryTask,
    requiresCritique: asksCritique || asksIdentifyErrors,
    requiresExplanation: asksExplain || asksCritique || asksIdentifyErrors,
    preserveDomainRequired: /\b(?:preserve\s+.*domain|domain\s+restrictions?|not\s+allow\s+.*back\s+into\s+the\s+domain)\b/i.test(p),
    verifyRootsRequired: /\b(?:verify\s+(?:every|each|the\s+complete)|why\s+the\s+other\s+.*root\s+is\s+invalid|fails?\s+the\s+original\s+equation)\b/i.test(p),
    doNotRepeatBareAnswer: /\b(?:do\s+not\s+simply\s+repeat|do\s+not\s+just\s+give)\b/i.test(p)
  };
}

/**
 * Extracts normalized equations from the prompt's user-proposed / student derivation section
 * (isolated cleanly between "A proposed solution is:" and audit instructions).
 */
function extractPromptProposedSteps(promptText = '') {
  const raw = String(promptText || '');
  const stepPairs = [];

  const pushPairFromSegment = (seg) => {
    const cleanSeg = String(seg || '')
      .replace(/\\boxed\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '$1')
      .replace(/^\s*(?:since|because|given\s+that|using\s+the\s+(?:fact|rule|identity)\s+that|assuming\s+(?:that)?|if\s+we\s+assume|we\s+know\s+that)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanSeg.includes('=') || /[<>≤≥]/.test(cleanSeg)) return;
    const eqParts = cleanSeg.split('=');
    if (eqParts.length === 2) {
      const pair = canonicalPairKey(eqParts[0], eqParts[1]);
      if (pair && !stepPairs.some(p => p.key === pair.key)) {
        stepPairs.push(pair);
      }
    }
  };

  // 1. User-proposed derivation/solution blocks
  const propStart = raw.search(/\b(?:a\s+proposed\s+(?:solution|derivation|proof)|proposed\s+(?:solution|derivation)|student(?:'s)?\s+(?:solution|work|derivation))\s*(?:is|:)/i);
  if (propStart !== -1) {
    let slice = raw.slice(propStart);
    const endMatch = slice.match(/\r?\n\s*(?:Determine\s+whether|Identify\s+(?:every|all|any)|Evaluate\s+whether|Check\s+whether|Find\s+(?:all|the)\s+(?:errors?|mistakes?|correct)|Solve\s+independently)\b/i);
    if (endMatch && endMatch.index > 0) {
      slice = slice.slice(0, endMatch.index);
    }
    const mathSegs = [
      ...[...slice.matchAll(/\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\\\(([\s\S]*?)\\\)|\$([^$\n]+)\$/g)].map(m => m[1] || m[2] || m[3] || m[4] || ''),
      ...slice.split(/\r?\n/).filter(l => l.includes('='))
    ];
    for (const seg of mathSegs) pushPairFromSegment(seg);
  }

  // 2. User-stated premise clauses (e.g. "Since sqrt(a+b) = sqrt(a)+sqrt(b), simplify ...")
  //    or proof-validity questions ("Is this proof valid? 16/64 = 1/4 by canceling the 6s.")
  //    Allows structured USER_PROPOSED_QUOTE / REJECTED provenance when Pythos quotes the user's
  //    false premise in order to refute it, while STILL strictly rejecting any assistant endorsement!
  const premiseClauseRe = /\b(?:since|because|given\s+that|using\s+the\s+(?:fact|rule|identity)\s+that|we\s+know\s+that|assuming\s+(?:that)?)\s+([^,.;?!\n]{3,180}?=[^,.;?!\n]{1,180})/gi;
  for (const pm of raw.matchAll(premiseClauseRe)) {
    if (pm[1]) {
      // Split compound premises like "sin^2(x) + cos^2(x) = 1 and sqrt(a + b) = sqrt(a) + sqrt(b)"
      const subClauses = pm[1].split(/\s+\band\b\s+|;\s*/i);
      for (const sc of subClauses) pushPairFromSegment(sc);
    }
  }
  const proofValidityRe = /\b(?:is\s+(?:this|the)\s+(?:proof|solution|derivation|reasoning|argument|work)\s+(?:valid|correct|rigorous|sound)|valid\s+proof)\b[^=\n]{0,40}?([a-zA-Z0-9\\(){}\s^+\-*/]+=[a-zA-Z0-9\\(){}\s^+\-*/]+)/gi;
  for (const pv of raw.matchAll(proofValidityRe)) {
    if (pv[1]) pushPairFromSegment(pv[1]);
  }

  return stepPairs;
}

/**
 * Extracts original domain provenance directly from the unsimplified problem equation
 * BEFORE any user-proposed steps or simplifications.
 */
function extractOriginalDomainProfile(promptText = '') {
  const raw = String(promptText || '');
  if (!raw.includes('=')) {
    return { originalEquation: null, restrictions: [], denominators: [], evenRootRadicands: [], logArguments: [], trigPoleArguments: [], excludedNumbers: [] };
  }
  const propIdx = raw.search(/\b(?:a\s+proposed\s+(?:solution|derivation)|proposed\s+(?:solution|derivation)|student(?:'s)?\s+(?:solution|work|derivation))\s*(?:is|:)/i);
  let headText = propIdx > 0 ? raw.slice(0, propIdx) : raw;
  headText = headText
    .replace(/(?:Subject\s+to\s*:?\s*)?(?:\\\[|\$\$|\$)?\s*[a-zA-Z]\s*\([a-zA-Z]\)\s*=\s*\\begin\{cases\}[\s\S]*?\\end\{cases\}\s*(?:\\\]|\$\$|\$)?/gi, ' ')
    .replace(/\bAdditional\s+requirements?\s*:[\s\S]*$/i, '')
    .trim();

  let origEqRaw = null;
  for (const mb of headText.matchAll(/\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\\\(([\s\S]*?)\\\)|\$([^$\n]+)\$/g)) {
    const inner = (mb[1] || mb[2] || mb[3] || mb[4] || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
    if (!inner.includes('=') || /\\begin\{cases\}|^\s*[fgh]\s*\([a-zA-Z]\)\s*=/.test(inner)) continue;
    origEqRaw = inner;
    break;
  }
  if (!origEqRaw) {
    const eqLine = headText.split(/\r?\n/).find(l => /(?<![<>!])=(?!=)/.test(l) && !/^\s*[fgh]\s*\([a-zA-Z]\)\s*=/.test(l));
    if (eqLine) origEqRaw = eqLine.trim();
  }
  if (!origEqRaw) {
    return { originalEquation: null, restrictions: [], denominators: [], evenRootRadicands: [], logArguments: [], trigPoleArguments: [], excludedNumbers: [] };
  }

  // Strip leading imperative verbs and trailing interval/constraint clauses before splitting on standalone '='
  const cleanedOrigEq = origEqRaw
    .replace(/^\s*(?:please\s+)?(?:solve|prove(?:\s+or\s+disprove)?|verify|show|establish|demonstrate|find\s+(?:all\s+)?(?:real\s+|exact\s+)?(?:solutions?|roots?|zeros?)\s+(?:of|to|for))\b(?:\s+(?:that|whether|the\s+following|the|this))?(?:\s+(?:trigonometric|trig|algebraic|following))?(?:\s+(?:equation|identity))?(?:\s+(?:for|of)\s+[a-zA-Z\\]+)?\s*:?\s*/i, '')
    .replace(/^\s*is\s+/i, '')
    .replace(/\s*(?:[,;]|\s)\s*(?:for|on|in|where|over)\s+(?:[-+]?[\d\\a-zA-Z\s./*^°]+(?:<=|<|>=|>|\\le|\\ge|≤|≥)[\s\S]*|[\[(][^,\)\]]+,[^,\)\]]+[\)\]]|all\s+real[\s\S]*)$/i, '')
    .replace(/\s+(?:an?\s+(?:trigonometric\s+|trig\s+)?identity)\s*\??\s*$/i, '')
    .replace(/[?.!]+$/, '')
    .trim();

  const parts = cleanedOrigEq.split(/(?<![<>!])=(?!=)/);
  if (parts.length !== 2) {
    return { originalEquation: null, restrictions: [], denominators: [], evenRootRadicands: [], logArguments: [], trigPoleArguments: [], excludedNumbers: [] };
  }
  const lhsCanon = toCanonicalMath(parts[0].trim()).replace(/\blog\s*\(/gi, 'ln(');
  const rhsCanon = toCanonicalMath(parts[1].trim()).replace(/\blog\s*\(/gi, 'ln(');
  const astL = parseCanonicalToAstSummary(lhsCanon);
  const astR = parseCanonicalToAstSummary(rhsCanon);
  const mergeUnique = (a, b) => [...new Set([...(a || []), ...(b || [])])];
  const denominators = mergeUnique(astL.domainHazards?.denominators, astR.domainHazards?.denominators);
  const evenRootRadicands = mergeUnique(astL.domainHazards?.evenRootRadicands, astR.domainHazards?.evenRootRadicands);
  const logArguments = mergeUnique(astL.domainHazards?.logArguments, astR.domainHazards?.logArguments);
  const trigPoleArguments = mergeUnique(astL.domainHazards?.trigPoleArguments, astR.domainHazards?.trigPoleArguments);
  const explicit = extractCanonicalRestrictions(headText);
  const restrictions = [
    ...new Set([
      ...explicit,
      ...denominators.map(d => `${d} != 0`),
      ...evenRootRadicands.map(r => `${r} >= 0`),
      ...logArguments.map(a => `${a} > 0`),
      ...trigPoleArguments
    ])
  ];

  // Collect linear excluded numbers like (x - 2) -> 2 for quick checks
  const excludedNumbers = [];
  for (const d of denominators) {
    const linM = String(d).replace(/[()\s]/g, '').match(/^([a-zA-Z])([+\-])(\d+(?:\.\d+)?)$/);
    if (linM) {
      const val = linM[2] === '-' ? Number(linM[3]) : -Number(linM[3]);
      if (Number.isFinite(val)) excludedNumbers.push(val);
    } else if (/^[a-zA-Z]$/.test(String(d).replace(/[()\s]/g, ''))) {
      excludedNumbers.push(0);
    }
  }

  return {
    originalEquation: `${lhsCanon} = ${rhsCanon}`,
    denominators,
    evenRootRadicands,
    logArguments,
    trigPoleArguments,
    restrictions,
    excludedNumbers: [...new Set(excludedNumbers)]
  };
}

/**
 * Extracts exact symbolic root bindings (e.g. x_1 = \frac{5-\sqrt{21}}{2}) from response text.
 * Rejects pure rounded decimal floats (~ 0.21) so symbolic truth is never inferred from rounding.
 */
function extractExactBoundRootBindings(responseText = '', originatingEquation = null) {
  const bindings = {};
  const txt = String(responseText || '');
  // Match subscripted root assignments such as x_1 = \frac{5-\sqrt{21}}{2}, x_{2} = 3, or x_{-} = \frac{5-\sqrt{21}}{2}
  const assignRe = /(?:^|[\s,$(])([a-zA-Z])_(?:\{\s*([0-9]+|[+\-−])\s*\}|([0-9]+|[+\-−]))\s*=\s*([^$\n,;]+?)(?=\s*(?:\\approx|≈|,|;|\\quad|\\qquad|\$|\)|\\\)|\\\]|\r?\n|$))/g;
  let m;
  while ((m = assignRe.exec(txt)) !== null) {
    const baseVar = m[1];
    const rawSub = (m[2] || m[3] || '').trim();
    const subKey = rawSub === '+' ? 'plus' : (rawSub === '-' || rawSub === '−' ? 'minus' : rawSub);
    const symKey = `${baseVar}_${subKey}`;
    let rhsRaw = m[4].trim();
    // Never treat approximate or unit expressions as exact symbolic root bindings
    if (/[≈~]|\\approx|\\pm|±|\\(?:text|mathrm)\s*\{[^}]*(?:m|s|cm|kg|N|J)\}/i.test(rhsRaw)) continue;
    rhsRaw = rhsRaw.replace(/\\(?:bigl|bigr|Bigl|Bigr|left|right)\b/g, '').replace(/[.)]+$/, '').trim();
    if (!rhsRaw) continue;
    const canonRhs = toCanonicalMath(rhsRaw).trim();
    if (!canonRhs || /[\\{}]/.test(canonRhs)) continue;
    // Reject bare non-integer decimals unless accompanied by exact fraction/radical syntax
    if (/^[-+]?\d+\.\d+$/.test(canonRhs)) continue;
    // Reject self-referential or multi-variable formulas containing the base variable itself
    if (new RegExp(`(?<![a-zA-Z0-9_])${baseVar}(?![a-zA-Z0-9_])`).test(canonRhs)) continue;
    if (!bindings[symKey]) {
      bindings[symKey] = {
        symbol: symKey,
        exactExpr: canonRhs,
        originatingEquation: originatingEquation || null,
        assumptions: ['domain:real']
      };
    }
  }
  return bindings;
}

/**
 * Classifies explicit claim provenance and assertion polarity from sentence/clause structure
 * rather than broad negative-word skipping.
 */
function classifyClaimProvenanceAndPolarity({
  lhsRaw = '',
  rhsRaw = '',
  enclosingText = '',
  promptProposedSteps = [],
  boundRootBindings = {},
  lhsVars = new Set(),
  isFinalConclusion = false
} = {}) {
  const hasBoundRootVar = [...lhsVars].some(v => Boolean(boundRootBindings && boundRootBindings[v]));

  if (isFinalConclusion) {
    return {
      provenance: CLAIM_PROVENANCE.VERIFIED_CONCLUSION,
      polarity: ASSERTION_POLARITY.ENDORSED
    };
  }

  // Isolate the immediate sentence / clause around the claim so negative critique on clause 1
  // never shields an erroneous assistant endorsement in clause 2!
  const clauses = String(enclosingText || '')
    .split(/(?<=[.!?])\s+|\r?\n|;\s*|\b(?:however|but|yet|meanwhile|instead|rather|on\s+the\s+other\s+hand)\b/i)
    .map(c => c.trim())
    .filter(Boolean);
  const pair = canonicalPairKey(lhsRaw, rhsRaw);
  const lhsCompact = pair ? pair.lhs : '';
  const rhsCompact = pair ? pair.rhs : '';

  let targetClause = String(enclosingText || '');
  let exactClauseIdx = -1;
  if (pair) {
    exactClauseIdx = clauses.findIndex(cl => {
      const nc = toCanonicalMath(cl).replace(/\s+/g, '');
      return nc.includes(lhsCompact) && nc.includes(rhsCompact);
    });
    if (exactClauseIdx >= 0) targetClause = clauses[exactClauseIdx];
  }

  const matchesPromptProposedStep = Boolean(
    pair &&
    Array.isArray(promptProposedSteps) &&
    promptProposedSteps.some(ps => ps.key === pair.key || ps.swappedKey === pair.key)
  );

  // If the claim is a pure standalone math display line (e.g. "\[\sqrt{a+b} = \sqrt{a}+\sqrt{b}\]"
  // with zero English prose on the same line), inspect the immediately adjacent framing lines ONLY
  // for structured quote-introducer or explicit refutation of a prompt-proposed step.
  const strippedMathForStandalone = targetClause
    .replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\b(?:sin|cos|tan|sec|csc|cot|log|ln|sqrt|cbrt|exp|abs|mod|gcd|lcm|lim|det)\b/gi, ' ');
  const isStandaloneMathLine = exactClauseIdx >= 0 && !/\b[a-zA-Z]{2,}\b/.test(strippedMathForStandalone);
  let effectiveContextClause = targetClause;
  if (matchesPromptProposedStep && isStandaloneMathLine) {
    const isDelimiterOnly = (cl) => /^(?:\\\[|\\\]|\$\$|\$|\\\(|\\\))$/.test(String(cl || '').trim());
    let prevIdx = exactClauseIdx - 1;
    while (prevIdx >= 0 && isDelimiterOnly(clauses[prevIdx])) prevIdx--;
    let nextIdx = exactClauseIdx + 1;
    while (nextIdx < clauses.length && isDelimiterOnly(clauses[nextIdx])) nextIdx++;
    const prevCl = prevIdx >= 0 ? clauses[prevIdx] : '';
    const nextCl = nextIdx < clauses.length ? clauses[nextIdx] : '';
    const prevHasEndorse = /\b(?:therefore|thus|hence|holds?\s+(?:universally|for\s+all|identically)|is\s+(?:valid|correct|true|equivalent)|we\s+(?:obtain|get|find))\b/i.test(prevCl);
    const nextHasEndorse = /\b(?:holds?\s+(?:universally|for\s+all|identically)|is\s+(?:valid|correct|true|equivalent))\b/i.test(nextCl);
    const prevQuotesPremise = /\b(?:claim(?:ed)?|premise|statement|proposed|started\s+with|assumption|rule|identity|equation)\b[^.!?]*:?\s*$/i.test(prevCl);
    const nextRejectsPremise = /^\s*(?:this|that|the\s+(?:claim|premise|equality|identity|statement|rule|equation)|however|unfortunately|no\b)[\s\S]{0,80}\b(?:invalid|incorrect|erroneous|wrong|flawed|false|fails?|does\s+not\s+(?:hold|satisfy|equal|distribute|work)|not\s+(?:valid|true|equivalent|generally\s+true))\b/i.test(nextCl);
    if (!prevHasEndorse && !nextHasEndorse && (prevQuotesPremise || nextRejectsPremise)) {
      effectiveContextClause = `${prevCl} ${targetClause} ${nextCl}`.trim();
    }
  }

  const hasEndorsementCue = /\b(?:holds?\s+(?:universally|for\s+all|identically)|correctly\s+(?:gives?|yields?|simplifies?|shows?|solves?)|is\s+(?:valid|correct|true|equivalent)|we\s+(?:obtain|get|find|have)|therefore\b|thus\b|hence\b)\b/i.test(effectiveContextClause);
  const hasRejectionCue = /\b(?:invalid|incorrect|erroneous|wrong|flawed|false|fails?|does\s+not\s+(?:hold|satisfy|equal|allow|distribute|work)|not\s+(?:valid|true|equivalent|reversible|allowed|generally\s+true)|drops?\s+(?:the\s+)?(?:domain|restriction)|loses?\s+(?:the\s+)?(?:domain|restriction)|introduces?\s+extraneous|contradiction|excluded|rejected)\b/i.test(effectiveContextClause);
  const hasQuoteAttribution = /\b(?:proposed\s+(?:solution|derivation|step|work|method)|student(?:'s)?\s+(?:solution|derivation|step|work|claim)|step\s*\d+\s+(?:claims?|writes?|cancels?|squares?|asserts?)|in\s+the\s+proposed\s+(?:solution|derivation)|from\s+the\s+proposed|claim(?:ed)?\s+(?:you\s+started\s+with|premise|identity|rule))\b/i.test(effectiveContextClause);

  if (hasBoundRootVar) {
    return {
      provenance: CLAIM_PROVENANCE.CONDITIONAL_CANDIDATE_EVAL,
      polarity: hasRejectionCue && !hasEndorsementCue ? ASSERTION_POLARITY.REJECTED : ASSERTION_POLARITY.ENDORSED
    };
  }

  // Quoted proposed derivation step is only non-endorsed when structurally present in the prompt's
  // proposed steps AND syntactically attributed/rejected in the immediate clause without endorsement.
  if (matchesPromptProposedStep && (hasQuoteAttribution || hasRejectionCue) && !/\b(?:holds?\s+(?:universally|identically|for\s+all)|therefore\b[^.]*correctly)\b/i.test(targetClause)) {
    return {
      provenance: CLAIM_PROVENANCE.USER_PROPOSED_QUOTE,
      polarity: hasRejectionCue ? ASSERTION_POLARITY.REJECTED : ASSERTION_POLARITY.QUOTED_NEUTRAL
    };
  }

  if (/\b(?:assume|suppose|hypothetically|if\s+it\s+were)\b/i.test(targetClause) && !hasEndorsementCue) {
    return {
      provenance: CLAIM_PROVENANCE.HYPOTHETICAL_SUPPOSITION,
      polarity: hasRejectionCue ? ASSERTION_POLARITY.REJECTED : ASSERTION_POLARITY.QUOTED_NEUTRAL
    };
  }

  return {
    provenance: CLAIM_PROVENANCE.ASSISTANT_ASSERTED,
    polarity: ASSERTION_POLARITY.ENDORSED
  };
}

/**
 * Extracts a bound-variable or contextual substitution specification from (promptStr, responseText, existingClaims).
 * Catches wrong-variable substitutions (e.g., swapping x=3 and y=4 in 2x + 5y) and wrong-value contextual substitutions
 * (e.g., substituting x=5 instead of x=8 into 2x + 5) that pure arithmetic verification would otherwise pass.
 */
function extractBoundSubstitutionSpec(promptStr, responseText, existingClaims = []) {
  if (!promptStr || typeof promptStr !== 'string' || !responseText || typeof responseText !== 'string') {
    return null;
  }

  const cleanPrompt = promptStr.trim();

  // Do not run on equation-solving prompts unless the prompt explicitly asks to substitute or evaluate an expression at given bindings
  const hasEvalOrSubDirective = /\b(?:evaluate|substitute|plug|find\s+the\s+value\s+of|calculate\s+the\s+value\s+of|what\s+is\s+the\s+value\s+of)\b/i.test(cleanPrompt);
  if (!hasEvalOrSubDirective) return null;

  const bindings = {};

  // Case A: Explicit numeric variable bindings in the prompt (e.g., "Given x = 3 and y = 4, evaluate 2x + 5y" or "Evaluate 3a^2 - 2b when a = -2, b = 5")
  const hasExplicitGivenMarker = /\b(?:given|when|where|if|for|with|at)\s+[a-zA-Z]\s*=\s*[-+]?\d/i.test(cleanPrompt);
  if (hasExplicitGivenMarker) {
    const bindingRe = /\b([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?)\b/g;
    let bm;
    while ((bm = bindingRe.exec(cleanPrompt)) !== null) {
      const varName = bm[1];
      const numVal = Number(bm[2]);
      if (Number.isFinite(numVal)) {
        if (Object.prototype.hasOwnProperty.call(bindings, varName) && Math.abs(bindings[varName] - numVal) > 1e-12) {
          // Contradictory bindings for the same variable (e.g. "Given x = 1 and x = 2"):
          // do NOT silently overwrite one with the other; defer to SymPy INCONSISTENT_ASSUMPTIONS verification!
          return null;
        }
        bindings[varName] = numVal;
      }
    }
  }

  // Case B: Contextual follow-up substitution (e.g., "Solve 3x - 5 = 19 for x.\n\nStudent follow-up: Now substitute that value of x into 2x + 5 and evaluate it.")
  const isContextualSubFollowUp = /\b(?:substitute|plug)\s+(?:that\s+(?:value|result|answer)(?:\s+of\s+([a-zA-Z]))?|([a-zA-Z])\s+from\s+the\s+previous)/i.test(cleanPrompt);
  if (isContextualSubFollowUp && Object.keys(bindings).length === 0) {
    // 1. Check if an equation_solution claim already established the unique root
    const eqClaim = (existingClaims || []).find(
      c => c && c.claim_type === 'equation_solution' && Array.isArray(c.data?.proposed_solutions) && c.data.proposed_solutions.length === 1
    );
    if (eqClaim) {
      const vName = eqClaim.data.variable || 'x';
      const rootVal = Number(eqClaim.data.proposed_solutions[0]);
      if (Number.isFinite(rootVal)) {
        bindings[vName] = rootVal;
      }
    }
    // 2. Also check explicit "x = 8" stated in the response or solve linear equation ax + b = c from the prompt context
    if (Object.keys(bindings).length === 0) {
      const linEqMatch = cleanPrompt.match(/\b(\d+)\s*([a-zA-Z])\s*([+-])\s*(\d+)\s*=\s*([-+]?\d+)\b/);
      if (linEqMatch) {
        const a = Number(linEqMatch[1]);
        const vName = linEqMatch[2];
        const sign = linEqMatch[3] === '-' ? -1 : 1;
        const b = sign * Number(linEqMatch[4]);
        const c = Number(linEqMatch[5]);
        if (a !== 0) {
          bindings[vName] = (c - b) / a;
        }
      }
    }
  }

  if (Object.keys(bindings).length === 0) return null;

  // Extract target algebraic expression to evaluate
  let rawTargetExpr = null;
  const intoMatch = cleanPrompt.match(/\b(?:substitute|plug)\b[^.\n]*?\binto\s+([^.,;\n?!]+?)(?=\s+(?:and\b|to\b|where\b|when\b)|[.,;\n?!]|$)/i);
  if (intoMatch) {
    rawTargetExpr = intoMatch[1].trim();
  } else {
    const evalAfterMatch = cleanPrompt.match(/\b(?:evaluate|find\s+the\s+value\s+of|calculate\s+the\s+value\s+of|what\s+is\s+the\s+value\s+of)\s+([^.,;\n?!]+?)(?=\s+(?:when\b|where\b|if\b|for\b|given\b|with\b|at\b|and\b)|[.,;\n?!]|$)/i);
    if (evalAfterMatch) {
      rawTargetExpr = evalAfterMatch[1].trim();
    }
  }

  if (!rawTargetExpr || rawTargetExpr.includes('=')) return null;

  const canonTarget = toCanonicalMath(rawTargetExpr);
  if (!canonTarget) return null;
  const targetVars = extractCanonicalVariables(canonTarget);
  if (targetVars.length === 0) return null;

  // Verify every variable in targetVars is present in bindings
  if (!targetVars.every(v => Object.prototype.hasOwnProperty.call(bindings, v))) {
    return null;
  }

  let expectedValue;
  try {
    const compiled = math.compile(toMathjsParseable(canonTarget));
    expectedValue = Number(compiled.evaluate(bindings));
  } catch (_) {
    return null;
  }
  if (!Number.isFinite(expectedValue)) return null;

  // Extract the candidate response's proposed final numeric value (from last \boxed{...} or last "= <num>")
  let proposedValue = null;
  let rawMatch = null;
  const boxedMatches = [...responseText.matchAll(/\\boxed\{\s*(?:[a-zA-Z]\s*=\s*)?([-+]?\d+(?:\.\d+)?)\s*\}/g)];
  if (boxedMatches.length > 0) {
    const lastB = boxedMatches[boxedMatches.length - 1];
    proposedValue = Number(lastB[1]);
    rawMatch = lastB[0];
  } else {
    const eqNumMatches = [...responseText.matchAll(/=\s*([-+]?\d+(?:\.\d+)?)(?=\s*(?:[.$]|\\\]|\\\)|\n|$))/g)];
    if (eqNumMatches.length > 0) {
      const lastE = eqNumMatches[eqNumMatches.length - 1];
      proposedValue = Number(lastE[1]);
      rawMatch = lastE[0];
    }
  }

  if (proposedValue === null || !Number.isFinite(proposedValue)) return null;

  return {
    targetExpression: canonTarget,
    rawTargetExpression: rawTargetExpr,
    bindings,
    expectedValue,
    proposedValue,
    rawMatch: rawMatch || `${canonTarget} = ${proposedValue}`
  };
}

/**
 * Extracts canonical variable names from a canonical math string, splitting juxtaposed
 * single-letter products (e.g. "2ab", "2kmn") when safe.
 */
function _extractAssumptionVars(exprStr) {
  const reserved = new Set([
    'sin', 'cos', 'tan', 'sec', 'csc', 'cot',
    'arcsin', 'arccos', 'arctan', 'asin', 'acos', 'atan',
    'sinh', 'cosh', 'tanh', 'log', 'log10', 'log2', 'ln',
    'exp', 'sqrt', 'cbrt', 'abs', 'pi', 'mod', 'gcd', 'lcm', 'det', 'oo', 'e', 'i'
  ]);
  const greek = new Set(['theta', 'alpha', 'beta', 'gamma', 'phi', 'lambda', 'omega', 'mu', 'rho', 'tau', 'sigma']);
  const tokens = String(exprStr || '').match(/\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g) || [];
  const vars = new Set();
  for (const tok of tokens) {
    const low = tok.toLowerCase();
    if (reserved.has(low)) continue;
    if (tok.length === 1 || tok.includes('_') || greek.has(low)) {
      vars.add(tok);
    } else if (/^[a-zA-Z]{2,4}$/.test(tok) && !/^(?:true|false|deg|rad|and|for|the|not|all|any|let|set|are|can|has|may|per|sum|max|min|lhs|rhs|lcd)$/i.test(tok)) {
      for (const ch of tok) vars.add(ch);
    }
  }
  return [...vars];
}

function _isKnownFalseUniversalPremise(lhsCanon, rhsCanon) {
  const l = String(lhsCanon || '').replace(/\s+/g, '').toLowerCase();
  const r = String(rhsCanon || '').replace(/\s+/g, '').toLowerCase();
  const pair = `${l}=${r}`;
  const swapped = `${r}=${l}`;
  const knownFalse = [
    /^sqrt\(([a-z])\+([a-z])\)=sqrt\(\1\)\+sqrt\(\2\)$/,
    /^\(([a-z])\+([a-z])\)\^2=\1\^2\+\2\^2$/,
    /^\(([a-z])\+([a-z])\)\^3=\1\^3\+\2\^3$/,
    /^1\/\(([a-z])\+([a-z])\)=1\/\1\+1\/\2$/,
    /^(?:ln|log)\(([a-z])\+([a-z])\)=(?:ln|log)\(\1\)\+(?:ln|log)\(\2\)$/,
    /^(?:sin|cos)\(([a-z])\+([a-z])\)=(?:sin|cos)\(\1\)\+(?:sin|cos)\(\2\)$/
  ];
  return knownFalse.some(re => re.test(pair) || re.test(swapped));
}

function _normalizeAssumptionEquation(rawEq) {
  if (!rawEq || typeof rawEq !== 'string') return null;
  let s = rawEq
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\\text\s*\{([^{}]*)\}/g, ' $1 ')
    .replace(/\u2212/g, '-')
    .replace(/[.,;?!]+$/, '')
    .trim();
  // Strip leading English premise words from LHS and trailing prose / inline domain clauses from RHS
  s = s.replace(/\s*(?:[,;]\s*|\s+)(?:where|for|with|when|provided(?:\s+that)?|assuming)\s+[a-zA-Z_][a-zA-Z0-9_()+\-*/\s]*(?:!=|\\neq|≠|<>|>=|<=|>|<|≥|≤)[\s\S]*$/i, '').trim();
  if (!s.includes('=') || /[<>]|!=|\\neq|≠|\\approx|≈|~/.test(s)) return null;
  const parts = s.split(/(?<![<>!=])=(?!=)/);
  if (parts.length !== 2) return null;
  let lhsRaw = parts[0].trim();
  let rhsRaw = parts[1].trim();
  lhsRaw = lhsRaw
    .replace(/^(?:(?:given|assuming|suppose|supposing|since|because|if|where|with|when|let|set|define|knowing|subject\s+to|such\s+that|provided(?:\s+that)?|satisfying|satisfies|satisfy|and|or|also|first|second|condition\s*\d*|equation\s*\d*|perimeter|area|constraint|relation|the\s+(?:equation|constraint|condition|perimeter|area|system|relation))\s*[:,-]?\s*)+/i, '')
    .trim();
  // Strip outer unmatched parentheses around inline equation e.g. "(a^2 + b^2 = c^2)"
  if (lhsRaw.startsWith('(') && !lhsRaw.includes(')') && rhsRaw.endsWith(')') && !rhsRaw.slice(0, -1).includes('(')) {
    lhsRaw = lhsRaw.slice(1).trim();
    rhsRaw = rhsRaw.slice(0, -1).trim();
  }
  rhsRaw = rhsRaw
    .replace(/\s+(?:where|with|for|when|if|assuming|provided|subject\s+to|such\s+that|and\s+(?:find|show|prove|simplify|evaluate|solve|determine|calculate)|find|show|prove|simplify|evaluate|solve|determine|calculate)\b[\s\S]*$/i, '')
    .replace(/[.,;?!]+$/, '')
    .trim();
  if (!lhsRaw || !rhsRaw) return null;
  // Reject function definitions f(x) = ... or equations with English words
  if (/^[fghFGHpPqQ]\s*\([^()]+\)$/.test(lhsRaw)) return null;
  const proseRe = /\b(?:the|that|this|with|from|into|have|has|are|can|will|what|which|find|solve|prove|show|simplify|triangle|perimeter|integer|positive|real|number|numbers|sides?|lengths?|area|volume|radius|equation|solution|solutions|root|roots|value|values|exists?|possible|impossible)\b/i;
  if (proseRe.test(lhsRaw) || proseRe.test(rhsRaw)) return null;

  const lhsCanon = toCanonicalMath(lhsRaw).trim();
  const rhsCanon = toCanonicalMath(rhsRaw).trim();
  if (!lhsCanon || !rhsCanon || /[\\{}]/.test(lhsCanon) || /[\\{}]/.test(rhsCanon)) return null;
  const vars = _extractAssumptionVars(`${lhsCanon} ${rhsCanon}`);
  if (vars.length === 0) return null;

  const astL = parseCanonicalToAstSummary(lhsCanon);
  const astR = parseCanonicalToAstSummary(rhsCanon);
  if (!astL.parseable && !astR.parseable) return null;

  const domainRestrictions = [
    ...new Set([
      ...(astL.domainHazards?.denominators || []).map(d => `${d} != 0`),
      ...(astR.domainHazards?.denominators || []).map(d => `${d} != 0`),
      ...(astL.domainHazards?.evenRootRadicands || []).map(r => `${r} >= 0`),
      ...(astR.domainHazards?.evenRootRadicands || []).map(r => `${r} >= 0`),
      ...(astL.domainHazards?.logArguments || []).map(a => `${a} > 0`),
      ...(astR.domainHazards?.logArguments || []).map(a => `${a} > 0`),
      ...(astL.domainHazards?.trigPoleArguments || []),
      ...(astR.domainHazards?.trigPoleArguments || [])
    ])
  ];

  return {
    equation: `${lhsCanon} = ${rhsCanon}`,
    lhs: lhsCanon,
    rhs: rhsCanon,
    variables: vars,
    domainRestrictions
  };
}

/**
 * Extracts a structured, provenance-tagged Active Assumption Profile strictly grounded in
 * the user's prompt (and preserved problem state across revision/recovery).
 *
 * Guarantees:
 * - Never treats an ungrounded goal identity ("Prove that (a+b)^2 = a^2 + b^2") as an assumption.
 * - Never admits false universal-identity premises ("Since sqrt(a+b) = sqrt(a)+sqrt(b), simplify...").
 * - Explicitly tags every assumption with provenance (PROBLEM_EXPLICIT vs PROBLEM_STRUCTURAL),
 *   scope (GLOBAL), variables, and domainRestrictions.
 */
function extractActiveAssumptionProfile(userPrompt = '', options = {}) {
  const existing = options.existingProfile || null;
  const raw = String(userPrompt || '').trim();
  const assumptions = [];
  const seenKeys = new Set();
  const positiveVars = new Set(Array.isArray(existing?.positiveVars) ? existing.positiveVars : []);
  const integerVars = new Set(Array.isArray(existing?.integerVars) ? existing.integerVars : []);
  const domainRestrictions = new Set(Array.isArray(existing?.domainRestrictions) ? existing.domainRestrictions : []);

  const addAssumption = (entry) => {
    if (!entry || !entry.equation) return;
    const key = entry.equation.replace(/\s+/g, '');
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    assumptions.push(entry);
    if (Array.isArray(entry.domainRestrictions)) {
      entry.domainRestrictions.forEach(r => domainRestrictions.add(r));
    }
  };

  // Preserve previously established grounded assumptions across revision/recovery
  if (existing && Array.isArray(existing.assumptions)) {
    for (const prev of existing.assumptions) {
      if (prev && (prev.provenance === ASSUMPTION_PROVENANCE.PROBLEM_EXPLICIT || prev.provenance === ASSUMPTION_PROVENANCE.PROBLEM_STRUCTURAL)) {
        addAssumption({ ...prev });
      }
    }
  }

  if (!raw || options.falsePremiseTriggered === true) {
    return {
      assumptions,
      positiveVars: [...positiveVars],
      integerVars: [...integerVars],
      domainRestrictions: [...domainRestrictions],
      variables: [...new Set(assumptions.flatMap(a => a.variables || []))]
    };
  }

  // Strip user-proposed derivation blocks so quoted erroneous student steps never become trusted assumptions!
  const propIdx = raw.search(/\b(?:a\s+proposed\s+(?:solution|derivation|proof)|proposed\s+(?:solution|derivation|proof)|student(?:'s)?\s+(?:solution|derivation|work|attempt))\b/i);
  const promptHead = propIdx > 0 ? raw.slice(0, propIdx) : raw;

  // Record explicit inequality/domain restrictions from the prompt (e.g. x != 1, a > 0, b > 0)
  for (const r of extractCanonicalRestrictions(promptHead)) {
    domainRestrictions.add(r);
  }
  const posListMatch = promptHead.match(/\bpositive\s+(?:real\s+|integer\s+)?(?:numbers?|integers?|reals?|values?|side\s+lengths?|sides?|legs?)\s+([a-zA-Z](?:\s*,\s*[a-zA-Z])*(?:\s*(?:,?\s*and\s+)[a-zA-Z])?)/i);
  if (posListMatch) {
    for (const v of (posListMatch[1].match(/\b[a-zA-Z]\b/g) || [])) {
      positiveVars.add(v);
      domainRestrictions.add(`${v} > 0`);
    }
  }

  const taskType = options.taskType || classifyUserTask(promptHead).primaryTask;
  const isPureGoalIdentity =
    (taskType === TASK_TYPES.PROVE_OR_DISPROVE ||
      /^\s*(?:please\s+)?(?:prove|verify|show\s+that|is\s+it\s+true\s+that|simplify|expand|factor)\b/i.test(promptHead)) &&
    !/\b(?:given|assuming|suppose|if|where|subject\s+to|such\s+that|when|with)\b/i.test(promptHead);
  const isFalsePremiseSimplify =
    /\b(?:since|because|assuming|given\s+that|using\s+the\s+(?:fact|rule|identity))\b[\s\S]{0,120}\b(?:simplify|expand|factor|evaluate)\b/i.test(promptHead);

  // 1. PROBLEM_EXPLICIT equations from premise clauses or multi-equation systems in prompt
  if (!isPureGoalIdentity) {
    // Isolate premise portion BEFORE any goal verb ("prove", "show", "verify", "find", "simplify", "evaluate", "determine")
    // when explicit premise/goal separation exists, OR take the full promptHead for system/constraint problems.
    let premiseRegion = promptHead;
    const hasPremiseKeyword = /\b(?:given|assuming|suppose|supposing|since|because|if|where|subject\s+to|such\s+that|provided(?:\s+that)?|satisfying|satisfies|satisfy|system|conditions?|constraints?)\b/i.test(promptHead);
    const goalSplitM = promptHead.match(/(?:[,;.\n]\s*|\s+)(?:prove(?:\s+that)?|show(?:\s+that)?|verify(?:\s+that)?|determine\s+whether|check\s+whether|is\s+(?:the\s+|this\s+|that\s+)?(?:algebraic\s+|following\s+)?(?:step|equation|identity|equality|claim|statement|transformation|formula)|is\s+it\s+(?:valid|true|correct)|does\s+|can\s+|express|simplify|expand|factor|evaluate|find\s+(?:the\s+value\s+of|all)?|calculate|substitute)\b/i);
    if (hasPremiseKeyword && goalSplitM && goalSplitM.index > 6) {
      premiseRegion = promptHead.slice(0, goalSplitM.index);
    }

    const candidateEqStrings = [];
    // Collect delimited math blocks with '='
    for (const mb of premiseRegion.matchAll(/\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\\\(([\s\S]*?)\\\)|\$([^$\n]+)\$/g)) {
      const inner = (mb[1] || mb[2] || mb[3] || mb[4] || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
      if (inner.includes('=')) {
        // Split comma/and-separated equations inside a single math span: "x = y + 1, y = 2z"
        for (const piece of inner.split(/\s*(?:,|;|\\quad|\\qquad|\\text\s*\{\s*(?:and|,)\s*\})\s*/)) {
          if (piece.includes('=')) candidateEqStrings.push(piece.trim());
        }
      }
    }
    // Collect plain-text equations from premiseRegion (outside LaTeX delimiters)
    const plainPremise = premiseRegion
      .replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g, '\n');
    const plainSegments = plainPremise.split(/\r?\n|;\s*|,\s*|\s+\band\b\s+|\.\s+/i);
    for (const seg of plainSegments) {
      const trimmed = seg.trim();
      if (!trimmed || !/(?<![<>!=])=(?!=)/.test(trimmed)) continue;
      // Extract the equation portion from a premise clause like "Given a^2 + b^2 = c^2" or "perimeter condition: a + b + c = 2026"
      const afterColon = trimmed.includes(':') ? trimmed.slice(trimmed.lastIndexOf(':') + 1).trim() : trimmed;
      candidateEqStrings.push(afterColon);
    }

    const parsedExplicit = [];
    for (const eqRaw of candidateEqStrings) {
      const norm = _normalizeAssumptionEquation(eqRaw);
      if (!norm) continue;
      if (isFalsePremiseSimplify && _isKnownFalseUniversalPremise(norm.lhs, norm.rhs)) continue;
      parsedExplicit.push(norm);
    }

    // Do NOT turn a lone single-variable "Solve f(x) = g(x)" equation into a global assumption
    // (those are handled by the univariate equation_equivalence solver).
    // DO admit when:
    //  - There are >= 2 explicit equations (system or chained constraints), OR
    //  - The equation is multivariate (>= 2 distinct variables, e.g. a + b + c = 2026 or x + y = 5 or y = (x^2-1)/(x-1)), OR
    //  - Explicit premise keyword ("given", "assuming", "suppose", "if", "where", "subject to", "such that") introduces it.
    const isBareSingleVarSolve =
      !hasPremiseKeyword &&
      parsedExplicit.length === 1 &&
      parsedExplicit[0].variables.length === 1 &&
      /\b(?:solve|roots?|zeros?|solutions?)\b/i.test(promptHead);

    if (!isBareSingleVarSolve) {
      for (const pe of parsedExplicit) {
        addAssumption({
          equation: pe.equation,
          lhs: pe.lhs,
          rhs: pe.rhs,
          variables: pe.variables,
          domainRestrictions: pe.domainRestrictions,
          provenance: ASSUMPTION_PROVENANCE.PROBLEM_EXPLICIT,
          scope: { type: ASSUMPTION_SCOPE.GLOBAL },
          origin: 'prompt_explicit'
        });
      }
    }
  }

  // 2. PROBLEM_STRUCTURAL constraints entailed deterministically by named problem geometry/algebra objects
  const isRightTrianglePrompt = /\b(?:right[- ]angled?\s+triangle|right\s+triangle|pythagorean\s+triple)\b/i.test(promptHead);
  if (isRightTrianglePrompt) {
    // Detect side variable names (default a, b, c with hypotenuse c)
    let leg1 = 'a';
    let leg2 = 'b';
    let hyp = 'c';
    const namedSidesM = promptHead.match(/\b(?:side\s+lengths?|sides?)\s+(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?\s*,\s*(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?\s*,?\s*(?:and\s+)?(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?/i);
    if (namedSidesM) {
      leg1 = namedSidesM[1];
      leg2 = namedSidesM[2];
      hyp = namedSidesM[3];
    } else {
      const legsHypM = promptHead.match(/\blegs?\s+(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?\s*(?:,|and)\s*(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?[\s\S]{0,40}?\bhypotenuse\s+(?:\$|\\\()?\s*([a-zA-Z])\s*(?:\$|\\\))?/i);
      if (legsHypM) {
        leg1 = legsHypM[1];
        leg2 = legsHypM[2];
        hyp = legsHypM[3];
      }
    }
    const pythEq = `${leg1}^2 + ${leg2}^2 = ${hyp}^2`;
    addAssumption({
      equation: pythEq,
      lhs: `${leg1}^2 + ${leg2}^2`,
      rhs: `${hyp}^2`,
      variables: [leg1, leg2, hyp],
      domainRestrictions: [`${leg1} > 0`, `${leg2} > 0`, `${hyp} > 0`],
      provenance: ASSUMPTION_PROVENANCE.PROBLEM_STRUCTURAL,
      scope: { type: ASSUMPTION_SCOPE.GLOBAL },
      origin: 'right_triangle_pythagorean'
    });
    positiveVars.add(leg1);
    positiveVars.add(leg2);
    positiveVars.add(hyp);
    if (/\b(?:integer|whole[- ]number|natural|pythagorean\s+triple|diophantine)\b/i.test(promptHead)) {
      integerVars.add(leg1);
      integerVars.add(leg2);
      integerVars.add(hyp);
    }
    const perimM = promptHead.match(/\bperimeter\s+(?:of|is|equals?|=|be|to\s+be)?\s*(?:exact(?:ly)?\s+)?(?:\$|\\\()?\s*(\d+(?:\.\d+)?)\b/i);
    if (perimM) {
      const P = perimM[1];
      addAssumption({
        equation: `${leg1} + ${leg2} + ${hyp} = ${P}`,
        lhs: `${leg1} + ${leg2} + ${hyp}`,
        rhs: P,
        variables: [leg1, leg2, hyp],
        domainRestrictions: [`${leg1} > 0`, `${leg2} > 0`, `${hyp} > 0`],
        provenance: ASSUMPTION_PROVENANCE.PROBLEM_STRUCTURAL,
        scope: { type: ASSUMPTION_SCOPE.GLOBAL },
        origin: 'right_triangle_perimeter'
      });
    }
    const areaM = promptHead.match(/\barea\s+(?:of|is|equals?|=)\s*(?:\$|\\\()?\s*(\d+(?:\.\d+)?)\b/i);
    if (areaM) {
      const A = areaM[1];
      addAssumption({
        equation: `(1/2)*${leg1}*${leg2} = ${A}`,
        lhs: `(1/2)*${leg1}*${leg2}`,
        rhs: A,
        variables: [leg1, leg2],
        domainRestrictions: [`${leg1} > 0`, `${leg2} > 0`],
        provenance: ASSUMPTION_PROVENANCE.PROBLEM_STRUCTURAL,
        scope: { type: ASSUMPTION_SCOPE.GLOBAL },
        origin: 'right_triangle_area'
      });
    }
  }

  return {
    assumptions,
    positiveVars: [...positiveVars],
    integerVars: [...integerVars],
    domainRestrictions: [...domainRestrictions],
    variables: [...new Set(assumptions.flatMap(a => a.variables || []))]
  };
}

/**
 * Extracts strictly conservative auxiliary variable definitions and explicitly scoped
 * branch/case assumptions from a derivation response, recording exact character spans.
 *
 * Security / Soundness Invariants:
 * - NEVER admits an assistant-invented constraint on existing problem variables as GLOBAL
 *   (e.g. "Assume ab = 0" or "Assume a = 0" is REJECTED).
 * - Fresh auxiliary definitions (`Let u = ...`, `Set t = ...`) are ONLY admitted when LHS
 *   is a brand-new symbol disjoint from all existing problem variables and absent from RHS.
 * - Fresh-parameter Pythagorean parameterizations (`a = k(m^2-n^2), b = 2kmn, c = k(m^2+n^2)`)
 *   are tagged `requiresIdentityCheck: true` so SymPy independently proves the parameterization
 *   satisfies `a^2 + b^2 = c^2` identically before trusting it.
 * - Branch/case assumptions (`Case 1 (x = 2): ...`) are bounded strictly to their local branch
 *   span `[startOffset, endOffset]` and NEVER leak into later cases or global conclusions.
 */
function extractScopedAuxiliaryDefinitions(responseText = '', activeAssumptionProfile = null, options = {}) {
  const txt = String(responseText || '');
  if (!txt) return [];

  const existingVars = new Set(activeAssumptionProfile?.variables || []);
  const existingAssumptions = Array.isArray(activeAssumptionProfile?.assumptions) ? activeAssumptionProfile.assumptions : [];
  const scopedDefs = [];
  const seen = new Set();

  // 1. Fresh auxiliary definitions: "Let u = ...", "Set s = ...", "Define t = ..."
  const freshDefRe = /\b(?:let|set|define|substitut(?:e|ing)|put)\s+(?:\$|\\\()?\s*([a-zA-Z](?:_\{?[a-zA-Z0-9]+\}?)?)\s*=\s*([^$\n,;]+?)(?:\$|\\\)|[,;.\n]|$)/gi;
  let fm;
  while ((fm = freshDefRe.exec(txt)) !== null) {
    const lhsSym = fm[1].replace(/[{}]/g, '').trim();
    const rhsRaw = fm[2].trim().replace(/[.,;]+$/, '');
    if (!lhsSym || !rhsRaw || rhsRaw.includes('=')) continue;
    // Must be a FRESH variable not already constrained by the problem!
    if (existingVars.has(lhsSym)) continue;
    const norm = _normalizeAssumptionEquation(`${lhsSym} = ${rhsRaw}`);
    if (!norm) continue;
    // Must be acyclic (LHS symbol must not appear on RHS)
    if (new RegExp(`(?<![a-zA-Z0-9_])${lhsSym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-zA-Z0-9_])`).test(norm.rhs)) continue;
    const key = `fresh:${norm.equation.replace(/\s+/g, '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    scopedDefs.push({
      ...norm,
      provenance: ASSUMPTION_PROVENANCE.FRESH_AUXILIARY_DEFINITION,
      scope: { type: ASSUMPTION_SCOPE.FROM_OFFSET, startOffset: fm.index, endOffset: txt.length },
      origin: 'fresh_auxiliary_definition'
    });
    existingVars.add(lhsSym);
  }

  // 2. Fresh-parameter Pythagorean parameterization (when a^2 + b^2 = c^2 is an active problem assumption)
  const pythAssumption = existingAssumptions.find(a =>
    a.origin === 'right_triangle_pythagorean' ||
    /^[a-zA-Z]\^2\s*\+\s*[a-zA-Z]\^2\s*=\s*[a-zA-Z]\^2$/.test(String(a.equation || '').trim())
  );
  if (pythAssumption && Array.isArray(pythAssumption.variables) && pythAssumption.variables.length === 3) {
    const [vA, vB, vC] = pythAssumption.variables;
    const paramCandidates = {};
    for (const vName of [vA, vB, vC]) {
      const pRe = new RegExp(`(?:^|[\\s,$(\\[])(${vName})\\s*=\\s*([^$\\n,;\\]]+?)(?=$|\\$|\\\\\\)|\\\\\\]|[,;\\n])`, 'g');
      let pm;
      while ((pm = pRe.exec(txt)) !== null) {
        const rhsNorm = toCanonicalMath(pm[2].trim()).trim();
        if (!rhsNorm || /[\\{}]/.test(rhsNorm)) continue;
        const rVars = _extractAssumptionVars(rhsNorm);
        // Must express vName purely in terms of FRESH parameter variables (disjoint from {vA, vB, vC})
        if (rVars.length >= 2 && rVars.every(rv => rv !== vA && rv !== vB && rv !== vC)) {
          if (!paramCandidates[vName]) {
            paramCandidates[vName] = {
              equation: `${vName} = ${rhsNorm}`,
              lhs: vName,
              rhs: rhsNorm,
              variables: [vName, ...rVars],
              startOffset: pm.index
            };
          }
        }
      }
    }
    if (paramCandidates[vA] && paramCandidates[vB] && paramCandidates[vC]) {
      const startOff = Math.min(paramCandidates[vA].startOffset, paramCandidates[vB].startOffset, paramCandidates[vC].startOffset);
      for (const vName of [vA, vB, vC]) {
        const pc = paramCandidates[vName];
        const key = `param:${pc.equation.replace(/\s+/g, '')}`;
        if (!seen.has(key)) {
          seen.add(key);
          scopedDefs.push({
            equation: pc.equation,
            lhs: pc.lhs,
            rhs: pc.rhs,
            variables: pc.variables,
            domainRestrictions: [],
            provenance: ASSUMPTION_PROVENANCE.FRESH_AUXILIARY_DEFINITION,
            requiresIdentityCheck: true,
            targetConstraint: pythAssumption.equation,
            scope: { type: ASSUMPTION_SCOPE.FROM_OFFSET, startOffset: startOff, endOffset: txt.length },
            origin: 'fresh_parameterization'
          });
        }
      }
    }
  }

  // 3. Strictly offset-bounded local branch/case scopes: "Case 1 (when x = 2): ... Case 2: ..."
  // Never allowed on pure identity/simplification tasks or to smuggle false universal identities!
  const allowBranchScopes = options.allowBranchScopes !== false && options.taskType !== TASK_TYPES.PROVE_OR_DISPROVE;
  if (allowBranchScopes) {
    const branchHeaderRe = /(?:^|\n)\s*(?:#{1,4}\s*|\*\*)?(?:case|subcase|branch)\s*\d+\s*(?:\([^)\n]{1,60}\)|[:\-–—][^\n]{0,80})/gi;
    const headers = [];
    let hm;
    while ((hm = branchHeaderRe.exec(txt)) !== null) {
      headers.push({ text: hm[0], index: hm.index });
    }
    for (let hi = 0; hi < headers.length; hi++) {
      const hdr = headers[hi];
      const nextBoundary = hi + 1 < headers.length
        ? headers[hi + 1].index
        : (() => {
            const conclM = txt.slice(hdr.index + hdr.text.length).search(/\n\s*(?:#{1,4}\s*|\*\*)?(?:in\s+general|therefore|conclusion|overall|summary|final\s+answer|combining)\b/i);
            return conclM >= 0 ? hdr.index + hdr.text.length + conclM : txt.length;
          })();
      // Look for an explicit single-variable assignment inside the branch header (e.g. "Case 1 (x = 2):" or "Case 1: x = 0")
      const eqInHdr = hdr.text.match(/(?:\$|\\\()?\s*([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|[a-zA-Z])\s*(?:\$|\\\))?/);
      if (eqInHdr) {
        const norm = _normalizeAssumptionEquation(`${eqInHdr[1]} = ${eqInHdr[2]}`);
        if (norm) {
          scopedDefs.push({
            ...norm,
            provenance: ASSUMPTION_PROVENANCE.LOCAL_SCOPED_BRANCH,
            scope: { type: ASSUMPTION_SCOPE.BRANCH, startOffset: hdr.index, endOffset: nextBoundary },
            origin: 'local_case_branch'
          });
        }
      }
    }
  }

  return scopedDefs;
}

/**
 * Selects the exact subset of active assumptions that are:
 *  1. In scope at `claimOffset` (GLOBAL, FROM_OFFSET <= claimOffset, or BRANCH covering claimOffset), AND
 *  2. Connected in the variable co-occurrence graph to `claimVars` (so chained substitutions are preserved
 *     while unrelated equations stay out of the ideal), PLUS any duplicate-variable conflicting global
 *     assumptions so contradictory premises are always detected by SymPy.
 */
function selectRelevantAssumptionsForClaim(claimVars = [], allAssumptions = [], claimOffset = -1) {
  if (!Array.isArray(allAssumptions) || allAssumptions.length === 0) return [];

  const inScope = allAssumptions.filter(a => {
    if (!a || !a.equation) return false;
    const sc = a.scope || { type: ASSUMPTION_SCOPE.GLOBAL };
    if (sc.type === ASSUMPTION_SCOPE.GLOBAL) return true;
    if (claimOffset < 0) return sc.type === ASSUMPTION_SCOPE.FROM_OFFSET;
    if (sc.type === ASSUMPTION_SCOPE.FROM_OFFSET) {
      return claimOffset >= (sc.startOffset || 0);
    }
    if (sc.type === ASSUMPTION_SCOPE.BRANCH) {
      return claimOffset >= (sc.startOffset || 0) && claimOffset <= (sc.endOffset ?? Infinity);
    }
    return false;
  });

  if (inScope.length === 0) return [];
  const targetVars = new Set(Array.isArray(claimVars) ? claimVars : [...claimVars]);
  if (targetVars.size === 0) return [];

  // Connected-component expansion in variable graph so chained substitutions (x=y+1, y=2z, z=w-3) all join
  const reachableVars = new Set(targetVars);
  let changed = true;
  while (changed) {
    changed = false;
    for (const a of inScope) {
      const aVars = Array.isArray(a.variables) ? a.variables : _extractAssumptionVars(a.equation);
      if (aVars.some(v => reachableVars.has(v))) {
        for (const v of aVars) {
          if (!reachableVars.has(v)) {
            reachableVars.add(v);
            changed = true;
          }
        }
      }
    }
  }

  const selected = inScope.filter(a => {
    const aVars = Array.isArray(a.variables) ? a.variables : _extractAssumptionVars(a.equation);
    return aVars.some(v => reachableVars.has(v));
  });

  // Also ensure any global assumption pair sharing the exact same single-var LHS (potential contradiction like x=1, x=2)
  // is kept together if any of them was selected (already guaranteed by reachableVars) — and if the problem has
  // explicit global contradictory equations on the same variable set, preserve them!
  return selected.map(a => ({
    equation: a.equation,
    provenance: a.provenance,
    origin: a.origin || null,
    scope: a.scope?.type || ASSUMPTION_SCOPE.GLOBAL,
    domain_restrictions: Array.isArray(a.domainRestrictions) ? a.domainRestrictions : [],
    ...(a.requiresIdentityCheck ? { requires_identity_check: true, target_constraint: a.targetConstraint } : {})
  }));
}

/**
 * Enriches extracted claims and their verification results with the formal
 * Structured Claim & Derivation-Step Verification Contract.
 */
function enrichClaimsWithContract(claims, verificationResults = [], options = {}) {
  if (!Array.isArray(claims)) return [];
  const total = claims.length;

  return claims.map((claim, idx) => {
    const verification = Array.isArray(verificationResults) ? verificationResults[idx] : null;
    const claimId = `claim_${idx + 1}`;
    const prevStepId = idx > 0 ? `claim_${idx}` : null;
    const nextStepId = idx + 1 < total ? `claim_${idx + 2}` : null;
    const isFinalAnswer = Boolean(claim?.data?.from_boxed_conclusion || (idx === total - 1 && /\\boxed/.test(claim?.raw_match || '')));

    const exprSource =
      claim?.data?.equation ||
      (claim?.data?.expr1 && claim?.data?.expr2 ? `${claim.data.expr1} = ${claim.data.expr2}` : null) ||
      claim?.data?.target_expression ||
      claim?.data?.expression ||
      claim?.data?.integrand ||
      claim?.raw_match ||
      '';

    const ir = buildMathIR(exprSource, {
      claimType: claim?.claim_type,
      domain: claim?.domain,
      stepIndex: idx,
      isFinalAnswer,
      userPrompt: options.userPrompt || claim?.userPrompt,
      originalDomainProfile: options.originalDomainProfile || claim?.data?.originalDomainProfile || null,
      originalDomainRestrictions: claim?.data?.originalDomainRestrictions
    });

    const semanticRole = classifyPropositionRole(claim?.raw_match || exprSource, {
      claimType: claim?.claim_type,
      stepIndex: idx,
      isChainedStep: total > 1 && idx < total - 1,
      isFinalAnswer
    });

    const provenance = claim?.data?.provenance || (isFinalAnswer ? CLAIM_PROVENANCE.VERIFIED_CONCLUSION : CLAIM_PROVENANCE.ASSISTANT_ASSERTED);
    const polarity = claim?.data?.polarity || ASSERTION_POLARITY.ENDORSED;

    const isVerified = Boolean(verification && verification.verified === true);
    const verificationMethod = verification
      ? `${verification.engine || (claim?.domain === 'arithmetic' ? 'mathjs' : 'sympy')}:${claim?.claim_type || claim?.domain || 'verify'}`
      : 'pending';
    const failureExplanation = !isVerified && verification
      ? (verification.details || verification.reason || verification.error_type || 'Verification failed')
      : null;

    const activeAssumptions = Array.isArray(claim?.data?.active_assumptions) ? claim.data.active_assumptions : [];
    const equivalenceMode = verification?.equivalence_mode ||
      (verification?.status === 'CONDITIONALLY_EQUIVALENT' ? 'conditional_under_assumptions' : (verification?.status === 'VERIFIED' && claim?.claim_type === 'symbolic_equivalence' ? 'unconditional_identity' : null));

    claim.contract = {
      claimId,
      stepIndex: idx,
      prevStepId,
      nextStepId,
      semanticRole,
      provenance,
      polarity,
      taskType: claim?.data?.taskType || options.taskType || TASK_TYPES.SOLVE,
      claimType: claim?.claim_type || 'unknown',
      domain: claim?.domain || 'general',
      variables: ir.variables,
      parameters: ir.parameters,
      assumptions: [...new Set([...(ir.assumptions || []), ...activeAssumptions.map(a => a.equation)])],
      activeAssumptions,
      ...(equivalenceMode ? { equivalenceMode } : {}),
      originalDomainRestrictions: ir.originalDomainRestrictions || [],
      domainRestrictions: ir.domainRestrictions,
      ...(claim?.data?.symbol_bindings ? { symbolBindings: claim.data.symbol_bindings } : {}),
      ir,
      verificationMethod,
      verificationStatus: verification?.status || 'PENDING',
      verified: isVerified,
      failureExplanation
    };

    return claim;
  });
}

module.exports = {
  IR_KINDS,
  PROPOSITION_ROLES,
  CLAIM_PROVENANCE,
  ASSERTION_POLARITY,
  TASK_TYPES,
  ASSUMPTION_PROVENANCE,
  ASSUMPTION_SCOPE,
  buildMathIR,
  analyzeMathjsAst,
  parseCanonicalToAstSummary,
  classifyPropositionRole,
  classifyUserTask,
  extractPromptProposedSteps,
  extractOriginalDomainProfile,
  extractActiveAssumptionProfile,
  extractScopedAuxiliaryDefinitions,
  selectRelevantAssumptionsForClaim,
  extractExactBoundRootBindings,
  classifyClaimProvenanceAndPolarity,
  canonicalPairKey,
  extractBoundSubstitutionSpec,
  enrichClaimsWithContract
};
