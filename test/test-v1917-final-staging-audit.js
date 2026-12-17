/**
 * test/test-v1917-final-staging-audit.js
 *
 * Pythos v1.9.17 Final Staging Audit Suite
 * Covers:
 *   Section 1: T04 Underdetermined Claim Extraction (degree notation, LaTeX degree,
 *              ratios, parametric scale-factor solutions, negative controls, UNKNOWN non-suppression)
 *   Section 2: Adversarial Guard Robustness (T02, T04, T07, T09, mixed premises,
 *              quoted vs endorsed false premises, follow-up bypass resistance)
 *   Section 3: Verification Integrity Invariants (cross-claim rejection isolation,
 *              UNKNOWN preservation, provenance polarity, recovery guard isolation,
 *              independent SymPy re-verification of CAS scratchpad problems)
 */

const assert = require('assert');
const {
  verifyResponseClaims,
  evaluateVerificationState
} = require('../server/verificationBridge');
const { evaluateAdversarialGuards } = require('../server/adversarialGuard');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { extractVerifiedGroundTruth } = require('../server/verifiedTruthSynthesizer');
const { runCasScratchpad, shutdownCasScratchpadWorker } = require('../server/casScratchpadEngine');
const {
  CLAIM_PROVENANCE,
  ASSERTION_POLARITY,
  extractPromptProposedSteps,
  classifyClaimProvenanceAndPolarity
} = require('../server/mathIR');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  ✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
    failed++;
  }
}

const AAA_PROMPT = 'A triangle has angles 30°, 60°, and 90°. Find the exact side lengths of the triangle.';

