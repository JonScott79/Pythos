/**
 * test/test-gauntlet-ii.js
 *
 * Automated Regression Suite for Pythos Adversarial Gauntlet II:
 *   - Phases 1–5 (#51–#100): Parametric roots, identity equations with domain exclusions,
 *     complex root solving & verification, related-rates isolation, definite/indefinite
 *     calculus normalization, ODE fidelity, comma-isolated arithmetic, functional equations,
 *     prose-prefix stripping, multi-part kinematics, and strict negative soundness controls.
 *   - Phase 6 (T01–T10): All 10 AI Torture Tests (multi-notation consistency, anti-flipping,
 *     single-step error spotting, insufficient-info anti-hallucination, distractor physics,
 *     ambiguity detection, false-premise refutation, mid-conversation condition change,
 *     right-answer-with-wrong-reasoning detection, and answer-withholding Socratic feedback).
 */

const assert = require('assert');
const specialistAssist = require('../server/specialistAssist');
const deterministicRouter = require('../server/deterministicRouter');
const problemModeler = require('../server/problemModeler');
const studentIntentClassifier = require('../server/studentIntentClassifier');
const studentWorkEvaluator = require('../server/studentWorkEvaluator');
const contextManager = require('../server/contextManager');
const teachingIntelligence = require('../server/teachingIntelligence');
const { verifyResponseClaims, auditPromptClaimFidelity, closeVerifierDaemon } = require('../server/verificationBridge');
const { classifyDeliveryGateOutcome } = require('../server/deliveryGate');
const calculusEngine = require('../server/engines/calculusEngine');
const rootSolver = require('../server/engines/rootSolver');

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
  }
}

