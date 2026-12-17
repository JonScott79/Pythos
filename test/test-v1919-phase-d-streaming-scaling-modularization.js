/**
 * test/test-v1919-phase-d-streaming-scaling-modularization.js
 *
 * Pythos v1.9.19 (Phase D) Audit Suite:
 *   - Track 1: Rolling per-provider RPM/TPM/RPD quota tracker, Groq header sync & tiered fast-path routing
 *   - Track 2: Progressive Verified-Block Streaming (math-fence splitter, live verified flush, strict fail-closed controls)
 *   - Track 3: Monolith modularization (textProviders, proofAuditBuilder, derivativeExtractor, frontend ES modules)
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const quotaTracker = require('../server/providers/providerQuotaTracker');
const providerPolicy = require('../server/providerPolicy');
const { createTextProviders } = require('../server/providers/textProviders');
const {
  hasUnclosedMathOrCodeBlock,
  splitCompletedBlocks,
  hasUnverifiedMathRisk,
  createProgressiveBlockStreamer
} = require('../server/streaming/progressiveBlockVerifier');
const {
  buildProofAuditCertificate,
  buildFastPathProofAudit
} = require('../server/orchestration/proofAuditBuilder');
const { extractDerivativeClaims } = require('../server/extractors/derivativeExtractor');
const { extractClaims, verifyResponseClaims } = require('../server/verificationBridge');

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
  console.log('\n=== PYTHOS v1.9.19 Phase D: Streaming, Scaling & Modularization Audit ===\n');

  // =========================================================================
  // TRACK 1: ROLLING PROVIDER QUOTA TRACKER & TIERED ROUTING
  // =========================================================================
  await runTest('D1.1 Quota tracker parses reset durations, syncs Groq headers, tracks rolling TPM/RPM/RPD, and blocks proactively', () => {
    quotaTracker.resetQuotaState();

    assert.strictEqual(quotaTracker.parseRateLimitResetToMs('12.5s'), 12500);
    assert.strictEqual(quotaTracker.parseRateLimitResetToMs('1m24.3s'), 84300);
    assert.strictEqual(quotaTracker.parseRateLimitResetToMs('450ms'), 450);

    const est = quotaTracker.estimateMessagesTokens([{ role: 'user', content: 'Solve x^2 - 5x + 6 = 0' }], 500);
    assert(est > 500 && est < 700, `Expected reasonable token estimate, got ${est}`);

    // Large uncompacted Ollama system prompt (~26k chars) must NOT inflate cloud estimate past 7,600 TPM or self-block a cold bucket
    const bigSysEst = quotaTracker.estimateMessagesTokens([
      { role: 'system', content: 'S'.repeat(26000) },
      { role: 'user', content: 'Differentiate x^3 + 4x^2.' }
    ], 700);
    assert(bigSysEst < 2200, `Compacted system prompt estimate should stay well below 2200 tokens, got ${bigSysEst}`);
    const coldCheck = quotaTracker.canAcceptRequest('groq-text', 9000, Date.now());
    assert.strictEqual(coldCheck.allowed, true, 'Cold bucket with tpmUsed=0 must never self-block before upstream headers sync');

    const now = Date.now();
    quotaTracker.syncProviderHeaders('groq-text', {
      'x-ratelimit-limit-requests': '30',
      'x-ratelimit-remaining-requests': '25',
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '400',
      'x-ratelimit-reset-tokens': '18s',
      'authorization': 'Bearer SHOULD_NEVER_BE_STORED'
    }, now);

    // 400 tokens remaining cannot fit a 1200-token request -> proactive skip BEFORE 429!
    const checkLarge = quotaTracker.canAcceptRequest('groq-text', 1200, now + 100);
    assert.strictEqual(checkLarge.allowed, false);
    assert.strictEqual(checkLarge.reason, 'PROACTIVE_TPM_HEADROOM');
    assert(checkLarge.retryAfter >= 17 && checkLarge.retryAfter <= 19);

    // Small 200-token request still fits
    const checkSmall = quotaTracker.canAcceptRequest('groq-text', 200, now + 100);
    assert.strictEqual(checkSmall.allowed, true);

    // Record usage & verify sanitized snapshot leaks zero credentials
    quotaTracker.recordRequestUsage('groq-text', { promptTokens: 300, completionTokens: 200, totalTokens: 500, latencyMs: 620 }, now + 200);
    const snap = quotaTracker.getProviderQuotaSnapshot('groq-text', now + 300);
    assert.strictEqual(snap.rpmUsed, 1);
    assert.strictEqual(snap.tpmUsed, 500);
    assert.strictEqual(snap.avgLatencyMs, 620);
    assert(!JSON.stringify(snap).includes('SHOULD_NEVER_BE_STORED'), 'Quota snapshot must never expose headers/secrets');

    quotaTracker.resetQuotaState();
  });

  await runTest('D1.2 Tiered routing proactively fails over on TPM pressure & honors preferFastTier while preserving $0 cost guardrail', () => {
    quotaTracker.resetQuotaState();
    providerPolicy.clearRateLimits();

    const mockRegistry = [
      { name: 'groq-text', capability: 'text', model: 'openai/gpt-oss-120b', freeEligible: true, enabled: () => true, isConfigured: () => true },
      { name: 'groq-text-fallback', capability: 'text', model: 'openai/gpt-oss-20b', freeEligible: true, fastTier: true, enabled: () => true, isConfigured: () => true },
      { name: 'paid-pro', capability: 'text', model: 'paid-mega', freeEligible: false, fastTier: true, enabled: () => true, isConfigured: () => true }
    ];

    // Normal turn selects primary groq-text
    const sel1 = providerPolicy.selectProvider({ capability: 'text', budgetMode: 'free_only', estimatedTokens: 1500 }, mockRegistry);
    assert.strictEqual(sel1.provider?.name, 'groq-text');

    // preferFastTier selects free fast-tier narrator (groq-text-fallback), NEVER paid-pro!
    const selFast = providerPolicy.selectProvider({ capability: 'text', budgetMode: 'free_only', estimatedTokens: 1500, preferFastTier: true }, mockRegistry);
    assert.strictEqual(selFast.provider?.name, 'groq-text-fallback');
    assert.strictEqual(selFast.fastTierSelected, true);

    // Simulate primary TPM exhaustion via live Groq header -> proactively selects groq-text-fallback without hitting 429
    quotaTracker.syncProviderHeaders('groq-text', {
      'x-ratelimit-remaining-tokens': '300',
      'x-ratelimit-reset-tokens': '25s'
    });
    const selFailover = providerPolicy.selectProvider({ capability: 'text', budgetMode: 'free_only', estimatedTokens: 1800 }, mockRegistry);
    assert.strictEqual(selFailover.provider?.name, 'groq-text-fallback', `Expected proactive failover to groq-text-fallback, got ${selFailover.provider?.name}`);

    // Policy telemetry includes quota object with zero secret leakage
    const tel = providerPolicy.getPolicyTelemetry(mockRegistry);
    assert(tel.providers.every(p => p.quota && typeof p.quota.utilizationPct === 'number'));

    quotaTracker.resetQuotaState();
  });

  // =========================================================================
  // TRACK 2: PROGRESSIVE VERIFIED-BLOCK STREAMING
  // =========================================================================
  await runTest('D2.1 Block splitter preserves display math (\\[...\\], $$...$$, \\begin{aligned}) and fenced code blocks intact', () => {
    const partial = 'Intro paragraph here.\n\n\\[\nx^2 - 5x + 6 = 0\n\n(x-2)(x-3) = 0';
    const r1 = splitCompletedBlocks(partial);
    assert.strictEqual(r1.completedBlocks.length, 1, 'Must only flush Intro while \\[ is still unclosed');
    assert.strictEqual(r1.completedBlocks[0], 'Intro paragraph here.');
    assert(hasUnclosedMathOrCodeBlock(r1.remainder));

    const closed = partial + '\n\\]\n\nFinal conclusion.';
    const r2 = splitCompletedBlocks(closed);
    assert.strictEqual(r2.completedBlocks.length, 2, 'Once \\] closes and blank line follows, math block is complete');
    assert.strictEqual(r2.remainder, 'Final conclusion.');

    const alignedOpen = 'Step 1:\n\n\\begin{aligned}\na &= 1\\\\\n\nb &= 2';
    const r3 = splitCompletedBlocks(alignedOpen);
    assert.strictEqual(r3.completedBlocks.length, 1);
    assert(hasUnclosedMathOrCodeBlock(r3.remainder));
  });

  await runTest('D2.2 Progressive Verified-Block Streamer flushes verified blocks live & FAILS CLOSED on invalid, unknown, or guarded blocks', async () => {
    const prompt = 'Compute 12 * 15 + 7 and check each step.';

    // 1. Valid multi-block derivation: intro + verified arithmetic block flush incrementally
    const emittedGood = [];
    const goodStreamer = createProgressiveBlockStreamer({
      promptStr: prompt,
      verifyResponseClaims,
      extractClaims,
      allowProgressive: true,
      onVerifiedBlock: (ev) => emittedGood.push(ev)
    });
    goodStreamer.pushDelta('Let us break this calculation into clean steps.\n\n');
    goodStreamer.pushDelta('First multiply twelve by fifteen: $$12 \\times 15 = 180$$\n\n');
    goodStreamer.pushDelta('Now add seven: $$180 + 7 = 187$$');
    const goodRes = await goodStreamer.finish();
    assert.strictEqual(goodRes.heldBack, false, 'Valid blocks must not hold back');
    assert.strictEqual(emittedGood.length, 2, `Expected 2 verified blocks flushed live (intro + step 1), got ${emittedGood.length}`);
    assert.strictEqual(emittedGood[0].blockIndex, 0);
    assert.strictEqual(emittedGood[1].blockIndex, 1);
    assert(emittedGood[1].claimCount >= 1);

    // 2. NEGATIVE CONTROL: Wrong arithmetic block (12 * 15 = 190) MUST NOT flush!
    const emittedBad = [];
    const badStreamer = createProgressiveBlockStreamer({
      promptStr: prompt,
      verifyResponseClaims,
      extractClaims,
      allowProgressive: true,
      onVerifiedBlock: (ev) => emittedBad.push(ev)
    });
    badStreamer.pushDelta('First multiply: $$12 \\times 15 = 190$$\n\n');
    badStreamer.pushDelta('Next step: $$190 + 7 = 197$$\n\n');
    const badRes = await badStreamer.finish();
    assert.strictEqual(badRes.heldBack, true, 'Invalid math block MUST fail closed and hold back');
    assert.strictEqual(emittedBad.length, 0, `Zero blocks may be emitted once an invalid block is detected, got ${emittedBad.length}`);

    // 3. NEGATIVE CONTROL: Block with unverified \boxed{...} risk holds back
    assert.strictEqual(hasUnverifiedMathRisk('Therefore the answer is \\boxed{42}.'), true);

    // 4. NEGATIVE CONTROL: Guarded turn (allowProgressive: false) buffers 100%
    const emittedGuarded = [];
    const guardedStreamer = createProgressiveBlockStreamer({
      promptStr: prompt,
      verifyResponseClaims,
      extractClaims,
      allowProgressive: false,
      onVerifiedBlock: (ev) => emittedGuarded.push(ev)
    });
    guardedStreamer.pushDelta('Let us check the premise carefully.\n\nFirst: $$12 \\times 15 = 180$$\n\n');
    const guardRes = await guardedStreamer.finish();
    assert.strictEqual(guardRes.heldBack, true);
    assert.strictEqual(emittedGuarded.length, 0);
  });

  // =========================================================================
  // TRACK 3: MONOLITH MODULARIZATION & CONTRACT INTEGRITY
  // =========================================================================
  await runTest('D3.1 Extracted backend modules (derivativeExtractor, proofAuditBuilder, textProviders) work cleanly standalone', async () => {
    // 1. derivativeExtractor standalone check + term-by-term sum-rule fidelity check (with negative control)
    const claims = [];
    extractDerivativeClaims({
      text: 'Given $y = x^3$, we find $$\\frac{dy}{dx} = 3*x^2.$$',
      promptStr: 'Find dy/dx for y = x^3',
      claims,
      unwrapBoxedLatex: (s) => s,
      stripTrailingUnbalancedBraces: (s) => s,
      normalizeSymbolicSide: (s) => s.replace(/\s+/g, '').replace(/(\d)([a-zA-Z])/g, '$1*$2'),
      hasAbstractFunctionPlaceholder: () => false
    });
    assert(claims.some(c => c.claim_type === 'derivative' && c.data?.expression === 'x^3' && c.data?.proposed_derivative === '3*x^2'),
      `Expected extracted derivative claim, got ${JSON.stringify(claims)}`);

    const polyPrompt = 'Differentiate f(x) = x^3 + 4x^2 - 7x + 2 step by step.';
    const stepByStepGood = [
      'Differentiate term by term:',
      '$$\\frac{d}{dx}(x^3) = 3x^2$$',
      '$$\\frac{d}{dx}(4x^2) = 8x$$',
      '$$\\frac{d}{dx}(-7x) = -7$$',
      'Therefore $f\'(x) = 3x^2 + 8x - 7$.'
    ].join('\n');
    const polyOk = await verifyResponseClaims(stepByStepGood, polyPrompt);
    assert.strictEqual(polyOk.invalidClaims.length, 0, `Sum-rule step-by-step derivative must pass: ${JSON.stringify(polyOk.invalidClaims)}`);
    assert(polyOk.verificationResults.filter(v => v.verified).length >= 3, 'Expected >=3 verified derivative claims');

    const wrongFnResp = '$$\\frac{d}{dx}(x^5) = 5x^4$$';
    const wrongFn = await verifyResponseClaims(wrongFnResp, polyPrompt);
    assert(wrongFn.invalidClaims.length >= 1, 'Unrelated function d/dx(x^5) MUST still be rejected as FIDELITY_MISMATCH');

    // 2. proofAuditBuilder check
    const cert = buildProofAuditCertificate({
      requestId: 'req-d31',
      verificationEvaluation: { state: 'VERIFIED' },
      verificationSummary: { verifiedCount: 2, unknownCount: 0, rejectedCount: 0, totalCount: 2 },
      verificationAudit: [{ stepIndex: 0, claimType: 'derivative', engine: 'sympy', verdict: 'VERIFIED', expressionEvaluated: 'd/dx(x^3)=3x^2' }],
      casScratchpadEval: { matched: true, results: [{ ok: true, tool: 'diff' }] },
      adversarialGuardEval: { triggered: false, triggeredGuards: [] }
    });
    assert.strictEqual(cert.state, 'VERIFIED');
    assert.strictEqual(cert.casScratchpadUsed, true);
    assert.deepStrictEqual(cert.casScratchpadTools, ['diff']);
    assert.deepStrictEqual(cert.engines, ['sympy']);

    const fastCert = buildFastPathProofAudit({
      requestId: 'req-fast',
      deterministicIntent: { type: 'GRAPH_PLOT' }
    });
    assert.strictEqual(fastCert.state, 'VERIFIED');
    assert.deepStrictEqual(fastCert.engines, ['deterministic']);
    assert.deepStrictEqual(fastCert.casScratchpadTools, ['graph_plot']);

    // 3. textProviders factory check
    const tp = createTextProviders({
      providerPolicy,
      PYTHOS_SYSTEM_PROMPT: 'sys',
      PYTHOS_COMPACT_VOICE_CORE: 'core',
      SERVER_PKG_VERSION: '1.9.19',
      getOllamaHost: () => 'http://localhost:11434',
      getOllamaHeaders: () => ({}),
      discoverAvailableGeminiModel: async () => null
    });
    assert.strictEqual(typeof tp.executeGroqTextCall, 'function');
    assert.strictEqual(typeof tp.executeGeminiTextCall, 'function');
    assert.strictEqual(typeof tp.executeOllamaTextCall, 'function');
  });

  await runTest('D3.2 Frontend ES modules, progressive verified_block consumer, and v1.9.19 version contracts are wired cleanly', () => {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'server', 'package.json'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
    const drawerMod = fs.readFileSync(path.join(root, 'modules', 'proofAuditDrawer.js'), 'utf8');
    const wbMod = fs.readFileSync(path.join(root, 'modules', 'derivationWorkbenchUI.js'), 'utf8');

    assert(/^(?:1\.9\.(?:19|[2-9]\d)|[2-9]\.\d+\.\d+)/.test(pkg.version), `Expected server version >= 1.9.19, got ${pkg.version}`);
    assert(/"softwareVersion":\s*"(?:1\.9\.(?:19|[2-9]\d)|[2-9]\.\d+\.\d+)"/.test(html));
    assert(/src="app\.js\?v=(?:1\.9\.(?:19|[2-9]\d)|[2-9]\.\d+\.\d+)"/.test(html));
    assert(appJs.includes('./modules/proofAuditDrawer.js'));
    assert(appJs.includes('./modules/derivationWorkbenchUI.js'));
    assert(appJs.includes('ev.type === "verified_block"'), 'app.js must handle progressive verified_block stream events');
    assert(appJs.includes('ev.progressiveSync'), 'app.js must handle seamless progressiveSync revision events');
    assert(drawerMod.includes('export function formatProofCertificateText'));
    assert(wbMod.includes('export function renderWorkbenchAuditResults'));
  });

  console.log(`\n=== PHASE D (v1.9.19) AUDIT SUMMARY: ${passed} passed, ${failed} failed ===\n`);
  process.exit(failed > 0 ? 1 : 0);
})();