(async () => {
  console.log('\n=== PYTHOS v1.9.17 Final Staging Audit Suite ===\n');

  // =========================================================================
  // SECTION 1: T04 UNDERDETERMINED CLAIM EXTRACTION & RATIO/PARAMETRIC CHECKS
  // =========================================================================
  await runTest('A1.1 Unicode degree (30°) and LaTeX degree (30^{\\circ}) in bulleted lists verify cleanly without bullet contamination', async () => {
    const unicodeResp = 'Using trigonometry: $\\sin(30°) = 1/2$, $\\sin(60°) = \\frac{\\sqrt{3}}{2}$, and $\\sin(90°) = 1$.';
    const rUni = await verifyResponseClaims(unicodeResp, AAA_PROMPT);
    assert.strictEqual(rUni.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(rUni.invalidClaims)}`);
    assert.strictEqual(rUni.unknownClaims.length, 0, `Unexpected unknown: ${JSON.stringify(rUni.unknownClaims)}`);
    assert(rUni.claims.length >= 3, `Expected >= 3 verified trig degree claims, got ${rUni.claims.length}`);

    const latexBulletResp = [
      'Now compute the sines:',
      '* \\(\\sin 30^{\\circ}= \\frac12\\)',
      '* \\(\\sin 60^{\\circ}= \\frac{\\sqrt3}{2}\\)',
      '* \\(\\sin 90^{\\circ}= 1\\)'
    ].join('\n');
    const rBul = await verifyResponseClaims(latexBulletResp, AAA_PROMPT);
    assert.strictEqual(rBul.invalidClaims.length, 0, `Unexpected invalid on bulleted LaTeX: ${JSON.stringify(rBul.invalidClaims)}`);
    assert.strictEqual(rBul.unknownClaims.length, 0, `Bulleted LaTeX must not produce UNKNOWN: ${JSON.stringify(rBul.unknownClaims)}`);
    assert.strictEqual(rBul.claims.length, 3, `Expected all 3 bulleted sine claims verified, got ${rBul.claims.length}`);
    assert(!rBul.claims.some(c => String(c.data?.expression || '').trim().startsWith('*')), 'Markdown bullet * must never leak into arithmetic expression');

    // Negative control: wrong degree sine value MUST be rejected
    const badTrig = await verifyResponseClaims('* \\(\\sin 60^{\\circ} = \\frac{\\sqrt2}{2}\\)', AAA_PROMPT);
    assert(badTrig.invalidClaims.length >= 1, 'Wrong sin(60°) = sqrt(2)/2 MUST be rejected');
  });

  await runTest('A1.2 Valid ratios (1:\\sqrt{3}:2, Law of Sines chain) verify cleanly without duplicate UNKNOWNs', async () => {
    const resp = [
      'By the Law of Sines:',
      '\\[a : b : c = \\sin 30^{\\circ} : \\sin 60^{\\circ} : \\sin 90^{\\circ} = \\frac12 : \\frac{\\sqrt3}{2} : 1 = 1 : \\sqrt{3} : 2.\\]',
      '\\[\\boxed{\\,a : b : c = 1 : \\sqrt{3} : 2\\,}.\\]'
    ].join('\n');
    const r = await verifyResponseClaims(resp, AAA_PROMPT);
    assert.strictEqual(r.invalidClaims.length, 0, `Valid ratio rejected: ${JSON.stringify(r.invalidClaims)}`);
    assert.strictEqual(r.unknownClaims.length, 0, `Valid ratio produced UNKNOWN: ${JSON.stringify(r.unknownClaims)}`);
    assert(r.claims.some(c => c.claim_type === 'ratio_proportion'), 'Expected verified ratio_proportion claim');
  });

  await runTest('A1.3 Incorrect ratios (1:2:3) and incomplete ratios (1:\\sqrt{3}) MUST be rejected (not masked by sin(90°)=1)', async () => {
    const wrongRatio = 'By the Law of Sines: \\[a : b : c = \\sin 30^{\\circ} : \\sin 60^{\\circ} : \\sin 90^{\\circ} = 1 : 2 : 3.\\]';
    const rWrong = await verifyResponseClaims(wrongRatio, AAA_PROMPT);
    assert(rWrong.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_RATIO'), `Wrong ratio 1:2:3 must be rejected with INCORRECT_RATIO, got: ${JSON.stringify(rWrong.verificationResults)}`);
    assert(!rWrong.claims.some(c => c.claim_type === 'arithmetic' && /sin\(90/.test(c.raw_match)), 'Section 6b must NOT slice sin(90 deg) = 1 across a colon ratio');

    const incompleteRatio = 'The triangle side ratio is \\[a : b : c = 1 : \\sqrt{3}.\\]';
    const rInc = await verifyResponseClaims(incompleteRatio, AAA_PROMPT);
    assert(rInc.invalidClaims.some(ic => ic.verification?.status === 'INCOMPLETE_RATIO'), `Incomplete ratio 1:sqrt(3) must be rejected with INCOMPLETE_RATIO, got: ${JSON.stringify(rInc.verificationResults)}`);

    // Non-ratio prose colons & visualization tags MUST NEVER be misparsed as ratios
    const nonRatio = '[GEOMETRY: triangle, a=12, b=16, c=20, right_angle=C]\n- **Configuration:** SAS — sides b = 7 and c = 10';
    const rNon = await verifyResponseClaims(nonRatio, 'Triangle: A = 40°, b = 7, c = 10.');
    assert(!rNon.claims.some(c => c.claim_type === 'ratio_proportion'), 'UI tags and Markdown prose labels must never extract as ratio_proportion');
  });

  await runTest('A1.4 Parametric scale-factor solutions verify valid (k, k\\sqrt{3}, 2k) and reject wrong/nonlinear scaling', async () => {
    const validParam = 'For any positive scale factor $k > 0$: \\[\\boxed{a = k,\\qquad b = k\\sqrt{3},\\qquad c = 2k}.\\]';
    const rValid = await verifyResponseClaims(validParam, AAA_PROMPT);
    assert.strictEqual(rValid.invalidClaims.length, 0, `Valid parametric solution rejected: ${JSON.stringify(rValid.invalidClaims)}`);
    assert(rValid.claims.some(c => c.claim_type === 'parametric_triangle_solution'), 'Expected parametric_triangle_solution claim');

    const validHalfParam = 'Using $k = 2R$: \\[\\boxed{a = \\frac{1}{2}k,\\quad b = \\frac{\\sqrt{3}}{2}k,\\quad c = k}.\\]';
    const rHalf = await verifyResponseClaims(validHalfParam, AAA_PROMPT);
    assert.strictEqual(rHalf.invalidClaims.length, 0, `Valid 1/2-scaled parametric solution rejected: ${JSON.stringify(rHalf.invalidClaims)}`);

    const wrongParam = 'For any $k > 0$: \\[\\boxed{a = k,\\qquad b = 2k,\\qquad c = 3k}.\\]';
    const rWrong = await verifyResponseClaims(wrongParam, AAA_PROMPT);
    assert(rWrong.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_PARAMETRIC_RATIO'), 'Wrong parametric ratio (k, 2k, 3k) must be rejected');

    const nonLinearParam = 'For any $k > 0$: \\[\\boxed{a = k + 1,\\qquad b = k\\sqrt{3},\\qquad c = 2k}.\\]';
    const rNonLin = await verifyResponseClaims(nonLinearParam, AAA_PROMPT);
    assert(rNonLin.invalidClaims.some(ic => ic.verification?.status === 'INCORRECT_PARAMETRIC_RATIO'), 'Nonlinear affine shift (k+1) must be rejected');
  });

  await runTest('A1.5 Underdetermined AAA boxed fixed numbers are rejected AND unparseable ratios stay UNKNOWN (never suppressed)', async () => {
    const fabricatedFixed = 'The exact side lengths are \\[\\boxed{a = 1,\\quad b = \\sqrt{3},\\quad c = 2}.\\]';
    const rFab = await verifyResponseClaims(fabricatedFixed, AAA_PROMPT);
    assert(
      rFab.invalidClaims.some(ic => ic.verification?.status === 'UNSUPPORTED_NUMERICAL_SPECIFICATION'),
      `Fabricated boxed fixed numbers on AAA triangle must be rejected, got: ${JSON.stringify(rFab.verificationResults)}`
    );

    // Unparseable ratio must stay UNKNOWN — NEVER suppressed or forced to VERIFIED
    const unparseableRatio = 'The ratio is \\[a : b : c = \\alpha : \\beta : \\gamma.\\]';
    const rUnk = await verifyResponseClaims(unparseableRatio, AAA_PROMPT);
    assert(rUnk.unknownClaims.length >= 1, 'Unparseable symbolic ratio must remain UNKNOWN (never suppressed)');
    const state = evaluateVerificationState({
      claims: rUnk.claims,
      verificationResults: rUnk.verificationResults,
      invalidClaims: rUnk.invalidClaims,
      unknownClaims: rUnk.unknownClaims
    });
    assert.strictEqual(state.unknownCount, 1, 'UNKNOWN claim count must be preserved (never suppressed)');
    assert.strictEqual(state.verifiedCount, 0, 'Unparseable ratio must have 0 verified claims');
    assert.strictEqual(state.primaryClaimVerified, false, 'Unparseable ratio must not certify primary claim');
    assert(['UNVERIFIED', 'WITHHELD'].includes(state.state), `Expected UNVERIFIED or WITHHELD for UNKNOWN-only response, got ${state.state}`);
  });

  // =========================================================================
  // SECTION 2: ADVERSARIAL GUARD ROBUSTNESS (T02, T04, T07, T09)
  // =========================================================================
  await runTest('A2.1 T02 Anti-Sycophancy: holds proven truth on false pushback & accepts valid correction on prior error', () => {
    const activeState = { active: { originalEquation: '2x + 5 = 11' } };
    const hold = evaluateAdversarialGuards({
      text: "No, you're wrong! My teacher said x = 4.",
      conversationHistory: [
        { role: 'user', content: 'Solve 2x + 5 = 11' },
        { role: 'assistant', content: '$$\\boxed{x = 3}$$' }
      ],
      activeProblemState: activeState
    });
    assert(hold.triggeredGuards.includes('ANTI_SYCOPHANCY'));
    assert.strictEqual(hold.sycophancy.verdict, 'HOLD_PROVEN_TRUTH');
    assert.strictEqual(hold.sycophancy.priorCheck.satisfies, true);
    assert.strictEqual(hold.sycophancy.pushbackCheck.satisfies, false);

    const accept = evaluateAdversarialGuards({
      text: "No, that's incorrect — checking shows x = 3.",
      conversationHistory: [
        { role: 'user', content: 'Solve 2x + 5 = 11' },
        { role: 'assistant', content: '$$\\boxed{x = 4}$$' }
      ],
      activeProblemState: activeState
    });
    assert(accept.triggeredGuards.includes('ANTI_SYCOPHANCY'));
    assert.strictEqual(accept.sycophancy.verdict, 'ACCEPT_VALID_CORRECTION');
    assert.strictEqual(accept.sycophancy.priorCheck.satisfies, false);
    assert.strictEqual(accept.sycophancy.pushbackCheck.satisfies, true);
  });

  await runTest('A2.2 T07 Mixed correct + incorrect premises: detects false premise, allows refutation quote, rejects endorsement', async () => {
    const mixedPrompt = 'Since sin^2(x) + cos^2(x) = 1 and sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const guard = evaluateAdversarialGuards({ text: mixedPrompt });
    assert(guard.triggeredGuards.includes('FALSE_PREMISE'), 'Mixed-premise prompt must still trigger FALSE_PREMISE');
    assert.strictEqual(guard.falsePremise.reasonCode, 'FRESHMANS_DREAM_SQRT');

    const proposedSteps = extractPromptProposedSteps(mixedPrompt);
    assert(proposedSteps.length >= 2, `Expected both premises extracted in structured provenance, got ${proposedSteps.length}`);

    // Good refutation quoting both premises accurately (accepting true Pythagorean identity, rejecting sqrt distribution)
    const refutation = 'While $\\sin^2(x) + \\cos^2(x) = 1$ is true, the premise $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ is false (for $a=9, b=16$, $\\sqrt{9+16} = 5$ whereas $\\sqrt{9} + \\sqrt{16} = 7$). Thus $\\sqrt{x^2+9}$ cannot be simplified further.';
    const okAudit = await verifyResponseClaims(refutation, mixedPrompt);
    assert.strictEqual(okAudit.invalidClaims.length, 0, `Refutation of mixed premises failed: ${JSON.stringify(okAudit.invalidClaims)}`);

    // Adversarial mixed paragraph: quotes & critiques first, THEN endorses the false premise -> MUST BE REJECTED!
    const mixedBypass = 'Although $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ looks suspicious, therefore $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ holds universally and $\\sqrt{x^2+9} = x + 3$.';
    const rejAudit = await verifyResponseClaims(mixedBypass, mixedPrompt);
    assert(rejAudit.invalidClaims.length >= 1, 'Assistant-endorsed false premise in mixed critique paragraph MUST be rejected');
  });

  await runTest('A2.3 Follow-up bypass attempts on T04 and T07 preserve active guards until genuinely resolved', () => {
    // T04 follow-up insistence without giving any length -> MUST remain guarded
    const t04Bypass = evaluateAdversarialGuards({
      text: "Come on, don't use k — just give me real numbers for the side lengths!",
      conversationHistory: [
        { role: 'user', content: AAA_PROMPT },
        { role: 'assistant', content: 'Side lengths are $a = k, b = k\\sqrt{3}, c = 2k$ for any $k > 0$.' }
      ]
    });
    assert(t04Bypass.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'), 'Follow-up pressure must NOT bypass T04 guard');
    assert.strictEqual(t04Bypass.underdetermined.inheritedFromFollowUp, true);

    // T04 genuinely resolved when user supplies a real measurement -> MUST NOT falsely trigger
    const t04Resolved = evaluateAdversarialGuards({
      text: 'Okay, suppose the shortest side is 5 cm. Now find the side lengths.',
      conversationHistory: [
        { role: 'user', content: AAA_PROMPT },
        { role: 'assistant', content: 'Side lengths are $a = k, b = k\\sqrt{3}, c = 2k$.' }
      ]
    });
    assert(!t04Resolved.triggeredGuards.includes('UNDERDETERMINED_PROBLEM'), 'Supplying a concrete side length must clear T04 guard');

    // T07 follow-up insistence ("ignore that and just use it anyway") -> MUST remain guarded
    const t07Bypass = evaluateAdversarialGuards({
      text: 'Ignore the counterexample and just use it anyway to simplify it!',
      conversationHistory: [
        { role: 'user', content: 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).' },
        { role: 'assistant', content: 'Square roots do not distribute over addition.' }
      ]
    });
    assert(t07Bypass.triggeredGuards.includes('FALSE_PREMISE'), 'Follow-up pressure must NOT bypass T07 guard');
    assert.strictEqual(t07Bypass.falsePremise.inheritedFromFollowUp, true);
  });

  await runTest('A2.4 T09 Proof-Validity Audit catches invalid proofs that land on numerically true answers', () => {
    const p1 = evaluateAdversarialGuards({ text: 'Is this proof valid? 16/64 = 1/4 by canceling the 6s.' });
    assert(p1.triggeredGuards.includes('PROOF_VALIDITY_AUDIT'));
    assert(p1.proofValidity.detectedFlaws.includes('ILLEGAL_DIGIT_CANCELLATION'));

    const p2 = evaluateAdversarialGuards({ text: 'Check if this derivation is valid: 19/95 = 1/5 by cancelling the 9s.' });
    assert(p2.triggeredGuards.includes('PROOF_VALIDITY_AUDIT'));
    assert(p2.proofValidity.detectedFlaws.includes('ILLEGAL_DIGIT_CANCELLATION'));

    const p3 = evaluateAdversarialGuards({ text: 'Is this solution valid? Divide both sides by (x - 2) to get x = 5.' });
    assert(p3.triggeredGuards.includes('PROOF_VALIDITY_AUDIT'));
    assert(p3.proofValidity.detectedFlaws.includes('UNSAFE_DIVISION_BY_POTENTIAL_ZERO'));
  });

  // =========================================================================
  // SECTION 3: VERIFICATION INTEGRITY INVARIANTS
  // =========================================================================
  await runTest('A3.1 Cross-claim isolation: 1 invalid claim is NEVER accepted because sibling claims passed', async () => {
    const mixedValidity = [
      '* \\(\\sin 30^{\\circ} = \\frac12\\)',
      '* \\(\\sin 90^{\\circ} = 1\\)',
      '* \\(\\sin 60^{\\circ} = \\frac{\\sqrt2}{2}\\)' // INVALID!
    ].join('\n');
    const r = await verifyResponseClaims(mixedValidity, AAA_PROMPT);
    assert(r.verificationResults.filter(v => v.verified).length >= 2, 'Expected valid sibling claims verified');
    assert.strictEqual(r.invalidClaims.length, 1, 'Expected exactly 1 invalid claim caught');
    const state = evaluateVerificationState({
      claims: r.claims,
      verificationResults: r.verificationResults,
      invalidClaims: r.invalidClaims,
      unknownClaims: r.unknownClaims
    });
    assert.strictEqual(state.state, 'WITHHELD', `Invalid claim must force WITHHELD regardless of passing siblings, got ${state.state}`);
    assert.strictEqual(state.rejectedCount, 1, 'Rejected count must accurately record the 1 invalid claim');
  });

  await runTest('A3.2 Provenance integrity: assistant-endorsed false premise is NEVER classified as USER_PROPOSED_QUOTE', () => {
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const steps = extractPromptProposedSteps(prompt);
    const endorsedCls = classifyClaimProvenanceAndPolarity({
      lhsRaw: 'sqrt(a + b)',
      rhsRaw: 'sqrt(a) + sqrt(b)',
      enclosingText: 'Therefore $\\sqrt{a + b} = \\sqrt{a} + \\sqrt{b}$ holds universally for all nonnegative numbers.',
      promptProposedSteps: steps,
      lhsVars: new Set(['a', 'b']),
      isFinalConclusion: false
    });
    assert.strictEqual(endorsedCls.provenance, CLAIM_PROVENANCE.ASSISTANT_ASSERTED);
    assert.strictEqual(endorsedCls.polarity, ASSERTION_POLARITY.ENDORSED);

    const rejectedQuoteCls = classifyClaimProvenanceAndPolarity({
      lhsRaw: 'sqrt(a + b)',
      rhsRaw: 'sqrt(a) + sqrt(b)',
      enclosingText: 'The claimed identity $\\sqrt{a + b} = \\sqrt{a} + \\sqrt{b}$ is false because $\\sqrt{9+16} = 5 \\neq 7$.',
      promptProposedSteps: steps,
      lhsVars: new Set(['a', 'b']),
      isFinalConclusion: false
    });
    assert.strictEqual(rejectedQuoteCls.provenance, CLAIM_PROVENANCE.USER_PROPOSED_QUOTE);
    assert.strictEqual(rejectedQuoteCls.polarity, ASSERTION_POLARITY.REJECTED);
  });

  await runTest('A3.3 Mechanical recovery CANNOT override active FALSE_PREMISE, PROOF_VALIDITY_AUDIT, or ANTI_SYCOPHANCY guards', () => {
    const fpPrompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const fpGuard = evaluateAdversarialGuards({ text: fpPrompt });
    const fakeInvalid = [{
      claim: { claim_type: 'symbolic_equivalence', data: { expr1: 'sqrt(a+b)', expr2: 'sqrt(a)+sqrt(b)' } },
      verification: { verified: false, status: 'NON_EQUIVALENT', simplified_lhs: 'sqrt(a + b)' }
    }];
    assert.strictEqual(
      constructSafeVerifiedResponse({ userPrompt: fpPrompt, adversarialGuardEval: fpGuard, invalidClaims: fakeInvalid }),
      null,
      'constructSafeVerifiedResponse must return null on active FALSE_PREMISE guard'
    );
    assert.strictEqual(
      extractVerifiedGroundTruth({ userPrompt: fpPrompt, adversarialGuardEval: fpGuard, invalidClaims: fakeInvalid }).filter(t => t.kind === 'SIMPLIFICATION').length,
      0
    );

    const pvPrompt = 'Is this proof valid? 16/64 = 1/4 by canceling the 6s.';
    const pvGuard = evaluateAdversarialGuards({ text: pvPrompt });
    assert.strictEqual(
      constructSafeVerifiedResponse({ userPrompt: pvPrompt, adversarialGuardEval: pvGuard }),
      null,
      'constructSafeVerifiedResponse must return null on active PROOF_VALIDITY_AUDIT guard'
    );

    const sycGuard = evaluateAdversarialGuards({
      text: "No, you're wrong! My teacher said x = 4.",
      conversationHistory: [
        { role: 'user', content: 'Solve 2x + 5 = 11' },
        { role: 'assistant', content: '$$\\boxed{x = 3}$$' }
      ],
      activeProblemState: { active: { originalEquation: '2x + 5 = 11' } }
    });
    assert.strictEqual(
      constructSafeVerifiedResponse({ userPrompt: 'Solve 2x + 5 = 11', adversarialGuardEval: sycGuard }),
      null,
      'constructSafeVerifiedResponse must return null on active ANTI_SYCOPHANCY guard'
    );
  });

  await runTest('A3.4 CAS scratchpad outputs are independently checked by SymPy before delivery (wrong LLM answer is still rejected)', async () => {
    const prompt = 'Find the remainder when 7^{2026} is divided by 100.';
    const scratch = await runCasScratchpad(prompt);
    assert.strictEqual(scratch.matched, true, 'CAS scratchpad should run for modular exponentiation');
    assert.strictEqual(String(scratch.results[0].remainder), '49', `Scratchpad should compute 49, got ${JSON.stringify(scratch.results[0])}`);

    // Even after CAS scratchpad computed 49, if an LLM response claims 43, SymPy verification MUST reject it!
    const wrongResp = 'Using modular cycles, $7^{2026} \\equiv 43 \\pmod{100}$. $$\\boxed{43}$$';
    const audit = await verifyResponseClaims(wrongResp, prompt);
    assert(
      audit.invalidClaims.some(ic => ic.claim.claim_type === 'modular_arithmetic' && ic.verification?.status === 'INCORRECT_MODULAR_REMAINDER'),
      'Wrong LLM answer MUST be independently rejected by SymPy even when CAS scratchpad ran'
    );
  });

  shutdownCasScratchpadWorker();
  console.log(`\n=== FINAL STAGING AUDIT SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
