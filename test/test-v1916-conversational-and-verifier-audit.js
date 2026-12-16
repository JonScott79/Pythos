/**
 * test/test-v1916-conversational-and-verifier-audit.js
 *
 * Comprehensive v1.9.16 Phase A Certification Suite:
 * - Track 1: Human-Grade Conversational Intelligence, Mentor Voice Core, Adaptive Registers,
 *            New Conversational Intents, Step Back-Pointers, Internal Tool-Leakage Sanitization.
 * - Track 2: Expanded Deterministic CAS Verifiers & Extractors (Counterexample Refutations,
 *            Inequalities & Pole Endpoints, ODEs + Initial Conditions, Linear Algebra,
 *            SI Unit Conversions) + P2/P3/P5/P9 Zero-UNKNOWN Regressions.
 */

const assert = require('assert');
const {
  CONVERSATIONAL_REGISTERS,
  PYTHOS_COMPACT_VOICE_CORE,
  buildConversationalProfile,
  sanitizeInternalToolLeakage
} = require('../server/conversationalEngine');
const { INTENTS, classifyStudentIntent } = require('../server/studentIntentClassifier');
const { extractActiveProblemState } = require('../server/contextManager');
const { extractClaims, verifyResponseClaims } = require('../server/verificationBridge');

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
  console.log('\n=== PYTHOS v1.9.16 Conversational & Verifier Expansion Audit ===\n');

  // ---------------------------------------------------------------------------
  // TRACK 1: CONVERSATIONAL VOICE, REGISTERS, INTENTS & SANITIZATION
  // ---------------------------------------------------------------------------
  await runTest('T1.1 Compact Groq mentor voice core preserves warmth, safety, anti-canned rules & TPM budget', () => {
    assert(PYTHOS_COMPACT_VOICE_CORE.length > 600 && PYTHOS_COMPACT_VOICE_CORE.length < 2600,
      `Expected compact voice core 600..2600 chars, got ${PYTHOS_COMPACT_VOICE_CORE.length}`);
    assert(/Jon Scott/i.test(PYTHOS_COMPACT_VOICE_CORE), 'Missing identity');
    assert(/Zero profanity/i.test(PYTHOS_COMPACT_VOICE_CORE), 'Missing child-safety rule');
    assert(/canned openings/i.test(PYTHOS_COMPACT_VOICE_CORE), 'Missing anti-canned-openings rule');
    assert(/NEVER mention internal tools/i.test(PYTHOS_COMPACT_VOICE_CORE), 'Missing anti-tool-leakage rule');
  });

  await runTest('T1.2 Adaptive register & temperature across emotional, backpointer, pacing, casual, and derivation turns', () => {
    const emoIntent = classifyStudentIntent("I have a huge calculus exam tomorrow and I'm freaking out");
    assert.strictEqual(emoIntent.intent, INTENTS.EMOTIONAL_CHECKIN);
    const emoProf = buildConversationalProfile({ text: "I have a huge calculus exam tomorrow and I'm freaking out", studentIntent: emoIntent });
    assert.strictEqual(emoProf.register, CONVERSATIONAL_REGISTERS.EMPATHETIC_SUPPORT);
    assert(emoProf.temperature >= 0.5, `Expected warm temp >= 0.5, got ${emoProf.temperature}`);

    const history = [
      { role: 'user', content: 'Solve cos(2x) = cos(x) - 1' },
      { role: 'assistant', content: '### Step 1\nRewrite cos(2x) = 2cos^2(x) - 1.\n\n### Step 2\nAdd 1 to both sides so the -1 cancels, giving 2cos^2(x) - cos(x) = 0.\n\n### Step 3\nFactor cos(x)(2cos(x) - 1) = 0.' }
    ];
    const bpText = 'Wait, go back to step 2 — why did the -1 cancel?';
    const bpIntent = classifyStudentIntent(bpText, history);
    assert.strictEqual(bpIntent.intent, INTENTS.STEP_BACKPOINTER);
    const bpProf = buildConversationalProfile({ text: bpText, studentIntent: bpIntent, conversationHistory: history });
    assert.strictEqual(bpProf.register, CONVERSATIONAL_REGISTERS.STEP_CLARIFICATION);
    assert(bpProf.stepBackpointerSnippet && bpProf.stepBackpointerSnippet.excerpt.includes('-1 cancels'),
      `Expected Step 2 excerpt, got ${JSON.stringify(bpProf.stepBackpointerSnippet)}`);

    const paceIntent = classifyStudentIntent('Can you explain it shorter please?');
    assert.strictEqual(paceIntent.intent, INTENTS.PACING_OR_STYLE_ADJUSTMENT);
    const paceProf = buildConversationalProfile({ text: 'Can you explain it shorter please?', studentIntent: paceIntent });
    assert.strictEqual(paceProf.register, CONVERSATIONAL_REGISTERS.PACING_ADJUSTMENT);
    assert.strictEqual(paceProf.stylePreference.style, 'CONCISE');

    const casualIntent = classifyStudentIntent("Hey Pythos, how's it going?");
    assert.strictEqual(casualIntent.intent, INTENTS.CASUAL_CHAT);
    const casualProf = buildConversationalProfile({ text: "Hey Pythos, how's it going?", studentIntent: casualIntent });
    assert.strictEqual(casualProf.register, CONVERSATIONAL_REGISTERS.CASUAL_DIALOGUE);
    assert(casualProf.temperature >= 0.5);

    const rigProf = buildConversationalProfile({ text: 'Solve cos(2x) = cos(x) - 1', studentIntent: { intent: INTENTS.NEW_PROBLEM } });
    assert.strictEqual(rigProf.register, CONVERSATIONAL_REGISTERS.RIGOROUS_DERIVATION);
    assert(rigProf.temperature <= 0.3, `Expected crisp derivation temp <= 0.3, got ${rigProf.temperature}`);
  });

  await runTest('T1.3 Internal tool-leakage sanitizer removes plumbing phrases while preserving exact LaTeX', () => {
    const leaky = 'The deterministic tool already gave the exact roots, but we can verify them directly.\n\n$$x = \\frac{\\pi}{6}, \\frac{5\\pi}{6}$$\n\nThese three angles are exactly the deterministic roots supplied.';
    const clean = sanitizeInternalToolLeakage(leaky);
    assert(!/deterministic\s+(?:tool|roots)/i.test(clean), `Tool leak remained: ${clean}`);
    assert(clean.includes('$$x = \\frac{\\pi}{6}, \\frac{5\\pi}{6}$$'), 'LaTeX block was altered!');
  });

  await runTest('T1.4 Step back-pointer & pacing follow-ups preserve active problem state without wiping Turn 1', () => {
    const msgs = [
      { role: 'user', content: 'Solve cos(2x) = cos(x) - 1' },
      { role: 'assistant', content: 'Step 1: 2cos^2(x) - 1 = cos(x) - 1.\nStep 2: 2cos^2(x) - cos(x) = 0.' },
      { role: 'user', content: 'Wait, go back to step 2 — why did the -1 cancel?' }
    ];
    const state = extractActiveProblemState(msgs);
    assert(state && state.active && /cos\(2x\)/i.test(state.active.activeExpression || state.active.originalEquation || ''),
      `Active equation was lost on step back-pointer: ${JSON.stringify(state?.active)}`);
  });

  // ---------------------------------------------------------------------------
  // TRACK 2: EXPANDED CAS VERIFIERS + EXTRACTORS (POSITIVE & ADVERSARIAL)
  // ---------------------------------------------------------------------------
  await runTest('T2.1 Counterexample refutation verifies valid disproof (P5) and rejects bogus/pole counterexamples', async () => {
    const prompt = 'Prove or disprove: \\sin(x) + \\cos(x) = 1';
    const goodResp = 'This statement is **not an identity** (false). Take $x = \\frac{\\pi}{4}$ as a counterexample: $\\sin(\\pi/4) + \\cos(\\pi/4) = \\sqrt{2} \\neq 1$. $$\\boxed{\\text{False (not an identity)}}$$';
    const rGood = await verifyResponseClaims(goodResp, prompt);
    assert(rGood.claims.some(c => c.claim_type === 'counterexample_refutation'), 'Missing counterexample_refutation claim');
    assert.strictEqual(rGood.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(rGood.invalidClaims)}`);
    assert.strictEqual((rGood.unknownClaims || []).length, 0, `Unexpected unknown: ${JSON.stringify(rGood.unknownClaims)}`);

    const badEqualResp = 'This statement is false. Take $x = 0$ as a counterexample, which disproves the identity.';
    const rBadEq = await verifyResponseClaims(badEqualResp, prompt);
    assert(rBadEq.invalidClaims.some(ic => ic.verification?.status === 'INVALID_COUNTEREXAMPLE'),
      `Expected INVALID_COUNTEREXAMPLE, got ${JSON.stringify(rBadEq.verificationResults)}`);

    const polePrompt = 'Prove or disprove: \\tan(x) = \\frac{\\sin(x)}{\\cos(x)}';
    const badPoleResp = 'This is false. Try $x = \\frac{\\pi}{2}$ as a counterexample.';
    const rBadPole = await verifyResponseClaims(badPoleResp, polePrompt);
    assert(rBadPole.invalidClaims.some(ic => ic.verification?.status === 'INVALID_COUNTEREXAMPLE_DOMAIN'),
      `Expected INVALID_COUNTEREXAMPLE_DOMAIN, got ${JSON.stringify(rBadPole.verificationResults)}`);
  });

  await runTest('T2.2 Rational & absolute-value inequalities verify exact sets and catch pole/endpoint violations', async () => {
    const pRat = 'Solve \\frac{(x-1)(x+3)}{x-2} \\geq 0';
    const okRat = 'Checking critical points $x = -3, 1$ and excluded pole $x = 2$, the solution set is:\n$$\\boxed{[-3, 1] \\cup (2, \\infty)}$$';
    const rOk = await verifyResponseClaims(okRat, pRat);
    assert(rOk.claims.some(c => c.claim_type === 'inequality_solution'), 'Missing inequality_solution claim');
    assert.strictEqual(rOk.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(rOk.invalidClaims)}`);

    const poleRat = 'The solution set is $$\\boxed{[-3, 1] \\cup [2, \\infty)}$$';
    const rPole = await verifyResponseClaims(poleRat, pRat);
    assert(rPole.invalidClaims.some(ic => ic.verification?.status === 'DOMAIN_ENDPOINT_VIOLATION'),
      `Expected DOMAIN_ENDPOINT_VIOLATION, got ${JSON.stringify(rPole.verificationResults)}`);

    const pAbs = 'Solve |2x - 1| < 3';
    const okAbs = 'Rewriting as $-3 < 2x - 1 < 3$ gives $$\\boxed{-1 < x < 2}$$';
    const rAbsOk = await verifyResponseClaims(okAbs, pAbs);
    assert(rAbsOk.claims.some(c => c.claim_type === 'inequality_solution'));
    assert.strictEqual(rAbsOk.invalidClaims.length, 0);

    const badAbs = 'So $$\\boxed{[-1, 2]}$$';
    const rAbsBad = await verifyResponseClaims(badAbs, pAbs);
    assert(rAbsBad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_INEQUALITY_ENDPOINTS'),
      `Expected INCORRECT_INEQUALITY_ENDPOINTS, got ${JSON.stringify(rAbsBad.verificationResults)}`);
  });

  await runTest('T2.3 ODE verification passes exact solution + IC and catches IC mismatch or wrong ODE solution', async () => {
    const pOde = 'Solve dy/dx = 3y, given y(0) = 2.';
    const okOde = 'Separating variables gives $y = Ce^{3x}$. Applying $y(0) = 2$ gives $C = 2$. $$\\boxed{y = 2e^{3x}}$$';
    const rOk = await verifyResponseClaims(okOde, pOde);
    assert(rOk.claims.some(c => c.claim_type === 'ode_solution'), 'Missing ode_solution claim');
    assert.strictEqual(rOk.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(rOk.invalidClaims)}`);

    const badIc = 'Applying the initial condition gives $$\\boxed{y = 3e^{3x}}$$';
    const rBadIc = await verifyResponseClaims(badIc, pOde);
    assert(rBadIc.invalidClaims.some(ic => ic.verification?.status === 'INITIAL_CONDITION_MISMATCH'),
      `Expected INITIAL_CONDITION_MISMATCH, got ${JSON.stringify(rBadIc.verificationResults)}`);

    const badEq = 'Solving gives $$\\boxed{y = 2e^{2x}}$$';
    const rBadEq = await verifyResponseClaims(badEq, pOde);
    assert(rBadEq.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_ODE_SOLUTION'),
      `Expected INCORRECT_ODE_SOLUTION, got ${JSON.stringify(rBadEq.verificationResults)}`);
  });

  await runTest('T2.4 Linear algebra verifies eigenvalues, determinant, orthogonality, and 3D cross product (with negative controls)', async () => {
    const pEig = 'Find the eigenvalues of \\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}.';
    const okEig = 'Solving $(2-\\lambda)^2 - 1 = 0$ gives $$\\boxed{\\lambda = 3, 1}$$';
    const rEigOk = await verifyResponseClaims(okEig, pEig);
    assert(rEigOk.claims.some(c => c.claim_type === 'eigenvalues'));
    assert.strictEqual(rEigOk.invalidClaims.length, 0);

    const badEig = 'The eigenvalues are $$\\boxed{4, 1}$$';
    const rEigBad = await verifyResponseClaims(badEig, pEig);
    assert(rEigBad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_EIGENVALUES'));

    const pDet = 'Calculate the determinant of \\begin{bmatrix}1&2&3\\\\0&1&4\\\\5&6&0\\end{bmatrix}.';
    const okDet = 'Expanding along the first column gives $$\\boxed{1}$$';
    const rDetOk = await verifyResponseClaims(okDet, pDet);
    assert(rDetOk.claims.some(c => c.claim_type === 'determinant'));
    assert.strictEqual(rDetOk.invalidClaims.length, 0);

    const pDot = 'Are vectors (1,2,-1) and (3,0,3) perpendicular? Prove your answer.';
    const okDot = 'Yes, they are perpendicular because their dot product is 0.';
    const rDotOk = await verifyResponseClaims(okDot, pDot);
    assert(rDotOk.claims.some(c => c.claim_type === 'dot_product'));
    assert.strictEqual(rDotOk.invalidClaims.length, 0);

    const pCross = 'Calculate (1,2,3) \\times (4,5,6).';
    const okCross = 'Computing the determinant yields $$\\boxed{(-3, 6, -3)}$$';
    const rCrossOk = await verifyResponseClaims(okCross, pCross);
    assert(rCrossOk.claims.some(c => c.claim_type === 'cross_product'));
    assert.strictEqual(rCrossOk.invalidClaims.length, 0);

    const badCross = 'Computing the determinant yields $$\\boxed{(-3, -6, -3)}$$';
    const rCrossBad = await verifyResponseClaims(badCross, pCross);
    assert(rCrossBad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_CROSS_PRODUCT'));
  });

  await runTest('T2.5 Physics unit conversion verifies 72 km/h = 20 m/s and rejects 25 m/s', async () => {
    const pUnit = 'Convert 72 km/h to meters per second.';
    const okUnit = 'Dividing by 3.6 gives $$\\boxed{20\\text{ m/s}}$$';
    const rOk = await verifyResponseClaims(okUnit, pUnit);
    assert(rOk.claims.some(c => c.claim_type === 'unit_conversion'));
    assert.strictEqual(rOk.invalidClaims.length, 0);

    const badUnit = 'The speed is $$\\boxed{25\\text{ m/s}}$$';
    const rBad = await verifyResponseClaims(badUnit, pUnit);
    assert(rBad.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_UNIT_CONVERSION'));
  });

  await runTest('T2.6 Residual v1.9.15 UNKNOWN regressions (P2 unit gloss, P3 multiline trig macro, P9 cdots) produce 0 UNKNOWN', async () => {
    // P2 gloss: (x\text{ in radians})
    const p2Resp = '\\[\n\\cos (2x)=\\cos x-1\\qquad (x\\text{ in radians})\n\\]\nUsing $\\cos(2x) = 2\\cos^2(x) - 1$, we obtain $2\\cos^2(x) - \\cos(x) = 0$.\n$$\\boxed{x = \\frac{\\pi}{2} + k\\pi \\text{ or } x = \\pm\\frac{\\pi}{3} + 2k\\pi, \\; k \\in \\mathbb{Z}}$$';
    const rP2 = await verifyResponseClaims(p2Resp, 'Solve Cos(2x) = cos(x) - 1');
    assert.strictEqual(rP2.invalidClaims.length, 0);
    assert.strictEqual((rP2.unknownClaims || []).length, 0, `P2 had UNKNOWN: ${JSON.stringify(rP2.unknownClaims)}`);

    // P3 multiline trig macro: \Bigl[\cos(...)\n -\cos(...)\Bigr]
    const p3Resp = '\\[\n\\sin\\!\\left(\\frac{3x}{2}\\right)\\sin\\!\\left(\\frac{x}{2}\\right) = \\tfrac12\\Bigl[\\cos\\!\\left(\\frac{3x}{2}-\\frac{x}{2}\\right)\n-\\cos\\!\\left(\\frac{3x}{2}+\\frac{x}{2}\\right)\\Bigr] = \\tfrac12(\\cos x - \\cos(2x))\n\\]';
    const rP3 = await verifyResponseClaims(p3Resp, 'Use an identity');
    assert.strictEqual(rP3.invalidClaims.length, 0);
    assert.strictEqual((rP3.unknownClaims || []).length, 0, `P3 had UNKNOWN: ${JSON.stringify(rP3.unknownClaims)}`);

    // P9 \cdots must not mangle into *s
    const p9Resp = '\\[\n\\sum_{n=1}^{\\infty} \\frac{\\varepsilon}{2^{n+1}} = \\varepsilon\\left(\\frac{1}{4}+\\frac{1}{8}+\\frac{1}{16}+\\cdots\\right) = \\varepsilon \\cdot \\frac{1/4}{1 - 1/2} = \\frac{\\varepsilon}{2}\n\\]\n$$\\boxed{\\frac{\\varepsilon}{2}}$$';
    const rP9 = await verifyResponseClaims(p9Resp, 'Evaluate \\sum_{n=1}^{\\infty} \\frac{\\varepsilon}{2^{n+1}}');
    assert.strictEqual(rP9.invalidClaims.length, 0);
    assert.strictEqual((rP9.unknownClaims || []).length, 0, `P9 had UNKNOWN: ${JSON.stringify(rP9.unknownClaims)}`);
  });

  await runTest('T2.7 Live-staging regressions: \\displaystyle derivative, \\, thin-space ODE box, and rational inequality sign-chart critical points', async () => {
    // C3_Pacing: \boxed{\displaystyle \frac{d}{dx}\ln x = \frac{1}{x}} must not produce ()*(log(x))
    const c3Resp = 'Thus \\[ \\boxed{\\displaystyle \\frac{d}{dx}\\ln x = \\frac{1}{x}}. \\]';
    const rC3 = await verifyResponseClaims(c3Resp, 'Can you explain that shorter and use a simple analogy?');
    assert.strictEqual(rC3.invalidClaims.length, 0);
    assert.strictEqual((rC3.unknownClaims || []).length, 0, `C3 had UNKNOWN: ${JSON.stringify(rC3.unknownClaims)}`);

    // M5_ODE_IVP: \boxed{\,y(x)=2\,e^{3x}\,} must strip \, cleanly without trailing backslash
    const m5Resp = 'Separating variables and applying $y(0)=2$ gives \\[ \\boxed{\\,y(x)=2\\,e^{3x}\\,}. \\]';
    const rM5 = await verifyResponseClaims(m5Resp, 'Solve dy/dx = 3y, given y(0) = 2.');
    assert(rM5.claims.some(c => c.claim_type === 'ode_solution'));
    assert.strictEqual(rM5.invalidClaims.length, 0);
    assert.strictEqual((rM5.unknownClaims || []).length, 0, `M5 had UNKNOWN: ${JSON.stringify(rM5.unknownClaims)}`);

    // M4_Inequality_Rational: auxiliary sign-chart equations x-1=0, x+3=0, x-2=0 + thin spaces \, \; in boxed intervals
    const m4Resp = 'Critical points: $x - 1 = 0 \\implies x = 1$, $x + 3 = 0 \\implies x = -3$, and excluded pole $x - 2 = 0 \\implies x = 2$. Testing intervals yields $$\\boxed{\\,[-3,\\,1]\\;\\cup\\;(2,\\;\\infty)\\,}$$';
    const rM4 = await verifyResponseClaims(m4Resp, 'Solve \\frac{(x-1)(x+3)}{x-2} \\geq 0');
    assert(rM4.claims.some(c => c.claim_type === 'inequality_solution'));
    assert(!rM4.claims.some(c => c.claim_type === 'equation_solution'), 'Auxiliary critical-point equation_solution must not hijack inequality');
    assert.strictEqual(rM4.invalidClaims.length, 0);
    assert.strictEqual((rM4.unknownClaims || []).length, 0, `M4 had UNKNOWN: ${JSON.stringify(rM4.unknownClaims)}`);

    // M7_CrossProduct: \langle...\rangle and i,j,k vector notation must parse & verify cleanly
    const pCross = 'Calculate (1,2,3) \\times (4,5,6).';
    const rAngle = await verifyResponseClaims('We compute $(1,2,3) \\times (4,5,6)$ and obtain $$\\boxed{\\langle -3, 6, -3 \\rangle}$$', pCross);
    assert(rAngle.claims.some(c => c.claim_type === 'cross_product'));
    assert.strictEqual(rAngle.invalidClaims.length, 0);
    const rIjk = await verifyResponseClaims('Expanding the determinant gives $$\\boxed{-3\\mathbf{i} + 6\\mathbf{j} - 3\\mathbf{k}}$$', pCross);
    assert(rIjk.claims.some(c => c.claim_type === 'cross_product'));
    assert.strictEqual(rIjk.invalidClaims.length, 0);
  });

  await runTest('T2.8 Live-staging reconciliation fixes: inline \\(...\\) antiderivative gloss on M5_ODE_IVP and unboxed bold eigenvalues on M6', async () => {
    // Exact M5_ODE_IVP pattern from live staging eb8674c: trailing gloss after \) must NOT leak into proposed_antiderivative
    const m5Live = [
      'Recall that',
      '* \\(\\displaystyle\\int \\frac{1}{y}\\,dy = \\ln|y| + C_1\\) (the natural log of the absolute value of \\(y\\)),',
      '* \\(\\displaystyle\\int 3\\,dx = 3x + C_2\\).',
      '\\[ \\boxed{\\,y(x)=2\\,e^{3x}\\,}. \\]'
    ].join('\n');
    const rM5Live = await verifyResponseClaims(m5Live, 'Solve dy/dx = 3y, given y(0) = 2.');
    assert(rM5Live.claims.some(c => c.claim_type === 'ode_solution'), 'Missing ode_solution');
    assert.strictEqual(rM5Live.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(rM5Live.invalidClaims)}`);
    assert.strictEqual((rM5Live.unknownClaims || []).length, 0, `Expected 0 UNKNOWN on M5, got: ${JSON.stringify(rM5Live.unknownClaims)}`);

    // Exact M6_Eigenvalues unboxed pattern from live staging eb8674c
    const pEig = 'Find the eigenvalues of \\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}.';
    const m6Live = 'Expanding gives $(2-\\lambda)^2 - 1 = (1-\\lambda)(3-\\lambda)$.\nThe eigenvalues of the matrix \\(\\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}\\) are **1** and **3**.';
    const rM6Live = await verifyResponseClaims(m6Live, pEig);
    assert(rM6Live.claims.some(c => c.claim_type === 'eigenvalues'), 'M6 unboxed bold eigenvalues MUST extract eigenvalues claim');
    assert.strictEqual(rM6Live.invalidClaims.length, 0);
    assert.strictEqual((rM6Live.unknownClaims || []).length, 0);

    // Negative control: valid intermediate algebra + wrong unboxed eigenvalues MUST be rejected!
    const m6Wrong = 'Expanding gives $(2-\\lambda)^2 - 1 = (1-\\lambda)(3-\\lambda)$.\nThe eigenvalues of the matrix \\(\\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}\\) are **4** and **1**.';
    const rM6Wrong = await verifyResponseClaims(m6Wrong, pEig);
    assert(rM6Wrong.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_EIGENVALUES'),
      `Wrong unboxed eigenvalues must be rejected, got ${JSON.stringify(rM6Wrong.verificationResults)}`);
  });

  await runTest('T2.9 Hotfix: LaTeX text-command eigenvalue extraction (\\text{and}, \\text{,}, \\mathrm{and}, mixed LaTeX) + negative controls', async () => {
    const pEig = 'Find the eigenvalues of \\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}.';
    const positiveCases = [
      ['prod_repro_text_and', 'Computing $\\det(A-\\lambda I) = (2-\\lambda)^2 - 1 = (1-\\lambda)(3-\\lambda) = 0$. Therefore $$\\boxed{1 \\text{ and } 3}$$'],
      ['text_comma', 'The eigenvalues are $$\\boxed{1\\text{, }3}$$'],
      ['lambda_text_and', 'The eigenvalues are $$\\boxed{\\lambda_1 = 1 \\text{ and } \\lambda_2 = 3}$$'],
      ['mathrm_and', 'The eigenvalues are $$\\boxed{1 \\mathrm{ and } 3}$$'],
      ['text_label_and', 'Result: $$\\boxed{\\text{eigenvalues: } 1 \\text{ and } 3}$$'],
      ['boxed_prose_of_A_are', 'Result: $$\\boxed{\\text{The eigenvalues of } A \\text{ are } 1 \\text{ and } 3}$$'],
      ['boxed_prose_are', 'Result: $$\\boxed{\\text{The eigenvalues are } 1 \\text{ and } 3}$$'],
      ['nested_text_textbf', 'Result: $$\\boxed{1 \\text{\\textbf{ and }} 3}$$'],
      ['set_braces', 'Result: $$\\boxed{\\{1, 3\\}}$$'],
      ['plain_numeric_list', 'The eigenvalues are 1, 3.'],
      ['markdown_bold', 'The eigenvalues of the matrix \\(\\begin{bmatrix}2&1\\\\1&2\\end{bmatrix}\\) are **1** and **3**.']
    ];

    for (const [label, resp] of positiveCases) {
      // Confirm extracted list contains BOTH eigenvalues BEFORE SymPy verification
      const extracted = extractClaims(resp, pEig).find(c => c.claim_type === 'eigenvalues');
      assert(extracted, `${label}: missing eigenvalues claim in extractClaims`);
      assert.deepStrictEqual(extracted.data.proposed_eigenvalues, ['1', '3'],
        `${label}: expected extracted ['1', '3'], got ${JSON.stringify(extracted.data.proposed_eigenvalues)}`);

      const res = await verifyResponseClaims(resp, pEig);
      const eigIdx = res.claims.findIndex(c => c.claim_type === 'eigenvalues');
      assert(eigIdx >= 0 && res.verificationResults[eigIdx]?.status === 'VERIFIED',
        `${label}: expected VERIFIED, got ${JSON.stringify(res.verificationResults[eigIdx])}`);
      assert.strictEqual(res.invalidClaims.length, 0, `${label}: unexpected invalid claims`);
      assert.strictEqual((res.unknownClaims || []).length, 0, `${label}: unexpected unknown claims`);
    }

    // Fractional eigenvalues preserved (inner braces of \frac must not be stripped)
    const pFrac = 'Find the eigenvalues of \\begin{bmatrix}0&1/2\\\\1/2&0\\end{bmatrix}.';
    const rFrac = await verifyResponseClaims('The eigenvalues are $$\\boxed{\\frac{1}{2} \\text{ and } -\\frac{1}{2}}$$', pFrac);
    const fIdx = rFrac.claims.findIndex(c => c.claim_type === 'eigenvalues');
    assert(fIdx >= 0 && rFrac.verificationResults[fIdx]?.status === 'VERIFIED',
      `Fractional eigenvalues with \\text{and} must verify, got ${JSON.stringify(rFrac.verificationResults[fIdx])}`);

    // Negative controls: incomplete, incorrect, and extra eigenvalues MUST still be rejected by SymPy
    const negativeCases = [
      ['incomplete_single', 'The eigenvalues are $$\\boxed{3}$$', ['3']],
      ['incorrect_text_and', 'The eigenvalues are $$\\boxed{1 \\text{ and } 4}$$', ['1', '4']],
      ['extra_eigenvalue', 'The eigenvalues are $$\\boxed{1, 3 \\text{ and } 5}$$', ['1', '3', '5']]
    ];
    for (const [label, resp, expectedExtracted] of negativeCases) {
      const extracted = extractClaims(resp, pEig).find(c => c.claim_type === 'eigenvalues');
      assert(extracted, `${label}: missing eigenvalues claim`);
      assert.deepStrictEqual(extracted.data.proposed_eigenvalues, expectedExtracted,
        `${label}: expected extracted ${JSON.stringify(expectedExtracted)}, got ${JSON.stringify(extracted.data.proposed_eigenvalues)}`);

      const res = await verifyResponseClaims(resp, pEig);
      assert(res.invalidClaims.some(ic => ic.claim?.claim_type === 'eigenvalues' && ic.verification?.status === 'INCORRECT_EIGENVALUES'),
        `${label}: MUST be rejected with INCORRECT_EIGENVALUES, got ${JSON.stringify(res.verificationResults)}`);
    }
  });

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
