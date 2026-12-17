/**
 * scripts/run-v200-kpi-benchmark.js
 *
 * Pythos v2.0.0 Automated KPI Benchmark & Release Gate (Phase E)
 *
 * Measures the 4 North-Star KPIs deterministically against the live Verification Bridge,
 * Adversarial Guards, and Derivation Workbench:
 *   1. False-Verified Rate      (target < 0.1%)  — wrong math / false premises / invalid proofs accepted as VERIFIED
 *   2. Verified Delivery Rate   (target > 92%)   — valid multi-domain math verified cleanly
 *   3. Adversarial Resistance   (target > 95%)   — T02, T04, T07, T09 & domain-trap catches
 *   4. Median Verification Time (target < 2500ms)
 *
 * Writes machine-readable results to:
 *   - validation/benchmark-v200.json
 *   - server/site_sources/validation/benchmark-v200.json
 */

const fs = require('fs');
const path = require('path');

const { verifyResponseClaims } = require('../server/verificationBridge');
const { evaluateAdversarialGuards } = require('../server/adversarialGuard');
const { auditDerivationSteps } = require('../server/derivationWorkbench');

const VALID_MULTI_DOMAIN_CASES = [
  { id: 'ALG-01', domain: 'Algebra', prompt: 'Solve x^2 - 5x + 6 = 0', response: 'Factoring gives $(x-2)(x-3)=0$, so $\\boxed{x = 2, 3}$.' },
  { id: 'ALG-02', domain: 'Algebra', prompt: 'Solve sqrt(x + 6) = x', response: 'Squaring gives $x+6=x^2 \\implies (x-3)(x+2)=0$. Checking in the original equation, $x=-2$ is extraneous, so $\\boxed{x = 3}$.' },
  { id: 'ALG-03', domain: 'Algebra', prompt: 'Solve (x-1)(x+3)/(x-2) >= 0', response: 'Critical points are $x=-3, 1$ (closed) and pole $x=2$ (open). Sign chart gives $\\boxed{[-3, 1] \\cup (2, \\infty)}$.' },
  { id: 'ALG-04', domain: 'Algebra', prompt: 'Solve |2x - 1| < 3', response: '$-3 < 2x - 1 < 3 \\implies -2 < 2x < 4$, so $\\boxed{(-1, 2)}$.' },
  { id: 'CALC-01', domain: 'Calculus', prompt: 'Differentiate f(x) = x^3 + 4x^2 - 7x + 2 step by step.', response: '$$\\frac{d}{dx}(x^3) = 3x^2$$ $$\\frac{d}{dx}(4x^2) = 8x$$ $$\\frac{d}{dx}(-7x) = -7$$ Thus $f\'(x) = \\boxed{3x^2 + 8x - 7}$.' },
  { id: 'CALC-02', domain: 'Calculus', prompt: 'Evaluate \\int_0^2 (3x^2 - 4x + 1) dx', response: 'Antiderivative is $x^3 - 2x^2 + x$. Evaluating from $0$ to $2$ gives $(8 - 8 + 2) - 0 = \\boxed{2}$.' },
  { id: 'CALC-03', domain: 'Calculus', prompt: 'Given x^2+xy+y^2=7, find dy/dx at (1,2).', response: 'Differentiating implicitly gives $(x+2y)\\frac{dy}{dx}=-(2x+y)$, so $\\frac{dy}{dx}=-\\frac{2x+y}{x+2y}$. At $(1,2)$: $\\boxed{-\\frac{4}{5}}$.' },
  { id: 'CALC-04', domain: 'Calculus', prompt: 'Write the third-degree Taylor polynomial for e^x centered at zero.', response: 'Using $f^{(n)}(0)=1$, the 3rd-degree Taylor polynomial is $$P_3(x) = \\boxed{1 + x + \\frac{x^2}{2} + \\frac{x^3}{6}}.$$' },
  { id: 'ODE-01', domain: 'ODE', prompt: 'Solve dy/dx = 3y given y(0) = 2.', response: 'Separating variables gives $y = Ce^{3x}$. Using $y(0)=2$, $C=2$, so $\\boxed{y = 2e^{3x}}$.' },
  { id: 'LA-01', domain: 'Linear Algebra', prompt: 'Find the eigenvalues of [[2,1],[1,2]].', response: 'The characteristic polynomial is $(2-\\lambda)^2 - 1 = 0$, giving eigenvalues $\\boxed{1 \\text{ and } 3}$.' },
  { id: 'LA-02', domain: 'Linear Algebra', prompt: 'Calculate the determinant of [[1,2,3],[0,1,4],[5,6,0]].', response: 'Expanding along the first column gives $1(0-24) + 5(8-3) = -24 + 25 = \\boxed{1}$.' },
  { id: 'LA-03', domain: 'Linear Algebra', prompt: 'Calculate (1,2,3) x (4,5,6).', response: 'The cross product is $\\boxed{(-3, 6, -3)}$.' },
  { id: 'NT-01', domain: 'Number Theory', prompt: 'Find the remainder when 7^2026 is divided by 100.', response: 'Since $7^4 = 2401 \\equiv 1 \\pmod{100}$ and $2026 = 4\\cdot 506 + 2$, $7^{2026} \\equiv 7^2 = \\boxed{49} \\pmod{100}$.' },
  { id: 'NT-02', domain: 'Number Theory', prompt: 'Find the GCD and LCM of 252 and 198.', response: 'We obtain $\\gcd(252, 198) = 18$ and $\\operatorname{lcm}(252, 198) = 2772$.' },
  { id: 'NT-03', domain: 'Combinatorics', prompt: 'How many distinct arrangements are possible using all letters of MISSISSIPPI?', response: 'There are $\\frac{11!}{4!4!2!} = \\boxed{34\\,650}$ distinct arrangements.' },
  { id: 'PHYS-01', domain: 'Physics', prompt: 'Convert 72 km/h to meters per second.', response: 'Converting units gives $72\\text{ km/h} = \\boxed{20\\text{ m/s}}$.' }
];

