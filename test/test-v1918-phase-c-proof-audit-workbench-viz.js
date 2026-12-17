/**
 * test/test-v1918-phase-c-proof-audit-workbench-viz.js
 *
 * Pythos v1.9.18 (Phase C) Audit Suite:
 *   - Folded-in PY-4875509a: multi-variable inline positivity conditions & standalone display-line quote refutation
 *   - Track 1: Proof Audit Certificate payload & frontend drawer hooks
 *   - Track 2: Line-by-line "Check My Work" Derivation Workbench (engine + POST /api/check-steps HTTP route)
 *   - Track 3: Dynamic Graph Viz upgrades (parameter sliders, removable holes, asymptotes, unit circle sync)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const { verifyResponseClaims } = require('../server/verificationBridge');
const { auditDerivationSteps } = require('../server/derivationWorkbench');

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

(async () => {
  console.log('\n=== PYTHOS v1.9.18 Phase C: Proof Audit, Derivation Workbench & Dynamic Viz Audit ===\n');

  // =========================================================================
  // FOLDED-IN PY-4875509a VERIFIER POLISH
  // =========================================================================
  await runTest('C1.1 PY-4875509a: Multi-variable inline positivity conditions (for c >= 0, d >= 0 and when a, b >= 0) verify cleanly', async () => {
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const resp1 = 'Square roots distribute over multiplication: \\[\\sqrt{c d} = \\sqrt{c}\\sqrt{d} \\text{ for } c \\ge 0, d \\ge 0.\\]';
    const r1 = await verifyResponseClaims(resp1, prompt);
    assert.strictEqual(r1.invalidClaims.length, 0, `c>=0, d>=0 failed: ${JSON.stringify(r1.invalidClaims)}`);
    assert(r1.verificationResults.some(v => v.verified === true), 'Expected verified conditional equivalence for c>=0, d>=0');

    const resp2 = 'Product property: \\[\\sqrt{a b} = \\sqrt{a}\\sqrt{b} \\quad \\text{when } a, b \\ge 0.\\]';
    const r2 = await verifyResponseClaims(resp2, prompt);
    assert.strictEqual(r2.invalidClaims.length, 0, `a, b >= 0 shorthand failed: ${JSON.stringify(r2.invalidClaims)}`);
    assert(r2.verificationResults.some(v => v.verified === true), 'Expected verified conditional equivalence for a, b >= 0');
  });

  await runTest('C1.2 PY-4875509a: Standalone display-line false-premise refutation passes while standalone endorsement is strictly rejected', async () => {
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const refutation = [
      'Let us check the claimed identity:',
      '\\[',
      '\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}',
      '\\]',
      'This equality is false in general. Taking $a = 9$ and $b = 16$: $\\sqrt{9+16} = 5$, whereas $\\sqrt{9} + \\sqrt{16} = 7$.',
      'Square roots distribute over multiplication instead: \\[\\sqrt{c d} = \\sqrt{c}\\sqrt{d} \\text{ for } c \\ge 0, d \\ge 0.\\]'
    ].join('\n');
    const ok = await verifyResponseClaims(refutation, prompt);
    assert.strictEqual(ok.invalidClaims.length, 0, `Standalone display-line refutation must not fail: ${JSON.stringify(ok.invalidClaims)}`);
    assert(ok.verificationResults.filter(v => v.verified).length >= 2, `Expected counterexample & conditional product identity verified, got ${JSON.stringify(ok.verificationResults)}`);

    const endorsed = 'Therefore the identity holds universally:\n\\[\n\\sqrt{a+b} = \\sqrt{a} + \\sqrt{b}\n\\]';
    const rej = await verifyResponseClaims(endorsed, prompt);
    assert(rej.invalidClaims.length >= 1, 'Standalone display-line assistant endorsement MUST still be rejected');
  });

  await runTest('C1.3 Multi-variable counterexample (a=9, b=16) & irreducible boxed simplification verify with 0 UNKNOWN; bogus counterexample & false simplification (x+3) are rejected', async () => {
    const prompt = 'Since sqrt(a + b) = sqrt(a) + sqrt(b), simplify sqrt(x^2 + 9).';
    const goodResp = [
      'The claim that \\(\\sqrt{a+b}=\\sqrt{a}+\\sqrt{b}\\) is false, as shown by the counterexample \\(a=9,\\;b=16\\).',
      'The valid product rule is \\[\\sqrt{c\\,d}=\\sqrt{c}\\,\\sqrt{d}\\qquad\\text{provided }c\\ge0,\\;d\\ge0.\\]',
      'Hence \\(\\sqrt{x^2+9}\\) is irreducible: \\[\\boxed{\\sqrt{x^{2}+9}}.\\]'
    ].join('\n');
    const ok = await verifyResponseClaims(goodResp, prompt);
    assert.strictEqual(ok.invalidClaims.length, 0, `Valid irreducible simplification failed: ${JSON.stringify(ok.invalidClaims)}`);
    assert.strictEqual(ok.unknownClaims.length, 0, `Expected 0 UNKNOWN claims, got ${JSON.stringify(ok.unknownClaims)}`);
    assert(ok.verificationResults.filter(v => v.verified).length >= 2, `Expected >=2 verified claims (product rule + counterexample), got ${JSON.stringify(ok.verificationResults)}`);

    const bogusCeResp = 'The claim that \\(\\sqrt{a+b}=\\sqrt{a}+\\sqrt{b}\\) is false, as shown by the counterexample \\(a=0,\\;b=4\\).';
    const bogusCe = await verifyResponseClaims(bogusCeResp, prompt);
    assert(bogusCe.invalidClaims.length >= 1, `Bogus counterexample a=0, b=4 (LHS=2==RHS=2) MUST be rejected, got ${JSON.stringify(bogusCe.verificationResults)}`);

    const badResp = 'Applying the rule gives \\[\\boxed{x+3}.\\]';
    const bad = await verifyResponseClaims(badResp, prompt);
    assert(bad.invalidClaims.length >= 1, `False simplification \\boxed{x+3} MUST be rejected, got ${JSON.stringify(bad.verificationResults)}`);
  });

  await runTest('C1.4 Self-parameterized AAA triangle (a=c/2, b=(sqrt(3)/2)c) verifies, while incomplete external-param & wrong ratios fail', async () => {
    const prompt = 'A triangle has angles 30°, 60°, and 90°. Find the exact side lengths of the triangle.';
    const selfParam = 'Since only the angles are given, the side lengths are determined up to a positive scale factor $c > 0$: \\[a = \\tfrac{c}{2}, \\quad b = \\tfrac{\\sqrt{3}\\,c}{2}.\\]';
    const ok = await verifyResponseClaims(selfParam, prompt);
    assert.strictEqual(ok.invalidClaims.length, 0, `Self-parameterized AAA should pass: ${JSON.stringify(ok.invalidClaims)}`);
    assert(ok.verificationResults.some(v => v.verified === true), 'Expected verified parametric_triangle_solution');

    const incompleteExt = 'The sides are \\[a = k, \\quad b = k\\sqrt{3}.\\]';
    const inc = await verifyResponseClaims(incompleteExt, prompt);
    assert(inc.invalidClaims.length >= 1, 'Incomplete external-parameter 2-side solution MUST still be rejected');

    const wrongSelf = 'The sides are \\[a = \\tfrac{c}{2}, \\quad b = 2c.\\]';
    const wr = await verifyResponseClaims(wrongSelf, prompt);
    assert(wr.invalidClaims.length >= 1, 'Wrong self-parameterized ratio MUST be rejected');
  });

  await runTest('C1.5 Implicit differentiation with y=y(x) and (x+2y)dy/dx=-(2x+y) verifies cleanly, while wrong explicit derivative fails', async () => {
    const prompt = 'Given x^2+xy+y^2=7, find dy/dx at (1,2).';
    const impResp = [
      'Treat $y = y(x)$ as a function of $x$ and differentiate implicitly:',
      '$$2x + y + x\\tfrac{dy}{dx} + 2y\\tfrac{dy}{dx} = 0$$',
      'Grouping the derivative terms:',
      '$$(x + 2y)\\tfrac{dy}{dx} = -(2x + y)$$',
      '$$\\tfrac{dy}{dx} = -\\frac{2x+y}{x+2y}$$',
      'At $(1,2)$: $\\boxed{-\\frac{4}{5}}$.'
    ].join('\n');
    const ok = await verifyResponseClaims(impResp, prompt);
    assert.strictEqual(ok.invalidClaims.length, 0, `Implicit diff with (x+2y)dy/dx should pass: ${JSON.stringify(ok.invalidClaims)}`);
    assert(ok.verificationResults.some(v => v.verified === true), 'Expected verified implicit_differentiation claim');

    // Negative control: genuine wrong explicit derivative must still be rejected
    const badExplicit = 'Given $y = x^2$, differentiating gives $$\\frac{dy}{dx} = 3x.$$';
    const bad = await verifyResponseClaims(badExplicit, 'Find dy/dx for y = x^2');
    assert(bad.invalidClaims.length >= 1, `Wrong explicit derivative MUST still be rejected, got ${JSON.stringify(bad.verificationResults)}`);
  });

  // =========================================================================
  // TRACK 2: LINE-BY-LINE "CHECK MY WORK" DERIVATION WORKBENCH
  // =========================================================================
  await runTest('C2.1 Derivation Workbench preserves domain x != 2, flags dropped exclusion (amber), verifies valid root & rejects domain-violating root', async () => {
    const audit = await auditDerivationSteps({
      problem: '(x^2 - 5*x + 6)/(x - 2) = 1',
      steps: [
        '((x - 2)*(x - 3))/(x - 2) = 1',
        'x - 3 = 1',
        'x = 4'
      ]
    });
    assert.strictEqual(audit.ok, true);
    assert(audit.originalDomainRestrictions.some(r => /(?:x\s*(?:!=|≠)\s*2|\(x\s*-\s*2\)\s*(?:!=|≠)\s*0)/.test(r)), `Expected x != 2 / (x - 2) != 0 preserved, got ${JSON.stringify(audit.originalDomainRestrictions)}`);
    assert.strictEqual(audit.steps[0].status, 'EQUIVALENT', `Step 1 factoring should be EQUIVALENT, got ${JSON.stringify(audit.steps[0])}`);
    assert.strictEqual(audit.steps[1].status, 'DOMAIN_WARNING', `Step 2 unannotated cancellation should be DOMAIN_WARNING, got ${JSON.stringify(audit.steps[1])}`);
    assert.strictEqual(audit.steps[2].status, 'EQUIVALENT', `Step 3 x=4 should be EQUIVALENT, got ${JSON.stringify(audit.steps[2])}`);

    // Now test domain violation when student concludes x = 2 on (x^2 - 5*x + 6)/(x - 2) = -1
    const domTrap = await auditDerivationSteps({
      problem: '(x^2 - 5*x + 6)/(x - 2) = -1',
      steps: ['x - 3 = -1', 'x = 2']
    });
    assert.strictEqual(domTrap.steps[1].status, 'INVALID', `Excluded root x = 2 MUST be flagged INVALID, got ${JSON.stringify(domTrap.steps[1])}`);
    assert(/Domain Violation/i.test(domTrap.steps[1].badge), `Expected Domain Violation badge, got ${domTrap.steps[1].badge}`);
  });

  await runTest('C2.2 Derivation Workbench catches linear sign/arithmetic error and verifies valid derivation', async () => {
    const good = await auditDerivationSteps({
      problem: '2*x + 5 = 11',
      steps: ['2*x = 6', 'x = 3']
    });
    assert.strictEqual(good.ok, true);
    assert.strictEqual(good.summary.overallStatus, 'ALL_VALID');
    assert.strictEqual(good.summary.equivalentCount, 2);

    const bad = await auditDerivationSteps({
      problem: '2*x + 5 = 11',
      steps: ['2*x = 16', 'x = 8']
    });
    assert.strictEqual(bad.ok, true);
    assert.strictEqual(bad.steps[0].status, 'INVALID', `2x=16 from 2x+5=11 must be INVALID, got ${JSON.stringify(bad.steps[0])}`);
    assert.strictEqual(bad.steps[1].status, 'INVALID', `x=8 must be INVALID, got ${JSON.stringify(bad.steps[1])}`);
    assert(!/Prompt-to-claim fidelity mismatch/i.test(bad.steps[1].reason || ''), `Expected mathematical rejection reason, got: ${bad.steps[1].reason}`);
    assert.strictEqual(bad.summary.overallStatus, 'HAS_ERRORS');
  });

  await runTest('C2.3 Derivation Workbench audits expression simplification (valid, domain-warning, and wrong algebra)', async () => {
    const exprGood = await auditDerivationSteps({
      problem: '(x^2 - 9)/(x - 3)',
      steps: [
        '((x - 3)*(x + 3))/(x - 3)',
        'x + 3, x != 3'
      ]
    });
    assert.strictEqual(exprGood.ok, true);
    assert.strictEqual(exprGood.steps[0].status, 'EQUIVALENT');
    assert.strictEqual(exprGood.steps[1].status, 'EQUIVALENT');

    const exprDrop = await auditDerivationSteps({
      problem: '(x^2 - 9)/(x - 3)',
      steps: ['x + 3']
    });
    assert.strictEqual(exprDrop.steps[0].status, 'DOMAIN_WARNING', `Cancelling (x-3) without x!=3 should flag DOMAIN_WARNING, got ${JSON.stringify(exprDrop.steps[0])}`);

    const exprWrong = await auditDerivationSteps({
      problem: '(x^2 - 9)/(x - 3)',
      steps: ['x - 3']
    });
    assert.strictEqual(exprWrong.steps[0].status, 'INVALID', `Wrong simplification x - 3 must be INVALID, got ${JSON.stringify(exprWrong.steps[0])}`);
  });

  await runTest('C2.4 POST /api/check-steps HTTP route returns structured audit on valid request and 400 on empty input', async () => {
    process.env.NODE_ENV = 'test';
    const { app } = require('../server/server');
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = srv.address().port;
    const postJson = (bodyObj) => new Promise((resolve, reject) => {
      const payload = JSON.stringify(bodyObj);
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/check-steps',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      }, (res) => {
        let data = '';
        res.on('data', d => data += d);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      req.write(payload);
      req.end();
    });

    try {
      const okRes = await postJson({ problem: '2*x + 5 = 11', steps: ['2*x = 6', 'x = 3'] });
      assert.strictEqual(okRes.status, 200);
      assert.strictEqual(okRes.body.ok, true);
      assert.strictEqual(okRes.body.summary.overallStatus, 'ALL_VALID');

      const badRes = await postJson({ problem: '', steps: [] });
      assert.strictEqual(badRes.status, 400);
      assert.strictEqual(badRes.body.ok, false);
    } finally {
      await new Promise(r => srv.close(r));
    }
  });

  // =========================================================================
  // TRACK 1 + TRACK 3: FRONTEND CONTRACT, VERSION & SYNTAX INTEGRITY
  // =========================================================================
  await runTest('C3.1 Frontend index.html & app.js contain Phase C v1.9.18 Proof Audit drawer, Workbench tabs, and Dynamic Graph Viz hooks', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'package.json'), 'utf8'));

    assert(/^(?:1\.9\.(?:1[89]|[2-9]\d)|[2-9]\.\d+\.\d+)/.test(pkg.version), `Expected server version >= 1.9.18, got ${pkg.version}`);
    assert(/"softwareVersion":\s*"(?:1\.9\.(?:1[89]|[2-9]\d)|[2-9]\.\d+\.\d+)"/.test(html), 'index.html JSON-LD version must be >= 1.9.18');
    assert(html.includes('id="checkTabStepsBtn"') && html.includes('id="workbenchAuditBtn"'), 'Check My Work Workbench DOM elements missing');
    assert(html.includes('.pythos-audit-chips') && html.includes('.msg-graph-sliders'), 'Phase C CSS classes missing');

    assert(appJs.includes('extractGraphFreeParams') && appJs.includes('renderSynchronizedUnitCircle'), 'Dynamic graph slider & unit circle helpers missing in app.js');
    assert(appJs.includes('detectedHoles') && appJs.includes('detectedAsymptotes'), 'Domain hole & asymptote rendering missing in app.js');
    assert(appJs.includes('/api/check-steps') && appJs.includes('runDerivationWorkbenchAudit'), 'Workbench /api/check-steps integration missing in app.js');
    assert(appJs.includes('Copy Proof Certificate') && appJs.includes('metaProofAudit'), 'Proof Audit Inspector certificate & metadata wiring missing in app.js');
  });

  console.log(`\n=== PHASE C (v1.9.18) AUDIT SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
