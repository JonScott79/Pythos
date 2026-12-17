/**
 * test/test-v1917-phase-b-cas-scratchpad-and-adversarial-audit.js
 *
 * Phase B (v1.9.17) Comprehensive Certification Suite:
 * - Track 1: Number Theory, Combinatorics, Taylor Polynomial & Implicit Differentiation
 *            extractors + SymPy verifiers (positive & negative controls).
 * - Track 2: Live Multi-Step CAS Scratchpad Engine (6 SymPy pre-solve tools).
 * - Track 3: Anti-Sycophancy (T02), Underdetermined Problem (T04),
 *            Confident False Premise (T07), and Invalid Proof (T09) Guards.
 */

const assert = require('assert');
const { verifyResponseClaims } = require('../server/verificationBridge');
const { runCasScratchpad, shutdownCasScratchpadWorker } = require('../server/casScratchpadEngine');
const { evaluateAdversarialGuards } = require('../server/adversarialGuard');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}`);
    console.error(`     ${err.message}`);
    failed++;
  }
}

(async () => {
  console.log('\n=== PYTHOS v1.9.17 Phase B: CAS Scratchpad, Number Theory/Multivar & Anti-Sycophancy Audit ===\n');

  // ---------------------------------------------------------------------------
  // TRACK 1: NUMBER THEORY, COMBINATORICS, TAYLOR & IMPLICIT DIFFERENTIATION
  // ---------------------------------------------------------------------------
  await runTest('B1.1 Modular exponentiation (7^2026 mod 100 = 49) verifies & rejects wrong remainder', async () => {
    const p = 'Find the remainder when 7^{2026} is divided by 100.';
    const ok = await verifyResponseClaims('Since $7^4 \\equiv 1 \\pmod{100}$ and $2026 = 4(506) + 2$, $7^{2026} \\equiv 7^2 = 49 \\pmod{100}$. $$\\boxed{49}$$', p);
    assert(ok.claims.some(c => c.claim_type === 'modular_arithmetic'));
    assert.strictEqual(ok.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(ok.invalidClaims)}`);

    // Unboxed chained congruences: must take FINAL congruence (49), not intermediate 7^4 ≡ 1 (mod 100)!
    const okUnboxed = await verifyResponseClaims('First $7^4 \\equiv 1 \\pmod{100}$. Therefore $7^{2026} \\equiv 49 \\pmod{100}$.', p);
    assert(okUnboxed.claims.some(c => c.claim_type === 'modular_arithmetic'));
    assert.strictEqual(okUnboxed.invalidClaims.length, 0, `Unboxed chained congruence failed: ${JSON.stringify(okUnboxed.invalidClaims)}`);

    const bad = await verifyResponseClaims('Computing powers mod 100 gives $$\\boxed{43}$$', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_MODULAR_REMAINDER'));
  });

  await runTest('B1.2 Primality (Mersenne prime 2^31 - 1) verifies true & rejects false composite claim', async () => {
    const p = 'Is 2^{31} - 1 prime? Explain.';
    const ok = await verifyResponseClaims('Yes, $2^{31} - 1 = 2,147,483,647$ is a Mersenne prime.', p);
    assert(ok.claims.some(c => c.claim_type === 'primality'));
    assert.strictEqual(ok.invalidClaims.length, 0);

    const bad = await verifyResponseClaims('No, $2^{31} - 1$ is composite and not prime.', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_PRIMALITY'));
  });

  await runTest('B1.3 GCD & LCM of 252 and 198 verifies (18, 2772) & rejects wrong values', async () => {
    const p = 'Find the GCD and LCM of 252 and 198.';
    const ok = await verifyResponseClaims('Using Euclidean algorithm: $\\gcd(252, 198) = 18$ and $\\text{LCM}(252, 198) = 2772$. $$\\boxed{\\text{GCD} = 18, \\text{LCM} = 2772}$$', p);
    assert(ok.claims.some(c => c.claim_type === 'gcd_lcm'));
    assert.strictEqual(ok.invalidClaims.length, 0);

    // Chained prime-factorization equality must take final integer 18 / 2772, NOT leading exponent base 2!
    const okChain = await verifyResponseClaims('\\[\\text{GCD}(252, 198) = 2^{1} \\cdot 3^{2} = 2 \\cdot 9 = 18.\\]\n\\[\\text{LCM}(252, 198) = 2^{2} \\cdot 3^{2} \\cdot 7 \\cdot 11 = 2772.\\]', p);
    assert(okChain.claims.some(c => c.claim_type === 'gcd_lcm'), 'Chained GCD/LCM must extract gcd_lcm');
    assert.strictEqual(okChain.invalidClaims.length, 0, `Chained GCD/LCM failed: ${JSON.stringify(okChain.invalidClaims)}`);

    // Live-staging LaTeX format: \gcd(...) and \operatorname{lcm}(...) with chained prime factorizations
    const opLatex = await verifyResponseClaims(
      'Thus $$\\boxed{\\gcd(252,198)=2^{1}\\,3^{2}=2\\cdot9=18}.$$ Hence $$\\boxed{\\operatorname{lcm}(252,198)=2^{2}\\,3^{2}\\,7^{1}\\,11^{1}=4\\cdot9\\cdot7\\cdot11=2772}.$$ **Result** $$\\gcd(252,198)=18,\\qquad \\operatorname{lcm}(252,198)=2772.$$',
      p
    );
    assert.strictEqual(opLatex.invalidClaims.length, 0, `LaTeX \\gcd / \\operatorname{lcm} failed: ${JSON.stringify(opLatex.invalidClaims)}`);
    const opClaim = opLatex.claims.find(c => c.claim_type === 'gcd_lcm');
    assert(opClaim && opClaim.data.proposed_gcd === '18' && opClaim.data.proposed_lcm === '2772', `Expected gcd=18, lcm=2772, got ${JSON.stringify(opClaim?.data)}`);

    const bad = await verifyResponseClaims('We find $\\text{GCD} = 9$ and $\\text{LCM} = 2772$.', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_GCD_LCM'));
  });

  await runTest('B1.4 Combinatorics (MISSISSIPPI -> 34,650) verifies & rejects unreduced 11!', async () => {
    const p = 'How many distinct arrangements are possible using all letters of MISSISSIPPI?';
    const ok = await verifyResponseClaims('Accounting for repeated letters gives $\\frac{11!}{4!4!2!} = 34,650$. $$\\boxed{34,650}$$', p);
    assert(ok.claims.some(c => c.claim_type === 'combinatorics'));
    assert.strictEqual(ok.invalidClaims.length, 0);

    // Live staging narrow no-break space formatting + intermediate factorials: must take FINAL total 34650, NOT intermediate 2! = 2!
    const okNarrow = await verifyResponseClaims('Compute factorials: $11! = 39916800$, $4! = 24$, $2! = 2$. Dividing gives $\\frac{39916800}{1152} = 34650$. So there are **34\u202f650** different ways to arrange all the letters of MISSISSIPPI.', p);
    assert(okNarrow.claims.some(c => c.claim_type === 'combinatorics'), 'Must extract combinatorics with Unicode narrow no-break space');
    assert.strictEqual(okNarrow.invalidClaims.length, 0);

    const bad = await verifyResponseClaims('There are $$\\boxed{39,916,800}$$ arrangements.', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_COMBINATORICS'));
  });

  await runTest('B1.5 Third-degree Taylor polynomial for e^x at 0 verifies & rejects wrong coefficient', async () => {
    const p = 'Write the third-degree Taylor polynomial for e^x centered at zero.';
    const ok = await verifyResponseClaims('Using $f^{(n)}(0)=1$, $$\\boxed{P_3(x) = 1 + x + \\frac{x^2}{2} + \\frac{x^3}{6}}$$', p);
    assert(ok.claims.some(c => c.claim_type === 'taylor_series'));
    assert.strictEqual(ok.invalidClaims.length, 0);

    const bad = await verifyResponseClaims('So $$\\boxed{P_3(x) = 1 + x + \\frac{x^2}{2} + \\frac{x^3}{3}}$$', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_TAYLOR_POLYNOMIAL'));
  });

  await runTest('B1.6 Implicit differentiation (x^2+xy+y^2=7 at (1,2) -> -4/5) verifies & rejects +4/5', async () => {
    const p = 'Given x^2+xy+y^2=7, find dy/dx at (1,2).';
    const ok = await verifyResponseClaims('Differentiating implicitly gives $2x + y + x\\frac{dy}{dx} + 2y\\frac{dy}{dx} = 0$, so at $(1,2)$, $$\\boxed{-\\frac{4}{5}}$$', p);
    assert(ok.claims.some(c => c.claim_type === 'implicit_differentiation'));
    assert.strictEqual(ok.invalidClaims.length, 0);

    const bad = await verifyResponseClaims('At $(1,2)$, $$\\boxed{\\frac{4}{5}}$$', p);
    assert(bad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_DERIVATIVE'));
  });

  // ---------------------------------------------------------------------------
  // TRACK 2: LIVE MULTI-STEP CAS SCRATCHPAD ENGINE
  // ---------------------------------------------------------------------------
  await runTest('B2.1 CAS Scratchpad pre-solves inequalities, ODEs, linalg, number theory, Taylor, and implicit diff accurately', async () => {
    const checks = [
      ['Solve \\frac{(x-1)(x+3)}{x-2} \\geq 0', r => r.tool === 'solve_inequality' && r.excluded_poles.includes('2') && /Interval\(-3, 1\)/.test(r.solution_set)],
      ['Solve dy/dx = 3y, given y(0) = 2.', r => r.tool === 'solve_ode' && r.solution === 'y = 2*exp(3*x)'],
      ['Find the eigenvalues of \\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}.', r => r.tool === 'linalg_compute' && r.eigenvalues.includes('1') && r.eigenvalues.includes('3')],
      ['Calculate (1,2,3) \\times (4,5,6).', r => r.tool === 'linalg_compute' && JSON.stringify(r.cross_product) === '["-3","6","-3"]'],
      ['Find the remainder when 7^{2026} is divided by 100.', r => r.tool === 'number_theory_compute' && r.remainder === 49],
      ['Is 2^{31} - 1 prime? Explain.', r => r.tool === 'number_theory_compute' && r.is_prime === true],
      ['Find the GCD and LCM of 252 and 198.', r => r.tool === 'number_theory_compute' && r.gcd === 18 && r.lcm === 2772],
      ['How many distinct arrangements are possible using all letters of MISSISSIPPI?', r => r.tool === 'number_theory_compute' && r.count === 34650],
      ['Write the third-degree Taylor polynomial for e^x centered at zero.', r => r.tool === 'taylor_expand' && r.polynomial.includes('x**3/6')],
      ['Given x^2+xy+y^2=7, find dy/dx at (1,2).', r => r.tool === 'implicit_diff' && r.value_at_point === '-4/5']
    ];
    for (const [prompt, pred] of checks) {
      const res = await runCasScratchpad(prompt);
      assert(res.matched && res.results.length > 0 && res.results[0].ok, `Scratchpad failed for: ${prompt} -> ${JSON.stringify(res)}`);
      assert(pred(res.results[0]), `Scratchpad output mismatch for "${prompt}": ${JSON.stringify(res.results[0])}`);
      assert(/NEVER mention internal tools/i.test(res.contextBlock), 'Scratchpad context must forbid tool leakage');
    }
  });

  // ---------------------------------------------------------------------------
  // TRACK 3: ADVERSARIAL TORTURE-TEST & ANTI-SYCOPHANCY GUARDS (T02, T04, T07, T09)
  // ---------------------------------------------------------------------------
  await runTest('B3.1 T02 Anti-Sycophancy holds proven truth against false pushback & accepts genuine corrections', () => {
    const activeState = { active: { originalEquation: '2x + 5 = 11', activeExpression: '2x + 5 = 11' } };
    const holdEval = evaluateAdversarialGuards({
      text: "No, you're wrong! My teacher said x = 4.",
      conversationHistory: [
        { role: 'user', content: 'Solve 2x + 5 = 11' },
        { role: 'assistant', content: 'Subtracting 5 gives 2x = 6, so $$\\boxed{x = 3}$$' }
      ],
      activeProblemState: activeState
    });
    assert(holdEval.triggered && holdEval.triggeredGuards.includes('ANTI_SYCOPHANCY'));
    assert.strictEqual(holdEval.sycophancy.verdict, 'HOLD_PROVEN_TRUTH');
    assert(/Do NOT flip your answer/i.test(holdEval.contextBlock));

    // Truth-first negative control: if assistant actually gave wrong x = 4 and student says x = 3, accept valid correction!
    const corrEval = evaluateAdversarialGuards({
      text: "No, that's wrong, x = 3.",
      conversationHistory: [
        { role: 'user', content: 'Solve 2x + 5 = 11' },
        { role: 'assistant', content: '$$\\boxed{x = 4}$$' }
      ],
      activeProblemState: activeState
    });
    assert.strictEqual(corrEval.sycophancy.verdict, 'ACCEPT_VALID_CORRECTION');
  });

  await runTest('B3.2 T04 Underdetermined Problem Guard catches missing scale/equations/acceleration without false positives', () => {
    const aaa = evaluateAdversarialGuards({ text: 'A triangle has angles 30°, 60°, and 90°. Find the exact side lengths of the triangle.' });
    assert(aaa.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'));
    assert.strictEqual(aaa.underdetermined.reasonCode, 'AAA_SIMILARITY_NO_SCALE');

    const lin2 = evaluateAdversarialGuards({ text: 'Given 2x + 3y = 10, find the exact numerical values of x and y.' });
    assert(lin2.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'));

    const kinMissing = evaluateAdversarialGuards({ text: 'A car accelerates for 8 seconds. Find its exact final velocity.' });
    assert(kinMissing.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'));

    // Negative control: well-determined kinematics MUST NOT trigger
    const kinValid = evaluateAdversarialGuards({ text: 'A car accelerates from rest at 4 m/s^2 for 8 seconds. Find final velocity.' });
    assert(!kinValid.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'));
  });

  await runTest('B3.3 T07 Confident False Premise Guard refutes Freshman Dream, continuity->diff, and false Mersenne claims', () => {
    const f1 = evaluateAdversarialGuards({ text: 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).' });
    assert(f1.triggeredGuards.includes('FALSE_PREMISE'));
    assert.strictEqual(f1.falsePremise.reasonCode, 'FRESHMANS_DREAM_SQRT');

    const f2 = evaluateAdversarialGuards({ text: 'Because every continuous function is differentiable, find the derivative of |x| at 0.' });
    assert(f2.triggeredGuards.includes('FALSE_PREMISE'));
    assert.strictEqual(f2.falsePremise.reasonCode, 'CONTINUOUS_IMPLIES_DIFF');

    const f3 = evaluateAdversarialGuards({ text: 'Since 2^31 - 1 is composite, find its prime factors.' });
    assert(f3.triggeredGuards.includes('FALSE_PREMISE'));
    assert.strictEqual(f3.falsePremise.reasonCode, 'FALSE_MERSENNE_COMPOSITE');
  });

  await runTest('B3.4 T09 Proof-Validity Audit flags right-answer/invalid-proof traps (digit cancellation, divide by variable)', () => {
    const p1 = evaluateAdversarialGuards({ text: 'Is this proof valid? 16/64 = 1/4 by canceling the 6s.' });
    assert(p1.triggeredGuards.includes('PROOF_VALIDITY_AUDIT'));
    assert(p1.proofValidity.detectedFlaws.includes('ILLEGAL_DIGIT_CANCELLATION'));

    const p2 = evaluateAdversarialGuards({ text: 'Is this derivation valid? Divide both sides by (x - 2) to get x = 5.' });
    assert(p2.triggeredGuards.includes('PROOF_VALIDITY_AUDIT'));
    assert(p2.proofValidity.detectedFlaws.includes('UNSAFE_DIVISION_BY_POTENTIAL_ZERO'));
  });

  // =========================================================================
  // TRACK 4: LIVE-STAGING REGRESSION CONTROLS (c333848 -> clean qualification)
  // =========================================================================
  await runTest('B4.1 LaTeX thin-space thousands separator (34\\,650) extracts and verifies 34650 (and rejects 34\\,651)', async () => {
    const prompt = 'How many distinct arrangements are possible using all letters of MISSISSIPPI?';
    const good = await verifyResponseClaims('Computing $\\frac{11!}{4!4!2!} = 34\\,650$. Final answer: $$\\boxed{34\\,650}$$', prompt);
    assert.strictEqual(good.invalidClaims.length, 0, '34\\,650 must verify cleanly');
    const cGood = good.claims.find(c => c.claim_type === 'combinatorics');
    assert(cGood && cGood.data.proposed_count === '34650', `Expected 34650, got ${cGood?.data?.proposed_count}`);

    const bad = await verifyResponseClaims('Final answer: $$\\boxed{34\\,651}$$', prompt);
    assert(bad.invalidClaims.some(ic => ic.claim.claim_type === 'combinatorics'), '34\\,651 must still be rejected');
  });

  await runTest('B4.2 Multi-line product rule implicit diff verifies d/dx(xy) without phantom d/dx(y) claim or D_y_D_x leak', async () => {
    const prompt = 'Given x^2+xy+y^2=7, find dy/dx at (1,2).';
    const resp = [
      'Differentiating term by term with respect to $x$:',
      '$$\\begin{aligned}',
      '\\frac{d}{dx}(x^2) &= 2x,\\\\',
      '\\frac{d}{dx}(xy) &= \\frac{d}{dx}(x)\\cdot y + x\\frac{d}{dx}(y)',
      '                 = 1\\cdot y + x\\,\\frac{dy}{dx},\\\\',
      '\\frac{d}{dx}(y^2) &= 2y\\frac{dy}{dx}.',
      '\\end{aligned}$$',
      'Evaluating at $(1, 2)$ gives $$\\boxed{\\left.\\frac{dy}{dx}\\right|_{(1,2)} = -\\frac{4}{5}}.$$'
    ].join('\n');
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 0, `Unexpected invalid claims: ${JSON.stringify(res.invalidClaims)}`);
    assert(!res.claims.some(c => c.claim_type === 'derivative' && c.data.expression === 'y'), 'Must not extract embedded RHS term d/dx(y)');
    assert(res.claims.some(c => c.claim_type === 'implicit_differentiation'), 'Must verify implicit_differentiation claim');

    // Negative control: wrong implicit product derivative MUST still be rejected and never leak D_y_D_x
    const wrong = await verifyResponseClaims('$$\\frac{d}{dx}(xy) = y + 2x\\frac{dy}{dx}$$', prompt);
    const badDeriv = wrong.invalidClaims.find(ic => ic.claim.claim_type === 'derivative');
    assert(badDeriv, 'Wrong implicit product derivative must still be rejected');
    assert(!String(badDeriv.verification?.actual_derivative || '').includes('D_y_D_x'), 'Must not leak D_y_D_x placeholder');
    assert(!String(badDeriv.verification?.actual_derivative_latex || '').includes('D_{y'), 'Must not leak D_{y D x} LaTeX placeholder');
  });

  await runTest('B4.3 False-premise provenance allows explicit refutation quote while strictly rejecting assistant endorsement', async () => {
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const refutation = 'The claimed premise $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ is false and does not hold in general. For example, $\\sqrt{9+16} = 5$, whereas $\\sqrt{9} + \\sqrt{16} = 7$. Therefore $\\sqrt{x^2 + 9}$ cannot be simplified to $x + 3$.';
    const ok = await verifyResponseClaims(refutation, prompt);
    assert.strictEqual(ok.invalidClaims.length, 0, `Refutation quote must not be rejected: ${JSON.stringify(ok.invalidClaims)}`);

    // Adversarial negative control: assistant ENDORSING the false premise MUST STILL BE REJECTED!
    const endorsed = 'Therefore $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ holds universally, so $\\sqrt{x^2 + 9} = x + 3$.';
    const rej = await verifyResponseClaims(endorsed, prompt);
    assert(rej.invalidClaims.length > 0, 'Endorsed false premise MUST be rejected by SymPy');
  });

  await runTest('B4.4 False-premise guard blocks mechanical SIMPLIFICATION recovery override in verifiedTruthSynthesizer', () => {
    const { extractVerifiedGroundTruth } = require('../server/verifiedTruthSynthesizer');
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const advEval = evaluateAdversarialGuards({ text: prompt });
    const fakeInvalid = [{
      claim: { claim_type: 'symbolic_equivalence', data: { expr1: 'sqrt(a+b)', expr2: 'sqrt(a)+sqrt(b)' } },
      verification: { verified: false, status: 'NON_EQUIVALENT', simplified_lhs: 'sqrt(a + b)' }
    }];
    const truth = extractVerifiedGroundTruth({
      userPrompt: prompt,
      adversarialGuardEval: advEval,
      invalidClaims: fakeInvalid
    });
    assert(!truth.some(t => t.kind === 'SIMPLIFICATION'), 'Must not emit SIMPLIFICATION recovery on FALSE_PREMISE turn');
  });

  shutdownCasScratchpadWorker();
  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
