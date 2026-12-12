/**
 * Regression test suite for verified "No solution" handling, trig notation/identities,
 * bare-equation multi-turn routing, and all bug clusters from production bundle 2026-12-11.
 */
const assert = require('assert');
const { extractClaims, verifyResponseClaims } = require('../server/verificationBridge');
const { evaluateSpecialistAssist } = require('../server/specialistAssist');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { classifyStudentIntent, isMathematicalExpression } = require('../server/studentIntentClassifier');
const { buildEffectivePrompt } = require('../server/contextManager');
const { sanitizeForPrivacy } = require('../server/reportService');
const { sanitizeMemoryString } = require('../server/memoryService');
const { resolveWithholdingDecision, WITHHOLDING_REASONS } = require('../server/withholdingTaxonomy');
const { evaluateEquationCandidate } = require('../server/studentWorkEvaluator');

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err.stack || err.message}`);
    failed++;
  }
}

(async () => {
  console.log('=== Regression Suite: No-Solution, Trig Equations & Bundle Fixes ===');

  await runTest('extractClaims does not extract bogus X = 4 from 2\\sin^2 X = 4\\sin X - 6 or x = 1 from cos^2 x + sin^2 x = 1', () => {
    const claims1 = extractClaims('We solve $2\\sin^2 X = 4\\sin X - 6$ and find no real roots. $\\boxed{\\text{No solution}}$', '2sin²X=4sinX-6');
    for (const c of claims1) {
      if (c.claim_type === 'equation_solution') {
        assert.ok(!c.data.proposed_solutions.includes(4) && !c.data.proposed_solutions.includes('4'), 'Must not extract bogus root 4');
      }
    }
    const claims2 = extractClaims('Recall cos^2 x + sin^2 x = 1.', '4sin²(x)+4cos(x)-5=0');
    for (const c of claims2) {
      if (c.claim_type === 'equation_solution') {
        assert.ok(!c.data.proposed_solutions.includes(1) && !c.data.proposed_solutions.includes('1'), 'Must not extract bogus root x=1 from sin^2 x = 1');
      }
    }
  });

  await runTest('specialistAssist solves 2sin²X=4sinX-6 as VERIFIED NO_REAL_SOLUTION', async () => {
    const res = await evaluateSpecialistAssist('2sin²X=4sinX-6', []);
    assert.strictEqual(res.matched, true);
    assert.strictEqual(res.result.status, 'VERIFIED');
    assert.strictEqual(res.result.exactResult, 'NO_REAL_SOLUTION');
    assert.ok(res.contextString.includes('NO_REAL_SOLUTION'));
  });

  await runTest('specialistAssist solves mixed-family 4sin²(x)+4cos(x)-5=0 via Pythagorean substitution', async () => {
    const res = await evaluateSpecialistAssist('4sin²(x)+4cos(x)-5=0', []);
    assert.strictEqual(res.matched, true);
    assert.strictEqual(res.result.status, 'VERIFIED');
    assert.strictEqual(res.result.operation, 'TRIG_POLYNOMIAL_ROOTS');
    assert.strictEqual(res.result.substitution, 't = cos(x)');
    assert.deepStrictEqual(res.result.admissible_t_roots, [0.5]);
  });

  await runTest('specialistAssist solves product trig equation sin(x)cos(x)=√(2)/4 symbolically', async () => {
    const res = await evaluateSpecialistAssist('sin(x)cos(x)=√(2)/4', []);
    assert.strictEqual(res.matched, true);
    assert.strictEqual(res.result.status, 'VERIFIED');
    assert.strictEqual(res.result.operation, 'TRIG_SOLVESET_GENERAL');
    assert.ok(res.result.exactResult.includes('pi*(k + 1/8)'));
  });

  await runTest('verifyResponseClaims + constructSafeVerifiedResponse deliver verified No Solution on 2sin²X=4sinX-6', async () => {
    const prompt = '2sin²X=4sinX-6';
    const goodResp = 'Let u = \\sin X. Then 2u^2 - 4u + 6 = 0, so \\Delta = (-4)^2 - 4(2)(6) = -32 < 0. \\boxed{\\text{No real solution}}';
    const vrGood = await verifyResponseClaims(goodResp, prompt);
    assert.strictEqual(vrGood.invalidClaims.length, 0);
    assert.strictEqual(vrGood.verificationResults[0].verified, true);
    assert.strictEqual(vrGood.verificationResults[0].no_solution, true);

    const badResp = 'Solving gives X = 1.';
    const spec = await evaluateSpecialistAssist(prompt, []);
    const vrBad = await verifyResponseClaims(badResp, prompt);
    assert.ok(vrBad.invalidClaims.length > 0);
    const rec = constructSafeVerifiedResponse({
      userPrompt: prompt,
      specialistEval: spec,
      claims: vrBad.claims,
      verificationResults: vrBad.verificationResults,
      invalidClaims: vrBad.invalidClaims
    });
    assert.ok(rec && rec.content, 'Should construct safe No Solution response');
    assert.ok(rec.content.includes('\\boxed{\\text{No solution}}'));
  });

  await runTest('PY-50052a4e: sin(x)cos(x)=√(2)/4 resets context and classifies as NEW_PROBLEM after withheld 4sin²(x)+4cos(x)-5=0', () => {
    assert.strictEqual(isMathematicalExpression('sin(x)cos(x)'), true);
    const msgs = [
      { role: 'user', content: '4sin²(x)+4cos(x)-5=0' },
      { role: 'assistant', content: 'I caught a mathematical snag I couldn\'t resolve automatically.' },
      { role: 'user', content: 'sin(x)cos(x)=√(2)/4' }
    ];
    const eff = buildEffectivePrompt(msgs);
    assert.strictEqual(eff, 'sin(x)cos(x)=√(2)/4');

    const cls = classifyStudentIntent('sin(x)cos(x)=√(2)/4', msgs.slice(0, 2), {
      active: { originalPrompt: '4sin²(x)+4cos(x)-5=0', activeExpression: '4*(sin(x))^2+4*cos(x)-5=0', isCompleted: false }
    });
    assert.strictEqual(cls.intent, 'NEW_PROBLEM');
  });

  await runTest('PY-061f19dc: Decimal floats are never redacted as [REDACTED_PHONE] while real phone numbers are', () => {
    const mathSample = 'Substituting a = 4.242640687119285 (sqrt(18)) gives 4.2426406871.';
    assert.strictEqual(sanitizeForPrivacy(mathSample), mathSample);
    assert.strictEqual(sanitizeMemoryString(mathSample), mathSample);

    assert.strictEqual(sanitizeForPrivacy('Call me at (555) 123-4567 or 555-123-4567'), 'Call me at [REDACTED_PHONE] or [REDACTED_PHONE]');
    assert.strictEqual(sanitizeMemoryString('Text 555-123-4567'), 'Text [REDACTED_PHONE]');
  });

  await runTest('PY-f14b5e47 & PY-5019266f: IMAGE_UNVERIFIABLE does not mask explicit CAS domain or non-equivalence errors', () => {
    const domainDec = resolveWithholdingDecision({
      lastUserText: 'Answer please',
      hasImages: true,
      invalidClaims: [{
        claim: { claim_type: 'symbolic_equivalence', raw_match: '\\sqrt{a}\\sqrt{a}=a' },
        verification: {
          verified: false,
          status: 'NON_EQUIVALENT',
          error_type: 'DOMAIN_RESTRICTION_MISMATCH',
          domain_restrictions: ['a >= 0'],
          details: 'Expressions sqrt(a)*sqrt(a) and a simplify to the same form except for domain restriction(s) [a >= 0].'
        }
      }]
    });
    assert.strictEqual(domainDec.reason, WITHHOLDING_REASONS.UNDEFINED_EXPRESSION);

    const nonEqDec = resolveWithholdingDecision({
      lastUserText: 'Please inspect and help me with this problem.',
      hasImages: true,
      invalidClaims: [{
        claim: { claim_type: 'equation_solution' },
        verification: {
          verified: false,
          status: 'NON_EQUIVALENT',
          error_type: 'NON_EQUIVALENT_EXPRESSIONS',
          details: 'Expressions ((x^2 - 5*x + 6)/(x - 2)) and x + 1 are not algebraically equivalent.'
        }
      }]
    });
    assert.notStrictEqual(nonEqDec.reason, WITHHOLDING_REASONS.IMAGE_UNVERIFIABLE);

    const genuineVisualDec = resolveWithholdingDecision({
      lastUserText: 'Find angle x',
      hasImages: true,
      auditText: 'missing measurement on diagram triangle side'
    });
    assert.strictEqual(genuineVisualDec.reason, WITHHOLDING_REASONS.IMAGE_UNVERIFIABLE);
  });

  await runTest('PY-061f19dc: evaluateEquationCandidate bails cleanly instead of emitting NaN on multi-variable identity', () => {
    const res = evaluateEquationCandidate('5√(2)', '(a+b)^2 = a^2 + 2*ab + b^2', '(a+b)^2 = a^2 + 2*ab + b^2');
    if (res !== null) {
      assert.ok(!String(res.details).includes('NaN') && !String(res.preferredResponse).includes('NaN'), 'Must never emit NaN');
    }
  });

  await runTest('PY-0ed550d8: Radicals/coefficients do not extract false sqrt(2) = 3 claim', () => {
    const claims = extractClaims(
      'Notice \\sqrt{18} = 3\\sqrt{2}, so the coefficient of sqrt(2) is 3 and sqrt(2) = 3\\sqrt{2}/3. Also 3\\sqrt{2} + 2\\sqrt{2} = 5\\sqrt{2}.',
      '3√2+2√2 so 5√2'
    );
    const badSqrt = claims.find(c => c.claim_type === 'arithmetic' && c.data?.operation === 'sqrt' && c.data?.proposed_value === 3);
    assert.strictEqual(badSqrt, undefined, 'Must not misparse sqrt(2) = 3');
  });

  await runTest('PY-d1f598c7 & PY-01d7a4e6: Boxed integral & derivative with \\underbrace do not leak unmatched braces or misclassify integral as derivative', async () => {
    const text1 = '\\[\\frac{d}{dx}\\bigl[x\\,\\ln x\\bigr] = \\underbrace{1}_{\\frac{d}{dx}x}\\cdot\\ln x + x\\cdot\\frac{1}{x} = \\ln x + 1.\\]';
    const vr1 = await verifyResponseClaims(text1, 'Differentiate f(x)=x^x, x>0.');
    for (const v of vr1.verificationResults) {
      assert.ok(!String(v.reason || '').includes("unmatched '}'"), `Should not hit unmatched brace error: ${v.reason}`);
    }

    const text2 = 'Since \\(\\frac{d}{dx} e^x = e^x\\), we have \\(\\int e^x\\,dx = e^x + C\\).\n\nFinal result:\n\\[\\boxed{\\int e^{x}\\,dx = e^{x}+C}\\]';
    const vr2 = await verifyResponseClaims(text2, 'Since derivative of e^x is e^x, its integral must also be e^x. Prove this.');
    assert.strictEqual(vr2.invalidClaims.length, 0);
    assert.strictEqual(vr2.unknownClaims.length, 0, `Unexpected unknown claims: ${JSON.stringify(vr2.unknownClaims)}`);
  });

  console.log(`\nRESULTS: ${passed}/${passed + failed} PASSED`);
  process.exit(failed > 0 ? 1 : 0);
})();
