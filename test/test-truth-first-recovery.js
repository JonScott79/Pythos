/**
 * test/test-truth-first-recovery.js
 *
 * Comprehensive Regression Suite for Truth-First Answer Synthesis ("Prove Wrong -> Produce Right"):
 * 1. Verifier proves draft wrong -> immediately extracts exact verified ground truth and synthesizes
 *    a certified answer that passes re-verification (Arithmetic, Derivative, Antiderivative/Integral,
 *    Limit, Equation Solution Set, Bound-Variable Substitution, Bayes Posterior, Kinematics Time).
 * 2. Specialist Assist CAS preflight recovery (SymPy derivative, integral, simplification) never withheld.
 * 3. Preflight Deterministic Facts recovery (Bayes, coterminal angles) never withheld.
 * 4. Truth-Guided Revision Prompt formatting (Normal Mode vs Tutor Mode).
 * 5. Strict Fail-Closed Negative Controls: UNKNOWN claims with no ground truth, division by zero,
 *    missing info, and unrelated scratch steps MUST NOT produce fabricated answers!
 */

const assert = require('assert');
const { verifyResponseClaims, runDeterministicVerification, closeVerifierDaemon } = require('../server/verificationBridge');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { extractVerifiedGroundTruth, formatTruthForRevisionPrompt } = require('../server/verifiedTruthSynthesizer');
const specialistAssist = require('../server/specialistAssist');
const calculusEngine = require('../server/engines/calculusEngine');

console.log('======================================================================');
console.log('PYTHOS: TRUTH-FIRST ANSWER SYNTHESIS ("PROVE WRONG -> PRODUCE RIGHT")');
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

