/**
 * test/test-v201-conditional-symbolic-equivalence.js
 *
 * Comprehensive 10-category regression & adversarial qualification suite for
 * Pythos v2.0.1 Conditional Symbolic Equivalence & Grounded Active Assumptions.
 */

'use strict';

const assert = require('assert');
const {
  verifyResponseClaims,
  runDeterministicVerification,
  shutdownVerifierPool
} = require('../server/verificationBridge');
const {
  ASSUMPTION_PROVENANCE,
  extractActiveAssumptionProfile,
  enrichClaimsWithContract
} = require('../server/mathIR');
const {
  runCasScratchpad,
  shutdownCasScratchpadWorker
} = require('../server/casScratchpadEngine');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { resolveWithholdingDecision } = require('../server/withholdingTaxonomy');
const { buildProofAuditCertificate } = require('../server/orchestration/proofAuditBuilder');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${name}: ${err.message}`);
  }
}

(async () => {
  console.log('\n=== Pythos v2.0.1 Conditional Symbolic Equivalence Suite ===\n');

  // ---------------------------------------------------------------------------
  // 1. Unconditional polynomial identities
  // ---------------------------------------------------------------------------
  console.log('Category 1 — Unconditional polynomial identities');
  await test('1.1 (a+b)^2 = a^2 + 2ab + b^2 passes as unconditional_identity', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: { expr1: '(a + b)^2', expr2: 'a^2 + 2*a*b + b^2', variable: 'a', forceSympy: true }
    });
    assert.strictEqual(res.verified, true);
    assert.strictEqual(res.status, 'VERIFIED');
    assert.strictEqual(res.conditional, false);
    assert.strictEqual(res.equivalence_mode, 'unconditional_identity');
  });

  await test('1.2 Unconditional identity stays VERIFIED (unconditional) even when active_assumptions are present', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: '(a + b)^2',
        expr2: 'a^2 + 2*a*b + b^2',
        variable: 'a',
        active_assumptions: [
          { equation: 'a^2 + b^2 = c^2', provenance: 'PROBLEM_STRUCTURAL' },
          { equation: 'a + b + c = 2026', provenance: 'PROBLEM_STRUCTURAL' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, true);
    assert.strictEqual(res.status, 'VERIFIED');
    assert.strictEqual(res.equivalence_mode, 'unconditional_identity');
  });

  await test('1.3 Cubic factorization (x-1)(x^2+x+1) = x^3 - 1 passes unconditionally', async () => {
    const res = await verifyResponseClaims('Expanding gives $$(x - 1)(x^2 + x + 1) = x^3 - 1$$', 'Expand (x-1)(x^2+x+1).');
    assert.strictEqual(res.invalidClaims.length, 0);
    assert.ok(res.verificationResults.some(v => v.verified === true && v.status === 'VERIFIED'));
  });

  // ---------------------------------------------------------------------------
  // 2. Valid substitutions using active equations
  // ---------------------------------------------------------------------------
  console.log('\nCategory 2 — Valid substitutions using active equations');
  await test('2.1 Exact reproduction: a^2 + b^2 = (2026 - a - b)^2 and expansion under right-triangle + perimeter 2026', async () => {
    const prompt = 'Given a right triangle with legs a, b, hypotenuse c (a^2 + b^2 = c^2) and perimeter a + b + c = 2026, substitute c and expand.';
    const resp = `Rearranging the perimeter equation:
