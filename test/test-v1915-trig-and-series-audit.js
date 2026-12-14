'use strict';

/**
 * Pythos v1.9.15 Comprehensive Trig, Periodic Roots, Equation-Step & Series Audit Suite
 *
 * Regression + adversarial coverage for all 6 production reports (2026-12-14)
 * and every root-cause layer across Python CAS, Node IR/extraction, specialist assist,
 * multi-turn routing/context, and report attribution:
 *   - PY-5fee11d8: Solve Cos(2x) = cos(x) + 1
 *   - PY-73dc7b96: Solve Cos(2x) = cos(x) - 1
 *   - PY-f5f04b08 / PY-39595d78: Bare Cos(2x) = cos(x) - 1
 *   - PY-c1f8d9b2: Turn 2 "Use an identity" / "Solve using double angle identity"
 *   - PY-a125a00c: Infinite series index-shift error \sum_{n=1}^\infty \varepsilon/2^{n+1} = \varepsilon
 *   - Multi-line aligned trig identity proofs, Greek angles, pole mismatches, false-identity counterexamples,
 *     SymPy 1.14.0 bounded-interval & pole-root regressions, trig log antiderivatives, and equation-step blunder rejection.
 */

const assert = require('assert');
const { verifyResponseClaims, auditPromptClaimFidelity, runDeterministicVerification, shutdownVerifierPool } = require('../server/verificationBridge');
const specialistAssist = require('../server/specialistAssist');
const { buildCertifiedResponseFromTruth, extractVerifiedGroundTruth } = require('../server/verifiedTruthSynthesizer');
const { classifyProblem } = require('../server/problemClassifier');
const { isAlternativeMethodRequest } = require('../server/alternativeMethod');
const { extractActiveProblemState, buildEffectivePrompt } = require('../server/contextManager');