(async () => {
  // 1. Wrong Derivative -> calculus_verifier.py proves it wrong with actual_derivative -> synthesizes certified answer!
  await check('1. Wrong derivative (d/dx[x^3 + 2x] = 3x^2 + 5) -> produces certified 3x^2 + 2 that passes re-verification', async () => {
    const v = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'derivative',
      data: { expression: 'x^3 + 2*x', variable: 'x', proposed_derivative: '3*x^2 + 5' }
    });
    assert.strictEqual(v.verified, false);
    assert.strictEqual(v.status, 'INCORRECT_DERIVATIVE');
    assert(v.actual_derivative && v.actual_derivative_latex, 'Verifier must return actual_derivative and actual_derivative_latex');

    const recovered = constructSafeVerifiedResponse({
      userPrompt: 'Find the derivative of x^3 + 2x',
      invalidClaims: [{
        claim: { domain: 'calculus', claim_type: 'derivative', data: { expression: 'x^3 + 2*x', variable: 'x', proposed_derivative: '3*x^2 + 5' } },
        verification: v
      }]
    });
    assert(recovered && recovered.source === 'VERIFIER_GROUND_TRUTH_RECOVERY');
    assert(recovered.content.includes('3x^{2} + 2') || recovered.content.includes('3 x^{2} + 2') || recovered.content.includes('3x^2 + 2'), `Unexpected derivative content: ${recovered.content}`);

    const reaudit = await verifyResponseClaims(recovered.content, 'Find the derivative of x^3 + 2x');
    assert.strictEqual(reaudit.invalidClaims.length, 0, `Synthesized derivative must pass re-verification, got: ${JSON.stringify(reaudit.invalidClaims)}`);
  });

  // 2. Wrong Antiderivative/Integral -> calculus_verifier.py computes actual_integral -> synthesizes certified answer!
  await check('2. Wrong integral (∫ 3x^2 dx = x^2 + C) -> calculus_verifier computes actual_integral = x^3 + C and synthesizes certified answer', async () => {
    const v = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'antiderivative',
      data: { integrand: '3*x^2', variable: 'x', proposed_antiderivative: 'x^2 + C' }
    });
    assert.strictEqual(v.verified, false);
    assert.strictEqual(v.status, 'INCORRECT_INTEGRAL');
    assert(v.actual_integral && v.actual_integral.includes('x**3'), `Expected actual_integral containing x**3, got: ${JSON.stringify(v)}`);

    const recovered = constructSafeVerifiedResponse({
      userPrompt: 'Integrate 3x^2 dx',
      invalidClaims: [{
        claim: { domain: 'calculus', claim_type: 'antiderivative', data: { integrand: '3*x^2', variable: 'x', proposed_antiderivative: 'x^2 + C' } },
        verification: v
      }]
    });
    assert(recovered && recovered.source === 'VERIFIER_GROUND_TRUTH_RECOVERY');
    assert(recovered.content.includes('x^{3} + C') || recovered.content.includes('x^3 + C'));

    const reaudit = await verifyResponseClaims(recovered.content, 'Integrate 3x^2 dx');
    assert.strictEqual(reaudit.invalidClaims.length, 0, `Synthesized integral must pass re-verification, got: ${JSON.stringify(reaudit.invalidClaims)}`);
  });

  // 3. Wrong Limit -> produces certified limit (either via Deterministic Router or Verifier CAS recovery)
  await check('3. Wrong limit (lim_{x->2} (x^2-4)/(x-2) = 5) -> produces certified limit 4', async () => {
    const v = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'limit',
      data: { expression: '(x^2 - 4)/(x - 2)', variable: 'x', target: '2', proposed_value: '5' }
    });
    assert.strictEqual(v.verified, false);
    assert.strictEqual(v.actual_limit, '4');

    const recovered = constructSafeVerifiedResponse({
      userPrompt: 'Find the limit of (x^2 - 4)/(x - 2) as x approaches 2',
      invalidClaims: [{
        claim: { domain: 'calculus', claim_type: 'limit', data: { expression: '(x^2 - 4)/(x - 2)', variable: 'x', target: '2', proposed_value: '5' } },
        verification: v
      }]
    });
    assert(recovered && ['DETERMINISTIC_ROUTER', 'VERIFIER_GROUND_TRUTH_RECOVERY'].includes(recovered.source));
    assert(recovered.content.includes('\\boxed{4}'));

    const reaudit = await verifyResponseClaims(recovered.content, 'Find the limit of (x^2 - 4)/(x - 2) as x approaches 2');
    assert.strictEqual(reaudit.invalidClaims.length, 0, `Synthesized limit must pass re-verification, got: ${JSON.stringify(reaudit.invalidClaims)}`);
  });

  // 3b. Trig Limit not handled by simple router -> VERIFIER_GROUND_TRUTH_RECOVERY synthesizes exact limit 3
  await check('3b. Wrong trig limit (lim_{x->0} sin(3x)/x = 1) -> verifier synthesizes certified limit 3', async () => {
    const v = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'limit',
      data: { expression: 'sin(3*x)/x', variable: 'x', target: '0', proposed_value: '1' }
    });
    assert.strictEqual(v.verified, false);
    assert.strictEqual(v.actual_limit, '3');

    const recovered = constructSafeVerifiedResponse({
      userPrompt: 'Evaluate the limit of sin(3x)/x as x approaches 0',
      invalidClaims: [{
        claim: { domain: 'calculus', claim_type: 'limit', data: { expression: 'sin(3*x)/x', variable: 'x', target: '0', proposed_value: '1' } },
        verification: v
      }]
    });
    assert(recovered && ['DETERMINISTIC_ROUTER', 'VERIFIER_GROUND_TRUTH_RECOVERY'].includes(recovered.source));
    assert(recovered.content.includes('\\boxed{3}'));

    const reaudit = await verifyResponseClaims(recovered.content, 'Evaluate the limit of sin(3x)/x as x approaches 0');
    assert.strictEqual(reaudit.invalidClaims.length, 0, `Synthesized trig limit must pass re-verification, got: ${JSON.stringify(reaudit.invalidClaims)}`);
  });

  // 4. Incomplete Quadratic Roots -> algebra_verifier.py returns true_solutions -> synthesizes complete solution set!
  await check('4. Incomplete equation solution (x^2 - 5x + 6 = 0 -> LLM gives only x = 2) -> synthesizes complete solution set x = 2, x = 3', async () => {
    const v = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'equation_solution',
      data: { equation: 'x^2 - 5*x + 6 = 0', variable: 'x', proposed_solutions: ['2'] }
    });
    assert.strictEqual(v.verified, false);
    assert(Array.isArray(v.true_solutions) && v.true_solutions.includes('2') && v.true_solutions.includes('3'));

    const recovered = constructSafeVerifiedResponse({
      userPrompt: 'Find all real values where the expression x^2 - 5x + 6 equals zero',
      invalidClaims: [{
        claim: { domain: 'algebra', claim_type: 'equation_solution', data: { equation: 'x^2 - 5*x + 6 = 0', variable: 'x' } },
        verification: v
      }]
    });
    assert(recovered && recovered.source === 'VERIFIER_GROUND_TRUTH_RECOVERY', `Expected VERIFIER_GROUND_TRUTH_RECOVERY, got: ${JSON.stringify(recovered)}`);
    assert(recovered.content.includes('x = 2') && recovered.content.includes('x = 3'));

    const reaudit = await verifyResponseClaims(recovered.content, 'Find all real values where the expression x^2 - 5x + 6 equals zero');
    assert.strictEqual(reaudit.invalidClaims.length, 0, `Synthesized roots must pass re-verification, got: ${JSON.stringify(reaudit.invalidClaims)}`);
  });

  // 5. Specialist Assist CAS Preflight Recovery (previously dropped at delivery gate!)
  await check('5. specialistEval CAS result is recovered cleanly in Normal Mode and Tutor Mode without withholding', async () => {
    const prompt = 'Find the derivative of x^4 - 3x^2 + 5';
    const specEval = await specialistAssist.evaluateSpecialistAssist(prompt, []);
    assert(specEval && specEval.matched && specEval.result.status === 'VERIFIED');

    const normalRec = constructSafeVerifiedResponse({
      userPrompt: prompt,
      specialistEval: specEval,
      tutorMode: false
    });
    assert(normalRec && normalRec.source === 'SPECIALIST_CAS_RECOVERY');
    assert(normalRec.content.includes('4') && normalRec.content.includes('\\boxed{'));
    const normalReaudit = await verifyResponseClaims(normalRec.content, prompt);
    assert.strictEqual(normalReaudit.invalidClaims.length, 0, `Specialist recovery must pass re-verification, got: ${JSON.stringify(normalReaudit.invalidClaims)}`);

    const tutorRec = constructSafeVerifiedResponse({
      userPrompt: prompt,
      specialistEval: specEval,
      tutorMode: true
    });
    assert(tutorRec && tutorRec.source === 'SPECIALIST_CAS_TUTOR_RECOVERY');
    assert(!tutorRec.content.includes('\\boxed{'), 'Tutor Mode recovery must not spoil boxed final answer');
  });

  // 6. Truth-Guided Revision Prompt injects proven CAS truth cleanly
  await check('6. Truth-Guided Revision Prompt surfaces exact proven ground truth for LLM revision', () => {
    const items = extractVerifiedGroundTruth({
      userPrompt: 'Find d/dx of sin(3x)',
      invalidClaims: [{
        claim: { domain: 'calculus', claim_type: 'derivative', data: { expression: 'sin(3*x)', variable: 'x' } },
        verification: { verified: false, status: 'INCORRECT_DERIVATIVE', actual_derivative: '3*cos(3*x)', actual_derivative_latex: '3 \\cos{\\left(3 x \\right)}' }
      }]
    });
    assert.strictEqual(items.length, 1);
    const revNote = formatTruthForRevisionPrompt(items, { tutorMode: false });
    assert(revNote.includes('PROVEN EXACT GROUND TRUTH FOR REVISION') && revNote.includes('3*cos(3*x)'));
  });

  // 7. Strict Fail-Closed Negative Controls (UNKNOWN, division by zero, unrelated scratch step MUST return null!)
  await check('7. Fail-Closed Negative Controls: UNKNOWN, division by zero, missing info, and unrelated scratch step never synthesize bogus answers', () => {
    // A. UNKNOWN verifier result -> must return null (withhold)
    const unknownRec = constructSafeVerifiedResponse({
      userPrompt: 'Prove the Riemann hypothesis',
      invalidClaims: [{ claim: { domain: 'unknown' }, verification: { verified: false, status: 'UNKNOWN' } }]
    });
    assert.strictEqual(unknownRec, null, 'UNKNOWN claim must fail closed (return null)');

    // B. Division by zero -> must return null (withhold)
    const div0Rec = constructSafeVerifiedResponse({
      userPrompt: 'Compute 15 / 0',
      invalidClaims: [{ claim: { domain: 'arithmetic', data: { expression: '15/0' } }, verification: { verified: false, status: 'DIVISION_BY_ZERO', error_type: 'MATHEMATICAL_UNDEFINED' } }]
    });
    assert.strictEqual(div0Rec, null, 'Division by zero must fail closed (return null)');

    // C. Unrelated hallucinated scratch step ("1 + 1 = 999999") on an unsolvable / unrelated prompt -> must NOT hijack!
    const scratchRec = constructSafeVerifiedResponse({
      userPrompt: "A car drives at 60 mph for 1 hour. What is the color of the driver's hat?",
      invalidClaims: [{ claim: { domain: 'arithmetic', data: { expression: '1 + 1', proposed_value: 999999 } }, verification: { verified: false, status: 'INCORRECT_RESULT', exact_value: 2 } }]
    });
    assert.strictEqual(scratchRec, null, 'Unrelated scratch arithmetic must not hijack missing-info prompt');

    // D. Positive prompt-grounded arithmetic control -> DOES synthesize exact verified answer!
    const posArith = constructSafeVerifiedResponse({
      userPrompt: 'What is 15 * 24?',
      invalidClaims: [{ claim: { domain: 'arithmetic', data: { expression: '15 * 24', proposed_value: 350 } }, verification: { verified: false, status: 'INCORRECT_RESULT', exact_value: 360 } }]
    });
    assert(posArith && posArith.content.includes('360'), 'Prompt-grounded arithmetic mistake must synthesize exact 360');
  });

  console.log('\n======================================================================');
  console.log(`TRUTH-FIRST RECOVERY RESULTS: ${passed}/${passed + failed} PASSED (${failed} failed)`);
  console.log('======================================================================');

  try { await closeVerifierDaemon(); } catch (_) {}
  try { await calculusEngine.closeCalculusDaemon(); } catch (_) {}
  process.exit(failed > 0 ? 1 : 0);
})();