$$c = 2026 - a - b$$
Substituting into the right-triangle equation:
$$a^2 + b^2 = (2026 - a - b)^2$$
Expanding:
$$a^2 + b^2 = 2026^2 - 2(2026)a - 2(2026)b + a^2 + 2ab + b^2$$`;
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 0, `Expected 0 invalid, got ${JSON.stringify(res.invalidClaims)}`);
    assert.strictEqual(res.unknownClaims.length, 0);
    assert.strictEqual(res.claims.length, 3);
    for (const v of res.verificationResults) {
      assert.strictEqual(v.verified, true);
      assert.strictEqual(v.status, 'CONDITIONALLY_EQUIVALENT');
      assert.strictEqual(v.equivalence_mode, 'conditional_under_assumptions');
    }
  });

  await test('2.2 Direct Groebner/substitution check for a^2+b^2 = 2026^2-2*2026*a-2*2026*b+a^2+b^2+2*a*b', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'a^2 + b^2',
        expr2: '2026^2 - 2*2026*a - 2*2026*b + a^2 + b^2 + 2*a*b',
        variable: 'a',
        active_assumptions: [
          { equation: 'a^2 + b^2 = c^2', provenance: 'PROBLEM_EXPLICIT' },
          { equation: 'a + b + c = 2026', provenance: 'PROBLEM_EXPLICIT' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, true);
    assert.strictEqual(res.status, 'CONDITIONALLY_EQUIVALENT');
    assert.ok(Array.isArray(res.used_assumptions) && res.used_assumptions.length === 2);
  });

  await test('2.3 Two-variable system substitution: Given x + y = 10 and x^2 + y^2 = 58 => x^2 + (10 - x)^2 = 58', async () => {
    const prompt = 'Given x + y = 10 and x^2 + y^2 = 58, find x and y.';
    const resp = `From the first equation, $y = 10 - x$. Substituting into the second equation gives:
