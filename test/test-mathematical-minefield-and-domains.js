/**
 * Regression & adversarial test suite for:
 * 1. "The Mathematical Minefield" multi-part domain + piecewise removable-hole problem (PY-8d55ce6e)
 * 2. Shifted linear domain bounds (x > 3, a < x < b) and domain-scoped counterexamples in algebra_verifier.py
 * 3. Tool handoff domain restriction sanitization
 * 4. Implicit differentiation operator guard (d/dx(x) = d/dx(e^y), d/dx(e^y) = e^y dy/dx)
 * 5. Educational "why" explanations in verifiedTruthSynthesizer and withholdingTaxonomy
 */
const assert = require('assert');
const { evaluateSpecialistAssist } = require('../server/specialistAssist');
const { buildToolHandoffContract } = require('../server/toolHandoffBuilder');
const { extractClaims, verifyResponseClaims, runDeterministicVerification } = require('../server/verificationBridge');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { toCleanMathDisplay } = require('../server/verifiedTruthSynthesizer');
const { resolveWithholdingDecision, getSafeWithholding, WITHHOLDING_REASONS } = require('../server/withholdingTaxonomy');

const MINEFIELD_PROMPT = `Pythos Stress Test — The Mathematical Minefield
High difficulty · Adversarial
Determine the complete real domain and solve for all real values of $x$:
\\[ \\ln\\Bigl(\\frac{\\sqrt{x^2-5x+6}}{x-2}\\Bigr) = \\ln(\\sqrt{x-3}) \\]
Subject to:
\\[ f(x)=\\begin{cases} \\frac{x^2-5x+6}{x-2}, & x\\neq 2\\\\ -1, & x=2 \\end{cases} \\]
Additional requirements:
1. Preserve all original domain restrictions.
2. Identify any removable discontinuities.
3. Do not cancel factors before recording restrictions.
4. Verify every candidate solution in the original equation.
5. Explain why squaring or simplifying cannot introduce invalid solutions.`;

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
  console.log('=== Regression Suite: Mathematical Minefield, Shifted Domains & Explanatory Diagnostics ===');

  let minefieldSpecialistEval = null;
  await runTest('1. Specialist Assist solves Mathematical Minefield real domain, excluded root, and piecewise hole', async () => {
    minefieldSpecialistEval = await evaluateSpecialistAssist(MINEFIELD_PROMPT);
    assert.strictEqual(minefieldSpecialistEval.matched, true, 'specialistAssist should match Mathematical Minefield');
    const res = minefieldSpecialistEval.result;
    assert.strictEqual(res.status, 'VERIFIED');
    assert.strictEqual(res.exactResult, 'NO_REAL_SOLUTION');
    assert.strictEqual(res.realDomain, 'x > 3');
    assert.ok(Array.isArray(res.excludedCandidates) && res.excludedCandidates.some(c => String(c.value) === '3'), 'Excluded candidate x=3 must be reported');
    assert.ok(res.piecewiseAnalysis && String(res.piecewiseAnalysis.point) === '2', 'Piecewise point x=2 should be analyzed');
    assert.strictEqual(String(res.piecewiseAnalysis.limitValue).trim(), '-1');
    assert.strictEqual(String(res.piecewiseAnalysis.definedValue).trim(), '-1');
    assert.strictEqual(res.piecewiseAnalysis.holeFilledByPiecewise, true);
  });

  await runTest('2. toolHandoffBuilder emits clean domain restrictions without raw LaTeX/prompt leakage', () => {
    const handoff = buildToolHandoffContract({
      userPrompt: MINEFIELD_PROMPT,
      classification: { problemDomain: 'ALGEBRA', problemSubtype: 'EQUATION_SOLVING' },
      specialistEval: minefieldSpecialistEval
    });
    assert.ok(handoff, 'Expected non-null handoff contract');
    const restr = handoff.domainRestrictions || [];
    assert.ok(restr.length > 0, 'Expected non-empty clean domainRestrictions');
    for (const r of restr) {
      assert.ok(!String(r).includes('cases') && !String(r).includes('\\\\') && !String(r).includes('\n'), `Leaky domain restriction: ${r}`);
      assert.ok(String(r).length <= 120, `Overlong restriction string: ${r}`);
    }
  });

  await runTest('3. Shifted linear bounds (x > 3 pass, x > 1 fail with domain counterexample, unconditioned fail, interior pole fail)', async () => {
    const passShift = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'sqrt((x-2)*(x-3))',
        expr2: 'sqrt(x-2)*sqrt(x-3)',
        condition: 'x > 3',
        domain_assumptions: 'real'
      }
    });
    assert.strictEqual(passShift.verified, true, `Expected x > 3 conditional equivalence to pass: ${JSON.stringify(passShift)}`);
    assert.strictEqual(passShift.status, 'CONDITIONALLY_EQUIVALENT');

    const failBadBound = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'sqrt((x-2)*(x-3))',
        expr2: 'sqrt(x-2)*sqrt(x-3)',
        condition: 'x > 1',
        domain_assumptions: 'real'
      }
    });
    assert.strictEqual(failBadBound.verified, false, 'Under x > 1 (contains 1 < x < 2), sqrt split is FALSE');
    assert.strictEqual(failBadBound.status, 'NON_EQUIVALENT');
    assert.ok(/x\s*=\s*1\.5/.test(failBadBound.details || ''), `Counterexample should stay inside x > 1: ${failBadBound.details}`);

    const failUncond = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: 'sqrt((x-2)*(x-3))',
        expr2: 'sqrt(x-2)*sqrt(x-3)',
        domain_assumptions: 'real'
      }
    });
    assert.strictEqual(failUncond.verified, false, 'Unconditioned real sqrt split must fail');

    const failInteriorHole = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: '(x-5)/(x-5)',
        expr2: '1',
        condition: 'x > 3',
        domain_assumptions: 'real'
      }
    });
    assert.strictEqual(failInteriorHole.verified, false, 'Pole at x=5 inside x>3 must not cancel silently');
    assert.strictEqual(failInteriorHole.error_type, 'DOMAIN_RESTRICTION_MISMATCH');
  });

  await runTest('4. Verification bridge verifies valid Mathematical Minefield derivation without Pattern 5c piecewise poisoning', async () => {
    const validProof = [
      'First determine the original domain of $\\ln\\left(\\frac{\\sqrt{x^2-5x+6}}{x-2}\\right) = \\ln(\\sqrt{x-3})$.',
      'Factoring gives $x^2 - 5x + 6 = (x - 2)(x - 3)$, and requiring $x \\neq 2$, $x - 3 > 0$, and $\\frac{\\sqrt{x^2-5x+6}}{x-2} > 0$ yields the real domain $x > 3$.',
      'For $x > 3$, $\\sqrt{(x-2)(x-3)} = \\sqrt{x-2}\\sqrt{x-3}$, so $\\frac{\\sqrt{x^2-5x+6}}{x-2} = \\frac{\\sqrt{x-3}}{\\sqrt{x-2}}$.',
      'Equating arguments inside the injective logarithm gives $x = 3$ as the only algebraic candidate, which violates $x > 3$ because $\\ln(0)$ is undefined.',
      'For $f(x)$, $\\lim_{x \\to 2} \\frac{x^2-5x+6}{x-2} = -1 = f(2)$, so $x = 2$ is a removable discontinuity filled by the piecewise definition.',
      '$$\\boxed{\\text{No solution}}$$'
    ].join('\n\n');

    const vr = await verifyResponseClaims(validProof, MINEFIELD_PROMPT);
    assert.strictEqual(vr.invalidClaims.length, 0, `Unexpected invalid claims: ${JSON.stringify(vr.invalidClaims)}`);
  });

  await runTest('5. safeResponseConstructor NO_REAL_SOLUTION recovery defers to rich SPECIALIST_CAS_RECOVERY, formats clean single-line LaTeX, and passes re-verification', async () => {
    const cleaned = toCleanMathDisplay('log(\n((sqrt(x^2-5*x+6))/(x-2))\n)\n=\nlog(sqrt(x-3))');
    assert.ok(!cleaned.includes('\n'), `toCleanMathDisplay must never emit newlines: ${cleaned}`);
    assert.ok(!/(?<![\\a-zA-Z])sqrt\(/.test(cleaned), `Raw sqrt() must convert to \\sqrt{}: ${cleaned}`);
    assert.ok(cleaned.includes('\\frac{\\sqrt{x^2-5x+6}}{x-2}') && cleaned.includes('\\ln('), `Expected clean LaTeX fraction & ln: ${cleaned}`);

    const safe = constructSafeVerifiedResponse({
      userPrompt: MINEFIELD_PROMPT,
      preflightToolResult: {
        tool: 'solve_geometry',
        status: 'VERIFIED',
        operation: 'ROOT_SOLVING',
        expression: 'log(((sqrt(x^2-5*x+6))/(x-2)))=log(sqrt(x-3))',
        result: 'NO_REAL_SOLUTION'
      },
      specialistEval: minefieldSpecialistEval,
      verificationSummary: { claims: [], invalidClaims: [], unknownClaims: [] }
    });
    assert.ok(safe && safe.content, 'Expected safe verified recovery response');
    assert.strictEqual(safe.source, 'SPECIALIST_CAS_RECOVERY');
    for (const line of safe.content.split('\n')) {
      if (!line.trim().startsWith('$$')) {
        assert.strictEqual((line.match(/\$/g) || []).length % 2, 0, `Unclosed inline $ on line: ${line}`);
      }
    }
    assert.ok(safe.content.includes('\\infty') || safe.content.includes('x > 3'), 'Recovery must include real domain');
    assert.ok(safe.content.includes('x = 3') && /logarithm/i.test(safe.content), 'Recovery must explain why x = 3 fails');
    assert.ok(safe.content.includes('x = 2') && /removable/i.test(safe.content), 'Recovery must explain piecewise hole at x = 2');
    assert.ok(safe.content.includes('\\boxed{\\text{No solution}}'));

    const reAudit = await verifyResponseClaims(safe.content, MINEFIELD_PROMPT);
    assert.strictEqual(reAudit.invalidClaims.length, 0, `Recovered safe response must re-verify cleanly: ${JSON.stringify(reAudit.invalidClaims)}`);

    // Multiline equation in prompt must still re-verify cleanly without mistaking the original equation for a universal identity
    const multilinePrompt = MINEFIELD_PROMPT.replace(') = \\ln', ')\n= \\ln');
    const spMl = await evaluateSpecialistAssist(multilinePrompt);
    const safeMl = constructSafeVerifiedResponse({ userPrompt: multilinePrompt, specialistEval: spMl });
    const reAuditMl = await verifyResponseClaims(safeMl.content, multilinePrompt);
    assert.strictEqual(reAuditMl.invalidClaims.length, 0, `Multiline prompt recovery must re-verify cleanly: ${JSON.stringify(reAuditMl.invalidClaims)}`);
  });

  await runTest('6. Implicit differentiation guard skips d/dx(x)=d/dx(e^y) operator equality while verifying d/dx(e^y)=e^y dy/dx and rejecting wrong 2 e^y dy/dx', async () => {
    const impText = 'Differentiating both sides implicitly with respect to $x$:\n\\[ \\frac{d}{dx}(x) = \\frac{d}{dx}(e^y) \\]\n\\[ 1 = e^y \\frac{dy}{dx} \\]\nAnd writing the chain-rule step explicitly: $\\frac{d}{dx}(e^y) = e^y \\frac{dy}{dx}$.';
    const vr = await verifyResponseClaims(impText, 'Find dy/dx by implicit differentiation if x = e^y.');
    const badDeriv = vr.invalidClaims.filter(c => c.claim?.claim_type === 'derivative');
    assert.strictEqual(badDeriv.length, 0, `Should verify true implicit step and skip operator equality: ${JSON.stringify(badDeriv)}`);

    const badImp = await verifyResponseClaims(
      'Differentiating implicitly: $\\frac{d}{dx}(e^y) = 2 e^y \\frac{dy}{dx}$.',
      'Find dy/dx by implicit differentiation if x = e^y.'
    );
    assert.ok(badImp.invalidClaims.some(c => c.claim?.claim_type === 'derivative'), 'Wrong implicit derivative 2*e^y*(dy/dx) must still be caught');
  });

  await runTest('7. withholdingTaxonomy gives educational why explanations for NON_EQUIVALENT, DOMAIN_RESTRICTION_MISMATCH, and non-elementary UNKNOWN', () => {
    const nonEqDec = resolveWithholdingDecision({
      lastUserText: 'Simplify sqrt(x^2-5x+6)/(x-2)',
      invalidClaims: [{
        claim: { claim_type: 'symbolic_equivalence', data: { expr1: 'sqrt((x-2)*(x-3))', expr2: 'sqrt(x-2)*sqrt(x-3)' } },
        verification: {
          verified: false,
          status: 'NON_EQUIVALENT',
          error_type: 'NON_EQUIVALENT_EXPRESSIONS',
          details: 'Expressions sqrt((x-2)*(x-3)) and sqrt(x-2)*sqrt(x-3) are not algebraically equivalent over the real domain. Counterexample in real domain: x=1.5 (LHS=0.866025, RHS=-0.866025).'
        }
      }]
    });
    assert.strictEqual(nonEqDec.reason, WITHHOLDING_REASONS.CLAIM_NOT_VERIFIED);
    const nonEqW = getSafeWithholding(nonEqDec.reason, nonEqDec.overrides);
    assert.ok(nonEqW.explanation.includes('x=1.5'), `Should surface counterexample: ${nonEqW.explanation}`);

    const domDec = resolveWithholdingDecision({
      lastUserText: 'Simplify (x^2-9)/(x-3) = x+3',
      invalidClaims: [{
        claim: { claim_type: 'symbolic_equivalence', data: { expr1: '(x^2-9)/(x-3)', expr2: 'x+3' } },
        verification: {
          verified: false,
          status: 'NON_EQUIVALENT',
          error_type: 'DOMAIN_RESTRICTION_MISMATCH',
          domain_restrictions: ['x != 3']
        }
      }]
    });
    const domW = getSafeWithholding(domDec.reason, domDec.overrides);
    assert.ok(/x != 3/.test(domW.explanation) && /restriction/i.test(domW.explanation), `Should explain dropped domain restriction: ${domW.explanation}`);

    const unkDec = resolveWithholdingDecision({
      lastUserText: 'Integrate e^(x^2)',
      unknownClaims: [{
        claim: { claim_type: 'integral' },
        verification: { verified: false, status: 'UNKNOWN', reason: 'Integral has no elementary closed-form antiderivative' }
      }]
    });
    const unkW = getSafeWithholding(unkDec.reason, unkDec.overrides);
    assert.ok(/elementary/i.test(unkW.headline) && /closed form/i.test(unkW.explanation), `Should explain closed-form impossibility: ${unkW.explanation}`);
  });

  console.log(`\nRESULTS: ${passed}/${passed + failed} PASSED`);
  process.exit(failed > 0 ? 1 : 0);
})();
