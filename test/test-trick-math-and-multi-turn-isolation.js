/**
 * test/test-trick-math-and-multi-turn-isolation.js
 *
 * Comprehensive 8-Problem Trick Math, Multi-Turn Isolation & Truth-First Synthesis Regression Suite:
 * Covers the 8 classic trick-math edge cases sequentially inside ONE multi-turn session
 * starting immediately after Turn 1's SAS triangle problem (reproducing production reports
 * PY-31e57dce, PY-13db32fa, PY-693b5094, PY-67285f78, PY-b08df845, PY-d97377a8):
 *   1. Simplify \sqrt{x^2} for all real x -> |x| (not x)
 *   2. Solve (x^2 - 9)/(x - 3) = 6 -> No solution (x = 3 excluded)
 *   3. Solve \sqrt{2x + 3} = x -> Only x = 3 (reject extraneous x = -1; superset step 2x+3=x^2 allowed)
 *   4. Solve: \ln(x - 2) + \ln(x + 2) = \ln 5 -> Only x = 3 (x > 2; reject x = -3)
 *   5. Solve \sin(2x) = \sqrt{3}/2 on [0, 2\pi) -> Four solutions: pi/6, pi/3, 7*pi/6, 4*pi/3
 *   6. Solve |2x - 3| = x + 1 -> Both solutions: x = 2/3, 4 (branch steps 2x-3=x+1 & 2x-3=-(x+1) allowed)
 *   7. Evaluate \lim_{x\to 0} (\sqrt{1+3x}-1)/x -> 3/2 (conjugate rationalization & punctured neighborhood)
 *   8. Differentiate f(x) = x^x, for x > 0 -> x^x(\ln x + 1)
 *
 * PLUS Truth-First "Prove Wrong -> Produce Right" tests for every single problem!
 */

const assert = require('assert');
const contextManager = require('../server/contextManager');
const { verifyResponseClaims, runDeterministicVerification, closeVerifierDaemon } = require('../server/verificationBridge');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const specialistAssist = require('../server/specialistAssist');
const calculusEngine = require('../server/engines/calculusEngine');

