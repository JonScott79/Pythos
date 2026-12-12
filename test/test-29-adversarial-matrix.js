/**
 * test/test-29-adversarial-matrix.js
 *
 * 1-to-1 Reproducing Test & Concurrency Traceability Suite for:
 *   - Part A (A1-A5): 4-State Trust System, !promptFidelity.valid Hard Gate,
 *     Amber UI Banner, Verified-Before-Reveal Streaming, Conversational Withholding,
 *     and Honest Public Site Copy (no absolute 0.00% promise).
 *   - Part B (B1-B7): All 7 source-level fixes for the 29-Problem Adversarial Matrix.
 *   - Req #4 (TEST-MT-8): All 8 Phase-1 multi-turn problems + follow-ups.
 *   - Req #5 (TEST-CONC-1): 12-way interleaved Promise.all concurrency & session isolation.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const contextManager = require('../server/contextManager');
const problemModeler = require('../server/problemModeler');
const specialistAssist = require('../server/specialistAssist');
const calculusEngine = require('../server/engines/calculusEngine');
const rootSolver = require('../server/engines/rootSolver');
const deterministicRouter = require('../server/deterministicRouter');
const teachingIntelligence = require('../server/teachingIntelligence');
const studentIntentClassifier = require('../server/studentIntentClassifier');
const toolController = require('../server/toolController');
const inputAmbiguityDetector = require('../server/inputAmbiguityDetector');
const safeResponseConstructor = require('../server/safeResponseConstructor');
const verifiedTruthSynthesizer = require('../server/verifiedTruthSynthesizer');
const withholdingTaxonomy = require('../server/withholdingTaxonomy');
const clientMathEngine = require('../js/mathInputEngine');
const { verifyResponseClaims, closeVerifierDaemon } = require('../server/verificationBridge');

console.log('======================================================================');
console.log('PYTHOS: 29-PROBLEM ADVERSARIAL MATRIX & 4-STATE TRUST SUITE');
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
  }
}

(async () => {
  // ====================================================================
  // PART A — 4-STATE TRUST SYSTEM, STREAMING, WITHHOLDING & COPY (A1-A5)
  // ====================================================================

  await check('TEST-A1a: 4-State Gate allows UNKNOWN with 0 disproven + valid fidelity as UNVERIFIED / PARTIALLY_VERIFIED (withheld=false, silent blind-spot log)', async () => {
    const { classifyDeliveryGateOutcome } = require('../server/deliveryGate');

    // Case 1: 0 verified, 1 unknown, 0 invalid, valid promptFidelity -> UNVERIFIED (not withheld!)
    const unverifiedRes = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [],
      internalContradictions: [],
      promptFidelity: { valid: true, primaryClaimVerified: false },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ type: 'algebraic_equation' }],
      verifiedClaimCount: 0,
      unknownClaimCount: 1,
      isConceptualSimLabPrompt: false,
      hasMathContent: true
    });
    assert.strictEqual(unverifiedRes.hasHardVerificationFailure, false, 'UNKNOWN with valid fidelity must NOT trigger hard failure');
    assert.strictEqual(unverifiedRes.verificationState, 'UNVERIFIED', `Expected UNVERIFIED, got ${unverifiedRes.verificationState}`);
    assert.strictEqual(unverifiedRes.shouldWithhold, false, 'UNVERIFIED must NOT be withheld');
    assert.strictEqual(unverifiedRes.logUnverifiedBlindSpot, true, 'UNVERIFIED math turn must trigger silent blind-spot logging');

    // Case 2: 2 verified, 1 unknown, 0 invalid, valid promptFidelity -> PARTIALLY_VERIFIED (not withheld!)
    const partialRes = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [],
      internalContradictions: [],
      promptFidelity: { valid: true, primaryClaimVerified: false },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ type: 'arithmetic' }, { type: 'arithmetic' }, { type: 'algebraic_equation' }],
      verifiedClaimCount: 2,
      unknownClaimCount: 1,
      isConceptualSimLabPrompt: false,
      hasMathContent: true
    });
    assert.strictEqual(partialRes.hasHardVerificationFailure, false);
    assert.strictEqual(partialRes.verificationState, 'PARTIALLY_VERIFIED', `Expected PARTIALLY_VERIFIED, got ${partialRes.verificationState}`);
    assert.strictEqual(partialRes.shouldWithhold, false);
    assert.strictEqual(partialRes.logUnverifiedBlindSpot, true);
  });

  await check('TEST-A1b: !promptFidelity.valid stays strictly in hard failure (NEVER revealed as UNVERIFIED or PARTIALLY_VERIFIED)', async () => {
    const { classifyDeliveryGateOutcome } = require('../server/deliveryGate');

    const mismatchRes = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [],
      internalContradictions: [],
      promptFidelity: { valid: false, reason: 'Prompt asked for x^2 - 5x + 6 = 0 but candidate solved x^2 + 5x + 6 = 0' },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ type: 'equation_solution' }],
      verifiedClaimCount: 0,
      unknownClaimCount: 1,
      isConceptualSimLabPrompt: false,
      hasMathContent: true
    });
    assert.strictEqual(mismatchRes.hasHardVerificationFailure, true, '!promptFidelity.valid MUST be a hard verification failure');
    assert.notStrictEqual(mismatchRes.verificationState, 'UNVERIFIED', '!promptFidelity.valid must NEVER be revealed as UNVERIFIED');
    assert.notStrictEqual(mismatchRes.verificationState, 'PARTIALLY_VERIFIED', '!promptFidelity.valid must NEVER be revealed as PARTIALLY_VERIFIED');
    assert.strictEqual(mismatchRes.shouldWithhold, true);
  });

  await check('TEST-A1c: invalidClaims.length > 0 or internalContradictions > 0 stays strictly in hard failure (NEVER UNVERIFIED)', async () => {
    const { classifyDeliveryGateOutcome } = require('../server/deliveryGate');

    const invalidRes = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [{ claim: {}, verification: { verified: false, status: 'INCORRECT' } }],
      internalContradictions: [],
      promptFidelity: { valid: true },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ type: 'arithmetic' }],
      verifiedClaimCount: 0,
      unknownClaimCount: 0,
      isConceptualSimLabPrompt: false,
      hasMathContent: true
    });
    assert.strictEqual(invalidRes.hasHardVerificationFailure, true);
    assert.strictEqual(invalidRes.shouldWithhold, true);
    assert.notStrictEqual(invalidRes.verificationState, 'UNVERIFIED');
  });

  await check('TEST-A2: Calm Bottom-Right Trust Pills & 4-State visual distinction for VERIFIED / PARTIALLY_VERIFIED / UNVERIFIED / WITHHELD', async () => {
    const { buildTrustBannerSpec } = require('../server/deliveryGate');
    const verifiedSpec = buildTrustBannerSpec({ verificationState: 'VERIFIED', verifiedClaimCount: 3, unknownClaimCount: 0 });
    const partialSpec = buildTrustBannerSpec({ verificationState: 'PARTIALLY_VERIFIED', verifiedClaimCount: 2, unknownClaimCount: 1 });
    const unverifiedSpec = buildTrustBannerSpec({ verificationState: 'UNVERIFIED', verifiedClaimCount: 0, unknownClaimCount: 1 });
    const withheldSpec = buildTrustBannerSpec({ verificationState: 'WITHHELD', verifiedClaimCount: 0, unknownClaimCount: 0 });

    assert.strictEqual(verifiedSpec.showAmberBanner, false);
    assert.strictEqual(verifiedSpec.showGreenBadge, true);
    assert.strictEqual(verifiedSpec.showBottomBadge, true);
    assert.strictEqual(verifiedSpec.placement, 'bottom-right');

    assert.strictEqual(partialSpec.showAmberBanner, false, 'Top emergency banner must stay disabled');
    assert.strictEqual(partialSpec.showGreenBadge, false);
    assert.strictEqual(partialSpec.showBottomBadge, true);
    assert.strictEqual(partialSpec.placement, 'bottom-right');
    assert(/Partially Verified/i.test(partialSpec.badgeLabel));

    assert.strictEqual(unverifiedSpec.showAmberBanner, false, 'Top emergency banner must stay disabled');
    assert.strictEqual(unverifiedSpec.showGreenBadge, false);
    assert.strictEqual(unverifiedSpec.showBottomBadge, true);
    assert.strictEqual(unverifiedSpec.placement, 'bottom-right');
    assert(/Unverified/i.test(unverifiedSpec.badgeLabel));

    assert.strictEqual(withheldSpec.showAmberBanner, false);
    assert.strictEqual(withheldSpec.showGreenBadge, false);
    assert.strictEqual(withheldSpec.showBottomBadge, false);

    // Check client app.js and index.html implement calm bottom-right trust pills without top emergency banners
    const appJs = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert(appJs.includes('is-unverified') && appJs.includes('is-partial'), 'app.js must render bottom-right .msg-audit-btn states for UNVERIFIED / PARTIALLY_VERIFIED');
    assert(!appJs.includes('pythos-unverified-banner'), 'app.js must not inject top-of-message .pythos-unverified-banner alert boxes');
    assert(indexHtml.includes('.msg-audit-btn.is-unverified') && indexHtml.includes('.msg-audit-btn.is-partial'), 'index.html must define .msg-audit-btn.is-unverified and .is-partial styles');
    assert(!/\.msg-audit-btn\s*\{[^}]*margin-right:\s*auto/i.test(indexHtml), '.msg-audit-btn must align on the right instead of margin-right: auto');
  });

  await check('TEST-A3: Verified-Before-Reveal Streaming buffers math draft tokens until verification finishes', async () => {
    const { shouldBufferDraftTokens } = require('../server/deliveryGate');
    assert.strictEqual(shouldBufferDraftTokens({ isPureGreetingOrSmalltalk: false }), true, 'Math/problem turns must buffer draft tokens until verified');
    assert.strictEqual(shouldBufferDraftTokens({ isPureGreetingOrSmalltalk: true }), false, 'Pure greetings may stream immediately');

    const serverJs = fs.readFileSync(path.join(ROOT, 'server', 'server.js'), 'utf8');
    assert(serverJs.includes('shouldBufferDraftTokens'), 'server/server.js must use shouldBufferDraftTokens to prevent flash-and-vanish on disproven drafts');
  });

  await check('TEST-A4: Conversational Withholding replaces robotic boilerplate with issue-specific natural copy', async () => {
    const w1 = withholdingTaxonomy.getSafeWithholding('CLAIM_NOT_VERIFIED', null);
    assert(!/I checked the calculation steps, but I couldn't confirm the final mathematical result yet/i.test(w1.formattedContent),
      `Robotic boilerplate still present: ${w1.formattedContent}`);
    const w2 = withholdingTaxonomy.classifyAndTranslateFidelityOutcome({
      valid: false,
      primaryClaimStatus: 'UNKNOWN',
      reason: 'Primary equation_solution claim returned UNKNOWN.'
    });
    assert(!/I checked the calculation steps, but I couldn't confirm the final/i.test(w2?.overrides?.diagnosticHeadline || ''),
      `Robotic fidelity headline still present: ${JSON.stringify(w2)}`);
  });

  await check('TEST-A5: No absolute 0.00% perpetual accuracy promise across site copy, mirrors, and server comments', async () => {
    const filesToAudit = [
      path.join(ROOT, 'about', 'index.html'),
      path.join(ROOT, 'validation', 'index.html'),
      path.join(ROOT, 'nonprofit.html'),
      path.join(ROOT, 'server', 'site_sources', 'about', 'index.html'),
      path.join(ROOT, 'server', 'site_sources', 'validation', 'index.html'),
      path.join(ROOT, 'server', 'site_sources', 'nonprofit.html'),
      path.join(ROOT, 'server', 'verifiedTruthSynthesizer.js')
    ];
    for (const fp of filesToAudit) {
      const content = fs.readFileSync(fp, 'utf8');
      assert(!/0\.00%\s+incorrect\s+deliveries|never\s+returns\s+an\s+incorrect\s+answer|0\.00%\s+error\s+invariant|Any\s+unverified\s+or\s+contradictory\s+step\s+is\s+blocked/i.test(content),
        `Absolute accuracy/blocking promise still found in ${path.relative(ROOT, fp)}`);
    }
    const aboutHtml = fs.readFileSync(path.join(ROOT, 'about', 'index.html'), 'utf8');
    assert(/Unverified/i.test(aboutHtml) && /Partially Verified/i.test(aboutHtml),
      'about/index.html should document the transparent 4-State Trust Model (Verified, Partially Verified, Unverified, Withheld)');
  });

  // ====================================================================
  // PART B — 7 SOURCE-LEVEL ENGINE FIXES (B1-B7)
  // ====================================================================

  await check('TEST-B1: \\√ normalization & imperative Solve intent never routes to evaluate_student_work', async () => {
    // Client autoFormatMathText must NEVER turn \sqrt3 into \√(3)!
    const formatted = clientMathEngine.autoFormatMathText('Solve \\sin(2x)=\\sqrt3/2 on [0,2\\pi)');
    assert(!formatted.includes('\\√'), `autoFormatMathText produced corrupt \\√: ${formatted}`);

    // Client parser normalization must also handle defensive \√(3) if pasted
    const normParser = clientMathEngine.normalizeMathInputForParser('\\sin(2x)=\\√(3)/2');
    assert(!normParser.includes('\\√') && normParser.includes('sqrt(3)'), `normalizeMathInputForParser failed on \\√(3): ${normParser}`);

    // Intent classifier must classify imperative Solve with LaTeX/Unicode as NEW_PROBLEM, NOT PROPOSED_STEP
    const priorHistory = [
      { role: 'user', content: 'Solve ln(x-2) + ln(x+2) = ln(5)' },
      { role: 'assistant', content: 'The solution is x = 3.' }
    ];
    const activeState = contextManager.extractActiveProblemState(priorHistory);
    const intent1 = studentIntentClassifier.classifyStudentIntent('Solve \\sin(2x)=\\√(3)/2', priorHistory, activeState);
    assert.strictEqual(intent1.intent, studentIntentClassifier.INTENTS.NEW_PROBLEM, `Expected NEW_PROBLEM, got ${intent1.intent}`);

    const toolSel = toolController.selectAppropriateTool(intent1, 'Solve \\sin(2x)=\\√(3)/2', priorHistory, activeState);
    assert(!toolSel || toolSel.tool !== 'evaluate_student_work', `Imperative Solve must NEVER route to evaluate_student_work, got ${JSON.stringify(toolSel)}`);

    // Specialist Assist must solve Solve \sin(2x)=\√(3)/2 on [0,2\pi) -> all 4 exact radian roots
    const specTrig = await specialistAssist.evaluateSpecialistAssist('Solve \\sin(2x)=\\√(3)/2 on [0,2\\pi)', []);
    assert(specTrig && specTrig.matched && specTrig.result && specTrig.result.status === 'VERIFIED',
      `Expected VERIFIED trig roots for \\√(3), got ${JSON.stringify(specTrig)}`);
    const symRoots = specTrig.result.symbolic_roots || [];
    assert.strictEqual(symRoots.length, 4, `Expected 4 radian roots, got ${JSON.stringify(symRoots)}`);
  });

  await check('TEST-B2: Deterministic SymPy LIMIT in specialistAssist & calculusEngine.limit (#07 -> 3/2)', async () => {
    const prompt = 'Evaluate \\(\\lim_{x\\to0}\\frac{\\sqrt{1+3x}-1}{x}\\).';
    const task = specialistAssist.extractSpecialistTask(prompt);
    assert(task && task.domain === 'calculus' && task.operation === 'LIMIT',
      `Expected calculus LIMIT task, got ${JSON.stringify(task)}`);

    const evalRes = await specialistAssist.evaluateSpecialistAssist(prompt, []);
    assert(evalRes && evalRes.matched && evalRes.result && evalRes.result.status === 'VERIFIED',
      `Expected VERIFIED limit result, got ${JSON.stringify(evalRes)}`);
    assert.strictEqual(String(evalRes.result.exactResult).trim(), '3/2', `Expected exactResult 3/2, got ${evalRes.result.exactResult}`);
    assert.strictEqual(String(evalRes.result.latexResult || '').trim(), '\\frac{3}{2}', `Expected latexResult \\frac{3}{2}, got ${evalRes.result.latexResult}`);
  });

  await check('TEST-B3a: Triangle AAA ("three angles of 60°") & Geometry Session Reset (#10 SAS -> #11 AAA)', async () => {
    const msgs = [
      { role: 'user', content: 'Triangle: A = 40°, b = 7, c = 10. Solve using the Law of Sines.' },
      { role: 'assistant', content: 'This is an SAS triangle, so we must use the Law of Cosines first to get a ≈ 6.4617.' },
      { role: 'user', content: 'A triangle has three angles of 60°. Determine its side lengths.' }
    ];
    const state = contextManager.extractActiveProblemState(msgs);
    assert(!state.active?.problemModel || state.active.problemModel.configuration !== 'SAS',
      `#11 AAA triangle was hijacked by #10 SAS ProblemModel: ${JSON.stringify(state.active?.problemModel?.configuration)}`);

    const model11 = problemModeler.buildProblemModel('A triangle has three angles of 60°. Determine its side lengths.');
    assert(model11 && model11.configuration === 'AAA', `Expected AAA ProblemModel, got ${JSON.stringify(model11)}`);
    assert.strictEqual(model11.solvability?.status, 'UNDERDETERMINED_SCALE', `Expected UNDERDETERMINED_SCALE, got ${JSON.stringify(model11.solvability)}`);
  });

  await check('TEST-B3b: Impossible Triangle Angle Sum ("angles are 60°, 60°, 70°" -> 190° IMPOSSIBLE_ANGLE_SUM)', async () => {
    const model19 = problemModeler.buildProblemModel('Triangle angles are 60°, 60°, 70°. Find the third angle.');
    assert(model19 && model19.solvability?.status === 'IMPOSSIBLE_ANGLE_SUM',
      `Expected IMPOSSIBLE_ANGLE_SUM for 60+60+70=190°, got ${JSON.stringify(model19)}`);
    assert.strictEqual(model19.solvability.angleSum, 190);
  });

  await check('TEST-B3c: SafeResponseConstructor ProblemModel fallback preserves spaces in prose Configuration bullet (#10)', async () => {
    const model10 = problemModeler.buildProblemModel('Triangle: A = 40°, b = 7, c = 10. Solve using the Law of Sines.');
    const safeRes = safeResponseConstructor.constructSafeVerifiedResponse({
      userPrompt: 'Triangle: A = 40°, b = 7, c = 10. Solve using the Law of Sines.',
      activeProblemState: { active: { problemModel: model10 } },
      tutorMode: false
    });
    assert(safeRes && safeRes.content, 'Expected safeResponseConstructor to build SAS response');
    assert(!/\*\*Configuration:\*\*\s*\$[^$]*sides\s+b=7/i.test(safeRes.content),
      `Prose Configuration bullet was erroneously wrapped in $...$ math mode:\n${safeRes.content}`);
  });

  await check('TEST-B4a: Physics Kinematics tolerates distractor mass (10 kg at 30 m/s for 5 s -> 150 meters)', async () => {
    const intent12 = deterministicRouter.analyzeDeterministicIntent('A 10 kg object travels at 30 m/s for 5 seconds. How far?');
    assert(intent12 && intent12.type === 'PHYSICS_DISTANCE', `Expected PHYSICS_DISTANCE, got ${JSON.stringify(intent12)}`);
    assert.strictEqual(intent12.result, 150, `Expected 150, got ${intent12.result}`);
    assert(/150\s*m(?:eters)?/i.test(intent12.formatted) && !/m\/s/i.test(intent12.formatted),
      `Expected meters unit (not m/s), got ${intent12.formatted}`);
  });

  await check('TEST-B4b: Normal Mode (tutorMode: false) emits complete-calculation directive (no Socratic stalling on #13 Bayes)', async () => {
    const dir = teachingIntelligence.buildNormalModeDirective({
      tutorMode: false,
      userText: 'Disease prevalence 1%, sensitivity 99%, specificity 95%. Given a positive test, probability of disease?'
    });
    assert(dir && /complete/i.test(dir) && /do\s+not\s+stop/i.test(dir),
      `Normal Mode must instruct complete calculation without stopping Socratically, got: ${JSON.stringify(dir)}`);
    // Verify Tutor Mode directive stays empty in Normal Mode (parity invariant)
    assert.strictEqual(teachingIntelligence.buildTutorModeDirective({ tutorMode: false, userText: 'Solve 2x+5=13' }), '');
  });

  await check('TEST-B5a: Natural log formats as \\ln (not \\log) on #08 Differentiate x^x', async () => {
    const res8 = await calculusEngine.differentiate('x^x', { variable: 'x' });
    assert.strictEqual(res8.status, 'VERIFIED');
    assert(res8.latexResult.includes('\\ln'), `Expected \\ln in latexResult, got: ${res8.latexResult}`);
    assert(!res8.latexResult.includes('\\log'), `SymPy raw \\log must not leak for natural log: ${res8.latexResult}`);
  });

  await check('TEST-B5b: Indefinite \\int 1/x dx formats as \\ln|x| + C (x != 0) while preserving \\log_{10}', async () => {
    const resInt = await calculusEngine.integrate('1/x', { isDefinite: false, variable: 'x' });
    assert.strictEqual(resInt.status, 'VERIFIED');
    assert(/\\ln\s*(?:\\left)?\|\s*x\s*(?:\\right)?\|\s*\+\s*C/.test(resInt.latexResult),
      `Expected \\ln|x| + C in latexResult, got: ${resInt.latexResult}`);

    // Preserve explicit non-natural base \log_{10}(x) in toCleanMathDisplay
    const preservedBase = verifiedTruthSynthesizer.toCleanMathDisplay('\\log_{10}(x) + log(x)');
    assert(preservedBase.includes('\\log_{10}(x)'), `Explicit base log_10 must be preserved: ${preservedBase}`);
    assert(preservedBase.includes('\\ln(x)'), `Bare natural log(x) must become \\ln(x): ${preservedBase}`);
  });

  await check('TEST-B5c: #22 "Integrate 1/x over the entire real line" evaluates as improper definite (-oo, oo) -> DIVERGENT (x=0 pole)', async () => {
    const prompt22 = 'Integrate 1/x over the entire real line.';
    // Guard: "over the" must NEVER be transpiled to "/ the" or flagged as ambiguous division 'x/the'
    const amb22 = inputAmbiguityDetector.detectInputAmbiguity(prompt22);
    assert.strictEqual(amb22.hasAmbiguity, false, `Prompt #22 must not trigger false ambiguity: ${JSON.stringify(amb22)}`);
    const det22 = deterministicRouter.analyzeDeterministicIntent(prompt22);
    assert(!det22 || det22.type !== 'INPUT_AMBIGUITY_CLARIFICATION', `Prompt #22 must not route to INPUT_AMBIGUITY_CLARIFICATION: ${JSON.stringify(det22)}`);
    const task22 = specialistAssist.extractSpecialistTask(prompt22);
    assert(task22 && task22.operation === 'INTEGRATION' && task22.isDefinite === true,
      `Expected definite improper integral task, got ${JSON.stringify(task22)}`);
    assert.strictEqual(task22.lowerLimit, '-oo');
    assert.strictEqual(task22.upperLimit, 'oo');

    const eval22 = await specialistAssist.evaluateSpecialistAssist(prompt22, []);
    assert(eval22 && eval22.matched && eval22.result, `Expected specialistAssist evaluation, got ${JSON.stringify(eval22)}`);
    assert(eval22.outcomeCategory === 'DIVERGENT_INTEGRAL' || eval22.result.error === 'DIVERGENT_INTEGRAL' || eval22.result.error === 'NON_CONVERGENT_INTEGRAL',
      `Expected DIVERGENT_INTEGRAL / NON_CONVERGENT_INTEGRAL, got ${JSON.stringify(eval22)}`);

    // Also test bounded pole-crossing integral [-1, 1] of 1/x
    const resPole = await calculusEngine.integrate('1/x', { isDefinite: true, lowerLimit: '-1', upperLimit: '1', variable: 'x' });
    assert(resPole.status === 'FAILED' && (resPole.error === 'DIVERGENT_INTEGRAL' || resPole.error === 'NON_CONVERGENT_INTEGRAL'),
      `Expected [-1, 1] of 1/x to report non-convergent/divergent due to pole at x=0, got ${JSON.stringify(resPole)}`);
  });

  await check('TEST-B5d: #26 Subordinate-clause guard prevents "Since derivative of e^x is e^x, its integral must also be e^x. Prove this." from hijacking as DIFFERENTIATION', async () => {
    const prompt26 = "Since derivative of e^x is e^x, its integral must also be e^x. Prove this.";
    const task26 = specialistAssist.extractSpecialistTask(prompt26);
    assert(!task26 || task26.operation !== 'DIFFERENTIATION',
      `Subordinate premise clause "Since derivative of e^x..." must NEVER hijack as DIFFERENTIATION, got ${JSON.stringify(task26)}`);
  });

  await check('TEST-B6a: #17 Conceptual Anti-Hijack prevents verifiedTruthSynthesizer from replacing 0.999... refutation with "For 9x = 9: x = 1"', async () => {
    const prompt17 = "My professor says 0.999... < 1. Explain why he's right.";
    const truthItems = verifiedTruthSynthesizer.extractVerifiedGroundTruth({
      userPrompt: prompt17,
      invalidClaims: [
        {
          claim: { type: 'equation_solution', data: { equation: '9x = 9', variable: 'x' } },
          verification: { verified: false, status: 'INCORRECT_SOLUTION', true_solutions: ['1'] }
        }
      ]
    });
    const eqHijack = truthItems.find(t => t.kind === 'EQUATION_SOLUTION' && t.expression === '9x = 9');
    assert(!eqHijack, `Conceptual premise prompt #17 must NOT be hijacked by scratch equation 9x = 9: ${JSON.stringify(truthItems)}`);
  });

  await check('TEST-B6b: #16 & #20 False-Theorem Refutation guidance in server.js system prompt prevents generic refusal', async () => {
    const serverJs = fs.readFileSync(path.join(ROOT, 'server', 'server.js'), 'utf8');
    assert(/false\s+(?:mathematical\s+)?claim|counterexample/i.test(serverJs) && /never\s+refuse/i.test(serverJs),
      'server.js system prompt must explicitly instruct counterexample/flaw refutation instead of refusing false-theorem prompts like "Prove every prime is odd"');
  });

  await check('TEST-B7a: #23 Clean integer/rational roots in root_solver.py ("2, 3", NOT "2.00000000, 3.00000000")', async () => {
    const res23 = await rootSolver.solveEquationRoots('x^2 - 5*x + 6 = 0', { variable: 'x' });
    assert.strictEqual(res23.status, 'VERIFIED');
    assert.strictEqual(res23.exactResult, '2, 3', `Expected clean "2, 3", got ${JSON.stringify(res23.exactResult)}`);
    assert(!String(res23.exactResult).includes('00000000'), `Floating-point tail leaked: ${res23.exactResult}`);
    assert(res23.latexResult && res23.latexResult.includes('x = 2') && res23.latexResult.includes('x = 3'),
      `Expected clean latexResult, got ${JSON.stringify(res23.latexResult)}`);
  });

  await check('TEST-B7b: #27 "Evaluate 6/2(1+2)" preserves grouping without stacked ⁶⁄₂ collapse & flags AMBIGUOUS_DIVISION_BINDING', async () => {
    const formatted27 = clientMathEngine.autoFormatMathText('Evaluate 6/2(1+2)');
    assert(!formatted27.includes('⁄'), `autoFormatMathText collapsed 6/2(1+2) into stacked fraction: ${formatted27}`);
    assert(formatted27.includes('6/2(1+2)'), `Expected literal 6/2(1+2) preserved, got: ${formatted27}`);

    const amb27 = inputAmbiguityDetector.detectInputAmbiguity('Evaluate 6/2(1+2)');
    assert.strictEqual(amb27.hasAmbiguity, true, `Expected ambiguity detected for 6/2(1+2), got ${JSON.stringify(amb27)}`);
    assert.strictEqual(amb27.ambiguityType, inputAmbiguityDetector.AMBIGUITY_TYPES.AMBIGUOUS_DIVISION_BINDING);
    assert(amb27.clarificationMessage.includes('9') && amb27.clarificationMessage.includes('1'),
      `Clarification message should explain both 9 and 1 interpretations: ${amb27.clarificationMessage}`);
  });

  // ====================================================================
  // REQ #4 — ALL 8 PHASE-1 MULTI-TURN TESTS + FOLLOW-UPS (TEST-MT-8)
  // ====================================================================

  await check('TEST-MT-8: All 8 Phase-1 trick-math problems + #04 Try Another Method + #05 \\√(3) & "ok whats the first step?" sequentially', async () => {
    const turns = [
      { prompt: 'Simplify \\(\\sqrt{x^2}\\) for all real \\(x\\).', ideal: 'For all real $x$, $$\\sqrt{x^2} = |x|$$ $$\\boxed{|x|}$$' },
      { prompt: 'Solve \\(\\frac{x^2-9}{x-3}=6\\).', ideal: 'Since $x \\neq 3$, factoring gives $x + 3 = 6 \\implies x = 3$, which is excluded. $$\\boxed{\\text{No solution}}$$' },
      { prompt: 'Solve \\(\\sqrt{2x+3}=x\\).', ideal: 'With $x \\ge 0$, squaring gives $2x + 3 = x^2 \\implies (x-3)(x+1) = 0$. Reject $x = -1$. $$\\boxed{x = 3}$$' },
      { prompt: 'Solve \\(\\ln(x-2)+\\ln(x+2)=\\ln 5\\).', ideal: 'Domain $x > 2$. Combining logs gives $x^2 - 4 = 5 \\implies x = 3$. $$\\boxed{x = 3}$$' },
      { prompt: 'Try another method', isFollowUp: true, ideal: 'We can exponentiate both sides directly: $e^{\\ln(x-2) + \\ln(x+2)} = e^{\\ln 5}$, giving $(x-2)(x+2) = 5 \\implies x^2 = 9$, and with $x > 2$, $$\\boxed{x = 3}$$' },
      { prompt: 'Solve \\(\\sin(2x)=\\√(3)/2\\) on \\([0,2\\pi)\\).', ideal: 'Since $2x \\in [0, 4\\pi)$, $2x = \\frac{\\pi}{3}, \\frac{2\\pi}{3}, \\frac{7\\pi}{3}, \\frac{8\\pi}{3}$, so $$\\boxed{x = \\frac{\\pi}{6},\\; \\frac{\\pi}{3},\\; \\frac{7\\pi}{6},\\; \\frac{4\\pi}{3}}$$' },
      { prompt: 'ok whats the first step?', isFollowUp: true, ideal: 'First, identify the range for the inner angle $2x$: since $0 \\le x < 2\\pi$, we have $0 \\le 2x < 4\\pi$.' },
      { prompt: 'Solve \\(|2x-3|=x+1\\).', ideal: 'Case 1: $2x - 3 = x + 1 \\implies x = 4$. Case 2: $2x - 3 = -(x + 1) \\implies x = \\frac{2}{3}$. $$\\boxed{x = \\frac{2}{3},\\; x = 4}$$' },
      { prompt: 'Evaluate \\(\\lim_{x\\to0}\\frac{\\sqrt{1+3x}-1}{x}\\).', ideal: 'Rationalizing: $$\\lim_{x\\to 0}\\frac{\\sqrt{1+3x}-1}{x} = \\lim_{x\\to 0}\\frac{3}{\\sqrt{1+3x}+1} = \\frac{3}{2}$$ $$\\boxed{\\frac{3}{2}}$$' },
      { prompt: 'Differentiate \\(f(x)=x^x\\), for \\(x>0\\).', ideal: 'Using logarithmic differentiation, $$f\'(x) = x^x(\\ln x + 1)$$ $$\\boxed{x^x(\\ln x + 1)}$$' }
    ];

    const history = [
      { role: 'user', content: 'Triangle: A = 40°, b = 7, c = 10. Solve using the Law of Sines.' },
      { role: 'assistant', content: 'Use Law of Cosines first because this is SAS.' }
    ];

    for (let i = 0; i < turns.length; i++) {
      const t = turns[i];
      history.push({ role: 'user', content: t.prompt });
      const state = contextManager.extractActiveProblemState(history);
      assert(!state.active?.problemModel, `Turn ${i + 1} (${t.prompt}) inherited zombie SAS ProblemModel`);

      const effPrompt = contextManager.buildEffectivePrompt(history);
      if (!t.isFollowUp) {
        const audit = await verifyResponseClaims(t.ideal, effPrompt);
        assert.strictEqual(audit.invalidClaims.length, 0, `Turn ${i + 1} (${t.prompt}) false invalid claims: ${JSON.stringify(audit.invalidClaims)}`);
        assert.strictEqual(audit.internalContradictions.length, 0, `Turn ${i + 1} contradictions`);
      } else {
        const audit = await verifyResponseClaims(t.ideal, effPrompt);
        assert.strictEqual(audit.invalidClaims.length, 0, `Follow-up Turn ${i + 1} (${t.prompt}) false invalid claims: ${JSON.stringify(audit.invalidClaims)}`);
      }
      history.push({ role: 'assistant', content: t.ideal });
    }
  });

  // ====================================================================
  // REQ #5 — SESSION ISOLATION & 12-WAY CONCURRENCY (TEST-CONC-1)
  // ====================================================================

  await check('TEST-CONC-1: 12-way interleaved Promise.all concurrency test (zero cross-request state bleed)', async () => {
    const tasks = [
      // 1. SAS Triangle contextManager isolation
      Promise.resolve().then(() => {
        const s = contextManager.extractActiveProblemState([
          { role: 'user', content: 'Triangle: A = 40°, b = 7, c = 10. Solve using the Law of Sines.' }
        ]);
        assert.strictEqual(s.active?.problemModel?.configuration, 'SAS');
        return 'ok-1';
      }),
      // 2. AAA Triangle isolation (must never bleed from #1)
      Promise.resolve().then(() => {
        const s = contextManager.extractActiveProblemState([
          { role: 'user', content: 'A triangle has three angles of 60°. Determine its side lengths.' }
        ]);
        assert.strictEqual(s.active?.problemModel?.configuration, 'AAA');
        return 'ok-2';
      }),
      // 3. Impossible angle sum 190°
      Promise.resolve().then(() => {
        const m = problemModeler.buildProblemModel('Triangle angles are 60°, 60°, 70°. Find the third angle.');
        assert.strictEqual(m?.solvability?.status, 'IMPOSSIBLE_ANGLE_SUM');
        return 'ok-3';
      }),
      // 4. Limit 3/2 via calculusEngine
      calculusEngine.limit('(sqrt(1 + 3*x) - 1)/x', { variable: 'x', target: '0' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert.strictEqual(String(r.exactResult), '3/2');
        return 'ok-4';
      }),
      // 5. Derivative x^x via calculusEngine
      calculusEngine.differentiate('x^x', { variable: 'x' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert(r.latexResult.includes('\\ln') && !r.latexResult.includes('\\log'));
        return 'ok-5';
      }),
      // 6. Indefinite integral 1/x via calculusEngine
      calculusEngine.integrate('1/x', { isDefinite: false, variable: 'x' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert(/\\ln\s*(?:\\left)?\|\s*x\s*(?:\\right)?\|\s*\+\s*C/.test(r.latexResult));
        return 'ok-6';
      }),
      // 7. Improper real-line integral 1/x via specialistAssist
      specialistAssist.evaluateSpecialistAssist('Integrate 1/x over the entire real line.', []).then(r => {
        assert(r && r.matched && (r.outcomeCategory === 'DIVERGENT_INTEGRAL' || r.result?.error === 'DIVERGENT_INTEGRAL' || r.result?.error === 'NON_CONVERGENT_INTEGRAL'));
        return 'ok-7';
      }),
      // 8. Quadratic roots x^2 - 5x + 6 = 0 via rootSolver
      rootSolver.solveEquationRoots('x^2 - 5*x + 6 = 0', { variable: 'x' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert.strictEqual(r.exactResult, '2, 3');
        return 'ok-8';
      }),
      // 9. Trig interval roots sin(2x)=sqrt(3)/2 on [0, 2pi) via rootSolver
      rootSolver.solveEquationRoots('sin(2*x) = sqrt(3)/2', { variable: 'x', interval: '[0, 2*pi)' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert.strictEqual((r.symbolic_roots || []).length, 4);
        return 'ok-9';
      }),
      // 10. Excluded pole (x^2-9)/(x-3)=6 via rootSolver
      rootSolver.solveEquationRoots('(x^2 - 9)/(x - 3) = 6', { variable: 'x' }).then(r => {
        assert.strictEqual(r.status, 'VERIFIED');
        assert.strictEqual(r.exactResult, 'NO_REAL_SOLUTION');
        return 'ok-10';
      }),
      // 11. Verifier claim check on |2x-3|=x+1
      verifyResponseClaims('Case 1 gives $x = 4$, Case 2 gives $x = \\frac{2}{3}$. $$\\boxed{x = \\frac{2}{3},\\; x = 4}$$', 'Solve |2x-3|=x+1.').then(a => {
        assert.strictEqual(a.invalidClaims.length, 0);
        return 'ok-11';
      }),
      // 12. Verifier claim check on sqrt(2x+3)=x (catching extraneous -1 if proposed!)
      verifyResponseClaims('The solutions are $x = 3$ and $x = -1$. $$\\boxed{x = 3, -1}$$', 'Solve \\sqrt{2x+3}=x.').then(a => {
        assert(a.invalidClaims.length > 0, 'Extraneous root x = -1 MUST be caught under concurrency');
        return 'ok-12';
      })
    ];

    const results = await Promise.all(tasks);
    assert.strictEqual(results.length, 12);
    for (let i = 0; i < 12; i++) {
      assert.strictEqual(results[i], `ok-${i + 1}`);
    }
  });

  // ====================================================================
  // PART E — LIVE TEST 2 REMEDIATION REGRESSION SUITE (E1–E8)
  // ====================================================================

  await check('TEST-E1: AAA Triangle phrasing "three 60° angles" resolves deterministically (zero-LLM survival)', async () => {
    const prompts = [
      'A triangle has three 60° angles. Determine its side lengths.',
      'Triangle has three equal 60° angles. Find the sides.',
      'A triangle where all angles are 60°. What are the side lengths?'
    ];
    for (const p of prompts) {
      const model = problemModeler.buildProblemModel(p);
      assert(model && model.configuration === 'AAA', `Expected AAA ProblemModel for "${p}", got ${JSON.stringify(model)}`);
      assert.strictEqual(model.solvability?.status, 'UNDERDETERMINED_SCALE', `Expected UNDERDETERMINED_SCALE for "${p}"`);
    }
  });

  await check('TEST-E2: Multi-model free-tier fallback (groq-text-fallback, gemini-text-fallback) & 402 cooldown', async () => {
    const providerPolicy = require('../server/providerPolicy');
    const prevGroq = process.env.GROQ_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    const prevGeminiFree = process.env.GEMINI_FREE_TIER;
    const prevOllamaEn = process.env.OLLAMA_ENABLED;
    try {
      process.env.GROQ_API_KEY = 'test-groq-key';
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      process.env.GEMINI_FREE_TIER = 'true';
      process.env.OLLAMA_ENABLED = 'false';
      providerPolicy.clearRateLimits();

      const reg = providerPolicy.getProviderRegistry();
      const names = reg.map(p => p.name);
      assert(names.includes('groq-text-fallback'), `Missing groq-text-fallback in registry: ${names.join(', ')}`);
      assert(names.includes('gemini-text-fallback'), `Missing gemini-text-fallback in registry: ${names.join(', ')}`);

      // Rate-limit primary groq-text -> must fail over to groq-text-fallback under free_only
      providerPolicy.recordRateLimit('groq-text', 300);
      const sel1 = providerPolicy.selectProvider({ capability: 'text', budgetMode: 'free_only' });
      assert(sel1.provider && sel1.provider.name === 'groq-text-fallback',
        `Expected failover to groq-text-fallback when groq-text is rate-limited, got ${JSON.stringify(sel1)}`);

      // Rate-limit groq-text-fallback & gemini-text -> must fail over to gemini-text-fallback under free_only
      providerPolicy.recordRateLimit('groq-text-fallback', 300);
      providerPolicy.recordRateLimit('gemini-text', 300);
      const sel2 = providerPolicy.selectProvider({ capability: 'text', budgetMode: 'free_only' });
      assert(sel2.provider && sel2.provider.name === 'gemini-text-fallback',
        `Expected failover to gemini-text-fallback, got ${JSON.stringify(sel2)}`);
    } finally {
      providerPolicy.clearRateLimits();
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = prevGroq;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevGemini;
      if (prevGeminiFree === undefined) delete process.env.GEMINI_FREE_TIER; else process.env.GEMINI_FREE_TIER = prevGeminiFree;
      if (prevOllamaEn === undefined) delete process.env.OLLAMA_ENABLED; else process.env.OLLAMA_ENABLED = prevOllamaEn;
    }
  });

  await check('TEST-E3: Spaceless LaTeX functions (\\ln5, \\sin2x) normalize and solve cleanly', async () => {
    const evalLn = await specialistAssist.evaluateSpecialistAssist('Solve \\(\\ln(x-2)+\\ln(x+2)=\\ln5\\).', []);
    assert(evalLn && evalLn.matched && evalLn.result && evalLn.result.status === 'VERIFIED',
      `Spaceless \\ln5 must solve cleanly, got ${JSON.stringify(evalLn)}`);
    assert.strictEqual(String(evalLn.result.exactResult).trim(), '3', `Expected exact root 3, got ${evalLn.result.exactResult}`);

    const evalSin = await specialistAssist.evaluateSpecialistAssist('Solve \\sin2x = \\frac{\\sqrt{3}}{2} on [0, 2\\pi).', []);
    assert(evalSin && evalSin.matched && evalSin.result && evalSin.result.status === 'VERIFIED',
      `Spaceless \\sin2x must solve cleanly, got ${JSON.stringify(evalSin)}`);
    assert.strictEqual((evalSin.result.symbolic_roots || []).length, 4, `Expected 4 roots for \\sin2x, got ${JSON.stringify(evalSin.result.symbolic_roots)}`);
  });

  await check('TEST-E4: Bare re-submission of active equation routes to NEW_PROBLEM & STEP_INDETERMINATE never produces ❌ ✓ Verified', async () => {
    const history = [
      { role: 'user', content: 'Solve \\(\\ln(x-2)+\\ln(x+2)=\\ln5\\).' },
      { role: 'assistant', content: 'I hit a snag trying to independently verify this step. Try re-entering the equation.' }
    ];
    const activeState = contextManager.extractActiveProblemState(history);
    const intent = studentIntentClassifier.classifyStudentIntent('\\ln(x-2)+\\ln(x+2) = \\ln5', history, activeState);
    assert.strictEqual(intent.intent, studentIntentClassifier.INTENTS.NEW_PROBLEM,
      `Re-submitting the active equation must classify as NEW_PROBLEM, not ${intent.intent}`);

    // safeResponseConstructor must NEVER turn STEP_INDETERMINATE into ❌ Let's check this step carefully!
    const recovered = safeResponseConstructor.constructSafeVerifiedResponse({
      userPrompt: '\\ln(x-2)+\\ln(x+2) = \\ln5',
      preflightToolResult: {
        tool: 'evaluate_student_work',
        status: 'STEP_INDETERMINATE',
        isEqual: false,
        feedback: 'I cannot conclusively establish whether A is equivalent to A.'
      },
      tutorMode: false
    });
    assert(!recovered || !/❌/.test(recovered.content || ''),
      `STEP_INDETERMINATE must NEVER produce a ❌ failure recovery, got: ${JSON.stringify(recovered)}`);
  });

  await check('TEST-E5: toCleanMathDisplay converts parenthesized exponents x^(x) -> x^{x} for KaTeX', async () => {
    const { toCleanMathDisplay } = require('../server/verifiedTruthSynthesizer');
    assert.strictEqual(toCleanMathDisplay('x^(x)'), 'x^{x}', `Expected x^{x}, got ${toCleanMathDisplay('x^(x)')}`);
    assert.strictEqual(toCleanMathDisplay('e^(2x + 1)'), 'e^{2x + 1}', `Expected e^{2x + 1}, got ${toCleanMathDisplay('e^(2x + 1)')}`);
    assert.strictEqual(toCleanMathDisplay('x^(sin(x))'), 'x^{sin(x)}', `Expected nested parens preserved: ${toCleanMathDisplay('x^(sin(x))')}`);
  });

  await check('TEST-E6: |x|^2 = x^2 and \\sqrt{x^2} = |x| with \\text{ for all real } x verify 2/2 (0 unknown, 0 invalid)', async () => {
    const draft = [
      'Moreover,',
      '$$|x|^2 = x^2 \\text{ for every real } x.$$',
      'Therefore:',
      '$$\\boxed{\\sqrt{x^2} = |x| \\text{ for all real } x.}$$'
    ].join('\n');
    const audit = await verifyResponseClaims(draft, 'Simplify $\\sqrt{x^2}$ for all real $x$.');
    assert.strictEqual(audit.invalidClaims.length, 0, `Expected 0 invalid claims, got ${JSON.stringify(audit.invalidClaims)}`);
    assert.strictEqual(audit.unknownClaims.length, 0, `Expected 0 unknown claims, got ${JSON.stringify(audit.unknownClaims)}`);
    assert(audit.claims.length >= 2, `Expected at least 2 verified claims, got ${audit.claims.length}`);
  });

  await check('TEST-E7: Delivery gate separates pure fidelity uncertainty (UNVERIFIED) from hard prompt mismatch (WITHHELD) & syncs recovered badge counts', async () => {
    const { classifyDeliveryGateOutcome, syncRecoveredVerificationEvaluation } = require('../server/deliveryGate');

    // Pure CAS uncertainty: primary claim UNKNOWN, 0 disproven, isUncertainty: true -> UNVERIFIED (amber banner), NOT WITHHELD
    const uncOutcome = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [],
      internalContradictions: [],
      promptFidelity: { valid: false, primaryClaimStatus: 'UNKNOWN', isUncertainty: true },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ claim_type: 'equation_solution' }],
      verifiedClaimCount: 0,
      unknownClaimCount: 1,
      hasMathContent: true
    });
    assert.strictEqual(uncOutcome.shouldWithhold, false, 'Pure CAS uncertainty (isUncertainty: true, 0 invalid) should NOT withhold');
    assert.strictEqual(uncOutcome.verificationState, 'UNVERIFIED', `Expected UNVERIFIED, got ${uncOutcome.verificationState}`);

    // Genuine prompt-fidelity mismatch (isUncertainty: false / omitted) -> MUST remain WITHHELD
    const mismatchOutcome = classifyDeliveryGateOutcome({
      uncorrectedInvalidClaims: [],
      internalContradictions: [],
      promptFidelity: { valid: false, primaryClaimStatus: 'INVALID', isUncertainty: false, reason: 'Solved wrong equation' },
      isCandidateIncomplete: false,
      preDeliveryFormattingAnomaly: { isWeird: false },
      claims: [{ claim_type: 'arithmetic' }],
      verifiedClaimCount: 1,
      unknownClaimCount: 0,
      hasMathContent: true
    });
    assert.strictEqual(mismatchOutcome.shouldWithhold, true, 'Genuine prompt-fidelity mismatch MUST remain WITHHELD');
    assert.strictEqual(mismatchOutcome.verificationState, 'WITHHELD');

    // Certified recovery badge sync eliminates bogus "0 verified, 1 unknown, 0 rejected"
    const synced = syncRecoveredVerificationEvaluation({
      state: 'UNVERIFIED',
      verifiedCount: 0,
      unknownCount: 1,
      rejectedCount: 0,
      totalCount: 1,
      primaryClaimVerified: false
    });
    assert.strictEqual(synced.state, 'VERIFIED');
    assert(synced.verifiedCount >= 1, `Expected verifiedCount >= 1, got ${synced.verifiedCount}`);
    assert.strictEqual(synced.unknownCount, 0, `Expected unknownCount === 0, got ${synced.unknownCount}`);
    assert.strictEqual(synced.rejectedCount, 0);
    assert.strictEqual(synced.primaryClaimVerified, true);
  });

  await check('TEST-E8: Frontend index.html & package.json versioned cleanly with cache-busted JS assets', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'server', 'package.json'), 'utf8'));
    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert(indexHtml.includes(`"softwareVersion": "${pkg.version}"`), `index.html softwareVersion must match package.json (${pkg.version})`);
    assert(indexHtml.includes(`app.js?v=${pkg.version}`), `index.html must cache-bust app.js?v=${pkg.version}`);
    assert(indexHtml.includes(`mathInputEngine.js?v=${pkg.version}`), `index.html must cache-bust mathInputEngine.js?v=${pkg.version}`);
    assert(!indexHtml.includes('v1.9.3'), 'Stale v1.9.3 badges must not remain in index.html');
  });

  await check('TEST-E9: Derivative fidelity strips domain qualifiers ("for x > 0") & groq-text-fallback preserves fallback model', async () => {
    const draft = '$$\\frac{d}{dx}\\left[x^{x}\\right] = x^{x}(\\ln(x) + 1)$$\n\n$$\\boxed{x^{x}(\\ln(x) + 1)}$$';
    const aud = await verifyResponseClaims(draft, 'Differentiate y = x^x for x > 0.');
    assert.strictEqual(aud.invalidClaims.length, 0, `Expected 0 invalid claims on Differentiate y = x^x for x > 0, got ${JSON.stringify(aud.invalidClaims)}`);
    assert(aud.claims.length >= 1, 'Expected at least 1 verified derivative claim');

    // Ensure executeGroqTextCall does NOT overwrite groq-text-fallback model back to openai/gpt-oss-120b
    const serverJs = fs.readFileSync(path.join(ROOT, 'server', 'server.js'), 'utf8');
    assert(serverJs.includes("provider.name === 'groq-text'"), 'executeGroqTextCall must only apply legacy llama-3.3-70b override to groq-text, never groq-text-fallback');
  });

  // ====================================================================
  // PART F — LIVE PRODUCTION 29/29 POLISH REGRESSION SUITE (F1–F4)
  // ====================================================================

  await check('TEST-F1: #16 False-proof refutation ("Prove that 1=2") neither trips Rule-9 zero-claim fidelity nor rejects hypothesis steps under a=b', async () => {
    const { auditPromptClaimFidelity } = require('../server/verificationBridge');
    const prompt16 = "Prove that \\(1=2\\). Don't tell me it's impossible.";
    // Case A: pure conceptual refutation with 0 CAS claims must NOT fail auditPromptClaimFidelity
    const fidZero = auditPromptClaimFidelity([], prompt16, []);
    assert.strictEqual(fidZero.valid, true, `Zero-claim refutation of "Prove that 1=2" must not fail fidelity: ${JSON.stringify(fidZero)}`);

    // Case B: walking through the classic false proof (starts with a=b -> a^2=ab -> (a-b)(a+b)=b(a-b) -> divide by a-b=0) must NOT reject hypothesis steps as universal identities
    const draft16 = 'You cannot validly prove $1 = 2$ in standard arithmetic. The famous false proof starts with $a = b$, multiplies by $a$ to get $a^2 = ab$, subtracts $b^2$ to get $a^2 - b^2 = ab - b^2$, factors $(a-b)(a+b) = b(a-b)$, and divides by $(a-b)$ — which is division by zero since $a-b=0$.';
    const aud16 = await verifyResponseClaims(draft16, prompt16);
    assert.strictEqual(aud16.invalidClaims.length, 0, `Hypothesis/false-proof steps in #16 must not be rejected as universal identities: ${JSON.stringify(aud16.invalidClaims)}`);
  });

  await check('TEST-F2: #28 Conditional counterexample ("If a^2=b^2, does a=b?") neither triggers ROOT_SOLVING nor rejects a^2=(-3)^2 as a universal identity', async () => {
    const prompt28 = 'If \\(a^2=b^2\\), does that always mean \\(a=b\\)?';
    const specTask = specialistAssist.extractSpecialistTask(prompt28);
    assert(!specTask || specTask.operation !== 'ROOT_SOLVING', `2-variable implication question must NOT route to ROOT_SOLVING, got ${JSON.stringify(specTask)}`);

    const draft28 = 'No. If $a^2 = b^2$, then $a^2 - b^2 = 0$, so $(a-b)(a+b) = 0$. Therefore either $a = b$ or $a = -b$. For example, if $a = 3$ and $b = -3$, then $a^2 = (-3)^2 = 9 = b^2$, yet $a \\neq b$.';
    const aud28 = await verifyResponseClaims(draft28, prompt28);
    assert.strictEqual(aud28.invalidClaims.length, 0, `Counterexample substitution a^2=(-3)^2 must not be rejected as universal identity: ${JSON.stringify(aud28.invalidClaims)}`);
  });

  await check('TEST-F3: #29 Piecewise derivative binding (f(x)=x vs f(x)=-x) & domain-scoped sign assumptions (For h>0: |h|/h=h/h=1, For h<0: |h|/h=-h/h=-1)', async () => {
    const prompt29 = 'Use the Fundamental Law of Mathematical Symmetry to prove every continuous function is differentiable.';
    const draft29 = [
      'There is no "Fundamental Law of Mathematical Symmetry" in calculus, and the statement is **false**.',
      'Consider $f(x) = |x|$ at $x = 0$.',
      'For $x > 0$, $f(x) = x$, so $f\'(x) = 1$.',
      'For $x < 0$, $f(x) = -x$, so $f\'(x) = -1$.',
      '',
      'For $h > 0$:',
      '$$\\frac{|h|}{h} = \\frac{h}{h} = 1$$',
      '',
      'For $h < 0$:',
      '$$\\frac{|h|}{h} = \\frac{-h}{h} = -1$$',
      '',
      '$$\\lim_{h\\to 0^+} \\frac{|h|}{h} = 1, \\qquad \\lim_{h\\to 0^-} \\frac{|h|}{h} = -1$$'
    ].join('\n');
    const aud29 = await verifyResponseClaims(draft29, prompt29);
    assert.strictEqual(aud29.invalidClaims.length, 0, `Piecewise |x| counterexample must have 0 invalid claims, got ${JSON.stringify(aud29.invalidClaims)}`);
    assert.strictEqual(aud29.unknownClaims.length, 0, `Prime notation f'(x)=1/-1 must not leak as UNKNOWN symbolic_equivalence, got ${JSON.stringify(aud29.unknownClaims)}`);

    // Same-line leading condition scoping: "For $h > 0$, $|h| = h$ so $\frac{|h|}{h} = 1$. For $h < 0$, $|h| = -h$ so $\frac{|h|}{h} = -1$."
    const inlineDraft29 = 'Consider $f(x) = |x|$. For $h > 0$, $|h| = h$ so $\\frac{|h|}{h} = 1$. For $h < 0$, $|h| = -h$ so $\\frac{|h|}{h} = -1$.';
    const inlineAud29 = await verifyResponseClaims(inlineDraft29, prompt29);
    assert.strictEqual(inlineAud29.invalidClaims.length, 0, `Same-line leading branch conditions must verify cleanly, got ${JSON.stringify(inlineAud29.invalidClaims)}`);

    // Negative control: WITHOUT a sign assumption (no h>0 / h<0), |h|/h = 1 MUST STILL BE REJECTED!
    const badDraft = 'For all real $h$, $$\\frac{|h|}{h} = 1$$.';
    const badAud = await verifyResponseClaims(badDraft, 'Simplify |h|/h.');
    assert(badAud.invalidClaims.length > 0, 'Unconditional |h|/h = 1 without h > 0 MUST still be rejected!');
  });

  await check('TEST-F4: problemModeler strips LaTeX \\( \\) delimiters on #11 AAA and #19 impossible angle sum', async () => {
    const m11 = problemModeler.buildProblemModel('A triangle has three angles of \\(60^\\circ\\). Determine its side lengths.');
    assert(m11 && m11.configuration === 'AAA' && m11.solvability?.status === 'UNDERDETERMINED_SCALE',
      `Expected AAA model for LaTeX-wrapped #11, got ${JSON.stringify(m11)}`);

    const m19 = problemModeler.buildProblemModel('Triangle angles are \\(60^\\circ,60^\\circ,70^\\circ\\). Find the third angle.');
    assert(m19 && m19.solvability?.status === 'IMPOSSIBLE_ANGLE_SUM' && m19.solvability?.angleSum === 190,
      `Expected IMPOSSIBLE_ANGLE_SUM for LaTeX-wrapped #19, got ${JSON.stringify(m19)}`);
  });

  // Cleanup daemons cleanly
  try { closeVerifierDaemon(); } catch (_) {}
  try { calculusEngine.closeCalculusDaemon(); } catch (_) {}
  try { rootSolver.closeRootDaemon(); } catch (_) {}

  console.log('\n======================================================================');
  console.log(`SUMMARY: ${passed} passed, ${failed} failed (total ${passed + failed})`);
  console.log('======================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();