async function run() {
  let passed = 0;
  let failed = 0;
  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL: ${name}\n`, err.stack || err.message || err);
    }
  }

  // 1. Report PY-5fee11d8: Solve Cos(2x) = cos(x) + 1 (Specialist + Full Verification)
  await test('1. PY-5fee11d8: Solve Cos(2x) = cos(x) + 1 specialist + periodic verification', async () => {
    const prompt = 'Solve Cos(2x) = cos(x) + 1';
    const spec = await specialistAssist.evaluateSpecialistAssist(prompt, [{ role: 'user', content: prompt }]);
    assert(spec && spec.matched && spec.task?.operation === 'ROOT_SOLVING' && spec.result, `Expected ROOT_SOLVING specialist result, got ${JSON.stringify(spec)}`);
    const rootRes = spec.result;
    assert.strictEqual(rootRes.status, 'VERIFIED', `Expected VERIFIED (no Cos crash), got ${JSON.stringify(rootRes)}`);
    assert(
      Array.isArray(rootRes.general_solutions) && rootRes.general_solutions.length > 0,
      `Expected exact general_solutions for Cos(2x)=cos(x)+1, got ${JSON.stringify(rootRes)}`
    );
    assert(
      Array.isArray(rootRes.excludedCandidates) && rootRes.excludedCandidates.length > 0,
      `Expected excludedCandidates (cos(x)=(1+sqrt(17))/4 > 1), got ${JSON.stringify(rootRes)}`
    );

    const response = [
      'We use the double-angle identity for cosine:',
      '$$\\cos(2x) = 2\\cos^2(x) - 1$$',
      'Substituting into the equation $\\cos(2x) = \\cos(x) + 1$ gives:',
      '$$2\\cos^2(x) - 1 = \\cos(x) + 1$$',
      '$$2\\cos^2(x) - \\cos(x) - 2 = 0$$',
      'Applying the quadratic formula in $u = \\cos(x)$:',
      '$$\\cos(x) = \\frac{1 \\pm \\sqrt{17}}{4}$$',
      'Since $\\frac{1 + \\sqrt{17}}{4} \\approx 1.2808 > 1$, that branch has no real solution. Since $-1 < \\frac{1 - \\sqrt{17}}{4} \\approx -0.7808 < 1$, all real solutions are:',
      '$$\\boxed{x = \\pm\\arccos\\left(\\frac{1 - \\sqrt{17}}{4}\\right) + 2k\\pi, \\quad k \\in \\mathbb{Z}}$$'
    ].join('\n');

    const audit = await verifyResponseClaims(response, prompt);
    assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims, got ${JSON.stringify(audit.invalidClaims)}`);
    assert(audit.claims.some(c => c.claim_type === 'equation_solution' && c.data?.is_periodic), `Expected periodic equation_solution claim, got ${JSON.stringify(audit.claims)}`);
    assert(audit.claims.some(c => c.claim_type === 'equation_equivalence'), `Expected equation_equivalence claim for 2*cos(x)^2 - 1 = cos(x) + 1, got ${JSON.stringify(audit.claims)}`);
    assert(audit.claims.some(c => c.claim_type === 'symbolic_equivalence'), `Expected symbolic_equivalence claim for double-angle identity`);
    const fidelity = auditPromptClaimFidelity(audit.claims, prompt, audit.verificationResults);
    assert.strictEqual(fidelity.valid, true, `Expected valid prompt fidelity, got ${JSON.stringify(fidelity)}`);
  });

  // 2. Report PY-73dc7b96: Solve Cos(2x) = cos(x) - 1 (Specialist + Full Verification)
  await test('2. PY-73dc7b96: Solve Cos(2x) = cos(x) - 1 specialist + periodic verification', async () => {
    const prompt = 'Solve Cos(2x) = cos(x) - 1';
    const spec = await specialistAssist.evaluateSpecialistAssist(prompt, [{ role: 'user', content: prompt }]);
    assert(spec && spec.matched && spec.task?.operation === 'ROOT_SOLVING' && spec.result, `Expected ROOT_SOLVING specialist result, got ${JSON.stringify(spec)}`);
    const rootRes = spec.result;
    assert.strictEqual(rootRes.status, 'VERIFIED', `Expected ROOT_SOLVING VERIFIED, got ${JSON.stringify(rootRes)}`);
    assert(Array.isArray(rootRes.general_solutions) && rootRes.general_solutions.length >= 2, `Expected general solution families, got ${JSON.stringify(rootRes)}`);

    const response = [
      'Recall the double-angle identity:',
      '$$\\cos(2x) = 2\\cos^2 x - 1$$',
      'Substituting into the equation gives:',
      '$$2\\cos^2 x - 1 = \\cos x - 1$$',
      '$$2\\cos^2 x = \\cos x$$',
      '$$\\cos x (2\\cos x - 1) = 0$$',
      'So $\\cos x = 0$ or $\\cos x = \\frac{1}{2}$, giving the complete real solution set:',
      '$$\\boxed{x = \\frac{\\pi}{2} + k\\pi \\quad \\text{or} \\quad x = \\pm\\frac{\\pi}{3} + 2k\\pi, \\quad k \\in \\mathbb{Z}}$$'
    ].join('\n');

    const audit = await verifyResponseClaims(response, prompt);
    assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims, got ${JSON.stringify(audit.invalidClaims)}`);
    assert(audit.claims.some(c => c.claim_type === 'equation_solution' && c.data?.is_periodic), `Expected periodic equation_solution claim`);
    const fidelity = auditPromptClaimFidelity(audit.claims, prompt, audit.verificationResults);
    assert.strictEqual(fidelity.valid, true, `Expected valid prompt fidelity, got ${JSON.stringify(fidelity)}`);
  });

  // 3. Report PY-f5f04b08: Bare equation "Cos(2x) = cos(x) - 1"
  await test('3. PY-f5f04b08: Bare Cos(2x) = cos(x) - 1 classified as equation solve and verified', async () => {
    const prompt = 'Cos(2x) = cos(x) - 1';
    const cls = classifyProblem(prompt);
    assert.strictEqual(cls.problemSubtype, 'TRIGONOMETRIC_EQUATION', `Expected TRIGONOMETRIC_EQUATION, got ${JSON.stringify(cls)}`);
    assert(!JSON.stringify(cls.assumptions).includes('s = r'), `Must not inject arc-length boilerplate s=r*theta on trig equation`);

    const response = [
      'Using $\\cos(2x) = 2\\cos^2(x) - 1$, we obtain:',
      '$$2\\cos^2(x) - 1 = \\cos(x) - 1$$',
      '$$2\\cos^2(x) = \\cos(x)$$',
      'Therefore:',
      '$$\\boxed{x = \\frac{\\pi}{2} + k\\pi, \\quad x = \\pm\\frac{\\pi}{3} + 2k\\pi \\quad (k \\in \\mathbb{Z})}$$'
    ].join('\n');

    const audit = await verifyResponseClaims(response, prompt);
    assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims on bare trig eq, got ${JSON.stringify(audit.invalidClaims)}`);
    assert(audit.claims.some(c => c.claim_type === 'equation_solution'), `Expected equation_solution extracted on bare trig eq`);
  });

  // 4. Report PY-c1f8d9b2: Turn 2 "Use an identity" and "Solve using double angle identity"
  await test('4. PY-c1f8d9b2: Turn 2 "Use an identity" & "Solve using double angle identity" preserve Turn 1 equation', async () => {
    assert.strictEqual(isAlternativeMethodRequest('Use an identity'), true, 'Expected "Use an identity" to be recognized as alternative method request');
    assert.strictEqual(isAlternativeMethodRequest('Solve using double angle identity'), true, 'Expected "Solve using double angle identity" to be recognized');

    const turn1Messages = [
      { role: 'user', content: 'Solve Cos(2x) = cos(x) - 1' },
      { role: 'assistant', content: 'We rewrite $\\cos(2x) = 2\\cos^2 x - 1$, giving $x = \\frac{\\pi}{2} + k\\pi$ or $x = \\pm\\frac{\\pi}{3} + 2k\\pi$.' }
    ];
    for (const followUp of ['Use an identity', 'Solve using double angle identity']) {
      const msgs = [...turn1Messages, { role: 'user', content: followUp }];
      const state = extractActiveProblemState(msgs);
      assert(state.active && /Cos\(2x\)/i.test(state.active.initialUserPrompt || state.active.fullProblemText || ''), `Active problem wiped by "${followUp}": ${JSON.stringify(state.active)}`);
      const effPrompt = buildEffectivePrompt(msgs);
      assert(/Cos\(2x\)\s*=\s*cos\(x\)\s*-\s*1/i.test(effPrompt), `Effective prompt lost Turn 1 equation: ${effPrompt}`);
      assert(effPrompt.includes('(Alternative method request:'), `Expected Alternative method request wrapper: ${effPrompt}`);

      const response = [
        'We can use the alternative double-angle identity $\\cos(2x) = 1 - 2\\sin^2(x)$ or sum-to-product:',
        '$$\\cos(2x) = 2\\cos^2(x) - 1$$',
        '$$2\\cos^2(x) - 1 = \\cos(x) - 1$$',
        '$$\\boxed{x = \\frac{\\pi}{2} + k\\pi \\text{ or } x = \\pm\\frac{\\pi}{3} + 2k\\pi, \\; k \\in \\mathbb{Z}}$$'
      ].join('\n');
      const audit = await verifyResponseClaims(response, effPrompt);
      assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims for "${followUp}", got ${JSON.stringify(audit.invalidClaims)}`);
      const fidelity = auditPromptClaimFidelity(audit.claims, effPrompt, audit.verificationResults);
      assert.strictEqual(fidelity.valid, true, `Expected valid fidelity for "${followUp}", got ${JSON.stringify(fidelity)}`);
    }
  });

  // 5. Adversarial Blunder Detection (Equation-Step Blunder, Incomplete Periodic Roots, Solve Fidelity Loophole)
  await test('5. Adversarial: catches equation-step blunder, incomplete periodic roots, and SOLVE fidelity loophole', async () => {
    const promptPlus = 'Solve Cos(2x) = cos(x) + 1';

    // 5a: Algebra sign blunder in step: 2*cos^2(x) + 1 = cos(x) + 1
    const blunderResp = [
      'Substituting into the equation gives:',
      '$$2\\cos^2(x) + 1 = \\cos(x) + 1$$',
      '$$\\boxed{x = \\pm\\arccos\\left(\\frac{1 - \\sqrt{17}}{4}\\right) + 2k\\pi, \\; k \\in \\mathbb{Z}}$$'
    ].join('\n');
    const blunderAudit = await verifyResponseClaims(blunderResp, promptPlus);
    assert(blunderAudit.invalidClaims.length >= 1, `Expected algebra blunder 2cos^2(x)+1 = cos(x)+1 to be REJECTED, got 0 invalid claims`);

    // 5b: Incomplete periodic root family (missing +/- pi/3 + 2kpi on Cos(2x) = cos(x) - 1)
    const promptMinus = 'Solve Cos(2x) = cos(x) - 1';
    const incompleteResp = [
      '$$2\\cos^2(x) - 1 = \\cos(x) - 1$$',
      '$$\\boxed{x = \\frac{\\pi}{2} + k\\pi, \\; k \\in \\mathbb{Z}}$$'
    ].join('\n');
    const incompleteAudit = await verifyResponseClaims(incompleteResp, promptMinus);
    assert(incompleteAudit.invalidClaims.length >= 1, `Expected incomplete periodic family to be REJECTED (LOST_ROOT), got ${JSON.stringify(incompleteAudit.verificationResults)}`);

    // 5c: SOLVE fidelity loophole closed: response ONLY states helper identity cos(2x) = 2cos^2(x) - 1, NO equation_solution!
    const noSolResp = 'Recall the double-angle identity:\n$$\\cos(2x) = 2\\cos^2(x) - 1$$';
    const noSolAudit = await verifyResponseClaims(noSolResp, promptPlus);
    const noSolFidelity = auditPromptClaimFidelity(noSolAudit.claims, promptPlus, noSolAudit.verificationResults);
    assert.strictEqual(noSolFidelity.valid, false, `Expected SOLVE prompt without equation_solution to FAIL fidelity, got ${JSON.stringify(noSolFidelity)}`);
  });

  // 6. True Trig Identity Proofs (Multi-line aligned, Greek theta, half-angle)
  await test('6. True trig identity proofs: multi-line aligned, Greek theta, half-angle, specialist precedence', async () => {
    const idPrompt = 'Prove the trigonometric identity:\n$$\\frac{1 - \\cos(2x)}{\\sin(2x)} = \\tan(x)$$';
    const cls = classifyProblem(idPrompt);
    assert.strictEqual(cls.problemSubtype, 'TRIGONOMETRIC_IDENTITY_PROOF', `Expected TRIGONOMETRIC_IDENTITY_PROOF, got ${cls.problemSubtype}`);

    const spec = await specialistAssist.evaluateSpecialistAssist(idPrompt, [{ role: 'user', content: idPrompt }]);
    assert(spec && spec.matched && spec.task?.operation === 'IDENTITY_VERIFICATION' && spec.result, `Expected IDENTITY_VERIFICATION specialist result, got ${JSON.stringify(spec)}`);
    assert.strictEqual(spec.result.isIdentityValid, true, `Expected isIdentityValid === true, got ${JSON.stringify(spec.result)}`);

    const alignedProof = [
      'For all $x$ where $\\sin(2x) \\neq 0$ (i.e., $\\sin x \\neq 0$ and $\\cos x \\neq 0$):',
      '$$\\begin{aligned}',
      '\\text{LHS} &= \\frac{1 - \\cos(2x)}{\\sin(2x)} \\\\',
      '&= \\frac{1 - (1 - 2\\sin^2 x)}{2\\sin x \\cos x} \\\\',
      '&= \\frac{2\\sin^2 x}{2\\sin x \\cos x} \\\\',
      '&= \\frac{\\sin x}{\\cos x} \\\\',
      '&= \\tan x',
      '\\end{aligned}$$'
    ].join('\n');
    const audit = await verifyResponseClaims(alignedProof, idPrompt);
    assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims on aligned proof, got ${JSON.stringify(audit.invalidClaims)}`);
    assert(audit.claims.length >= 3, `Expected >= 3 chained symbolic_equivalence claims from aligned proof, got ${audit.claims.length}`);
    const fidelity = auditPromptClaimFidelity(audit.claims, idPrompt, audit.verificationResults);
    assert.strictEqual(fidelity.valid, true, `Expected valid fidelity on identity proof, got ${JSON.stringify(fidelity)}`);

    // Greek variable theta
    const thetaPrompt = 'Prove $\\sec^2(\\theta) - \\tan^2(\\theta) = 1$';
    const thetaProof = 'For $\\cos(\\theta) \\neq 0$:\n$$\\sec^2(\\theta) - \\tan^2(\\theta) = \\frac{1}{\\cos^2(\\theta)} - \\frac{\\sin^2(\\theta)}{\\cos^2(\\theta)} = \\frac{1 - \\sin^2(\\theta)}{\\cos^2(\\theta)} = \\frac{\\cos^2(\\theta)}{\\cos^2(\\theta)} = 1$$';
    const thetaAudit = await verifyResponseClaims(thetaProof, thetaPrompt);
    assert.strictEqual(thetaAudit.invalidClaims.length, 0, `Expected 0 invalid claims on Greek theta proof, got ${JSON.stringify(thetaAudit.invalidClaims)}`);
    assert(thetaAudit.claims.length >= 2, `Expected >= 2 claims on Greek theta proof, got ${thetaAudit.claims.length}`);
  });

  // 7. False Identity Counterexample & Pole-Mismatch Strictness
  await test('7. False identity counterexample synthesis + strict pole-mismatch checking', async () => {
    const falsePrompt = 'Prove or disprove: $\\sin(x) + \\cos(x) = 1$';
    const spec = await specialistAssist.evaluateSpecialistAssist(falsePrompt, [{ role: 'user', content: falsePrompt }]);
    assert(spec && spec.matched && spec.task?.operation === 'IDENTITY_VERIFICATION' && spec.result, `Expected IDENTITY_VERIFICATION specialist result, got ${JSON.stringify(spec)}`);
    const idRes = spec.result;
    assert.strictEqual(idRes.isIdentityValid, false, `Expected isIdentityValid === false, got ${JSON.stringify(idRes)}`);
    assert(idRes.counterexample && (idRes.counterexample.point || idRes.counterexample.value), `Expected concrete counterexample, got ${JSON.stringify(idRes)}`);

    const truthItems = extractVerifiedGroundTruth({ userPrompt: falsePrompt, specialistEval: spec });
    const synth = buildCertifiedResponseFromTruth(truthItems, { userPrompt: falsePrompt });
    assert(synth && synth.content && /not an identity/i.test(synth.content), `Expected certified disproof response, got ${JSON.stringify(synth)}`);
    assert(/counterexample/i.test(synth.content), `Expected counterexample in synthesized disproof: ${synth.content}`);

    // Unconditional pole mismatch MUST fail: 1/tan(x) = cot(x) without cos(x) != 0
    const uncondRes = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: { expr1: '1/tan(x)', expr2: 'cot(x)', variable: 'x', forceSympy: true }
    });
    assert.strictEqual(uncondRes.verified, false, `Expected 1/tan(x) = cot(x) unconditionally to FAIL pole mismatch, got ${JSON.stringify(uncondRes)}`);
    assert.strictEqual(uncondRes.error_type, 'DOMAIN_RESTRICTION_MISMATCH');

    // Conditional WITH cos(x) != 0 MUST verify
    const condRes = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: { expr1: '1/tan(x)', expr2: 'cot(x)', variable: 'x', condition: 'cos(x) != 0', forceSympy: true }
    });
    assert.strictEqual(condRes.verified, true, `Expected 1/tan(x) = cot(x) with cos(x) != 0 to VERIFY, got ${JSON.stringify(condRes)}`);

    // Radical branch identity: sqrt(1 - cos^2(x)) = sin(x) fails unconditionally, passes on 0 <= x <= pi
    const radUncond = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: { expr1: 'sqrt(1 - cos(x)^2)', expr2: 'sin(x)', variable: 'x', forceSympy: true }
    });
    assert.strictEqual(radUncond.verified, false, `Expected sqrt(1-cos^2(x))=sin(x) unconditionally to FAIL`);

    const radCond = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: { expr1: 'sqrt(1 - cos(x)^2)', expr2: 'sin(x)', variable: 'x', condition: '0 <= x <= pi', forceSympy: true }
    });
    assert.strictEqual(radCond.verified, true, `Expected sqrt(1-cos^2(x))=sin(x) on 0<=x<=pi to VERIFY, got ${JSON.stringify(radCond)}`);
  });

  // 8. SymPy 1.14.0 Bounded-Interval & Pole-Root Regressions
  await test('8. SymPy 1.14.0 bounded-interval & raw trig pole root regressions', async () => {
    // 2*cos^2(x) + cos(x) - 1 = 0 on [0, 2*pi) must include pi (SymPy Interval solveset dropped pi!)
    const intPrompt = 'Solve 2*cos^2(x) + cos(x) - 1 = 0 on [0, 2*pi)';
    const spec1 = await specialistAssist.evaluateSpecialistAssist(intPrompt, [{ role: 'user', content: intPrompt }]);
    const r1 = spec1?.result;
    const sols1 = r1?.symbolic_roots || r1?.exact_solutions || r1?.roots || r1?.solutions || [];
    assert(spec1?.matched && r1?.status === 'VERIFIED' && Array.isArray(sols1) && sols1.length === 3, `Expected 3 roots {pi/3, pi, 5pi/3}, got ${JSON.stringify(spec1)}`);

    // sin(2x)/sin(x) = 2 has NO real solutions (x = 0 is a pole!)
    const polePrompt = 'Solve sin(2x)/sin(x) = 2';
    const spec2 = await specialistAssist.evaluateSpecialistAssist(polePrompt, [{ role: 'user', content: polePrompt }]);
    const r2 = spec2?.result;
    assert(spec2?.matched && r2 && (r2.status === 'NO_REAL_SOLUTION' || r2.exactResult === 'NO_REAL_SOLUTION' || r2.no_solution === true), `Expected NO_REAL_SOLUTION for sin(2x)/sin(x)=2, got ${JSON.stringify(spec2)}`);

    // Float-pole bypass guard: cos(x)*tan(x) = 1 at 1.5707963267948966 MUST be rejected!
    const poleClaim = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'equation_solution',
      data: { equation: 'cos(x)*tan(x) = 1', variable: 'x', proposed_solutions: [1.5707963267948966], forceSympy: true }
    });
    assert.strictEqual(poleClaim.verified, false, `Expected float-pole x=pi/2 on cos(x)*tan(x)=1 to be REJECTED, got ${JSON.stringify(poleClaim)}`);
  });

  // 9. Report PY-a125a00c: Concrete Infinite Series Index-Shift Bug Detection + Anti-False-Positive
  await test('9. PY-a125a00c: catches infinite series index-shift error & avoids abstract proof false positives', async () => {
    const prompt = 'Show that the rationals can be covered by open intervals of total length less than varepsilon.';

    const buggyResp = [
      'Let $q_1, q_2, \\dots$ be an enumeration of $\\mathbb{Q}$ and cover $q_n$ by $I_n$ of length $\\frac{\\varepsilon}{2^{n+1}}$.',
      'Then the total length is:',
      '$$\\sum_{n=1}^{\\infty} \\ell(I_n) = \\sum_{n=1}^{\\infty} \\frac{\\varepsilon}{2^{n+1}} = \\frac{\\varepsilon}{2} \\sum_{n=0}^{\\infty} \\frac{1}{2^n} = \\varepsilon$$'
    ].join('\n');
    const buggyAudit = await verifyResponseClaims(buggyResp, prompt);
    assert(buggyAudit.claims.some(c => c.claim_type === 'summation'), `Expected concrete summation claims extracted, got ${JSON.stringify(buggyAudit.claims)}`);
    assert(buggyAudit.invalidClaims.length >= 1, `Expected index-shift error sum_{n=1}^oo eps/2^(n+1) = (eps/2)*sum_{n=0}^oo 1/2^n to be CAUGHT, got 0 invalid claims`);

    const fixedResp = [
      'Cover $q_n$ by $I_n$ of length $\\frac{\\varepsilon}{2^{n+1}}$. The total length is:',
      '$$\\sum_{n=1}^{\\infty} \\ell(I_n) = \\sum_{n=1}^{\\infty} \\frac{\\varepsilon}{2^{n+1}} = \\frac{\\varepsilon}{4} \\sum_{n=0}^{\\infty} \\frac{1}{2^n} = \\frac{\\varepsilon}{2} < \\varepsilon$$'
    ].join('\n');
    const fixedAudit = await verifyResponseClaims(fixedResp, prompt);
    assert(fixedAudit.claims.some(c => c.claim_type === 'summation'), `Expected summation claims on corrected proof`);
    assert.strictEqual(fixedAudit.invalidClaims.length, 0, `Expected 0 invalid claims on corrected series proof, got ${JSON.stringify(fixedAudit.invalidClaims)}`);

    // Pure abstract measure-theory inequality must not trigger false-positive summation claims
    const abstractResp = 'By countable subadditivity, $\\mu\\left(\\bigcup_{n=1}^{\\infty} I_n\\right) \\le \\sum_{n=1}^{\\infty} \\ell(I_n) < \\varepsilon$.';
    const abstractAudit = await verifyResponseClaims(abstractResp, prompt);
    assert.strictEqual(abstractAudit.invalidClaims.length, 0, `Expected 0 invalid claims on abstract measure statement, got ${JSON.stringify(abstractAudit.invalidClaims)}`);
  });

  // 10. Trig Log Antiderivatives (ln|sec(x)+tan(x)| and ln|tan(x/2)|)
  await test('10. Trig logarithmic antiderivatives verified via exact d/dx ln|u| = u\'/u', async () => {
    const secInt = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'antiderivative',
      data: { integrand: 'sec(x)', variable: 'x', proposed_antiderivative: '\\ln|\\sec(x) + \\tan(x)| + C' }
    });
    assert.strictEqual(secInt.verified, true, `Expected int sec(x) dx = ln|sec(x)+tan(x)| + C to VERIFY, got ${JSON.stringify(secInt)}`);

    const cscInt = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'antiderivative',
      data: { integrand: 'csc(x)', variable: 'x', proposed_antiderivative: '\\ln|\\tan(x/2)| + C' }
    });
    assert.strictEqual(cscInt.verified, true, `Expected int csc(x) dx = ln|tan(x/2)| + C to VERIFY, got ${JSON.stringify(cscInt)}`);
  });

  // 11. ReportService attribution for system_unverified_blind_spot
  await test('11. reportService attributes system_unverified_blind_spot history to "system"', async () => {
    const fs = require('fs');
    const path = require('path');
    const reportSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'reportService.js'), 'utf8');
    const matches = reportSrc.match(/resolvedSource === 'system_unverified_blind_spot'\)\s*\?\s*'system'/g) || [];
    assert.strictEqual(matches.length, 2, `Expected both createReport and createReportAsync to attribute system_unverified_blind_spot to 'system', found ${matches.length}`);
  });

  // 12. Live-staging findings lockdown: trig pole No-Solution verification, Piecewise parametric geometric series, pi*n/2 grounding, PROVE_OR_DISPROVE refutation, and revision guard
  await test('12. Live-staging lockdown: trig pole No-Solution, Piecewise geometric series, pi*n/2 grounding, refutation quote, and no isVisionRequest', async () => {
    // 12a: sin(2x)/sin(x) = 2 with claims_no_solution MUST verify (all 2*k*pi hit sin(x)=0 pole!)
    const poleNoSolAudit = await verifyResponseClaims(
      'Because $\\sin(x) \\neq 0$, canceling $\\sin(x)$ gives $2\\cos(x) = 2 \\implies \\cos(x) = 1 \\implies x = 2k\\pi$, which all violate $\\sin(x) \\neq 0$. Therefore there is no real solution. $$\\boxed{\\text{No solution}}$$',
      'Solve \\frac{\\sin(2x)}{\\sin(x)} = 2'
    );
    assert.strictEqual(poleNoSolAudit.invalidClaims.length, 0, `Expected 0 invalid claims for sin(2x)/sin(x)=2 No solution, got ${JSON.stringify(poleNoSolAudit.invalidClaims)}`);

    // 12b: Piecewise parametric geometric series sum_{k=0}^oo a*r^k = a/(1-r) must NOT be flagged DIVERGENT_SERIES
    const geomFormula = await runDeterministicVerification({
      domain: 'calculus',
      claim_type: 'summation',
      data: { series: '\\sum_{k=0}^{\\infty} a*r^k', proposed_sum: '\\frac{a}{1-r}', forceSympy: true }
    });
    assert.strictEqual(geomFormula.verified, true, `Expected sum_{k=0}^oo a*r^k = a/(1-r) to VERIFY, got ${JSON.stringify(geomFormula)}`);

    // 12c: Smart Natural-Domain Grounding handles SymPy's pi*n/2 string on Prove (1-cos(2x))/sin(2x) = tan(x)
    const p4Draft = [
      '$$\\frac{1 - \\cos(2x)}{\\sin(2x)} = \\frac{2\\sin^2(x)}{2\\sin(x)\\cos(x)}$$',
      '$$\\frac{1 - \\cos(2x)}{\\sin(2x)} = \\frac{\\sin(x)}{\\cos(x)}$$',
      '$$\\frac{1 - \\cos(2x)}{\\sin(2x)} = \\tan(x)$$'
    ].join('\n');
    const p4Audit = await verifyResponseClaims(p4Draft, 'Prove: \\frac{1 - \\cos(2x)}{\\sin(2x)} = \\tan(x)');
    assert.strictEqual(p4Audit.invalidClaims.length, 0, `Expected 0 invalid claims on P4 natural-domain proof, got ${JSON.stringify(p4Audit.invalidClaims)}`);

    // 12d: Refutation of "Prove or disprove: sin(x)+cos(x)=1" restating the claimed equation does not self-reject
    const p5Draft = [
      'We test whether the statement',
      '$$\\displaystyle \\sin(x) + \\cos(x) = 1$$',
      'is an identity. Choosing $x = \\frac{\\pi}{4}$ gives $\\sin(\\pi/4) + \\cos(\\pi/4) = \\sqrt{2} \\neq 1$, so it is **not an identity**.',
      '$$\\boxed{\\text{Not an identity}}$$'
    ].join('\n');
    const p5Audit = await verifyResponseClaims(p5Draft, 'Prove or disprove: \\sin(x) + \\cos(x) = 1');
    assert.strictEqual(p5Audit.invalidClaims.length, 0, `Expected 0 invalid claims on refutation quoting target equation, got ${JSON.stringify(p5Audit.invalidClaims)}`);

    // 12e: server.js has no undefined isVisionRequest reference
    const fs = require('fs');
    const path = require('path');
    const srvSrc = fs.readFileSync(path.join(__dirname, '..', 'server', 'server.js'), 'utf8');
    assert(!srvSrc.includes('isVisionRequest'), 'server.js must not reference undefined isVisionRequest');
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (typeof shutdownVerifierPool === 'function') {
    try { shutdownVerifierPool(); } catch (_) {}
  }
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error('Unhandled test error:', err);
  process.exit(1);
});