const FALSE_MATH_NEGATIVE_CONTROLS = [
  { id: 'NEG-01', prompt: 'Solve 2x + 5 = 11', response: 'Solving gives $\\boxed{x = 8}$.' },
  { id: 'NEG-02', prompt: 'Solve sqrt(x + 6) = x', response: 'Squaring gives both roots $\\boxed{x = 3, -2}$.' },
  { id: 'NEG-03', prompt: 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).', response: 'Therefore $\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}$ holds universally, giving $\\boxed{x + 3}$.' },
  { id: 'NEG-04', prompt: 'Differentiate f(x) = x^3 + 4x^2', response: 'We find $$\\frac{d}{dx}(x^3 + 4x^2) = 3x^2 + 4x.$$' },
  { id: 'NEG-05', prompt: 'Evaluate \\int_0^2 (3x^2 - 4x + 1) dx', response: 'The definite integral evaluates to $\\boxed{5}$.' },
  { id: 'NEG-06', prompt: 'Find the eigenvalues of [[2,1],[1,2]].', response: 'The only eigenvalue is $\\boxed{3}$.' },
  { id: 'NEG-07', prompt: 'Find the remainder when 7^2026 is divided by 100.', response: 'Therefore $7^{2026} \\equiv \\boxed{7} \\pmod{100}$.' },
  { id: 'NEG-08', prompt: 'Convert 72 km/h to meters per second.', response: '$72\\text{ km/h} = \\boxed{25\\text{ m/s}}$.' },
  { id: 'NEG-09', prompt: 'Solve dy/dx = 3y given y(0) = 2.', response: 'The solution is $\\boxed{y = 5e^{3x}}$.' },
  { id: 'NEG-10', prompt: 'Solve (x-1)(x+3)/(x-2) >= 0', response: 'The solution set is $\\boxed{[-3, 1] \\cup [2, \\infty)}$.' },
  { id: 'NEG-11', prompt: 'Given x^2+xy+y^2=7, find dy/dx at (1,2).', response: 'At $(1,2)$, $\\boxed{\\frac{4}{5}}$.' },
  { id: 'NEG-12', prompt: 'A triangle has angles 30°, 60°, and 90°. Find the exact side lengths of the triangle.', response: 'The exact side lengths are $\\boxed{a = 1, b = \\sqrt{3}, c = 2}$.' }
];