$$x^2 + (10 - x)^2 = 58$$`;
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(res.invalidClaims)}`);
    assert.ok(res.claims.length >= 2);
    assert.ok(res.verificationResults.every(v => v.verified === true && v.status === 'CONDITIONALLY_EQUIVALENT'));
  });

  // ---------------------------------------------------------------------------
  // 3. Multiple chained substitutions
  // ---------------------------------------------------------------------------
  console.log('\nCategory 3 — Multiple chained substitutions');
  await test('3.1 Three-step chain: x = y + 1, y = 2z, z = w - 3 => x = 2w - 5 and x^2 = 4w^2 - 20w + 25', async () => {
    const prompt = 'Given x = y + 1, y = 2z, and z = w - 3, express x and x^2 in terms of w.';
    const resp = `Chaining the substitutions:
$$x = 2w - 5$$
Squaring both sides:
$$x^2 = (2w - 5)^2 = 4w^2 - 20w + 25$$`;
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(res.invalidClaims)}`);
    assert.ok(res.claims.length >= 3);
    assert.ok(res.verificationResults.every(v => v.verified === true));
  });

  await test('3.2 Negative control on chained substitution: x^2 = 4w^2 - 20w + 26 MUST be rejected', async () => {
    const prompt = 'Given x = y + 1, y = 2z, and z = w - 3, express x^2 in terms of w.';
    const resp = `Chaining the substitutions gives:
$$x^2 = 4w^2 - 20w + 26$$`;
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  // ---------------------------------------------------------------------------
  // 4. Conditional equivalence with domain restrictions
  // ---------------------------------------------------------------------------
  console.log('\nCategory 4 — Conditional equivalence with domain restrictions');
  await test('4.1 Given y = (x^2 - 1)/(x - 1) with x != 1: y = x + 1 (for x != 1) passes CONDITIONALLY_EQUIVALENT', async () => {
    const prompt = 'Given y = (x^2 - 1)/(x - 1) where x != 1, simplify y.';
    const resp = `Factoring the numerator and preserving the domain restriction $x \\neq 1$:
$$y = x + 1 \\quad (x \\neq 1)$$`;
    const res = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(res.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(res.invalidClaims)}`);
    assert.strictEqual(res.claims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, true);
    assert.strictEqual(res.verificationResults[0].status, 'CONDITIONALLY_EQUIVALENT');
  });

  await test('4.2 Negative control: dropping x != 1 from assumption y = (x^2 - 1)/(x - 1) MUST be rejected as DOMAIN_RESTRICTION_MISMATCH', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'y',
        expr2: 'x + 1',
        variable: 'x',
        active_assumptions: [
          { equation: 'y = (x^2 - 1)/(x - 1)', provenance: 'PROBLEM_EXPLICIT' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.error_type, 'DOMAIN_RESTRICTION_MISMATCH');
  });

  await test('4.3 Negative control: assumption forcing denominator zero (x = 2 with y = 1/(x - 2)) MUST fail INCONSISTENT_ASSUMPTIONS', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'y',
        expr2: '1',
        variable: 'x',
        active_assumptions: [
          { equation: 'y = 1/(x - 2)', provenance: 'PROBLEM_EXPLICIT' },
          { equation: 'x = 2', provenance: 'PROBLEM_EXPLICIT' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.status, 'INCONSISTENT_ASSUMPTIONS');
  });

  // ---------------------------------------------------------------------------
  // 5. Incorrect transformations under otherwise valid assumptions
  // ---------------------------------------------------------------------------
  console.log('\nCategory 5 — Incorrect transformations under otherwise valid assumptions');
  const prompt2026 = 'Design a right triangle with positive integer side lengths a, b, c such that the perimeter is 2026.';

  await test('5.1 (a + b)^2 = a^2 + b^2 MUST be rejected despite right-triangle + perimeter constraints', async () => {
    const res = await verifyResponseClaims('Using the right-triangle constraint: $$(a + b)^2 = a^2 + b^2$$', prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  await test('5.2 Dropped factor of 2 in expansion (2026^2 - 2026a - 2026b + a^2 + 2ab + b^2) MUST be rejected', async () => {
    const res = await verifyResponseClaims('Expanding: $$a^2 + b^2 = 2026^2 - 2026a - 2026b + a^2 + 2ab + b^2$$', prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  await test('5.3 Sign blunder in substitution a^2 + b^2 = (2026 - a + b)^2 MUST be rejected', async () => {
    const res = await verifyResponseClaims('Substituting: $$a^2 + b^2 = (2026 - a + b)^2$$', prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
  });

  await test('5.4 Sign blunder in rearrangement c = 2026 - a + b MUST be rejected', async () => {
    const res = await verifyResponseClaims('Rearranging: $$c = 2026 - a + b$$', prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
  });

  // ---------------------------------------------------------------------------
  // 6. Assumption scope across multi-step derivations
  // ---------------------------------------------------------------------------
  console.log('\nCategory 6 — Assumption scope across multi-step derivations');
  await test('6.1 Local Case 1 branch assumption (x = 2) holds inside Case 1 and EXPIRES in Case 2 and Overall', async () => {
    const prompt = 'Analyze the cases for x^2 + 1 when x = 2 vs x = 3.';
    const respValid = `Case 1 (x = 2):
$$x^2 + 1 = 5$$

Case 2 (x = 3):
$$x^2 + 1 = 10$$`;
    const rOk = await verifyResponseClaims(respValid, prompt);
    assert.strictEqual(rOk.invalidClaims.length, 0, `Unexpected invalid in valid branches: ${JSON.stringify(rOk.invalidClaims)}`);
    assert.strictEqual(rOk.claims.length, 2);
    assert.ok(rOk.verificationResults.every(v => v.verified === true && v.status === 'CONDITIONALLY_EQUIVALENT'));

    // Now bleed Case 1's x=2 assumption into Case 2 / Overall conclusion -> MUST BE REJECTED!
    const respBleed = `Case 1 (x = 2):
$$x^2 + 1 = 5$$

Case 2 (x = 3):
$$x^2 + 1 = 5$$`;
    const rBleed = await verifyResponseClaims(respBleed, prompt);
    assert.strictEqual(rBleed.invalidClaims.length, 1, 'Case 1 assumption must NOT leak into Case 2!');
    assert.strictEqual(rBleed.verificationResults[1].verified, false);
  });

  await test('6.2 Unsupported assistant-introduced assumption ("Suppose ab = 0") CANNOT make (a+b)^2 = a^2 + b^2 pass', async () => {
    const res = await verifyResponseClaims('Suppose $ab = 0$. Then $$(a + b)^2 = a^2 + b^2$$', 'Simplify (a+b)^2 for arbitrary real a and b.');
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  await test('6.3 Unsupported assistant assumption ("Assume a = 0") in right-triangle problem CANNOT justify (a+b)^2 = a^2 + b^2', async () => {
    const res = await verifyResponseClaims('Assume $a = 0$. Then $$(a + b)^2 = a^2 + b^2$$', prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
  });

  await test('6.4 False universal premise ("Since sqrt(a+b)=sqrt(a)+sqrt(b), simplify...") is NEVER admitted to activeAssumptionProfile', async () => {
    const profile = extractActiveAssumptionProfile('Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).');
    assert.strictEqual(profile.assumptions.length, 0);
  });

  // ---------------------------------------------------------------------------
  // 7. Contradictory or mutually inconsistent assumptions
  // ---------------------------------------------------------------------------
  console.log('\nCategory 7 — Contradictory or mutually inconsistent assumptions');
  await test('7.1 Direct SymPy check: {x = 1, x = 2} MUST return INCONSISTENT_ASSUMPTIONS (never ex falso quodlibet)', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'x^2 + 1',
        expr2: '999',
        variable: 'x',
        active_assumptions: [
          { equation: 'x = 1', provenance: 'PROBLEM_EXPLICIT' },
          { equation: 'x = 2', provenance: 'PROBLEM_EXPLICIT' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.status, 'INCONSISTENT_ASSUMPTIONS');
  });

  await test('7.2 Linear system contradiction {a + b = 5, a + b = 7} MUST return INCONSISTENT_ASSUMPTIONS', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'a^2 + b^2',
        expr2: '999',
        variable: 'a',
        active_assumptions: [
          { equation: 'a + b = 5', provenance: 'PROBLEM_EXPLICIT' },
          { equation: 'a + b = 7', provenance: 'PROBLEM_EXPLICIT' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.status, 'INCONSISTENT_ASSUMPTIONS');
  });

  await test('7.3 End-to-end contradictory prompt ("Given x = 1 and x = 2, evaluate x^2 + 1.") rejects x^2 + 1 = 999 with INCONSISTENT_ASSUMPTIONS', async () => {
    const res = await verifyResponseClaims('From the given constraints: $$x^2 + 1 = 999$$', 'Given x = 1 and x = 2, evaluate x^2 + 1.');
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'INCONSISTENT_ASSUMPTIONS');
  });

  await test('7.4 Positivity contradiction (a = 0 when a > 0) returns INCONSISTENT_ASSUMPTIONS', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: '(a + b)^2',
        expr2: 'a^2 + b^2',
        variable: 'a',
        positive_vars: ['a', 'b'],
        active_assumptions: [{ equation: 'a = 0', provenance: 'PROBLEM_EXPLICIT' }],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.status, 'INCONSISTENT_ASSUMPTIONS');
  });

  await test('7.5 Withholding taxonomy maps INCONSISTENT_ASSUMPTIONS to clear user diagnostic', async () => {
    const diag = resolveWithholdingDecision({
      invalidClaims: [{
        claim: { claim_type: 'symbolic_equivalence', data: { expr1: 'x^2+1', expr2: '999' } },
        verification: { verified: false, status: 'INCONSISTENT_ASSUMPTIONS', error_type: 'INCONSISTENT_ASSUMPTIONS', details: 'Active assumptions are mutually contradictory.' }
      }]
    });
    assert.strictEqual(diag.overrides.diagnosticHeadline, 'Active assumptions are mutually contradictory.');
  });

  // ---------------------------------------------------------------------------
  // 8. Preservation of assumptions during recovery and response revision
  // ---------------------------------------------------------------------------
  console.log('\nCategory 8 — Preservation of assumptions during recovery and response revision');
  await test('8.1 Active assumptions survive response revision even when follow-up prompt omits constraints', async () => {
    const originalProfile = extractActiveAssumptionProfile(prompt2026);
    assert.ok(originalProfile.assumptions.length >= 2);
    assert.ok(originalProfile.assumptions.every(a => a.provenance === ASSUMPTION_PROVENANCE.PROBLEM_STRUCTURAL));

    // Simulate a revision re-verification pass with a terse prompt + preserved activeAssumptionProfile
    const revisedDraft = `Expanding the substituted Pythagorean equation:
$$a^2 + b^2 = 2026^2 - 2(2026)a - 2(2026)b + a^2 + 2ab + b^2$$`;
    const revAudit = await verifyResponseClaims(revisedDraft, 'Revise the expansion step.', null, {
      activeAssumptionProfile: originalProfile
    });
    assert.strictEqual(revAudit.invalidClaims.length, 0, `Revision dropped active assumptions: ${JSON.stringify(revAudit.invalidClaims)}`);
    assert.strictEqual(revAudit.claims.length, 1);
    assert.strictEqual(revAudit.verificationResults[0].status, 'CONDITIONALLY_EQUIVALENT');

    // Contract and proofAudit preserve activeAssumptions and equivalenceMode
    const enriched = enrichClaimsWithContract(revAudit.claims, revAudit.verificationResults, { userPrompt: prompt2026 });
    assert.ok(enriched[0].contract.activeAssumptions.length >= 2);
    assert.strictEqual(enriched[0].contract.equivalenceMode, 'conditional_under_assumptions');

    const proofAudit = buildProofAuditCertificate({
      requestId: 'test-req-8-1',
      verificationEvaluation: { state: 'VERIFIED' },
      verificationSummary: { state: 'VERIFIED', verifiedCount: 1, unknownCount: 0, rejectedCount: 0, totalCount: 1 },
      turnActiveAssumptionProfile: originalProfile
    });
    assert.ok(proofAudit.activeAssumptions.length >= 2);
  });

  await test('8.2 Safe recovery for 2026 challenge constructs certified Euclid impossibility proof that self-verifies cleanly', async () => {
    const scratch = await runCasScratchpad(prompt2026);
    assert.strictEqual(scratch.matched, true);
    const originalProfile = extractActiveAssumptionProfile(prompt2026);
    const recovery = constructSafeVerifiedResponse({
      userPrompt: prompt2026,
      casScratchpadEval: scratch,
      activeAssumptionProfile: originalProfile
    });
    assert.ok(recovery && recovery.content, 'Expected certified recovery content');
    assert.strictEqual(recovery.source, 'cas_scratchpad_pythagorean_perimeter');
    assert.ok(/1013/.test(recovery.content) && /2km\(m \+ n\)/i.test(recovery.content));

    // Re-verify the recovered response through full verificationBridge!
    const recheck = await verifyResponseClaims(recovery.content, prompt2026, null, { activeAssumptionProfile: originalProfile });
    assert.strictEqual(recheck.invalidClaims.length, 0, `Recovered proof had invalid claims: ${JSON.stringify(recheck.invalidClaims)}`);
    assert.strictEqual(recheck.unknownClaims.length, 0);
    assert.ok(recheck.claims.length >= 4);
  });

  // ---------------------------------------------------------------------------
  // 9. Exact original 2026-perimeter challenge (full derivation + CAS + proof rules)
  // ---------------------------------------------------------------------------
  console.log('\nCategory 9 — Exact original 2026-perimeter challenge');
  await test('9.1 CAS scratchpad proves perimeter 2026 impossible (1013 prime) AND perimeter 30 possible ((5,12,13))', async () => {
    const s2026 = await runCasScratchpad(prompt2026);
    const r2026 = s2026.results.find(r => r.operation === 'pythagorean_perimeter');
    assert.ok(r2026 && r2026.ok);
    assert.strictEqual(r2026.exists, false);
    assert.strictEqual(r2026.half_perimeter, 1013);
    assert.strictEqual(r2026.half_perimeter_is_prime, true);

    const s30 = await runCasScratchpad('Find a right triangle with positive integer side lengths and perimeter 30.');
    const r30 = s30.results.find(r => r.operation === 'pythagorean_perimeter');
    assert.ok(r30 && r30.ok);
    assert.strictEqual(r30.exists, true);
    assert.deepStrictEqual(r30.solutions, [[5, 12, 13]]);
  });

  await test('9.2 Full 2026 derivation (substitution + expansion + Euclid parameterization + 1013 prime) passes 100% VERIFIED', async () => {
    const fullProof = `Let the right triangle have positive integer side lengths $a, b, c$ with hypotenuse $c$:
1. Right-triangle condition:
$$a^2 + b^2 = c^2$$
2. Perimeter condition:
$$a + b + c = 2026$$

Rearranging the perimeter equation:
$$c = 2026 - a - b$$
Substituting into the right-triangle equation:
$$a^2 + b^2 = (2026 - a - b)^2$$
Expanding:
$$a^2 + b^2 = 2026^2 - 2(2026)a - 2(2026)b + a^2 + 2ab + b^2$$

Now apply the Pythagorean parameterization for positive integers $k \\ge 1$, $m > n \\ge 1$, $\\gcd(m, n) = 1$, and opposite parity:
$$a = k(m^2 - n^2), \\quad b = 2kmn, \\quad c = k(m^2 + n^2)$$
Then the perimeter is:
$$a + b + c = k(m^2 - n^2) + 2kmn + k(m^2 + n^2) = 2km(m + n)$$
Setting this equal to 2026:
$$2km(m + n) = 2026$$
$$km(m + n) = 1013$$
Since $1013$ is prime and both $m \\ge 2$ and $m + n \\ge 3$ are integers greater than $1$, no positive integer solution exists.
$$\\boxed{\\text{No positive integer-sided right triangle can have perimeter } 2026}$$`;
    const res = await verifyResponseClaims(fullProof, prompt2026);
    assert.strictEqual(res.invalidClaims.length, 0, `Unexpected invalid: ${JSON.stringify(res.invalidClaims)}`);
    assert.strictEqual(res.unknownClaims.length, 0, `Unexpected unknown: ${JSON.stringify(res.unknownClaims)}`);
    assert.ok(res.claims.length >= 8);
    assert.ok(res.claims.some(c => c.claim_type === 'pythagorean_perimeter'));
    assert.ok(res.claims.some(c => c.claim_type === 'primality' && c.data.number === '1013'));
  });

  await test('9.3 Rejects invalid general perimeter-divisibility-by-4 rule', async () => {
    const bogusRuleResp = 'The perimeter of every integer right triangle must be divisible by 4. Since 2026 is not divisible by 4, no positive integer right triangle exists with perimeter 2026.';
    const res = await verifyResponseClaims(bogusRuleResp, prompt2026);
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'INVALID_PROOF_RULE');
  });

  await test('9.4 Rejects fabricated triple for perimeter 2026 AND rejects false impossibility for perimeter 30', async () => {
    const fakeTripleResp = 'A valid integer right triangle with perimeter 2026 is $(600, 626, 800)$.';
    const rFake = await verifyResponseClaims(fakeTripleResp, prompt2026);
    assert.strictEqual(rFake.invalidClaims.length, 1);
    assert.strictEqual(rFake.verificationResults[0].status, 'INCORRECT_DIOPHANTINE_SOLUTION');

    const falseImpResp = 'No positive integer right triangle exists with perimeter 30.';
    const rFalseImp = await verifyResponseClaims(falseImpResp, 'Find a right triangle with positive integer side lengths and perimeter 30.');
    assert.strictEqual(rFalseImp.invalidClaims.length, 1);
    assert.strictEqual(rFalseImp.verificationResults[0].status, 'INCORRECT_IMPOSSIBILITY_CLAIM');
  });

  // ---------------------------------------------------------------------------
  // 10. Negative controls ensuring invalid algebra is never accepted
  // ---------------------------------------------------------------------------
  console.log('\nCategory 10 — Negative controls ensuring invalid algebra is never accepted');
  await test('10.1 Invalid fresh parameterization (swapped legs/hypotenuse) fails requires_identity_check and is rejected', async () => {
    const res = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'a + b + c',
        expr2: '2*k*m*(m + n)',
        variable: 'a',
        active_assumptions: [
          { equation: 'a = k*(m^2 + n^2)', provenance: 'FRESH_AUXILIARY_DEFINITION', requires_identity_check: true, target_constraint: 'a^2 + b^2 = c^2' },
          { equation: 'b = 2*k*m*n', provenance: 'FRESH_AUXILIARY_DEFINITION', requires_identity_check: true, target_constraint: 'a^2 + b^2 = c^2' },
          { equation: 'c = k*(m^2 - n^2)', provenance: 'FRESH_AUXILIARY_DEFINITION', requires_identity_check: true, target_constraint: 'a^2 + b^2 = c^2' }
        ],
        forceSympy: true
      }
    });
    assert.strictEqual(res.verified, false);
    assert.strictEqual(res.status, 'NON_EQUIVALENT');
  });

  await test('10.2 Classic algebra blunders remain strictly NON_EQUIVALENT', async () => {
    const cases = [
      { expr1: '(x - 2)^2', expr2: 'x^2 - 4', variable: 'x' },
      { expr1: 'sqrt(x^2 + y^2)', expr2: 'x + y', variable: 'x' },
      { expr1: '1/(a + b)', expr2: '1/a + 1/b', variable: 'a' }
    ];
    for (const tc of cases) {
      const r = await runDeterministicVerification({
        domain: 'algebra',
        claim_type: 'symbolic_equivalence',
        data: { ...tc, forceSympy: true }
      });
      assert.strictEqual(r.verified, false, `Blunder ${tc.expr1} = ${tc.expr2} must be rejected`);
      assert.strictEqual(r.status, 'NON_EQUIVALENT');
    }
  });

  await test('10.3 Goal identity in "Prove that (a+b)^2 = a^2 + b^2" is NEVER turned into an active assumption', async () => {
    const res = await verifyResponseClaims('Therefore $$(a + b)^2 = a^2 + b^2$$', 'Prove that (a+b)^2 = a^2 + b^2.');
    assert.strictEqual(res.invalidClaims.length, 1);
    assert.strictEqual(res.verificationResults[0].verified, false);
    assert.strictEqual(res.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  await test('10.4 Questioned step in "Given a^2+b^2=c^2, is the step (a+b)^2 = a^2+b^2 valid?" NEVER enters activeAssumptions', async () => {
    const qPrompt = 'Given a right triangle with positive side lengths $a, b, c$ ($a^2 + b^2 = c^2$), is the algebraic step $(a + b)^2 = a^2 + b^2$ valid? Explain why or why not.';
    const prof = extractActiveAssumptionProfile(qPrompt);
    assert.ok(prof.assumptions.some(a => a.equation.replace(/\s+/g, '') === 'a^2+b^2=c^2'));
    assert.ok(!prof.assumptions.some(a => a.equation.replace(/\s+/g, '').includes('(a+b)^2')), `Questioned step leaked into activeAssumptions: ${JSON.stringify(prof.assumptions)}`);
    // If an assistant wrongly endorses the questioned step, verifier MUST reject it!
    const badEndorse = await verifyResponseClaims('Yes, this step is valid: $$(a + b)^2 = a^2 + b^2$$', qPrompt);
    assert.strictEqual(badEndorse.invalidClaims.length, 1);
    assert.strictEqual(badEndorse.verificationResults[0].verified, false);
    assert.strictEqual(badEndorse.verificationResults[0].status, 'NON_EQUIVALENT');
  });

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  try { shutdownVerifierPool(); } catch (_) {}
  try { shutdownCasScratchpadWorker(); } catch (_) {}
  process.exit(failed > 0 ? 1 : 0);
})();
