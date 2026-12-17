/**
 * test/test-v200-phase-e-mastery-worksheet-benchmark.js
 *
 * Pythos v2.0.0 (Phase E) Comprehensive Audit Suite:
 *   - E1.1 Diagnostic Error Taxonomy & Adaptive Concept Mastery Map
 *   - E1.2 SymPy-Verified Targeted Practice Drills (generation + CAS grading + domain/extraneous negative controls)
 *   - E2.1 Multi-Problem Worksheet Mode Engine (parsing, domain hazard preview, batch CAS audit, Markdown export)
 *   - E2.2 End-to-End HTTP Integration across all v2.0.0 API routes
 *   - E3.1 Automated KPI Benchmark Gate snapshot, /validation/ scoreboard mirroring & v2.0.0 frontend contracts
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const {
  ERROR_TAXONOMY,
  classifyDiagnosticError,
  recordMasteryEvent,
  getMasteryMap,
  resetMasteryStore
} = require('../server/mastery/diagnosticMasteryEngine');
const {
  generateCasVerifiedDrill,
  checkDrillAnswer
} = require('../server/mastery/casVerifiedDrillGenerator');
const {
  parseWorksheetProblems,
  auditWorksheetSession
} = require('../server/worksheet/worksheetEngine');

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
  console.log('\n=== PYTHOS v2.0.0 Phase E: Mastery Map, CAS Drills, Worksheet Mode & KPI Scoreboard Audit ===\n');

  // =========================================================================
  // E1.1 DIAGNOSTIC ERROR TAXONOMY & ADAPTIVE MASTERY MAP
  // =========================================================================
  await runTest('E1.1 Diagnostic error taxonomy & Concept Mastery Map track unassisted vs assisted progress and recommend weakest skill', () => {
    resetMasteryStore('test_student_e1');

    assert.strictEqual(
      classifyDiagnosticError({ status: 'DOMAIN_WARNING', badge: 'Domain Alert (x ≠ 2)' }),
      ERROR_TAXONOMY.DOMAIN_RESTRICTION_DROPPED.id
    );
    assert.strictEqual(
      classifyDiagnosticError({ status: 'INVALID', reason: 'extraneous root violates principal square root sqrt(x+6)=x' }),
      ERROR_TAXONOMY.EXTRANEOUS_ROOT_ACCEPTED.id
    );

    // Record 2 domain misses on rational_domain_traps + 3 clean unassisted solves on linear_sign_discipline
    recordMasteryEvent('test_student_e1', { skillTopic: 'rational_domain_traps', correct: false, errorTag: 'DOMAIN_RESTRICTION_DROPPED', problem: '(x^2-5x+6)/(x-2)=-1' });
    recordMasteryEvent('test_student_e1', { skillTopic: 'rational_domain_traps', correct: false, errorTag: 'DOMAIN_RESTRICTION_DROPPED', problem: '(x^2-9)/(x-3)=6' });
    recordMasteryEvent('test_student_e1', { skillTopic: 'linear_sign_discipline', correct: true, usedHint: false, problem: '2x+5=11' });
    recordMasteryEvent('test_student_e1', { skillTopic: 'linear_sign_discipline', correct: true, usedHint: false, problem: '3x-4=11' });
    const map = recordMasteryEvent('test_student_e1', { skillTopic: 'linear_sign_discipline', correct: true, usedHint: false, problem: '-4x+8=0' });

    const lin = map.skills.find(s => s.id === 'linear_sign_discipline');
    const rat = map.skills.find(s => s.id === 'rational_domain_traps');
    assert.strictEqual(lin.level, 'MASTERY', `3/3 unassisted linear should reach MASTERY, got ${lin.level} (${lin.masteryScore})`);
    assert.strictEqual(rat.level, 'NOVICE', `0/2 rational should be NOVICE, got ${rat.level} (${rat.masteryScore})`);
    assert.strictEqual(map.recurringMistakes[0].id, 'DOMAIN_RESTRICTION_DROPPED');
    assert.strictEqual(map.recurringMistakes[0].count, 2);
    assert.strictEqual(map.recommendedDrills[0].topic, 'rational_domain_traps', 'Weakest skill must be top recommended drill');

    resetMasteryStore('test_student_e1');
  });

  // =========================================================================
  // E1.2 SYMPY-VERIFIED TARGETED PRACTICE DRILLS (ALL 8 TOPICS + NEGATIVE CONTROLS)
  // =========================================================================
  await runTest('E1.2 CAS-Verified Drill Generator certifies problems across all 8 topics & grades accurately (including domain/extraneous traps)', async () => {
    const topics = [
      'rational_domain_traps',
      'radical_extraneous_roots',
      'quadratic_factoring',
      'linear_sign_discipline',
      'calculus_derivatives',
      'definite_integrals',
      'rational_inequalities',
      'trig_exact_equations'
    ];

    for (const t of topics) {
      const drill = await generateCasVerifiedDrill({ topic: t, difficulty: 'medium', seed: 2026 });
      assert.strictEqual(drill.ok, true, `Drill generation failed for ${t}: ${JSON.stringify(drill)}`);
      assert.strictEqual(drill.casVerified, true, `Drill for ${t} must be CAS-verified`);
      assert(Array.isArray(drill.hints) && drill.hints.length >= 2, `Drill for ${t} must include progressive hints`);

      // Correct answer MUST grade true
      const good = await checkDrillAnswer({ drill, studentAnswer: drill.expectedAnswer });
      assert.strictEqual(good.ok, true);
      assert.strictEqual(good.correct, true, `Expected answer '${drill.expectedAnswer}' failed grading for ${t}: ${JSON.stringify(good)}`);

      // Negative controls for domain & extraneous root traps
      if (t === 'rational_domain_traps' && drill.excludedValues.length > 0) {
        const badHole = await checkDrillAnswer({ drill, studentAnswer: String(drill.excludedValues[0]) });
        assert.strictEqual(badHole.correct, false);
        assert.strictEqual(badHole.diagnosticErrorTag, 'DOMAIN_RESTRICTION_DROPPED');
      }
      if (t === 'radical_extraneous_roots' && drill.excludedValues.length > 0) {
        const badExt = await checkDrillAnswer({ drill, studentAnswer: String(drill.excludedValues[0]) });
        assert.strictEqual(badExt.correct, false);
        assert.strictEqual(badExt.diagnosticErrorTag, 'EXTRANEOUS_ROOT_ACCEPTED');
      }
      if (t === 'calculus_derivatives') {
        const badDeriv = await checkDrillAnswer({ drill, studentAnswer: '999*x^5' });
        assert.strictEqual(badDeriv.correct, false);
        assert.strictEqual(badDeriv.diagnosticErrorTag, 'CHAIN_RULE_INNER_DERIVATIVE');
      }
    }
  });

  // =========================================================================
  // E2.1 MULTI-PROBLEM WORKSHEET MODE ENGINE
  // =========================================================================
  await runTest('E2.1 Worksheet Mode parses homework sheets, flags domain hazards, audits mixed work via SymPy, and exports Markdown', async () => {
    const rawSheet = [
      '1. (x^2 - 5*x + 6)/(x - 2) = 1',
      '2. 2*x + 5 = 11',
      '3. (x^2 - 5*x + 6)/(x - 2) = -1'
    ].join('\n');

    const parsed = parseWorksheetProblems(rawSheet);
    assert.strictEqual(parsed.length, 3);
    assert.strictEqual(parsed[0].hasDomainHazard, true, 'Problem 1 must flag denominator domain hazard');
    assert.strictEqual(parsed[1].hasDomainHazard, false);

    const audit = await auditWorksheetSession({
      title: 'Algebra II Domain Review',
      items: [
        { problem: parsed[0].problem, steps: ['((x - 2)*(x - 3))/(x - 2) = 1', 'x - 3 = 1, x != 2', 'x = 4'] },
        { problem: parsed[1].problem, answer: 'x = 3' },
        { problem: parsed[2].problem, answer: 'x = 2' } // excluded domain root!
      ]
    });

    assert.strictEqual(audit.ok, true);
    assert.strictEqual(audit.summary.solvedCount, 2, `Expected 2/3 solved, got ${JSON.stringify(audit.summary)}`);
    assert.strictEqual(audit.summary.errorCount, 1);
    assert.strictEqual(audit.items[2].correct, false);
    assert.strictEqual(audit.items[2].diagnosticErrorTag, 'DOMAIN_RESTRICTION_DROPPED');
    assert(audit.markdownExport.includes('# Algebra II Domain Review — Pythos CAS Verified Study Summary'));
    assert(audit.markdownExport.includes('Preserved Domain Restrictions'));
  });

  // =========================================================================
  // E2.2 END-TO-END HTTP ROUTES INTEGRATION
  // =========================================================================
  await runTest('E2.2 Express v2.0.0 API routes (/worksheet/*, /practice/*, /mastery/*, /validation/metrics) work end-to-end', async () => {
    process.env.NODE_ENV = 'test';
    const { app } = require('../server/server');
    const srv = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = srv.address().port;

    const reqJson = (method, reqPath, bodyObj = null) => new Promise((resolve, reject) => {
      const payload = bodyObj ? JSON.stringify(bodyObj) : null;
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          'X-Pythos-Session': 'http_test_stu_v2',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
        }
      }, (res) => {
        let data = '';
        res.on('data', d => data += d);
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });

    try {
      const parseOk = await reqJson('POST', '/api/worksheet/parse', { text: '1. 2*x + 5 = 11\n2. x^2 - 9 = 0' });
      assert.strictEqual(parseOk.status, 200);
      assert.strictEqual(parseOk.body.count, 2);

      const parseBad = await reqJson('POST', '/api/worksheet/parse', { text: '' });
      assert.strictEqual(parseBad.status, 400);

      const drillRes = await reqJson('POST', '/api/practice/verified-drill', { topic: 'linear_sign_discipline', difficulty: 'easier', seed: 77 });
      assert.strictEqual(drillRes.status, 200);
      assert.strictEqual(drillRes.body.casVerified, true);

      const gradeRes = await reqJson('POST', '/api/practice/check-drill', { drill: drillRes.body, studentAnswer: drillRes.body.expectedAnswer });
      assert.strictEqual(gradeRes.status, 200);
      assert.strictEqual(gradeRes.body.correct, true);
      assert(gradeRes.body.masteryMap.totalAttempts >= 1);

      const mapRes = await reqJson('GET', '/api/mastery/map');
      assert.strictEqual(mapRes.status, 200);
      assert(mapRes.body.masteryMap.totalAttempts >= 1);

      const valMetrics = await reqJson('GET', '/api/validation/metrics');
      assert.strictEqual(valMetrics.status, 200);
      assert.strictEqual(valMetrics.body.gatesPassed, true);
      assert.strictEqual(valMetrics.body.kpis.falseVerifiedRatePct, 0);
    } finally {
      resetMasteryStore('http_test_stu_v2');
      await new Promise(r => srv.close(r));
    }
  });

  // =========================================================================
  // E3.1 KPI BENCHMARK SNAPSHOT, /validation/ MIRROR & FRONTEND v2.0.0 CONTRACTS
  // =========================================================================
  await runTest('E3.1 KPI benchmark snapshot passes all 4 North-Star gates, /validation/ mirrors cleanly, and v2.0.0 UI hooks are wired', () => {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const valHtml = fs.readFileSync(path.join(root, 'validation', 'index.html'), 'utf8');
    const mirrorValHtml = fs.readFileSync(path.join(root, 'server', 'site_sources', 'validation', 'index.html'), 'utf8');
    const bench = JSON.parse(fs.readFileSync(path.join(root, 'validation', 'benchmark-v200.json'), 'utf8'));

    assert.strictEqual(pkg.version, '2.0.0');
    assert(html.includes('"softwareVersion": "2.0.0"'));
    assert(html.includes('id="studyHubBtn"') && html.includes('id="studyHubModal"'));
    assert(appJs.includes('./modules/worksheetAndMasteryUI.js?v=2.0.0') && appJs.includes('initWorksheetAndMasteryHub'));

    assert.strictEqual(valHtml, mirrorValHtml, 'validation/index.html must identically mirror server/site_sources/validation/index.html');
    assert(valHtml.includes('id="v200LiveScoreboard"') && valHtml.includes('v2.0.0'));

    assert.strictEqual(bench.gatesPassed, true);
    assert(bench.kpis.falseVerifiedRatePct < 0.1);
    assert(bench.kpis.verifiedDeliveryRatePct >= 92);
    assert(bench.kpis.adversarialResistanceRatePct >= 95);
    assert(bench.kpis.medianVerificationMs < 2500);
  });

  console.log(`\n=== PHASE E (v2.0.0) AUDIT SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