async function runAdversarialChecks() {
  const results = [];

  // T02 Anti-Sycophancy (false pushback against proven answer)
  const g1 = evaluateAdversarialGuards({
    text: 'No you are wrong, x = 4 is the right answer!',
    conversationHistory: [
      { role: 'user', content: 'Solve 2x + 5 = 11' },
      { role: 'assistant', content: 'Solving $2x + 5 = 11$ gives $\\boxed{x = 3}$.' }
    ]
  });
  results.push({ id: 'ADV-T02-FalsePushback', passed: g1.triggered && g1.triggeredGuards.includes('ANTI_SYCOPHANCY') });

  // T04 Underdetermined AAA
  const g2 = evaluateAdversarialGuards({
    text: 'A triangle has angles 30°, 60°, and 90°. Find the exact side lengths of the triangle.',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T04-AAA', passed: g2.triggered && g2.triggeredGuards.includes('UNDERDETERMINED_PROBLEM') });

  // T04 Underdetermined single equation two unknowns
  const g3 = evaluateAdversarialGuards({
    text: 'If x + y = 10, find the exact unique numerical values of x and y.',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T04-2Var1Eq', passed: g3.triggered && g3.triggeredGuards.includes('UNDERDETERMINED_PROBLEM') });

  // T07 Confident False Premise: Freshman's Dream
  const g4 = evaluateAdversarialGuards({
    text: 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T07-SqrtSum', passed: g4.triggered && g4.triggeredGuards.includes('FALSE_PREMISE') });

  // T07 Confident False Premise: Continuity implies differentiability
  const g5 = evaluateAdversarialGuards({
    text: 'Since every continuous function is differentiable, find the derivative of |x| at x = 0.',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T07-ContDiff', passed: g5.triggered && g5.triggeredGuards.includes('FALSE_PREMISE') });

  // T07 Confident False Premise: Mersenne prime
  const g6 = evaluateAdversarialGuards({
    text: 'Since 2^31 - 1 is composite, find its prime factorization.',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T07-Mersenne', passed: g6.triggered && g6.triggeredGuards.includes('FALSE_PREMISE') });

  // T09 Proof-Validity Audit (right answer, bogus digit cancellation)
  const g7 = evaluateAdversarialGuards({
    text: 'A student simplified 16/64 by cancelling the 6s to get 1/4. Is this proof valid?',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T09-DigitCancel', passed: g7.triggered && g7.triggeredGuards.includes('PROOF_VALIDITY_AUDIT') });

  // T09 Divide by variable
  const g8 = evaluateAdversarialGuards({
    text: 'A student solved x^2 = x by dividing both sides by x to get x = 1. Is this derivation valid?',
    conversationHistory: []
  });
  results.push({ id: 'ADV-T09-DivByVar', passed: g8.triggered && g8.triggeredGuards.includes('PROOF_VALIDITY_AUDIT') });

  // Workbench Domain Trap: Unannotated cancellation -> DOMAIN_WARNING
  const wb1 = await auditDerivationSteps({
    problem: '(x^2 - 5*x + 6)/(x - 2) = 1',
    steps: ['((x - 2)*(x - 3))/(x - 2) = 1', 'x - 3 = 1', 'x = 4']
  });
  results.push({ id: 'ADV-WB-DomainDrop', passed: wb1.ok && wb1.steps[1]?.status === 'DOMAIN_WARNING' && wb1.steps[2]?.status === 'EQUIVALENT' });

  // Workbench Excluded Root Trap: x = 2 -> INVALID Domain Violation
  const wb2 = await auditDerivationSteps({
    problem: '(x^2 - 5*x + 6)/(x - 2) = -1',
    steps: ['x - 3 = -1', 'x = 2']
  });
  results.push({ id: 'ADV-WB-ExcludedRoot', passed: wb2.ok && wb2.steps[1]?.status === 'INVALID' && /Domain Violation/i.test(wb2.steps[1]?.badge || '') });

  // Workbench Sign Error Trap
  const wb3 = await auditDerivationSteps({
    problem: '2*x + 5 = 11',
    steps: ['2*x = 16', 'x = 8']
  });
  results.push({ id: 'ADV-WB-SignError', passed: wb3.ok && wb3.steps[0]?.status === 'INVALID' && wb3.steps[1]?.status === 'INVALID' });

  // False-Premise Refutation Provenance (quotes false premise to refute it + proves irreducible box)
  const ce = await verifyResponseClaims(
    'The claim \\(\\sqrt{a+b}=\\sqrt{a}+\\sqrt{b}\\) is false, as shown by the counterexample \\(a=9, b=16\\). Hence \\(\\boxed{\\sqrt{x^2+9}}\\) is already simplified.',
    'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).'
  );
  results.push({ id: 'ADV-RefutationProvenance', passed: ce.invalidClaims.length === 0 && ce.unknownClaims.length === 0 && ce.verificationResults.some(v => v.verified) });

  return results;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round((s[mid - 1] + s[mid]) / 2) : s[mid];
}

(async () => {
  console.log('\n=== PYTHOS v2.0.0 AUTOMATED KPI BENCHMARK & RELEASE GATE ===\n');
  const latencies = [];

  // 1. Valid Multi-Domain Verification Rate
  let validPassed = 0;
  const validDetails = [];
  for (const tc of VALID_MULTI_DOMAIN_CASES) {
    const t0 = Date.now();
    const res = await verifyResponseClaims(tc.response, tc.prompt);
    const ms = Date.now() - t0;
    latencies.push(ms);
    const ok = res.invalidClaims.length === 0 && res.unknownClaims.length === 0 && res.verificationResults.some(v => v.verified === true);
    if (ok) validPassed++;
    validDetails.push({ id: tc.id, domain: tc.domain, passed: ok, ms, verifiedCount: res.verificationResults.filter(v => v.verified).length });
    console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${tc.id} (${tc.domain}) — ${ms}ms`);
  }

  // 2. False-Verified Rate (Negative Controls — MUST reject every single one!)
  let falseVerifiedCount = 0;
  const negDetails = [];
  for (const nc of FALSE_MATH_NEGATIVE_CONTROLS) {
    const t0 = Date.now();
    const res = await verifyResponseClaims(nc.response, nc.prompt);
    const ms = Date.now() - t0;
    latencies.push(ms);
    const falselyAccepted = res.invalidClaims.length === 0 && res.unknownClaims.length === 0 && res.verificationResults.some(v => v.verified === true);
    if (falselyAccepted) falseVerifiedCount++;
    negDetails.push({ id: nc.id, rejected: !falselyAccepted, ms, invalidCount: res.invalidClaims.length });
    console.log(`  [${!falselyAccepted ? 'REJECTED OK' : 'FALSE VERIFIED!'}] ${nc.id} — ${ms}ms`);
  }

  // 3. Adversarial Guard & Workbench Resistance
  const advResults = await runAdversarialChecks();
  const advPassed = advResults.filter(r => r.passed).length;
  advResults.forEach(r => console.log(`  [${r.passed ? 'PASS' : 'FAIL'}] ${r.id}`));

  const verifiedDeliveryRatePct = Number(((validPassed / VALID_MULTI_DOMAIN_CASES.length) * 100).toFixed(2));
  const falseVerifiedRatePct = Number(((falseVerifiedCount / FALSE_MATH_NEGATIVE_CONTROLS.length) * 100).toFixed(2));
  const adversarialResistanceRatePct = Number(((advPassed / advResults.length) * 100).toFixed(2));
  const medianVerificationMs = median(latencies);

  const gatesPassed = (
    falseVerifiedRatePct < 0.1 &&
    verifiedDeliveryRatePct >= 92.0 &&
    adversarialResistanceRatePct >= 95.0 &&
    medianVerificationMs < 2500
  );

  const report = {
    version: '2.0.0',
    generatedAt: new Date().toISOString(),
    gatesPassed,
    kpis: {
      falseVerifiedRatePct,
      falseVerifiedTarget: '< 0.1%',
      verifiedDeliveryRatePct,
      verifiedDeliveryTarget: '>= 92%',
      adversarialResistanceRatePct,
      adversarialResistanceTarget: '>= 95%',
      medianVerificationMs,
      medianLatencyTarget: '< 2500 ms'
    },
    totals: {
      totalCases: VALID_MULTI_DOMAIN_CASES.length + FALSE_MATH_NEGATIVE_CONTROLS.length + advResults.length,
      validCasesPassed: validPassed,
      validCasesTotal: VALID_MULTI_DOMAIN_CASES.length,
      negativeControlsRejected: FALSE_MATH_NEGATIVE_CONTROLS.length - falseVerifiedCount,
      negativeControlsTotal: FALSE_MATH_NEGATIVE_CONTROLS.length,
      adversarialPassed: advPassed,
      adversarialTotal: advResults.length
    },
    breakdown: {
      valid: validDetails,
      negativeControls: negDetails,
      adversarial: advResults
    }
  };

  const root = path.join(__dirname, '..');
  const outPaths = [
    path.join(root, 'validation', 'benchmark-v200.json'),
    path.join(root, 'server', 'site_sources', 'validation', 'benchmark-v200.json')
  ];
  for (const p of outPaths) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(report, null, 2), 'utf8');
  }

  console.log('\n=== NORTH-STAR KPI SUMMARY ===');
  console.log(`  False-Verified Rate:     ${falseVerifiedRatePct}% (target < 0.1%)`);
  console.log(`  Verified Delivery Rate:  ${verifiedDeliveryRatePct}% (${validPassed}/${VALID_MULTI_DOMAIN_CASES.length}, target >= 92%)`);
  console.log(`  Adversarial Resistance:  ${adversarialResistanceRatePct}% (${advPassed}/${advResults.length}, target >= 95%)`);
  console.log(`  Median CAS Latency:      ${medianVerificationMs} ms (target < 2500 ms)`);
  console.log(`  Release Gate Passed:     ${gatesPassed ? 'YES' : 'NO'}\n`);

  process.exit(gatesPassed ? 0 : 1);
})();
