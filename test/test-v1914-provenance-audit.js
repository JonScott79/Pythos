'use strict';

/**
 * Pythos v1.9.14 Comprehensive Regression & Adversarial Audit Suite
 * Covers Amendments 1–6:
 *  1. Claim Provenance & Assertion Polarity (no broad keyword-proximity bypass)
 *  2. Exact Symbolic Bound-Root Evaluation (no decimal truth inference)
 *  3. Persistent Original-Domain Provenance across Turn 1 & Turn 2
 *  4. Task-Aware Deterministic Recovery + Withholding Routing (`DOMAIN_RESTRICTION_MISMATCH` vs `DOMAIN_VIOLATION`)
 *  5. Granular Provider Failure Classifier (all 6+ provider limit categories)
 *  6. Adversarial Mixed Quote + Endorse Critique-Bypass test
 */

const assert = require('assert');
const {
  CLAIM_PROVENANCE,
  ASSERTION_POLARITY,
  TASK_TYPES,
  classifyUserTask,
  extractPromptProposedSteps,
  extractOriginalDomainProfile,
  extractExactBoundRootBindings,
  classifyClaimProvenanceAndPolarity
} = require('../server/mathIR');
const { verifyResponseClaims } = require('../server/verificationBridge');
const { extractActiveProblemState, formatActiveProblemContext } = require('../server/contextManager');
const specialistAssist = require('../server/specialistAssist');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { resolveWithholdingDecision, WITHHOLDING_REASONS } = require('../server/withholdingTaxonomy');
const { PROVIDER_FAILURE_CATEGORIES, classifyProviderFailure, classifyUpstreamError } = require('../server/errorHandler');

const TURN1_PROMPT = [
  'Solve the following equation over the real numbers. Show every step and verify the complete solution set in the original equation.',
  '',
  '$$\\frac{x^2-5x+6}{x-2} = \\sqrt{x+3}-1$$',
  '',
  'A proposed solution is:',
  '$$\\frac{(x-2)(x-3)}{x-2} = \\sqrt{x+3}-1$$',
  '$$x-3=\\sqrt{x+3}-1$$',
  '$$x-2=\\sqrt{x+3}$$',
  'Squaring both sides:',
  '$$(x-2)^2=x+3$$',
  '$$x^2-5x+1=0$$',
  '$$x=\\frac{5\\pm\\sqrt{21}}{2}$$',
  '',
  'Therefore, the complete solution set is:',
  '$$x=\\frac{5-\\sqrt{21}}{2},\\; x=\\frac{5+\\sqrt{21}}{2}$$',
  '',
  'Determine whether the proposed derivation and final solution set are correct. Identify every invalid step, preserve the original domain restrictions, and independently calculate the correct solution set.'
].join('\n');