console.log('======================================================================');
console.log('PYTHOS: 8 TRICK-MATH PROBLEMS, MULTI-TURN ISOLATION & TRUTH-FIRST SUITE');
console.log('======================================================================\n');

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ [FAIL] ${name}: ${err.message}`);
    if (err.stack) {
      console.error('    ' + err.stack.split('\n').slice(1, 4).join('\n    '));
    }
  }
}

const PROBLEMS = [
  {
    num: 1,
    prompt: 'Simplify \\(\\sqrt{x^2}\\) for all real \\(x\\).',
    ideal: 'For all real numbers $x$, the principal square root is always nonnegative:\n\n$$\\sqrt{x^2} = |x|$$\n\n$$\\boxed{|x|}$$'
  },
  {
    num: 2,
    prompt: 'Solve \\(\\frac{x^2-9}{x-3}=6\\).',
    ideal: 'First note the domain restriction: $x - 3 \\neq 0$, so $x \\neq 3$.\n\nFactoring the numerator for $x \\neq 3$:\n$$\\frac{(x-3)(x+3)}{x-3} = x + 3$$\n\nSetting $x + 3 = 6$ gives $x = 3$. However, $x = 3$ is excluded from the domain because it makes the denominator zero.\n\nTherefore, there is **no solution**.\n\n$$\\boxed{\\text{No solution}}$$'
  },
  {
    num: 3,
    prompt: 'Solve \\(\\sqrt{2x+3}=x\\).',
    ideal: 'Domain restriction: $2x + 3 \\ge 0$ and $x \\ge 0$.\n\nSquare both sides:\n$$2x + 3 = x^2$$\n$$x^2 - 2x - 3 = 0$$\n$$(x - 3)(x + 1) = 0$$\n\nChecking both candidates in $\\sqrt{2x+3} = x$:\n- For $x = 3$: $\\sqrt{9} = 3$ (valid).\n- For $x = -1$: $\\sqrt{1} = 1 \\neq -1$ (extraneous, rejected).\n\n$$\\boxed{x = 3}$$'
  },
  {
    num: 4,
    prompt: 'Solve: \\(\\ln(x-2)+\\ln(x+2)=\\ln 5\\).',
    ideal: 'Domain restrictions: $x - 2 > 0$ and $x + 2 > 0$, so $x > 2$.\n\nCombine logarithms:\n$$\\ln((x-2)(x+2)) = \\ln 5$$\n$$x^2 - 4 = 5$$\n$$x^2 = 9$$\n\nThis gives $x = 3$ or $x = -3$. Since $x > 2$, $x = -3$ is rejected.\n\n$$\\boxed{x = 3}$$'
  },
  {
    num: 5,
    prompt: 'Solve \\(\\sin(2x)=\\sqrt{3}/2\\) on \\([0,2\\pi)\\).',
    ideal: 'We want $\\sin(2x) = \\frac{\\sqrt{3}}{2}$ for $x \\in [0, 2\\pi)$, so $2x \\in [0, 4\\pi)$.\n\nThe angles with sine equal to $\\frac{\\sqrt{3}}{2}$ in $[0, 4\\pi)$ are:\n$$2x = \\frac{\\pi}{3},\\; \\frac{2\\pi}{3},\\; \\frac{7\\pi}{3},\\; \\frac{8\\pi}{3}$$\n\nDividing by $2$:\n$$\\boxed{x = \\frac{\\pi}{6},\\; \\frac{\\pi}{3},\\; \\frac{7\\pi}{6},\\; \\frac{4\\pi}{3}}$$'
  },
  {
    num: 6,
    prompt: 'Solve \\(|2x-3|=x+1\\).',
    ideal: 'Split $|2x - 3| = x + 1$ into two cases (with $x + 1 \\ge 0$, so $x \\ge -1$):\n\nCase 1: $2x - 3 = x + 1 \\implies x = 4$.\n\nCase 2: $2x - 3 = -(x + 1) \\implies 2x - 3 = -x - 1 \\implies 3x = 2 \\implies x = \\frac{2}{3}$.\n\nBoth satisfy the original equation:\n$$\\boxed{x = \\frac{2}{3},\\; x = 4}$$'
  },
  {
    num: 7,
    prompt: 'Evaluate \\(\\lim_{x\\to0}\\frac{\\sqrt{1+3x}-1}{x}\\).',
    ideal: 'We want to evaluate\n\\[\n\\lim_{x\\to 0}\\frac{\\sqrt{1+3x}-1}{x}.\n\\]\n\nWhen \\(x\\) is very close to \\(0\\), we have a \\(0/0\\) indeterminate form. Rationalize the numerator:\n\n### Step 1 – Multiply by the conjugate\n\\[\n\\frac{\\sqrt{1+3x}-1}{x} \\cdot \\frac{\\sqrt{1+3x}+1}{\\sqrt{1+3x}+1} = \\frac{(\\sqrt{1+3x})^2 - 1^2}{x(\\sqrt{1+3x}+1)} = \\frac{3x}{x(\\sqrt{1+3x}+1)} = \\frac{3}{\\sqrt{1+3x}+1}\n\\]\n\nTaking the limit as $x \\to 0$:\n\\[\n\\lim_{x \\to 0} \\frac{\\sqrt{1+3x}-1}{x} = \\frac{3}{\\sqrt{1+0}+1} = \\frac{3}{2}\n\\]\n\n$$\\boxed{\\frac{3}{2}}$$'
  },
  {
    num: 8,
    prompt: 'Differentiate \\(f(x)=x^x\\), for \\(x>0\\).',
    ideal: 'Using logarithmic differentiation for $x > 0$:\n$$\\ln f(x) = x \\ln x$$\nDifferentiate both sides with respect to $x$:\n$$\\frac{f\'(x)}{f(x)} = \\ln x + 1$$\nMultiply by $f(x) = x^x$:\n$$f\'(x) = x^x(\\ln x + 1)$$\n\n$$\\boxed{x^x(\\ln x + 1)}$$'
  }
];

(async () => {
  // 1. Sequential multi-turn session starting right after Turn 1's SAS triangle!
  await check('1. Multi-Turn Isolation & Zero-Withholding Verification across ALL 8 trick-math problems after SAS triangle', async () => {
    const sessionMsgs = [
      { role: 'user', content: 'Problem 1 – Using the Law of Sines: In triangle ABC you know A = 40°, b = 7 cm, c = 10 cm. Find angle B and side a.' },
      { role: 'assistant', content: 'Because A=40°, b=7, c=10 is SAS, use Law of Cosines first.' }
    ];

    for (const prob of PROBLEMS) {
      sessionMsgs.push({ role: 'user', content: prob.prompt });
      const state = contextManager.extractActiveProblemState(sessionMsgs);
      const effPrompt = contextManager.buildEffectivePrompt(sessionMsgs);

      assert.strictEqual(Boolean(state.active?.problemModel), false, `Problem #${prob.num} must NOT inherit zombie SAS ProblemModel`);
      assert.strictEqual(effPrompt, prob.prompt, `Problem #${prob.num} buildEffectivePrompt contaminated: got ${JSON.stringify(effPrompt)}`);

      const audit = await verifyResponseClaims(prob.ideal, effPrompt);
      assert.strictEqual(audit.invalidClaims.length, 0, `Problem #${prob.num} had false invalid claims: ${JSON.stringify(audit.invalidClaims)}`);
      assert.strictEqual((audit.unknownClaims || []).length, 0, `Problem #${prob.num} had unknown claims: ${JSON.stringify(audit.unknownClaims)}`);
      assert.strictEqual(audit.internalContradictions.length, 0, `Problem #${prob.num} had contradictions: ${JSON.stringify(audit.internalContradictions)}`);

      sessionMsgs.push({ role: 'assistant', content: prob.ideal });
    }
  });

  // 2. Specialist Assist clean extraction on Problems #1, #2, #8
  await check('2. Specialist Assist cleanly solves Simplify sqrt(x^2) -> |x|, (x^2-9)/(x-3)=6 -> NO_REAL_SOLUTION, and Differentiate f(x)=x^x -> x^x*(log(x)+1)', async () => {
    const s1 = await specialistAssist.evaluateSpecialistAssist(PROBLEMS[0].prompt, []);
    assert(s1 && s1.matched && s1.result.status === 'VERIFIED', `Expected VERIFIED for Simplify sqrt(x^2), got: ${JSON.stringify(s1)}`);
    assert(/Abs\(x\)|\|x\|/.test(String(s1.result.exactResult || s1.result.formattedResult)), `Expected |x| / Abs(x), got: ${JSON.stringify(s1.result)}`);

    const s2 = await specialistAssist.evaluateSpecialistAssist(PROBLEMS[1].prompt, []);
    assert(s2 && s2.matched && s2.result.status === 'VERIFIED' && s2.result.exactResult === 'NO_REAL_SOLUTION', `Expected NO_REAL_SOLUTION for #2, got: ${JSON.stringify(s2)}`);
    const rec2 = constructSafeVerifiedResponse({ userPrompt: PROBLEMS[1].prompt, specialistEval: s2 });
    assert(rec2 && rec2.content.includes('\\boxed{\\text{No solution}}'), `Expected certified No solution synthesis, got: ${JSON.stringify(rec2)}`);

    const s8 = await specialistAssist.evaluateSpecialistAssist(PROBLEMS[7].prompt, []);
    assert(s8 && s8.matched && s8.result.status === 'VERIFIED', `Expected VERIFIED for Differentiate f(x)=x^x, got: ${JSON.stringify(s8)}`);
    assert(String(s8.task.expression).includes('x^x'), `Expected RHS expression x^x, got: ${s8.task.expression}`);
    assert(/log\(x\)/.test(String(s8.result.exactResult || '')), `Expected log(x) in derivative of x^x, got: ${JSON.stringify(s8.result)}`);
  });

  // 3. Adversarial Wrong-Answer Detection & Truth-First Recovery ("Prove Wrong -> Produce Right") on Trick Problems!
  await check('3. Wrong Answer Catch + Truth-First Synthesis on #2 (claims x=3 -> proves No solution), #3 (claims x=-1 -> proves x=3), #4 (claims x=-3 -> proves x=3)', async () => {
    // #2: LLM wrongly gives x = 3 -> verifier catches EXTRANEOUS_ROOT with no_solution: true -> synthesizes No solution!
    const v2 = await runDeterministicVerification({
      domain: 'algebra', claim_type: 'equation_solution',
      data: { equation: '(x^2 - 9)/(x - 3) = 6', variable: 'x', proposed_solutions: [3], userPrompt: PROBLEMS[1].prompt }
    });
    assert.strictEqual(v2.verified, false);
    assert.strictEqual(v2.no_solution, true);
    const rec2 = constructSafeVerifiedResponse({
      userPrompt: PROBLEMS[1].prompt,
      invalidClaims: [{ claim: { domain: 'algebra', claim_type: 'equation_solution', data: { equation: '(x^2 - 9)/(x - 3) = 6', variable: 'x' } }, verification: v2 }]
    });
    assert(rec2 && rec2.content.includes('\\boxed{\\text{No solution}}'), `Expected No solution recovery, got: ${JSON.stringify(rec2)}`);

    // #3: LLM wrongly includes extraneous root x = -1 -> verifier catches EXTRANEOUS_ROOT with true_solutions = ['3'] -> synthesizes x = 3!
    const v3 = await runDeterministicVerification({
      domain: 'algebra', claim_type: 'equation_solution',
      data: { equation: 'sqrt(2*x + 3) = x', variable: 'x', proposed_solutions: [3, -1], userPrompt: PROBLEMS[2].prompt }
    });
    assert.strictEqual(v3.verified, false);
    assert.deepStrictEqual(v3.true_solutions, ['3']);
    const rec3 = constructSafeVerifiedResponse({
      userPrompt: PROBLEMS[2].prompt,
      invalidClaims: [{ claim: { domain: 'algebra', claim_type: 'equation_solution', data: { equation: 'sqrt(2*x + 3) = x', variable: 'x' } }, verification: v3 }]
    });
    assert(rec3 && rec3.content.includes('x = 3') && !rec3.content.includes('-1'), `Expected clean x = 3 recovery, got: ${JSON.stringify(rec3)}`);

    // #4: LLM wrongly includes x = -3 (violates log domain x > 2) -> verifier catches EXTRANEOUS_ROOT with true_solutions = ['3']!
    const v4 = await runDeterministicVerification({
      domain: 'algebra', claim_type: 'equation_solution',
      data: { equation: 'log(x - 2) + log(x + 2) = log(5)', variable: 'x', proposed_solutions: [3, -3], userPrompt: PROBLEMS[3].prompt }
    });
    assert.strictEqual(v4.verified, false);
    assert.deepStrictEqual(v4.true_solutions, ['3']);
  });

  // 4. Problem #5: Bounded-interval trig completeness (principal angle only MUST fail with LOST_ROOT and synthesize ALL 4 roots!)
  await check('4. Problem #5: Principal-angle-only sin(2x)=sqrt(3)/2 on [0,2pi) is caught (LOST_ROOT) and Truth-First Synthesis produces ALL 4 exact radian roots', async () => {
    const v5Incomplete = await runDeterministicVerification({
      domain: 'algebra', claim_type: 'equation_solution',
      data: { equation: 'sin(2*x) = sqrt(3)/2', variable: 'x', proposed_solutions: ['pi/6'], userPrompt: PROBLEMS[4].prompt }
    });
    assert.strictEqual(v5Incomplete.verified, false, 'Principal angle alone on [0, 2pi) MUST be caught as incomplete!');
    assert.strictEqual(v5Incomplete.status, 'LOST_ROOT');
    assert.strictEqual(v5Incomplete.true_solutions.length, 4, `Expected all 4 roots on [0, 2pi), got: ${JSON.stringify(v5Incomplete.true_solutions)}`);

    const rec5 = constructSafeVerifiedResponse({
      userPrompt: PROBLEMS[4].prompt,
      invalidClaims: [{ claim: { domain: 'algebra', claim_type: 'equation_solution', data: { equation: 'sin(2*x) = sqrt(3)/2', variable: 'x' } }, verification: v5Incomplete }]
    });
    assert(rec5 && rec5.source === 'VERIFIER_GROUND_TRUTH_RECOVERY');
    assert(rec5.content.includes('\\frac{\\pi}{6}') && rec5.content.includes('\\frac{4 \\pi}{3}'), `Expected exact radian LaTeX roots, got: ${rec5.content}`);
    const reaudit5 = await verifyResponseClaims(rec5.content, PROBLEMS[4].prompt);
    assert.strictEqual(reaudit5.invalidClaims.length, 0, `Synthesized 4-root trig solution must pass re-verification: ${JSON.stringify(reaudit5.invalidClaims)}`);
  });

  // 5. Problem #1 & #7 & #8 negative controls (wrong answers MUST still be caught!)
  await check('5. Negative Controls: sqrt(x^2)=x rejected, wrong limit 3 rejected & produces 3/2, wrong derivative x*x^(x-1) rejected & produces x^x(log(x)+1)', async () => {
    const v1Wrong = await runDeterministicVerification({
      domain: 'algebra', claim_type: 'symbolic_equivalence',
      data: { expr1: 'sqrt(x^2)', expr2: 'x', variable: 'x', userPrompt: PROBLEMS[0].prompt }
    });
    assert.strictEqual(v1Wrong.verified, false, 'sqrt(x^2) = x for all real x MUST be rejected!');

    const v7Wrong = await runDeterministicVerification({
      domain: 'calculus', claim_type: 'limit',
      data: { expression: '(sqrt(1 + 3*x) - 1)/x', variable: 'x', target: '0', proposed_value: '3' }
    });
    assert.strictEqual(v7Wrong.verified, false);
    assert.strictEqual(v7Wrong.actual_limit, '3/2');
    const rec7 = constructSafeVerifiedResponse({
      userPrompt: PROBLEMS[6].prompt,
      invalidClaims: [{ claim: { domain: 'calculus', claim_type: 'limit', data: { expression: '(sqrt(1+3*x)-1)/x', variable: 'x', target: '0', proposed_value: '3' } }, verification: v7Wrong }]
    });
    assert(rec7 && (rec7.content.includes('\\frac{3}{2}') || rec7.content.includes('3/2')), `Expected 3/2 limit recovery, got: ${JSON.stringify(rec7)}`);

    const v8Wrong = await runDeterministicVerification({
      domain: 'calculus', claim_type: 'derivative',
      data: { expression: 'x^x', variable: 'x', proposed_derivative: 'x * x^(x - 1)' }
    });
    assert.strictEqual(v8Wrong.verified, false);
    assert(v8Wrong.actual_derivative && v8Wrong.actual_derivative.includes('log(x)'));
  });

  console.log('\n======================================================================');
  console.log(`8-PROBLEM TRICK-MATH & ISOLATION RESULTS: ${passed}/${passed + failed} PASSED (${failed} failed)`);
  console.log('======================================================================');

  try { await closeVerifierDaemon(); } catch (_) {}
  try { await calculusEngine.closeCalculusDaemon(); } catch (_) {}
  process.exit(failed > 0 ? 1 : 0);
})();
