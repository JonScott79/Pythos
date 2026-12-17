/**
 * server/mastery/casVerifiedDrillGenerator.js
 *
 * SymPy-Verified Targeted Practice Drill Generator & Grader (Phase E — v2.0.0)
 *
 * Every drill problem generated here is independently solved and validated by Pythos's
 * deterministic CAS (`runDeterministicVerification`) BEFORE being returned to the student.
 * Guarantees clean numbers, exact domain restrictions, progressive hints, and CAS-verified grading.
 */

const { runDeterministicVerification } = require('../verificationBridge');
const { toCanonicalMath } = require('../mathCanonical');
const { classifyDiagnosticError, SKILL_CATALOG } = require('./diagnosticMasteryEngine');

function createSeededRng(seed) {
  if (seed === null || seed === undefined || !Number.isFinite(Number(seed))) {
    return () => Math.random();
  }
  let state = (Math.floor(Number(seed)) >>> 0) || 1;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function pickInt(rng, min, max, exclude = []) {
  const excl = new Set(exclude);
  for (let i = 0; i < 40; i++) {
    const n = min + Math.floor(rng() * (max - min + 1));
    if (!excl.has(n)) return n;
  }
  return min;
}

function pickOne(rng, arr) {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function buildDrillBlueprint(topic, difficulty, rng) {
  const diff = ['easier', 'medium', 'harder'].includes(difficulty) ? difficulty : 'medium';

  if (topic === 'rational_domain_traps') {
    const hole = pickInt(rng, 2, diff === 'easier' ? 4 : 6);
    const otherRoot = pickInt(rng, -5, 7, [hole, 0]);
    const rhs = pickInt(rng, -3, 5, [hole - otherRoot, 0]);
    // ((x - hole)(x - otherRoot)) / (x - hole) = rhs  =>  x - otherRoot = rhs => x = otherRoot + rhs (valid, != hole)
    const bCoef = -(hole + otherRoot);
    const cCoef = hole * otherRoot;
    const sol = otherRoot + rhs;
    const bTerm = bCoef >= 0 ? `+ ${bCoef}*x` : `- ${Math.abs(bCoef)}*x`;
    const cTerm = cCoef >= 0 ? `+ ${cCoef}` : `- ${Math.abs(cCoef)}`;
    const equation = `(x^2 ${bTerm} ${cTerm})/(x - ${hole}) = ${rhs}`;
    const bLatex = bCoef >= 0 ? `+ ${bCoef}x` : `- ${Math.abs(bCoef)}x`;
    const cLatex = cCoef >= 0 ? `+ ${cCoef}` : `- ${Math.abs(cCoef)}`;
    return {
      topic,
      difficulty: diff,
      prompt: `Solve for all real values of x and preserve domain restrictions: ${equation}`,
      latex: `\\frac{x^2 ${bLatex} ${cLatex}}{x - ${hole}} = ${rhs}`,
      equation,
      variable: 'x',
      expectedAnswer: String(sol),
      expectedSolutions: [String(sol)],
      domainRestrictions: [`x != ${hole}`],
      excludedValues: [hole],
      claimSpec: {
        domain: 'algebra',
        claim_type: 'equation_solution',
        raw_match: `x = ${sol}`,
        data: {
          equation,
          variable: 'x',
          proposed_solutions: [String(sol)],
          originalDomainRestrictions: [`x != ${hole}`],
          forceSympy: true
        }
      },
      hints: [
        `First note the denominator restriction before doing any algebra: x - ${hole} ≠ 0, so x ≠ ${hole}.`,
        `Factor the numerator x^2 ${bLatex} ${cLatex} into (x - ${hole})(x ${otherRoot >= 0 ? `- ${otherRoot}` : `+ ${Math.abs(otherRoot)}`}), then cancel (x - ${hole}) for x ≠ ${hole}.`
      ],
      solutionSteps: [
        `Domain restriction: x ≠ ${hole}.`,
        `Factor numerator: (x - ${hole})(x ${otherRoot >= 0 ? `- ${otherRoot}` : `+ ${Math.abs(otherRoot)}`}) / (x - ${hole}) = ${rhs}.`,
        `Cancel (x - ${hole}) for x ≠ ${hole}: x ${otherRoot >= 0 ? `- ${otherRoot}` : `+ ${Math.abs(otherRoot)}`} = ${rhs}.`,
        `Solve: x = ${sol}, which satisfies x ≠ ${hole}.`
      ]
    };
  }

  if (topic === 'radical_extraneous_roots') {
    // sqrt(x + k) = x where positive root r > 0 satisfies r^2 = r + k => k = r*(r - 1); extraneous root is 1 - r < 0
    const r = pickInt(rng, diff === 'easier' ? 2 : 3, diff === 'harder' ? 7 : 5);
    const k = r * (r - 1);
    const extraneous = 1 - r;
    const equation = `sqrt(x + ${k}) = x`;
    return {
      topic,
      difficulty: diff,
      prompt: `Solve over the real numbers and reject any extraneous roots: ${equation}`,
      latex: `\\sqrt{x + ${k}} = x`,
      equation,
      variable: 'x',
      expectedAnswer: String(r),
      expectedSolutions: [String(r)],
      domainRestrictions: [`x >= 0`, `x + ${k} >= 0`],
      excludedValues: [extraneous],
      claimSpec: {
        domain: 'algebra',
        claim_type: 'equation_solution',
        raw_match: `x = ${r}`,
        data: { equation, variable: 'x', proposed_solutions: [String(r)], forceSympy: true }
      },
      hints: [
        `Because the principal square root is always non-negative, any real solution must satisfy x ≥ 0.`,
        `Square both sides to get x + ${k} = x^2, factor (x - ${r})(x + ${Math.abs(extraneous)}) = 0, and test BOTH roots back in the original equation.`
      ],
      solutionSteps: [
        `Domain & sign check: x + ${k} ≥ 0 and RHS x ≥ 0.`,
        `Square both sides: x + ${k} = x^2  ⇒  x^2 - x - ${k} = 0.`,
        `Factor: (x - ${r})(x + ${Math.abs(extraneous)}) = 0  ⇒  candidates x = ${r}, x = ${extraneous}.`,
        `Check in original: x = ${r} gives √${r + k} = ${r} (valid); x = ${extraneous} gives √${extraneous + k} = ${Math.abs(extraneous)} ≠ ${extraneous} (extraneous, rejected).`
      ]
    };
  }

  if (topic === 'quadratic_factoring') {
    const r1 = pickInt(rng, -6, 6, [0]);
    const r2 = pickInt(rng, -6, 6, [0, r1]);
    const b = -(r1 + r2);
    const c = r1 * r2;
    const bStr = b === 0 ? '' : (b > 0 ? ` + ${b}*x` : ` - ${Math.abs(b)}*x`);
    const cStr = c >= 0 ? ` + ${c}` : ` - ${Math.abs(c)}`;
    const equation = `x^2${bStr}${cStr} = 0`;
    const sorted = [r1, r2].sort((a, bVal) => a - bVal);
    return {
      topic,
      difficulty: diff,
      prompt: `Find all real roots of the quadratic equation: ${equation}`,
      latex: `x^2${bStr.replace(/\*/g, '')}${cStr} = 0`,
      equation,
      variable: 'x',
      expectedAnswer: `${sorted[0]}, ${sorted[1]}`,
      expectedSolutions: sorted.map(String),
      domainRestrictions: [],
      excludedValues: [],
      claimSpec: {
        domain: 'algebra',
        claim_type: 'equation_solution',
        raw_match: `x = ${sorted.join(', ')}`,
        data: { equation, variable: 'x', proposed_solutions: sorted.map(String), forceSympy: true }
      },
      hints: [
        `Look for two integers whose product is ${c} and whose sum is ${-b}.`,
        `Write the polynomial in factored form (x - r1)(x - r2) = 0 and set each factor to zero.`
      ],
      solutionSteps: [
        `Factor: (x ${r1 >= 0 ? `- ${r1}` : `+ ${Math.abs(r1)}`})(x ${r2 >= 0 ? `- ${r2}` : `+ ${Math.abs(r2)}`}) = 0.`,
        `Roots: x = ${sorted[0]} and x = ${sorted[1]}.`
      ]
    };
  }

  if (topic === 'calculus_derivatives') {
    const a = pickInt(rng, 2, diff === 'harder' ? 6 : 4);
    const b = pickInt(rng, -6, 6, [0]);
    const c = pickInt(rng, -8, 8, [0]);
    const d = pickInt(rng, -9, 9, [0]);
    const bPart = b >= 0 ? `+ ${b}*x^2` : `- ${Math.abs(b)}*x^2`;
    const cPart = c >= 0 ? `+ ${c}*x` : `- ${Math.abs(c)}*x`;
    const dPart = d >= 0 ? `+ ${d}` : `- ${Math.abs(d)}`;
    const expr = `${a}*x^3 ${bPart} ${cPart} ${dPart}`;
    const da = 3 * a;
    const db = 2 * b;
    const deriv = `${da}*x^2 ${db >= 0 ? `+ ${db}*x` : `- ${Math.abs(db)}*x`} ${c >= 0 ? `+ ${c}` : `- ${Math.abs(c)}`}`;
    return {
      topic,
      difficulty: diff,
      prompt: `Find the derivative f'(x) of f(x) = ${expr.replace(/\*/g, '')}`,
      latex: `f(x) = ${expr.replace(/\*/g, '')}`,
      expression: expr,
      variable: 'x',
      expectedAnswer: deriv.replace(/\*/g, ''),
      expectedDerivative: deriv,
      domainRestrictions: [],
      excludedValues: [],
      claimSpec: {
        domain: 'calculus',
        claim_type: 'derivative',
        raw_match: `d/dx[${expr}] = ${deriv}`,
        data: { expression: expr, variable: 'x', proposed_derivative: deriv, proposed_value: deriv, forceSympy: true }
      },
      hints: [
        `Apply the power rule d/dx(k·x^n) = k·n·x^(n-1) to each term independently.`,
        `Remember the derivative of the constant term (${d}) is 0.`
      ],
      solutionSteps: [
        `d/dx(${a}x^3) = ${da}x^2`,
        `d/dx(${b}x^2) = ${db}x`,
        `d/dx(${c}x) = ${c}, and d/dx(${d}) = 0.`,
        `Combine: f'(x) = ${deriv.replace(/\*/g, '')}.`
      ]
    };
  }

  if (topic === 'definite_integrals') {
    const a = pickInt(rng, 1, 3) * 3; // multiple of 3 for clean integer antiderivative
    const b = pickInt(rng, 1, 4) * 2; // multiple of 2
    const c = pickInt(rng, 1, 5);
    const upper = pickInt(rng, 1, diff === 'harder' ? 3 : 2);
    const integrand = `${a}*x^2 - ${b}*x + ${c}`;
    const exactVal = (a / 3) * Math.pow(upper, 3) - (b / 2) * Math.pow(upper, 2) + c * upper;
    return {
      topic,
      difficulty: diff,
      prompt: `Evaluate the definite integral from 0 to ${upper} of (${integrand.replace(/\*/g, '')}) dx`,
      latex: `\\int_{0}^{${upper}} (${integrand.replace(/\*/g, '')})\\,dx`,
      integrand,
      variable: 'x',
      lower: '0',
      upper: String(upper),
      expectedAnswer: String(exactVal),
      domainRestrictions: [],
      excludedValues: [],
      claimSpec: {
        domain: 'calculus',
        claim_type: 'definite_integral',
        raw_match: `int_0^${upper} (${integrand}) dx = ${exactVal}`,
        data: { expression: integrand, integrand, variable: 'x', lower_bound: '0', upper_bound: String(upper), proposed_value: String(exactVal), forceSympy: true }
      },
      hints: [
        `Find an antiderivative F(x) term-by-term: ∫ ${a}x^2 dx = ${a / 3}x^3, ∫ -${b}x dx = -${b / 2}x^2, ∫ ${c} dx = ${c}x.`,
        `Apply the Fundamental Theorem of Calculus: F(${upper}) - F(0).`
      ],
      solutionSteps: [
        `Antiderivative: F(x) = ${a / 3}x^3 - ${b / 2}x^2 + ${c}x.`,
        `Evaluate F(${upper}) = ${(a / 3) * Math.pow(upper, 3)} - ${(b / 2) * Math.pow(upper, 2)} + ${c * upper} = ${exactVal}.`,
        `Subtract F(0) = 0 to get ${exactVal}.`
      ]
    };
  }

  if (topic === 'trig_exact_equations') {
    const bank = [
      { eq: 'sin(x) = 1/2', latex: '\\sin(x) = \\frac{1}{2}', sols: ['pi/6', '5*pi/6'], disp: 'π/6, 5π/6', hint1: 'sin(x) is positive in Quadrants I and II with reference angle π/6.' },
      { eq: 'cos(x) = 1/2', latex: '\\cos(x) = \\frac{1}{2}', sols: ['pi/3', '5*pi/3'], disp: 'π/3, 5π/3', hint1: 'cos(x) is positive in Quadrants I and IV with reference angle π/3.' },
      { eq: 'tan(x) = 1', latex: '\\tan(x) = 1', sols: ['pi/4', '5*pi/4'], disp: 'π/4, 5π/4', hint1: 'tan(x) is positive in Quadrants I and III with reference angle π/4.' }
    ];
    const item = pickOne(rng, bank);
    return {
      topic,
      difficulty: diff,
      prompt: `Solve ${item.eq} on the interval [0, 2π).`,
      latex: `${item.latex} \\quad \\text{on } [0, 2\\pi)`,
      equation: item.eq,
      variable: 'x',
      expectedAnswer: item.disp,
      expectedSolutions: item.sols,
      domainRestrictions: ['0 <= x < 2*pi'],
      excludedValues: [],
      claimSpec: {
        domain: 'algebra',
        claim_type: 'equation_solution',
        raw_match: `x = ${item.sols.join(', ')}`,
        data: { equation: item.eq, variable: 'x', proposed_solutions: item.sols, forceSympy: true }
      },
      hints: [
        item.hint1,
        `List both angles inside [0, 2π) in exact radians.`
      ],
      solutionSteps: [
        item.hint1,
        `Solutions on [0, 2π): x = ${item.disp}.`
      ]
    };
  }

  if (topic === 'rational_inequalities') {
    const rLow = pickInt(rng, -4, -1);
    const rHigh = pickInt(rng, 1, 3);
    const pole = rHigh + pickInt(rng, 1, 3);
    const ineq = `((x - ${rHigh})*(x + ${Math.abs(rLow)}))/(x - ${pole}) >= 0`;
    const expectedInterval = `[${rLow}, ${rHigh}] U (${pole}, oo)`;
    return {
      topic,
      difficulty: diff,
      prompt: `Solve the rational inequality over the real numbers: ${ineq}`,
      latex: `\\frac{(x - ${rHigh})(x + ${Math.abs(rLow)})}{x - ${pole}} \\ge 0`,
      inequality: ineq,
      variable: 'x',
      expectedAnswer: expectedInterval,
      domainRestrictions: [`x != ${pole}`],
      excludedValues: [pole],
      claimSpec: {
        domain: 'algebra',
        claim_type: 'inequality_solution',
        raw_match: `${ineq} => ${expectedInterval}`,
        data: {
          inequality: ineq,
          variable: 'x',
          proposed_intervals: expectedInterval,
          forceSympy: true
        }
      },
      hints: [
        `Find the numerator zeros (x = ${rLow}, x = ${rHigh}) and the denominator pole (x = ${pole}, which MUST stay strictly open!).`,
        `Test the sign of the expression on each of the 4 intervals split by ${rLow}, ${rHigh}, and ${pole}.`
      ],
      solutionSteps: [
        `Critical points: numerator zeros at x = ${rLow}, ${rHigh} (closed brackets); denominator pole at x = ${pole} (open parenthesis).`,
        `Sign chart positive/zero intervals: ${expectedInterval}.`
      ]
    };
  }

  // Default: linear_sign_discipline (a*x + b = c with clean integer solution & negative-sign discipline)
  const a = pickInt(rng, diff === 'easier' ? 2 : 3, diff === 'harder' ? 9 : 6) * (diff === 'easier' ? 1 : pickOne(rng, [1, -1]));
  const sol = pickInt(rng, -8, 9, [0]);
  const b = pickInt(rng, -15, 15, [0]);
  const c = a * sol + b;
  const bTerm = b >= 0 ? `+ ${b}` : `- ${Math.abs(b)}`;
  const equation = `${a}*x ${bTerm} = ${c}`;
  return {
    topic: 'linear_sign_discipline',
    difficulty: diff,
    prompt: `Solve for x: ${equation.replace(/\*/g, '')}`,
    latex: `${a}x ${bTerm} = ${c}`,
    equation,
    variable: 'x',
    expectedAnswer: String(sol),
    expectedSolutions: [String(sol)],
    domainRestrictions: [],
    excludedValues: [],
    claimSpec: {
      domain: 'algebra',
      claim_type: 'equation_solution',
      raw_match: `x = ${sol}`,
      data: { equation, variable: 'x', proposed_solutions: [String(sol)], forceSympy: true }
    },
    hints: [
      `First ${b >= 0 ? `subtract ${b}` : `add ${Math.abs(b)}`} on both sides to isolate ${a}x.`,
      `Then divide both sides by ${a}, paying close attention to the sign.`
    ],
    solutionSteps: [
      `Isolate the x term: ${a}x = ${c - b}.`,
      `Divide by ${a}: x = ${sol}.`
    ]
  };
}

/**
 * Generates a practice drill AND verifies its ground truth with SymPy/Math.js BEFORE returning.
 */
async function generateCasVerifiedDrill({ topic = 'rational_domain_traps', difficulty = 'medium', seed = null } = {}) {
  const safeTopic = SKILL_CATALOG[topic] ? topic : 'linear_sign_discipline';
  const rng = createSeededRng(seed);

  for (let attempt = 0; attempt < 4; attempt++) {
    const bp = buildDrillBlueprint(safeTopic, difficulty, rng);
    const ver = await runDeterministicVerification(bp.claimSpec, bp.prompt);
    if (ver && ver.verified === true) {
      return {
        ok: true,
        id: `drill_${safeTopic}_${Date.now().toString(36)}_${attempt}`,
        topic: bp.topic,
        topicLabel: SKILL_CATALOG[bp.topic]?.label || bp.topic,
        difficulty: bp.difficulty,
        prompt: bp.prompt,
        latex: bp.latex,
        equation: bp.equation || null,
        expression: bp.expression || null,
        inequality: bp.inequality || null,
        integrand: bp.integrand || null,
        lower: bp.lower || null,
        upper: bp.upper || null,
        variable: bp.variable || 'x',
        expectedAnswer: bp.expectedAnswer,
        expectedSolutions: bp.expectedSolutions || null,
        expectedDerivative: bp.expectedDerivative || null,
        domainRestrictions: bp.domainRestrictions || [],
        excludedValues: bp.excludedValues || [],
        hints: bp.hints,
        solutionSteps: bp.solutionSteps,
        casVerified: true,
        verificationEngine: ver.engine || 'sympy',
        verificationStatus: ver.status || 'VERIFIED'
      };
    }
  }

  return {
    ok: false,
    error: 'Could not certify a practice drill with CAS after multiple attempts.'
  };
}

/**
 * Deterministically grades a student's answer against a CAS-verified drill.
 */
async function checkDrillAnswer({ drill, studentAnswer = '' } = {}) {
  if (!drill || typeof drill !== 'object') {
    return { ok: false, error: 'Missing drill payload.' };
  }
  const cleanAns = String(studentAnswer || '').trim();
  if (!cleanAns) {
    return { ok: false, error: 'Please enter an answer to check.' };
  }

  const varName = drill.variable || 'x';
  const stripped = cleanAns
    .replace(/^f'\([^)]+\)\s*=\s*/i, '')
    .replace(new RegExp(`^${varName}\\s*=\\s*`, 'i'), '')
    .replace(/π/g, 'pi')
    .trim();

  // 1. Check domain/excluded-value violation first (high-signal diagnostic!)
  if (Array.isArray(drill.excludedValues) && drill.excludedValues.length > 0) {
    const pieces = stripped.split(/\s*(?:,|;|\bor\b|\band\b)\s*/i).map(p => p.replace(new RegExp(`^${varName}\\s*=\\s*`, 'i'), '').trim()).filter(Boolean);
    const hitExcluded = drill.excludedValues.find(ex => pieces.some(p => {
      const n = Number(p);
      return Number.isFinite(n) && Math.abs(n - Number(ex)) < 1e-7;
    }));
    if (hitExcluded !== undefined) {
      const isRadical = drill.topic === 'radical_extraneous_roots';
      const diagTag = isRadical ? 'EXTRANEOUS_ROOT_ACCEPTED' : 'DOMAIN_RESTRICTION_DROPPED';
      return {
        ok: true,
        correct: false,
        status: isRadical ? 'EXTRANEOUS_ROOT' : 'DOMAIN_VIOLATION',
        diagnosticErrorTag: diagTag,
        feedback: isRadical
          ? `${varName} = ${hitExcluded} is an extraneous root that violates the original radical equation! Plugging it back in shows LHS ≠ RHS.`
          : `${varName} = ${hitExcluded} is excluded from the original domain (${(drill.domainRestrictions || []).join(', ')}).`,
        expectedAnswer: drill.expectedAnswer
      };
    }
  }

  // 2. Derivative drill check
  if (drill.topic === 'calculus_derivatives' && drill.expression) {
    const normProp = toCanonicalMath(stripped).replace(/\*\*/g, '^');
    const ver = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'derivative',
      raw_match: `d/d${varName}[${drill.expression}] = ${normProp}`,
      data: { expression: drill.expression, variable: varName, proposed_derivative: normProp, proposed_value: normProp, forceSympy: true }
    }, drill.prompt);
    const correct = ver?.verified === true;
    return {
      ok: true,
      correct,
      status: ver?.status || (correct ? 'VERIFIED' : 'INCORRECT'),
      diagnosticErrorTag: correct ? null : 'CHAIN_RULE_INNER_DERIVATIVE',
      feedback: correct ? 'Exact derivative verified by SymPy CAS!' : (ver?.details || 'That derivative does not match f\'(x). Check each term using the power rule.'),
      expectedAnswer: drill.expectedAnswer
    };
  }

  // 3. Definite integral drill check
  if (drill.topic === 'definite_integrals' && drill.integrand) {
    const normVal = toCanonicalMath(stripped).replace(/\*\*/g, '^');
    const ver = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'definite_integral',
      raw_match: `int_${drill.lower}^${drill.upper} (${drill.integrand}) d${varName} = ${normVal}`,
      data: { expression: drill.integrand, integrand: drill.integrand, variable: varName, lower_bound: drill.lower, upper_bound: drill.upper, proposed_value: normVal, forceSympy: true }
    }, drill.prompt);
    const correct = ver?.verified === true;
    return {
      ok: true,
      correct,
      status: ver?.status || (correct ? 'VERIFIED' : 'INCORRECT'),
      diagnosticErrorTag: correct ? null : 'INTEGRATION_EVALUATION_ERROR',
      feedback: correct ? 'Definite integral value verified by SymPy CAS!' : (ver?.details || 'That definite integral value does not match F(upper) - F(lower).'),
      expectedAnswer: drill.expectedAnswer
    };
  }

  // 4. Inequality drill check
  if (drill.topic === 'rational_inequalities' && drill.inequality) {
    const ver = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'inequality_solution',
      raw_match: `${drill.inequality} => ${stripped}`,
      data: { inequality: drill.inequality, variable: varName, proposed_intervals: stripped, forceSympy: true }
    }, drill.prompt);
    const correct = ver?.verified === true;
    return {
      ok: true,
      correct,
      status: ver?.status || (correct ? 'VERIFIED' : 'INCORRECT'),
      diagnosticErrorTag: correct ? null : 'INEQUALITY_BOUNDARY_ERROR',
      feedback: correct ? 'Exact interval solution set verified by SymPy CAS!' : (ver?.details || 'Check the sign chart and make sure vertical asymptote poles stay open.'),
      expectedAnswer: drill.expectedAnswer
    };
  }

  // 5. Equation-solving drills (linear, quadratic, rational domain, radical, trig)
  if (drill.equation) {
    const pieces = stripped
      .split(/\s*(?:,|;|\bor\b|\band\b)\s*/i)
      .map(p => toCanonicalMath(p.replace(new RegExp(`^${varName}\\s*=\\s*`, 'i'), '').trim()).replace(/\*\*/g, '^'))
      .filter(Boolean);

    const ver = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'equation_solution',
      raw_match: `${varName} = ${pieces.join(', ')}`,
      data: {
        equation: drill.equation,
        variable: varName,
        proposed_solutions: pieces,
        originalDomainRestrictions: drill.domainRestrictions || [],
        forceSympy: true
      }
    }, `Solve ${drill.equation}`);

    const correct = ver?.verified === true;
    return {
      ok: true,
      correct,
      status: ver?.status || (correct ? 'VERIFIED' : 'INCORRECT'),
      diagnosticErrorTag: correct ? null : classifyDiagnosticError({ status: ver?.status, reason: ver?.details, topic: drill.topic, prompt: drill.prompt }),
      feedback: correct
        ? 'Exact solution set verified by SymPy CAS!'
        : (ver?.status === 'INCOMPLETE_ROOT_SET'
            ? 'You found one valid root, but there is another valid solution to this equation!'
            : (ver?.details || 'That answer does not satisfy the original equation.')),
      expectedAnswer: drill.expectedAnswer
    };
  }

  return { ok: false, error: 'Unsupported drill specification.' };
}

module.exports = {
  generateCasVerifiedDrill,
  checkDrillAnswer
};