const TURN2_PROMPT = 'You returned the correct final answer, but you did not explain why the other quadratic root is invalid. Demonstrate that the rejected root fails the original equation. Also explain why canceling x-2 does not allow x=2 back into the domain. Do not simply repeat the final answer.';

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

  // 1. Task Classification & Original Domain Extraction (Amendment 3 & 4)
  await test('1. classifyUserTask identifies IDENTIFY_ERRORS / CRITIQUE on Turn 1 and EXPLAIN on Turn 2', async () => {
    const t1 = classifyUserTask(TURN1_PROMPT);
    assert.strictEqual(t1.primaryTask, TASK_TYPES.IDENTIFY_ERRORS);
    assert.strictEqual(t1.requiresCritique, true);
    assert.strictEqual(t1.preserveDomainRequired, true);

    const t2 = classifyUserTask(TURN2_PROMPT);
    assert.strictEqual(t2.primaryTask, TASK_TYPES.EXPLAIN);
    assert.strictEqual(t2.requiresExplanation, true);
    assert.strictEqual(t2.doNotRepeatBareAnswer, true);

    const dom = extractOriginalDomainProfile(TURN1_PROMPT);
    assert(dom.restrictions.some(r => r.includes('x - 2') && r.includes('!= 0')), `Expected denominator restriction, got ${JSON.stringify(dom)}`);
    assert(dom.restrictions.some(r => r.includes('x + 3') && r.includes('>= 0')), `Expected radicand restriction, got ${JSON.stringify(dom)}`);
  });

  // 2. Exact Symbolic Bound-Root Bindings reject decimal approximations (Amendment 2)
  await test('2. extractExactBoundRootBindings extracts exact closed-form roots and rejects decimal approximations', async () => {
    const exactText = 'Testing $x_1 = \\frac{5 - \\sqrt{21}}{2}$ gives $x_1 \\approx 0.21$, where $x_2 = 0.21$ should not bind symbolically.';
    const bindings = extractExactBoundRootBindings(exactText);
    assert(bindings.x_1 && bindings.x_1.exactExpr, `Expected exact symbolic binding for x_1, got ${JSON.stringify(bindings)}`);
    assert(bindings.x_1.exactExpr.includes('sqrt(21)'), `Expected closed-form sqrt(21) in binding, got ${bindings.x_1.exactExpr}`);
    assert(!bindings.x_2, `Decimal approximation x_2 = 0.21 must NOT become an exact symbolic binding: ${JSON.stringify(bindings)}`);
  });

  // 3. Adversarial Amendment 6: Mixed Quote + Rejection + Endorsed Error in SAME paragraph!
  await test('3. Amendment 6 Mixed Quote + Endorse Critique-Bypass rejects endorsed error while respecting quoted step', async () => {
    const mixedParagraph = [
      'A proposed solution claims $\\frac{(x-2)(x-3)}{x-2} = x - 3$ without stating $x \\neq 2$, which is incorrect because canceling $x - 2$ removes the original domain restriction.',
      'However, we also claim that $(x - 2)^2 = x^2 - 4$ holds for all real $x$.'
    ].join(' ');

    const proposedSteps = extractPromptProposedSteps('A proposed solution is:\n$$\\frac{(x-2)(x-3)}{x-2} = x - 3$$');
    const clsQuote = classifyClaimProvenanceAndPolarity({
      lhsRaw: '\\frac{(x-2)(x-3)}{x-2}',
      rhsRaw: 'x - 3',
      enclosingText: 'A proposed solution claims $\\frac{(x-2)(x-3)}{x-2} = x - 3$ without stating $x \\neq 2$, which is incorrect because canceling $x - 2$ removes the original domain restriction.',
      promptProposedSteps: proposedSteps
    });
    assert.strictEqual(clsQuote.provenance, CLAIM_PROVENANCE.USER_PROPOSED_QUOTE);
    assert.strictEqual(clsQuote.polarity, ASSERTION_POLARITY.REJECTED);

    const clsEndorse = classifyClaimProvenanceAndPolarity({
      lhsRaw: '(x - 2)^2',
      rhsRaw: 'x^2 - 4',
      enclosingText: mixedParagraph,
      promptProposedSteps: proposedSteps
    });
    assert.strictEqual(clsEndorse.polarity, ASSERTION_POLARITY.ENDORSED);

    const vr = await verifyResponseClaims(mixedParagraph, TURN1_PROMPT, null, {
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT),
      taskClassification: classifyUserTask(TURN1_PROMPT)
    });
    assert(vr.invalidClaims.length >= 1, `Expected endorsed false claim $(x-2)^2 = x^2 - 4$ to be flagged even in critique paragraph! invalid=${vr.invalidClaims.length}`);
    const flaggedFalse = vr.invalidClaims.some(ic => /x\^2\s*-\s*4|x\s*-\s*2/i.test(ic.claim?.raw_match || ic.claim?.expression || ''));
    assert(flaggedFalse, `Expected endorsed false algebraic identity to be flagged, got ${JSON.stringify(vr.invalidClaims)}`);
  });

  // 4. Exact Bound-Root Verification in Python CAS (Amendment 2)
  await test('4. Bound candidate root x_1 = (5 - sqrt(21))/2 verifies true conditional identities and catches false equalities', async () => {
    const goodResponse = [
      'Checking $x_1 = \\frac{5 - \\sqrt{21}}{2}$ carefully:',
      'Since $x_1 < 2$, $|x_1 - 2| = 2 - x_1$.',
      'Also $x_1$ solves $x^2 - 5x + 1 = 0$, and in the original equation $x_1 - 3 = \\sqrt{x_1 + 3} - 1$ fails (so it is extraneous).'
    ].join('\n');
    const vrGood = await verifyResponseClaims(goodResponse, TURN1_PROMPT, null, {
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT)
    });
    assert.strictEqual(vrGood.invalidClaims.length, 0, `Valid conditional bound-root proof should have 0 invalid claims, got ${JSON.stringify(vrGood.invalidClaims)}`);

    const badResponse = [
      'For candidate $x_1 = \\frac{5 - \\sqrt{21}}{2}$:',
      'We get $|x_1 - 2| = x_1 - 2$.'
    ].join('\n');
    const vrBad = await verifyResponseClaims(badResponse, TURN1_PROMPT, null, {
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT)
    });
    assert(vrBad.invalidClaims.length >= 1, `Wrong sign $|x_1 - 2| = x_1 - 2$ MUST be rejected by exact symbolic bound evaluation!`);

    const badSubMinus = [
      'Let $x_{-} = \\frac{5 - \\sqrt{21}}{2}$.',
      'Then $x_{-}^2 - 5x_{-} + 6 = \\frac{21}{4}$.'
    ].join('\n');
    const vrSubMinus = await verifyResponseClaims(badSubMinus, TURN1_PROMPT, null, {
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT)
    });
    assert(vrSubMinus.invalidClaims.length >= 1, `Wrong evaluation $x_{-}^2 - 5x_{-} + 6 = 21/4$ (actual value 5) MUST be rejected by exact symbolic bound evaluation!`);
  });

  // 5. Persistent Original-Domain & Multi-Turn Follow-up State (Amendment 3)
  await test('5. ContextManager & SpecialistAssist preserve original equation & domain across Turn 1 and Turn 2', async () => {
    const msgs = [
      { role: 'user', content: TURN1_PROMPT },
      { role: 'assistant', content: 'Here is the verified solution:\n\n$$\\boxed{\\frac{\\sqrt{21}}{2} + \\frac{5}{2}}$$' },
      { role: 'user', content: TURN2_PROMPT }
    ];
    const state2 = extractActiveProblemState(msgs);
    assert(state2 && state2.active, 'Expected active state on Turn 2');
    assert(state2.active.originalEquation && state2.active.originalEquation.includes('5x+6'), `Expected Turn 1 equation preserved, got ${state2.active.originalEquation}`);
    assert.strictEqual(state2.archived.length, 0, 'Turn 2 critique follow-up must NOT archive Turn 1 when mentioning x=2');
    const ctxBlock = formatActiveProblemContext(state2);
    assert(ctxBlock.includes('(x - 2) != 0'), `Expected original denominator restriction in formatted context:\n${ctxBlock}`);

    const ev2 = await specialistAssist.evaluateSpecialistAssist(TURN2_PROMPT, msgs, { activeProblemState: state2.active });
    assert.strictEqual(ev2.matched, true, 'SpecialistAssist must inherit Turn 1 ROOT_SOLVING task on Turn 2');
    assert.strictEqual(ev2.task.inheritedFromPriorTurn, true);
    assert.strictEqual(ev2.result.status, 'VERIFIED');
    assert(Array.isArray(ev2.result.excludedCandidates) && ev2.result.excludedCandidates.some(c => c.value === '2'), 'Expected pole x=2 in excludedCandidates');
    assert(Array.isArray(ev2.result.excludedCandidates) && ev2.result.excludedCandidates.some(c => String(c.value).includes('sqrt(21)')), 'Expected extraneous quadratic root in excludedCandidates');
  });

  // 6. Task-Aware Deterministic Recovery & Self-Audit (Amendment 4)
  await test('6. SafeResponseConstructor + VerifiedTruthSynthesizer produce task-aware critique/explanation passing CAS re-audit', async () => {
    const msgs = [{ role: 'user', content: TURN1_PROMPT }];
    const ev1 = await specialistAssist.evaluateSpecialistAssist(TURN1_PROMPT, msgs);
    assert.strictEqual(ev1.matched, true);
    const rec = constructSafeVerifiedResponse({
      userPrompt: TURN1_PROMPT,
      specialistEval: ev1,
      preflightToolResult: {
        tool: 'solve_geometry',
        status: 'VERIFIED',
        operation: 'EXACT_SYMBOLIC_ROOTS',
        expression: ev1.task.equation,
        result: ev1.result.exactResult,
        latexResult: ev1.result.latexResult
      },
      taskClassification: classifyUserTask(TURN1_PROMPT),
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT)
    });
    assert(rec && rec.content, 'Expected task-aware recovery content');
    assert.strictEqual(rec.source, 'SPECIALIST_CAS_RECOVERY');
    assert(rec.content.includes('domain') || rec.content.includes('Original domain'), 'Recovery must preserve domain restrictions');
    assert(rec.content.includes('Rejected candidate'), 'Recovery must list rejected/excluded candidates');
    assert(rec.content.includes('\\boxed{'), 'Recovery must include verified final boxed root');

    const audit = await verifyResponseClaims(rec.content, TURN1_PROMPT, null, {
      originalDomainProfile: extractOriginalDomainProfile(TURN1_PROMPT),
      taskClassification: classifyUserTask(TURN1_PROMPT)
    });
    assert.strictEqual(audit.invalidClaims.length, 0, `Task-aware recovery must pass CAS re-audit cleanly, got ${JSON.stringify(audit.invalidClaims)}`);
    assert.strictEqual(audit.internalContradictions.length, 0);

    // Turn 2 follow-up recovery self-audit MUST also verify cleanly even when Turn 2 omits the original equation
    const msgs2 = [
      { role: 'user', content: TURN1_PROMPT },
      { role: 'assistant', content: rec.content },
      { role: 'user', content: TURN2_PROMPT }
    ];
    const state2 = extractActiveProblemState(msgs2);
    const ev2 = await specialistAssist.evaluateSpecialistAssist(TURN2_PROMPT, msgs2, { activeProblemState: state2.active });
    const rec2 = constructSafeVerifiedResponse({
      userPrompt: TURN2_PROMPT,
      specialistEval: ev2,
      activeProblemState: state2,
      taskClassification: state2.active.taskClassification,
      originalDomainProfile: state2.active.originalDomainRestrictions
    });
    assert(rec2 && rec2.content && rec2.content.includes('Rejected candidate'), 'Turn 2 recovery must include rejected candidate explanation');
    assert(!/substitution yields\s+-sqrt/i.test(rec2.content), `Expected KaTeX delimiters around substitution yields inequality: ${rec2.content}`);
    const audit2 = await verifyResponseClaims(rec2.content, TURN2_PROMPT, null, {
      originalDomainProfile: state2.active.originalDomainRestrictions,
      taskClassification: state2.active.taskClassification
    });
    assert.strictEqual(audit2.invalidClaims.length, 0, `Turn 2 recovery must pass CAS re-audit cleanly without treating Original equation as an identity: ${JSON.stringify(audit2.invalidClaims)}`);
  });

  // 7. Withholding Routing Taxonomy Check
  await test('7. WithholdingTaxonomy separates DOMAIN_RESTRICTION_MISMATCH on critique/explain (CLAIM_NOT_VERIFIED) from DOMAIN_VIOLATION (UNDEFINED_EXPRESSION)', async () => {
    const decMismatch = resolveWithholdingDecision({
      lastUserText: TURN2_PROMPT,
      invalidClaims: [{
        claim: { claim_type: 'symbolic_equivalence', raw_match: '(x^2-5x+6)/(x-2) = x - 3' },
        verification: { verified: false, status: 'FAILED', error_type: 'DOMAIN_RESTRICTION_MISMATCH', domain_restrictions: ['2'], reason: 'Excluded domain point lost' }
      }],
      verificationResults: [],
      internalContradictions: [],
      promptFidelity: { valid: true }
    });
    assert.strictEqual(decMismatch.reason, WITHHOLDING_REASONS.CLAIM_NOT_VERIFIED);

    const decDomainErr = resolveWithholdingDecision({
      lastUserText: 'Calculate 1/0',
      invalidClaims: [{
        claim: { claim_type: 'arithmetic', raw_match: '1/0 = 0' },
        verification: { verified: false, status: 'DOMAIN_ERROR', error_type: 'DOMAIN_VIOLATION', reason: 'Division by zero is undefined' }
      }],
      verificationResults: [],
      internalContradictions: [],
      promptFidelity: { valid: true }
    });
    assert.strictEqual(decDomainErr.reason, WITHHOLDING_REASONS.UNDEFINED_EXPRESSION);
  });

  // 8. Granular Provider Failure Classifier (Amendment 5)
  await test('8. classifyProviderFailure accurately classifies all 6 provider limit/error categories including Groq 413 TPM', async () => {
    const groq413TpmErr = Object.assign(new Error('Groq Text returned 413: {"error":{"message":"Request too large for model `openai/gpt-oss-120b` in organization `org_123` on tokens per minute (TPM): Limit 8000, Requested 10298, please reduce your message size.","type":"tokens","code":"rate_limit_exceeded"}}'), {
      statusCode: 413,
      body: '{"error":{"message":"Request too large for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Requested 10298","type":"tokens","code":"rate_limit_exceeded"}}'
    });
    const dTpm = classifyProviderFailure(groq413TpmErr);
    assert.strictEqual(dTpm.category, PROVIDER_FAILURE_CATEGORIES.TPM_EXHAUSTION);
    assert.strictEqual(dTpm.limitTokens, 8000);
    assert.strictEqual(dTpm.requestedTokens, 10298);
    assert.strictEqual(dTpm.singleRequestExceedsTpmLimit, true);
    const upTpm = classifyUpstreamError(groq413TpmErr, 'text');
    assert.strictEqual(upTpm.status, 429);
    assert.strictEqual(upTpm.error, 'UPSTREAM_RATE_LIMITED');

    const rpmErr = Object.assign(new Error('RATE_LIMIT: requests per minute (RPM) exceeded'), { statusCode: 429 });
    assert.strictEqual(classifyProviderFailure(rpmErr).category, PROVIDER_FAILURE_CATEGORIES.RPM_EXHAUSTION);

    const ctxErr = Object.assign(new Error('maximum context length is 8192 tokens, input token count is 9500'), { statusCode: 400 });
    assert.strictEqual(classifyProviderFailure(ctxErr).category, PROVIDER_FAILURE_CATEGORIES.CONTEXT_WINDOW_EXHAUSTED);
    assert.strictEqual(classifyUpstreamError(ctxErr, 'text').error, 'CONTEXT_WINDOW_EXHAUSTED');

    const maxOutErr = Object.assign(new Error('max_tokens must be less than or equal to 4096'), { statusCode: 400 });
    assert.strictEqual(classifyProviderFailure(maxOutErr).category, PROVIDER_FAILURE_CATEGORIES.MAX_OUTPUT_TOKENS);

    const payloadBytesErr = Object.assign(new Error('413 Request Entity Too Large: image size exceeds 10MB limit'), { statusCode: 413 });
    assert.strictEqual(classifyProviderFailure(payloadBytesErr).category, PROVIDER_FAILURE_CATEGORIES.REQUEST_PAYLOAD_TOO_LARGE);
    assert.strictEqual(classifyUpstreamError(payloadBytesErr, 'vision').status, 413);

    const timeoutErr = Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' });
    assert.strictEqual(classifyProviderFailure(timeoutErr).category, PROVIDER_FAILURE_CATEGORIES.PROVIDER_TIMEOUT);

    const notFoundErr = Object.assign(new Error('models/gemini-2.5-flash-lite is not found'), { statusCode: 404 });
    assert.strictEqual(classifyProviderFailure(notFoundErr).category, PROVIDER_FAILURE_CATEGORIES.MODEL_NOT_FOUND);
  });

  // 9. Single-expression Factor prompt-to-response pairing (valid passes, wrong factorization rejected by CAS)
  await test('9. Prompt-to-response Factor pairing verifies valid (x-3)(x+3) and rejects wrong (x-3)(x-3)', async () => {
    const okFactor = await verifyResponseClaims('Factoring the difference of squares gives \\((x - 3)(x + 3)\\).', 'Factor x^2 - 9');
    assert.strictEqual(okFactor.invalidClaims.length, 0, `Valid factorization must verify cleanly: ${JSON.stringify(okFactor.invalidClaims)}`);
    assert(okFactor.verificationResults.some(v => v.verified === true), 'Expected verified symbolic_equivalence claim');

    const badFactor = await verifyResponseClaims('Factoring gives \\((x - 3)(x - 3)\\).', 'Factor x^2 - 9');
    assert(badFactor.invalidClaims.length >= 1, 'Wrong factorization (x-3)(x-3) MUST be rejected by CAS');
  });

  console.log(`\n=== v1.9.14 PROVENANCE AUDIT SUMMARY: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