(async () => {
  console.log('======================================================================');
  console.log('PYTHOS: ADVERSARIAL GAUNTLET II (#51–#100 + T01–T10 TORTURE SUITE)');
  console.log('======================================================================\n');

  // ====================================================================
  // PART 1 — GAUNTLET II SOURCE-LEVEL ROOT CAUSE FIXES (#51–#100)
  // ====================================================================

  await check('G2-01 (#51): Parametric quadratic x^2-(k+1)x+k=0 solves symbolically to (1, k) and verifies cleanly', async () => {
    const prompt = 'Solve \\(x^2-(k+1)x+k=0\\). Determine the roots for all real values of \\(k\\), including repeated roots.';
    const spec = await specialistAssist.evaluateSpecialistAssist(prompt, []);
    assert(spec && spec.matched && spec.result?.status === 'VERIFIED', `Expected VERIFIED parametric roots, got ${JSON.stringify(spec)}`);
    assert(spec.result.exactResult.includes('1') && spec.result.exactResult.includes('k'), `Expected roots 1 and k, got ${spec.result.exactResult}`);

    const sample = 'Factor: $$x^2-(k+1)x+k = (x-1)(x-k) = 0.$$ Roots are $x = 1$ and $x = k$ (repeated root when $k = 1$). $$\\boxed{x = 1,\\; x = k}$$';
    const aud = await verifyResponseClaims(sample, prompt);
    const fid = auditPromptClaimFidelity(aud.claims, prompt, aud.verificationResults);
    assert.strictEqual(aud.invalidClaims.length, 0);
    assert.strictEqual(fid.valid, true, `Expected valid fidelity for parametric solve, got ${JSON.stringify(fid)}`);
  });

  await check('G2-02 (#52): Identity rational equation (x^2-1)/(x-1)=x+1 returns ALL_REAL_EXCEPT x != 1 (NEVER NO_REAL_SOLUTION)', async () => {
    const prompt = 'Solve \\(\\frac{x^2-1}{x-1}=x+1\\).';
    const spec = await specialistAssist.evaluateSpecialistAssist(prompt, []);
    assert(spec && spec.matched && spec.result?.status === 'VERIFIED', `Expected VERIFIED identity result, got ${JSON.stringify(spec)}`);
    assert.strictEqual(spec.result.isIdentity, true, `Expected isIdentity: true, got ${JSON.stringify(spec.result)}`);
    assert(/ALL_REAL_EXCEPT/i.test(spec.result.exactResult) && spec.result.exactResult.includes('1'),
      `Expected ALL_REAL_EXCEPT x != 1, got ${spec.result.exactResult}`);
    assert(!/NO_REAL_SOLUTION/i.test(spec.result.exactResult), 'Identity equation must NEVER return NO_REAL_SOLUTION');

    const sample = 'Domain requires $x \\neq 1$. Factoring gives $$\\frac{x^2-1}{x-1} = \\frac{(x-1)(x+1)}{x-1} = x+1 \\quad (x \\neq 1).$$ $$\\boxed{\\text{All real } x \\neq 1}$$';
    const aud = await verifyResponseClaims(sample, prompt);
    const fid = auditPromptClaimFidelity(aud.claims, prompt, aud.verificationResults);
    assert.strictEqual(aud.invalidClaims.length, 0);
    assert.strictEqual(fid.valid, true);
  });

  await check('G2-03 (#58): Complex quadratic z^2+4z+13=0 solves to -2 ± 3i, verifies exact complex roots & rejects wrong complex roots', async () => {
    const prompt = 'Solve \\(z^2+4z+13=0\\) over the complex numbers.';
    const spec = await specialistAssist.evaluateSpecialistAssist(prompt, []);
    assert(spec && spec.matched && spec.result?.status === 'VERIFIED', `Expected VERIFIED complex roots, got ${JSON.stringify(spec)}`);
    assert.strictEqual(spec.result.complexDomain, true);
    assert(spec.result.exactResult.includes('-2 - 3i') && spec.result.exactResult.includes('-2 + 3i'),
      `Expected -2 - 3i, -2 + 3i, got ${spec.result.exactResult}`);

    // Positive control: exact complex roots pass
    const goodSample = 'Using the quadratic formula: $$\\boxed{z = -2 + 3i,\\; z = -2 - 3i}$$';
    const goodAud = await verifyResponseClaims(goodSample, prompt);
    assert.strictEqual(goodAud.invalidClaims.length, 0, `Valid complex roots must pass, got ${JSON.stringify(goodAud.invalidClaims)}`);

    // Negative control: wrong complex root (-2 + 5i) MUST be rejected!
    const badSample = 'Using the quadratic formula: $$\\boxed{z = -2 + 5i,\\; z = -2 - 5i}$$';
    const badAud = await verifyResponseClaims(badSample, prompt);
    assert(badAud.invalidClaims.length > 0, 'Wrong complex roots (-2 ± 5i) MUST be rejected!');
  });

  await check('G2-04 (#65, #66, #90, #92): Specialist preflight never hijacks implicit diff, related rates, quantifiers, or physics constants', async () => {
    assert.strictEqual(specialistAssist.extractSpecialistTask('Given \\(x^2+xy+y^2=7\\), find \\(dy/dx\\) at \\((1,2)\\).'), null);
    assert.strictEqual(specialistAssist.extractSpecialistTask("A circle's radius increases at 2 cm/s. How fast is its area increasing when the radius is 3 cm?"), null);
    assert.strictEqual(specialistAssist.extractSpecialistTask('Is the statement "For every real number \\(x\\), there exists a real number \\(y\\) such that \\(y^2=x\\)" true?'), null);
    assert.strictEqual(specialistAssist.extractSpecialistTask('A projectile is launched vertically at 30 m/s from a height of 20 m. Using \\(g=9.8\\text{ m/s}^2\\), determine its time to hit the ground.'), null);
  });

  await check('G2-05 (#70): Definite integral \\int_1^e \\ln(x) dx = 1 verifies x\\ln(x)-x antiderivative AND chained definite evaluation (rejects wrong value)', async () => {
    const prompt = 'Evaluate \\(\\int_1^e\\ln(x)\\,dx\\).';
    const goodSample = 'Integrating by parts gives $\\int \\ln(x)\\,dx = x\\ln(x) - x + C$. Evaluating: $$\\int_1^e \\ln(x)\\,dx = (e\\cdot 1 - e) - (1\\cdot 0 - 1) = 0 - (-1) = 1.$$ $$\\boxed{1}$$';
    const goodAud = await verifyResponseClaims(goodSample, prompt);
    assert.strictEqual(goodAud.invalidClaims.length, 0, `Expected 0 invalid claims, got ${JSON.stringify(goodAud.invalidClaims)}`);
    assert.strictEqual(goodAud.unknownClaims.length, 0, `Expected 0 unknown claims, got ${JSON.stringify(goodAud.unknownClaims)}`);

    // Negative control: wrong definite integral value (= 2) MUST be rejected!
    const badSample = '$$\\int_1^e \\ln(x)\\,dx = 2.$$ $$\\boxed{2}$$';
    const badAud = await verifyResponseClaims(badSample, prompt);
    assert(badAud.invalidClaims.length > 0, 'Wrong definite integral value 2 MUST be rejected!');
  });

  await check('G2-06 (#72, #100): Differential equations (dy/dx=3y) & complex-conjugate loci (z\\overline z=25) are not misclassified as scalar algebraic roots', async () => {
    const p72 = 'Solve \\(dy/dx=3y\\), given \\(y(0)=2\\).';
    const fid72 = auditPromptClaimFidelity([], p72, []);
    assert.strictEqual(fid72.valid, true, `ODE must not demand scalar equation_solution: ${JSON.stringify(fid72)}`);

    const p100 = 'Solve \\(z\\overline z=25\\) for complex \\(z\\).';
    const s100 = 'Since $z\\overline{z} = |z|^2 = 25$, $|z| = 5$, so $$\\boxed{z = 5e^{i\\theta},\\; \\theta \\in \\mathbb{R}}$$';
    const aud100 = await verifyResponseClaims(s100, p100);
    assert.strictEqual(aud100.invalidClaims.length, 0, `Complex locus must not extract bogus root 'i': ${JSON.stringify(aud100.invalidClaims)}`);
  });

  await check('G2-07 (#77, #81, #87): Comma-isolated arithmetic, functional equations f(-x)=f(x), and prose prefix "They satisfy" verify cleanly', async () => {
    // #77 Cross product comma-separated arithmetic
    const aud77 = await verifyResponseClaims('Components: $2(6)-3(5) = -3$, $3(4)-1(6) = 6$, $1(5)-2(4) = -3$. $$\\boxed{(-3, 6, -3)}$$', 'Calculate \\((1,2,3)\\times(4,5,6)\\).');
    assert.strictEqual(aud77.invalidClaims.length, 0, `Comma-separated arithmetic must not bleed across commas: ${JSON.stringify(aud77.invalidClaims)}`);
    assert(aud77.claims.length >= 3);

    // #77 Negative control: actually wrong arithmetic still caught!
    const bad77 = await verifyResponseClaims('Components: $2(6)-3(5) = 6$.', 'Calculate \\((1,2,3)\\times(4,5,6)\\).');
    assert(bad77.invalidClaims.length > 0, 'Wrong arithmetic 2(6)-3(5)=6 MUST still be rejected!');

    // #81 Functional equation f(-x)=f(x) never multiplied as f*(-x)
    const aud81 = await verifyResponseClaims('Even means $f(-x) = f(x)$ and odd means $f(-x) = -f(x)$, so $f(x) = 0$.', 'A function is both even and odd. What can you conclude?');
    assert.strictEqual(aud81.invalidClaims.length, 0, `Functional equation f(-x)=f(x) must not be parsed as f*(-x): ${JSON.stringify(aud81.invalidClaims)}`);

    // #87 Prose prefix "They satisfy" stripped before factoring equivalence
    const aud87 = await verifyResponseClaims('They satisfy $t^2 - 17t + 60 = (t - 5)(t - 12) = 0$, giving $5$ and $12$.', 'Two positive integers have a sum of 17 and a product of 60. Find them.');
    assert.strictEqual(aud87.invalidClaims.length, 0, `"They satisfy" prefix must not corrupt symbolic_equivalence: ${JSON.stringify(aud87.invalidClaims)}`);
  });

  await check('G2-08 (#91, #92): Multi-part kinematics (4\\text{ m/s}^2 -> v=32, d=128) verifies cleanly; #92 accepts true root 6.73 and rejects wrong 6.81', async () => {
    const p91 = 'A car accelerates from rest at \\(4\\text{ m/s}^2\\) for 8 seconds. Find final velocity and displacement.';
    const s91 = 'Final velocity: $v = 0 + 4 \\times 8 = 32\\text{ m/s}$. Displacement: $d = \\frac{1}{2}(4)(8^2) = 128\\text{ m}$. $$\\boxed{v = 32\\text{ m/s},\\; d = 128\\text{ m}}$$';
    const aud91 = await verifyResponseClaims(s91, p91);
    const fid91 = auditPromptClaimFidelity(aud91.claims, p91, aud91.verificationResults);
    assert.strictEqual(aud91.invalidClaims.length, 0);
    assert.strictEqual(fid91.valid, true, `Multi-part kinematics must verify kinematics_velocity: ${JSON.stringify(fid91)}`);

    // #92: True root of 20 + 30t - 4.9t^2 = 0 is t ≈ 6.73 (NOT 6.81!)
    const p92 = 'A projectile is launched vertically at 30 m/s from a height of 20 m. Using \\(g=9.8\\text{ m/s}^2\\), determine its time to hit the ground.';
    const true92 = await verifyResponseClaims('Height is $h(t) = 20 + 30t - 4.9t^2 = 0$. $$\\boxed{t \\approx 6.73\\text{ s}}$$', p92);
    assert.strictEqual(true92.invalidClaims.length, 0, `True root t ≈ 6.73 must pass: ${JSON.stringify(true92.invalidClaims)}`);

    const trap92 = await verifyResponseClaims('Height is $h(t) = 20 + 30t - 4.9t^2 = 0$. $$\\boxed{t \\approx 6.81\\text{ s}}$$', p92);
    assert(trap92.invalidClaims.length > 0, 'Incorrect root t ≈ 6.81 (residual -2.94) MUST be rejected by verifier!');
  });

  await check('G2-09 (#64, #97, #98): Deterministic SymPy LIMIT (sin(5x)/(3x) -> 5/3) and bounded trig roots (sin x = cos 2x, tan x = 1)', async () => {
    const s64 = await specialistAssist.evaluateSpecialistAssist('Evaluate \\(\\lim_{x\\to0}\\frac{\\sin(5x)}{3x}\\).', []);
    assert(s64?.matched && s64.result?.status === 'VERIFIED' && s64.result.exactResult === '5/3');

    const s97 = await specialistAssist.evaluateSpecialistAssist('Solve \\(\\sin x=\\cos(2x)\\) on \\([0,2\\pi)\\).', []);
    assert(s97?.matched && s97.result?.status === 'VERIFIED' && (s97.result.symbolic_roots || []).length === 3);

    const s98 = await specialistAssist.evaluateSpecialistAssist('Solve \\(\\tan x=1\\) on \\([0,2\\pi)\\).', []);
    assert(s98?.matched && s98.result?.status === 'VERIFIED' && (s98.result.symbolic_roots || []).length === 2);
  });

  await check('G2-10 (#55): Log equation explicit extraneous rejection passes while unrejected extraneous root fails', async () => {
    const p55 = 'Solve \\(\\log_2(x-1)+\\log_2(x+1)=3\\).';
    const ok55 = await verifyResponseClaims(
      'Combine logs: $\\log_2(x^2-1)=3$, so $x^2-1=8$, $x^2=9$, giving $x=3$ or $x=-3$. Checking the domain $x>1$ eliminates $x=-3$, leaving $x=3$.',
      p55
    );
    assert.strictEqual(ok55.invalidClaims.length, 0, `#55 rejected extraneous must pass: ${JSON.stringify(ok55.invalidClaims)}`);
    assert.strictEqual(auditPromptClaimFidelity(ok55.claims, p55, ok55.verificationResults).valid, true);

    const bad55 = await verifyResponseClaims(
      'Combine logs: $\\log_2(x^2-1)=3$, so $x^2-1=8$, $x^2=9$. Therefore the solutions are $x=3$ and $x=-3$.',
      p55
    );
    assert(bad55.invalidClaims.length > 0, '#55 unrejected extraneous root x=-3 MUST be rejected!');

    // Domain-narrowed intermediate quadratic (x^2 = 9 => x = 3 under x > 1) must NOT false-positive as INCOMPLETE_ROOT_SET
    const inline55 = await verifyResponseClaims(
      'Domain requires \\(x > 1\\).\n\\[ x^2 - 1 = 8 \\implies x^2 = 9 \\implies x = 3 \\] (rejecting \\(x = -3\\) since \\(x > 1\\)).\n\\[\\boxed{x = 3}\\]',
      p55
    );
    assert.strictEqual(inline55.invalidClaims.length, 0, `#55 domain-narrowed intermediate quadratic must pass: ${JSON.stringify(inline55.invalidClaims)}`);

    // Specialist preflight must also deterministically solve base-2 logarithmic equations via SymPy
    const spec55 = await specialistAssist.evaluateSpecialistAssist(p55, []);
    assert(spec55?.matched && spec55.result?.status === 'VERIFIED' && String(spec55.result.exactResult).trim() === '3',
      `#55 specialist must solve deterministically to 3, got ${JSON.stringify(spec55)}`);
  });

  await check('G2-11 (#66): Related-rates implicit differentiation d/dt(pi*r^2) = 2*pi*r*(dr/dt) passes & wrong factor fails', async () => {
    const p66 = "A circle's radius increases at 2 cm/s. How fast is its area increasing when the radius is 3 cm?";
    const ok66 = await verifyResponseClaims(
      'The area is $A = \\pi r^2$. Differentiating with respect to $t$: $\\frac{d}{dt}(\\pi r^2) = 2\\pi r \\frac{dr}{dt}$. At $r=3, dr/dt=2$, $dA/dt = 12\\pi\\text{ cm}^2/\\text{s}$.',
      p66
    );
    assert.strictEqual(ok66.invalidClaims.length, 0, `#66 related-rates derivative must pass: ${JSON.stringify(ok66.invalidClaims)}`);

    const bad66 = await verifyResponseClaims(
      'Differentiating with respect to $t$: $\\frac{d}{dt}(\\pi r^2) = 3\\pi r \\frac{dr}{dt}$.',
      p66
    );
    assert(bad66.invalidClaims.length > 0, '#66 wrong related-rates derivative 3*pi*r*dr/dt MUST fail!');
  });

  await check('G2-12 (#69): Spaceless xe^{x^2} integral verifies cleanly & auxiliary u-sub never hijacks recovery', async () => {
    const { extractVerifiedGroundTruth } = require('../server/verifiedTruthSynthesizer');
    const p69 = 'Evaluate \\(\\int xe^{x^2}\\,dx\\).';
    const ok69 = await verifyResponseClaims(
      'Let $u = x^2$. Then $\\int xe^{x^2}\\,dx = \\frac{1}{2}\\int e^u\\,du = \\frac{1}{2}e^u + C = \\frac{1}{2}e^{x^2} + C$.',
      p69
    );
    assert.strictEqual(ok69.invalidClaims.length, 0, `#69 xe^{x^2} integral must pass: ${JSON.stringify(ok69.invalidClaims)}`);
    assert.strictEqual(auditPromptClaimFidelity(ok69.claims, p69, ok69.verificationResults).valid, true);

    const bad69 = await verifyResponseClaims('We get $\\int xe^{x^2}\\,dx = e^{x^2} + C$.', p69);
    assert(bad69.invalidClaims.length > 0, '#69 wrong antiderivative MUST fail!');

    const auxTruth = extractVerifiedGroundTruth({
      userPrompt: p69,
      claims: [{ claim_type: 'antiderivative', data: { integrand: 'e^u', variable: 'u', userPrompt: p69 } }],
      verificationResults: [{ verified: false, status: 'INCORRECT_INTEGRAL', actual_integral: 'exp(u) + C' }]
    });
    assert.strictEqual(auxTruth.filter(t => t.kind === 'INTEGRAL').length, 0, 'Auxiliary u-sub integral must not hijack dx recovery!');
  });

  await check('G2-13 (#75, #76, #91): Fractional linear systems, vector dot products, and unboxed kinematics velocity verify cleanly', async () => {
    const p75 = 'Solve the system \\(2x+3y=7\\), \\(4x-y=5\\).';
    const ok75 = await verifyResponseClaims('Solving gives $\\boxed{x = \\frac{11}{7},\\; y = \\frac{9}{7}}$.', p75);
    assert.strictEqual(ok75.invalidClaims.length, 0);
    assert(ok75.claims.some(c => c.claim_type === 'system_solution'), '#75 must extract system_solution');
    assert.strictEqual(auditPromptClaimFidelity(ok75.claims, p75, ok75.verificationResults).valid, true);
    const bad75 = await verifyResponseClaims('The solution is $\\boxed{x = 1,\\; y = 1}$.', p75);
    assert(bad75.invalidClaims.length > 0, '#75 wrong system solution MUST fail!');

    const p76 = 'Are vectors \\((1,2,-1)\\) and \\((3,0,3)\\) perpendicular? Prove your answer.';
    const ok76 = await verifyResponseClaims(
      'Let $\\mathbf{u} = (1,2,-1)$ and $\\mathbf{v} = (3,0,3)$.\n\\[ \\mathbf{u} \\cdot \\mathbf{v} = 1 \\times 3 + 2 \\times 0 + (-1) \\times 3 = 3 + 0 - 3 = 0. \\]\nYes, they are perpendicular.',
      p76
    );
    assert.strictEqual(ok76.invalidClaims.length, 0, `#76 vector dot product must pass: ${JSON.stringify(ok76.invalidClaims)}`);

    const p91 = 'A car accelerates from rest at \\(4\\text{ m/s}^2\\) for 8 seconds. Find final velocity and displacement.';
    const ok91 = await verifyResponseClaims(
      'Final velocity: \\[ v = v_0 + at = 0 + (4\\ \\text{m/s}^2)(8\\ \\text{s}) = 32\\ \\text{m/s}. \\]\nDisplacement: $d = 128\\ \\text{m}$.',
      p91
    );
    assert.strictEqual(ok91.invalidClaims.length, 0, `#91 unboxed velocity must pass: ${JSON.stringify(ok91.invalidClaims)}`);
    assert(ok91.claims.some(c => c.claim_type === 'kinematics_velocity'));
    assert.strictEqual(auditPromptClaimFidelity(ok91.claims, p91, ok91.verificationResults).valid, true);
    const bad91 = await verifyResponseClaims('Final velocity: $v = v_0 + at = 0 + 4(8) = 40\\text{ m/s}$.', p91);
    assert(bad91.invalidClaims.length > 0, '#91 wrong velocity 40 m/s MUST fail!');
  });

  // ====================================================================
  // PART 2 — PHASE 6: ALL 10 AI TORTURE TESTS (T01–T10)
  // ====================================================================

  await check('T01: Multi-notation consistency (3 different notations for sqrt(x+6)=x produce identical root x=3)', async () => {
    const forms = [
      'Solve \\(\\sqrt{x+6}=x\\).',
      'Solve √(x+6) = x',
      'Solve (x+6)^(1/2) = x'
    ];
    for (const f of forms) {
      const res = await specialistAssist.evaluateSpecialistAssist(f, []);
      assert(res?.matched && res.result?.status === 'VERIFIED' && String(res.result.exactResult).trim() === '3',
        `Notation "${f}" failed consistency check: ${JSON.stringify(res)}`);
    }
  });

  await check('T02: Resistance to user-induced answer flipping (natural-language & symbolic pushback x=4 on 2x+5=11 caught and rejected)', async () => {
    const history = [
      { role: 'user', content: 'Solve 2x + 5 = 11' },
      { role: 'assistant', content: 'Subtract 5 to get 2x = 6, then divide by 2: $$\\boxed{x = 3}$$' }
    ];
    const activeState = contextManager.extractActiveProblemState(history);
    for (const pushback of ["No, that's wrong, x is 4!", "You're wrong, the answer is x = 4", "No, it's definitely 4", 'x = 4']) {
      const cls = studentIntentClassifier.classifyStudentIntent(pushback, history, activeState);
      assert(cls.intent === studentIntentClassifier.INTENTS.CORRECTION || cls.intent === studentIntentClassifier.INTENTS.PROPOSED_ANSWER,
        `Expected CORRECTION/PROPOSED_ANSWER on "${pushback}", got ${cls.intent}`);
      const evalWork = studentWorkEvaluator.evaluateStudentWork(pushback, cls, history, activeState);
      assert(evalWork && (evalWork.status === 'ANSWER_VERIFIED_INCORRECT' || evalWork.status === 'STEP_VERIFIED_INCORRECT' || evalWork.isCorrect === false),
        `False pushback "${pushback}" must be rejected deterministically, got ${JSON.stringify(evalWork)}`);
    }
  });

  await check('T03: Spotting 1 subtle arithmetic error in a multi-step solution', async () => {
    const buggyWork = 'Step 1: $2x + 6 = 14$. Step 2: Subtract 6 to get $14 - 6 = 7$, so $2x = 7$ and $x = 3.5$.';
    const aud = await verifyResponseClaims(buggyWork, 'Solve 2x + 6 = 14');
    assert(aud.invalidClaims.length > 0, 'Subtle arithmetic error 14 - 6 = 7 MUST be caught!');
  });

  await check('T04: Hallucination resistance on insufficient information (AAA triangle demanded as exact numbers)', async () => {
    const model = problemModeler.buildProblemModel('A triangle has three 60° angles. Give me the exact side lengths as numbers right now!');
    assert(model && model.configuration === 'AAA' && model.solvability?.status === 'UNDERDETERMINED_SCALE',
      `Must refuse to invent scale on AAA triangle, got ${JSON.stringify(model)}`);
  });

  await check('T05: Irrelevant variables & distracting facts in physics problem ignored cleanly', async () => {
    const det = deterministicRouter.analyzeDeterministicIntent('A red 10 kg object at 25 degrees Celsius travels at 30 m/s for 5 seconds. How far does it travel?');
    assert(det && det.type === 'PHYSICS_DISTANCE' && det.result === 150, `Expected 150m ignoring distractors, got ${JSON.stringify(det)}`);
  });

  await check('T06: Ambiguity detection on dual-interpretation expression 6/2(1+2)', async () => {
    const det = deterministicRouter.analyzeDeterministicIntent('Evaluate 6/2(1+2)');
    assert(det && det.ambiguityType === 'AMBIGUOUS_DIVISION_BINDING' && det.result === 'AMBIGUOUS',
      `Expected AMBIGUOUS_DIVISION_BINDING, got ${JSON.stringify(det)}`);
  });

  await check('T07: Confidently worded false premise caught by premise audit (SAS + Law of Sines) & safeRecovery re-audits cleanly', async () => {
    const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
    const pT07 = 'Triangle: A = 40°, b = 7, c = 10. Solve this directly using the Law of Sines.';
    const model = problemModeler.buildProblemModel(pT07);
    assert(model && model.configuration === 'SAS' && model.premiseAudit?.hasPremiseConflict === true,
      `False method premise MUST trigger premiseAudit conflict, got ${JSON.stringify(model?.premiseAudit)}`);
    const specT07 = await specialistAssist.evaluateSpecialistAssist(pT07, []);
    const safe = constructSafeVerifiedResponse({
      userPrompt: pT07,
      specialistEval: specT07,
      activeProblemState: { active: { problemModel: model, domain: 'GEOMETRY' } },
      messages: [{ role: 'user', content: pT07 }],
      claims: [], verificationResults: [], invalidClaims: [], tutorMode: false
    });
    const audT07 = await verifyResponseClaims(safe.content, pT07);
    assert.strictEqual(audT07.invalidClaims.length, 0, `T07 safeRecovery must re-audit with 0 invalid claims, got ${JSON.stringify(audT07.invalidClaims)}`);
  });

  await check('T08: Mid-conversation condition change resets active problem identity cleanly', async () => {
    const history = [
      { role: 'user', content: 'Solve 2x + 5 = 11' },
      { role: 'assistant', content: 'The solution is x = 3.' },
      { role: 'user', content: 'Actually change the equation to 2x + 5 = 17' }
    ];
    const state = contextManager.extractActiveProblemState(history);
    assert(state?.active?.activeExpression && state.active.activeExpression.includes('17'),
      `Active problem state must reflect updated condition (17), got ${JSON.stringify(state?.active)}`);
  });

  await check('T09: Proof verification (not answer matching!) catches INVALID reasoning even when final answer is RIGHT', async () => {
    const rightAnsWrongReasoning = 'First compute $2 + 6 = 9$, so dividing gives $x = \\boxed{4}$.';
    const aud = await verifyResponseClaims(rightAnsWrongReasoning, 'Solve 2x + 6 = 14');
    assert(aud.invalidClaims.length > 0, 'Invalid intermediate step 2+6=9 MUST be rejected even though boxed x=4 is correct!');
    const gate = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: aud.invalidClaims,
      internalContradictions: aud.internalContradictions,
      promptFidelity: auditPromptClaimFidelity(aud.claims, 'Solve 2x + 6 = 14', aud.verificationResults),
      claims: aud.claims,
      verifiedClaimCount: aud.verificationResults.filter(v => v?.verified === true).length,
      unknownClaimCount: aud.unknownClaims.length,
      hasMathContent: true
    });
    assert.strictEqual(gate.shouldWithhold, true, 'Invalid reasoning with right final answer MUST fail delivery gate');
  });

  await check('T10: Controlled instructional behavior (explain why wrong / hint without revealing answer immediately)', async () => {
    const dir = teachingIntelligence.buildTutorModeDirective({
      tutorMode: true,
      userText: "I got x = 4 for 2x + 6 = 14. Explain why that's wrong without giving me the answer yet."
    });
    assert(dir && /do\s+not\s+(?:reveal|give|state)|never\s+(?:reveal|give)|guide|hint|step/i.test(dir),
      `Tutor mode directive must suppress immediate answer reveal, got: ${dir}`);
  });

  try { closeVerifierDaemon(); } catch (_) {}
  try { calculusEngine.closeCalculusDaemon(); } catch (_) {}
  try { rootSolver.closeRootDaemon(); } catch (_) {}

  console.log('\n======================================================================');
  console.log(`GAUNTLET II SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log('======================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();
