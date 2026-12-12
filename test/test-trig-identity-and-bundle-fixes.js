/**
 * Regression suite for trigonometric identity proof verification, IDENTITY_VERIFICATION
 * specialist pre-flight, and remaining bundle fixes (PY-963df965, PY-bc5f4ea1, PY-94733c2a,
 * PY-59257ad2, PY-8f014213).
 */
const assert = require('assert');
const { extractClaims, verifyResponseClaims } = require('../server/verificationBridge');
const { evaluateSpecialistAssist } = require('../server/specialistAssist');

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
  console.log('=== Regression Suite: Trig Identities & Production Log Fixes ===');

  const identityProofCases = [
    [
      'Prove that \\tan x + \\cot x = \\sec x \\csc x',
      '\\[\\tan x + \\cot x = \\frac{\\sin x}{\\cos x} + \\frac{\\cos x}{\\sin x} = \\frac{\\sin^2 x + \\cos^2 x}{\\sin x \\cos x} = \\frac{1}{\\sin x \\cos x} = \\sec x \\csc x\\]'
    ],
    [
      'Prove \\frac{\\sin x}{1 + \\cos x} + \\frac{1 + \\cos x}{\\sin x} = 2\\csc x',
      '\\[\\frac{\\sin x}{1+\\cos x} + \\frac{1+\\cos x}{\\sin x} = \\frac{\\sin^2 x + (1+\\cos x)^2}{\\sin x(1+\\cos x)} = \\frac{\\sin^2 x + 1 + 2\\cos x + \\cos^2 x}{\\sin x(1+\\cos x)} = \\frac{2 + 2\\cos x}{\\sin x(1+\\cos x)} = \\frac{2(1+\\cos x)}{\\sin x(1+\\cos x)} = \\frac{2}{\\sin x} = 2\\csc x\\]'
    ],
    [
      'Prove \\frac{\\cos x}{1 - \\sin x} = \\sec x + \\tan x',
      '\\[\\frac{\\cos x}{1-\\sin x} = \\frac{\\cos x(1+\\sin x)}{1-\\sin^2 x} = \\frac{\\cos x(1+\\sin x)}{\\cos^2 x} = \\frac{1+\\sin x}{\\cos x} = \\sec x + \\tan x\\]'
    ],
    [
      'Prove \\frac{1 - \\cos^2 x}{1 - \\cos x} = 1 + \\cos x',
      '\\[\\frac{1-\\cos^2 x}{1-\\cos x} = \\frac{(1-\\cos x)(1+\\cos x)}{1-\\cos x} = 1 + \\cos x\\]'
    ],
    [
      'Prove 1 + \\tan^2 x = \\sec^2 x',
      '\\[1 + \\tan^2 x = 1 + \\frac{\\sin^2 x}{\\cos^2 x} = \\frac{\\cos^2 x + \\sin^2 x}{\\cos^2 x} = \\frac{1}{\\cos^2 x} = \\sec^2 x\\]'
    ],
    [
      'Prove \\frac{\\sin(2x)}{1 + \\cos(2x)} = \\tan x',
      '\\[\\frac{\\sin(2x)}{1+\\cos(2x)} = \\frac{2\\sin x\\cos x}{2\\cos^2 x} = \\frac{\\sin x}{\\cos x} = \\tan x\\]'
    ],
    [
      'Prove \\cos^4 x - \\sin^4 x = \\cos(2x)',
      '\\[\\cos^4 x - \\sin^4 x = (\\cos^2 x - \\sin^2 x)(\\cos^2 x + \\sin^2 x) = (\\cos^2 x - \\sin^2 x)(1) = \\cos(2x)\\]'
    ]
  ];

  for (const [prompt, resp] of identityProofCases) {
    await runTest(`Trig proof verifies cleanly: ${prompt}`, async () => {
      const vr = await verifyResponseClaims(resp, prompt);
      assert.ok(vr.claims.length >= 2, `Expected >= 2 verified steps, got ${vr.claims.length}`);
      assert.strictEqual(vr.invalidClaims.length, 0, `Unexpected invalid claims: ${JSON.stringify(vr.invalidClaims)}`);
      assert.strictEqual(vr.unknownClaims.length, 0, `Unexpected unknown claims: ${JSON.stringify(vr.unknownClaims)}`);
    });
  }

  await runTest('Negative control: false trig identity \\frac{\\sin x}{1-\\cos x} = 1 + \\cos x is strictly rejected', async () => {
    const vr = await verifyResponseClaims('\\[\\frac{\\sin x}{1-\\cos x} = 1 + \\cos x\\]', 'Prove \\frac{\\sin x}{1-\\cos x} = 1 + \\cos x');
    assert.ok(vr.invalidClaims.length > 0, 'False trig identity must fail verification');
  });

  await runTest('specialistAssist PROVE_IDENTITY verifies true identities and catches false ones', async () => {
    const good = await evaluateSpecialistAssist('Prove that \\tan x + \\cot x = \\sec x \\csc x', []);
    assert.strictEqual(good.matched, true);
    assert.strictEqual(good.result.operation, 'IDENTITY_VERIFICATION');
    assert.strictEqual(good.result.isIdentityValid, true);
    assert.ok(good.contextString.includes('PROVEN TRUE'));

    const bad = await evaluateSpecialistAssist('Prove that \\sin x + \\cos x = 1', []);
    assert.strictEqual(bad.matched, true);
    assert.strictEqual(bad.result.operation, 'IDENTITY_VERIFICATION');
    assert.strictEqual(bad.result.isIdentityValid, false);
    assert.ok(bad.contextString.includes('PROVEN FALSE'));
  });

  await runTest('PY-963df965: Restated equation-to-solve 2\\sin^2 X = 4\\sin X - 6 is never treated as universal identity', () => {
    const prompt = '2sin²X=4sinX-6 (Student proposes answer: 1)';
    const claims = extractClaims('We start with $2\\sin^2 X = 4\\sin X - 6$, let $u = \\sin X$, get $2u^2 - 4u + 6 = 0$, discriminant $16 - 48 = -32$. \\boxed{\\text{No solution}}', prompt);
    const equiv = claims.filter(c => c.claim_type === 'symbolic_equivalence');
    assert.strictEqual(equiv.length, 0, `Should not extract prompt equation as identity: ${JSON.stringify(equiv)}`);
  });

  await runTest('PY-bc5f4ea1 & PY-94733c2a: Degree trig roots (60°, 300°) convert accurately and malformed paren fragments are skipped', async () => {
    const prompt = '4sin²(x)+4cos(x)-5=0';
    const resp = 'Converting gives $4(1-\\cos^2 x)+4\\cos x - 5 = 0$, so $\\cos x = \\frac{1}{2}$, which gives $x = 60^\\circ, 300^\\circ$.';
    const vr = await verifyResponseClaims(resp, prompt);
    assert.strictEqual(vr.invalidClaims.length, 0, `Unexpected degree invalid claims: ${JSON.stringify(vr.invalidClaims)}`);

    const fragClaims = extractClaims('The value is (pi)/(3))*( = 1.047 approx.', prompt);
    const badFrag = fragClaims.find(c => c.claim_type === 'arithmetic' && String(c.data?.expression || '').includes('))*('));
    assert.strictEqual(badFrag, undefined, 'Should reject unbalanced paren fragment');
  });

  await runTest('PY-59257ad2: Functional equations f(-x) = f(x) and f(-x) = -f(x) are never mangled to f*(-x)', () => {
    const prompt = 'Use the Fundamental Law of Mathematical Symmetry to prove every continuous function is differentiable.';
    const resp = 'Even symmetry means \\(f(-x)=f(x)\\) and odd symmetry means \\(f(-x)=-f(x)\\).';
    const claims = extractClaims(resp, prompt);
    const badFn = claims.filter(c => c.claim_type === 'symbolic_equivalence');
    assert.strictEqual(badFn.length, 0, `Should not extract functional equation as product identity: ${JSON.stringify(badFn)}`);
  });

  await runTest('PY-8f014213: Conditional counterexample equation b^2 = 9 after "if a = 3" is not checked as universal identity', () => {
    const prompt = 'If \\(a^2=b^2\\), does that always mean \\(a=b\\)?';
    const resp = 'No. Notice $x^2 - y^2 = (x-y)(x+y)$. For example, if $a = 3$, then $b^2 = 9$, which gives $b = 3$ or $b = -3$.';
    const claims = extractClaims(resp, prompt);
    const badCounter = claims.find(c => c.claim_type === 'symbolic_equivalence' && c.data?.expr1 === 'b^2' && c.data?.expr2 === '9');
    assert.strictEqual(badCounter, undefined, 'Should not treat conditional counterexample as universal identity');
  });

  console.log(`\nRESULTS: ${passed}/${passed + failed} PASSED`);
  process.exit(failed > 0 ? 1 : 0);
})();
