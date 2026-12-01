/**
 * test/test-problem-model-and-challenge-audit.js
 *
 * Comprehensive Regression & Architectural Verification Suite for Pythos v1.9.0 Core Redesign:
 * 1. Complete General Euclidean Triangle Solver (SSS, SAS, ASA, AAS, SSA 0/1/2 Ambiguous, AAA, Impossible)
 * 2. KaTeX Copy-Paste Normalization & Exact 3-Turn Law-of-Sines / SAS Incident Replay
 * 3. Persistent Multi-Turn ActiveProblemModel (Zero Ground-Truth Decay on Follow-Ups)
 * 4. Stage-2 Structural, Solvability & Conceptual Verification Gate (Positive & Negative Controls)
 * 5. Cross-Domain Method-Precondition Auditing (Pythagorean, L'Hôpital, Quadratic, Kinematics, Energy, Probability)
 * 6. Student Challenge / Method-Dispute Intent & Anti-Self-Anchoring Audit
 * 7. Deterministic Safe Fallback & Practice-Problem Generator Precondition Self-Audit
 */

const assert = require('assert');
const geometryEngine = require('../server/engines/geometryEngine');
const { normalizePastedKatexText } = require('../server/inputInterpreter');
const { buildProblemModel, formatProblemModelContext } = require('../server/problemModeler');
const { METHODS, evaluateProposedMethod } = require('../server/methodPreconditionRegistry');
const { verifyStructuralAndConceptualClaims, sanitizeStrayMarkdownEmphasis } = require('../server/structuralVerifier');
const { extractActiveProblemState } = require('../server/contextManager');
const { classifyStudentIntent, INTENTS } = require('../server/studentIntentClassifier');
const { auditStudentChallenge, formatChallengeResolutionContext } = require('../server/teachingIntelligence');
const { verifyResponseClaims } = require('../server/verificationBridge');
const { constructSafeVerifiedResponse } = require('../server/safeResponseConstructor');
const { generatePracticeProblem, validateProblemStructure, SUBTYPES, DOMAINS } = require('../server/practiceProblemGenerator');
const mathjsVerifier = require('../server/mathjsVerifier');
const { buildMathIR } = require('../server/mathIR');

console.log('======================================================================');
console.log('PYTHOS: PROBLEM MODELER, STAGE-2 STRUCTURAL VERIFIER & CHALLENGE AUDIT');
console.log('======================================================================\n');

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ [FAIL] ${name}: ${err.message}`);
    if (err.stack) {
      console.error('    ' + err.stack.split('\n').slice(1, 4).join('\n    '));
    }
  }
}

const VERBATIM_TURN_1 = `walk me through this:
Problem 1 – Using the Law of Sines
In
△
A
B
C
△ABC you know
A
=
4
0
∘
A=40
∘
b
=
7
b=7 cm
c
=
10
c=10 cm
What you need: Find the remaining angle
B
B and side
a
a.
Your first step: Write the ratio that involves the known angle‑side pair and the unknown angle
B
B. What equation do you get?
(Try it, then let me know what you obtain.)`;

const BAD_TURN_1_RESPONSE = `Step 1 – Write the Law of Sines
For any triangle $\\triangle ABC$ the Law of Sines tells us:
$$\\frac{a}{\\sin A} = \\frac{b}{\\sin B} = \\frac{c}{\\sin C}$$
So we pick the two fractions that contain the known quantity $b$ and the known* angle $A$:
$$\\frac{b}{\\sin B} = \\frac{a}{\\sin A}$$
At this point we cannot evaluate a numeric value for $\\sin B$ because $a$ is still unknown, but this is precisely the ratio the problem asked you to write.`;

const BAD_TURN_3_RESPONSE = `The Law of Cosines is useful when you know two sides and the included angle (the angle between those two sides) or when you know all three sides and want a missing angle.
In this triangle you have:
- a known angle $A = 40^\\circ$ not between the two known sides $b$ and $c$ (the side opposite $A$ is $a$, which we don't know yet);
- two known sides $b = 7\\text{ cm}$ and $c = 10\\text{ cm}$.
Because the known angle is not the angle formed by the two known sides, the Law of Cosines would involve the unknown side $a$ on both sides of the equation, making the algebra more cumbersome.
The Law of Sines, on the other hand, directly relates a known side to its opposite known angle and lets us bring in the unknown angle $B$ together with the known side $b$. That gives a single equation with only one unknown trigonometric function, which we can solve step-by-step.
So the most efficient first step is indeed to apply the Law of Sines:
$$\\frac{b}{\\sin B} = \\frac{a}{\\sin A}$$`;

const GOOD_TUTOR_RESPONSE = `**Quick heads-up on the problem setup:** Even though the heading says *Using the Law of Sines*, let's check the triangle geometry first!

In $\\triangle ABC$, side $b$ (connecting $A$ and $C$) and side $c$ (connecting $A$ and $B$) meet at vertex $A$. That means angle $A = 40^\\circ$ is the **included angle** between $b = 7\\text{ cm}$ and $c = 10\\text{ cm}$ — an **SAS (Side–Angle–Side)** configuration.

Because side $a$ (opposite $A$) is unknown, we have **no known opposite angle–side pair** yet, so any Law of Sines ratio has **two unknowns** and cannot be solved directly as Step 1. *(Note: if the worksheet had a typo and meant $a = 7\\text{ cm}$ instead of $b = 7\\text{ cm}$, then Law of Sines would apply immediately!)*

### Corrected Step 1 — Use the Law of Cosines First
To find side $a$ directly in one unknown, we use the **Law of Cosines**:
$$a^2 = b^2 + c^2 - 2bc\\cos(A)$$
Try substituting $b = 7$, $c = 10$, and $A = 40^\\circ$ to set up $a^2$, and let me know what you get!`;

(async () => {
  // =========================================================================
  // 1. COMPLETE GENERAL EUCLIDEAN TRIANGLE SOLVER MATRIX
  // =========================================================================
  await check('1. General Triangle Solver handles SAS (A=40°, b=7, c=10) with exact topology and verified numerical solution', () => {
    const res = geometryEngine.solveGeneralTriangle({ A: 40, b: 7, c: 10 });
    assert.strictEqual(res.status, 'VERIFIED');
    assert.strictEqual(res.configuration, 'SAS');
    assert.strictEqual(res.topology.knownIncludedAngle, 'A');
    assert.strictEqual(res.topology.knownOppositePairs.length, 0);
    assert.strictEqual(res.solvability.validFirstSteps[0].method, METHODS.LAW_OF_COSINES);
    assert(res.solvability.blockedFirstSteps.some(b => b.method === METHODS.LAW_OF_SINES && b.reason === 'NO_KNOWN_OPPOSITE_PAIR'));
    assert.strictEqual(res.solutions.length, 1);
    const sol = res.solutions[0];
    assert(Math.abs(sol.a - 6.461722) < 1e-3, `Expected a≈6.4617, got ${sol.a}`);
    assert(Math.abs(sol.B - 44.1327) < 1e-2, `Expected B≈44.13°, got ${sol.B}`);
    assert(Math.abs(sol.C - 95.8673) < 1e-2, `Expected C≈95.87°, got ${sol.C}`);
    assert.strictEqual(sol.checks.passed, true);
  });

  await check('2. General Triangle Solver handles SSS, ASA, AAS, SSA (0, 1, and 2 ambiguous solutions), AAA, and impossible inputs', () => {
    // SSS
    const sss = geometryEngine.solveGeneralTriangle({ a: 7, b: 9, c: 12 });
    assert.strictEqual(sss.status, 'VERIFIED');
    assert.strictEqual(sss.configuration, 'SSS');
    assert.strictEqual(sss.solvability.validFirstSteps[0].method, METHODS.LAW_OF_COSINES);
    assert(sss.solvability.blockedFirstSteps.some(b => b.method === METHODS.LAW_OF_SINES));

    // ASA
    const asa = geometryEngine.solveGeneralTriangle({ A: 40, B: 60, c: 10 });
    assert.strictEqual(asa.status, 'VERIFIED');
    assert.strictEqual(asa.configuration, 'ASA');
    assert.strictEqual(asa.solutions[0].C, 80);

    // AAS
    const aas = geometryEngine.solveGeneralTriangle({ A: 35, B: 65, a: 8 });
    assert.strictEqual(aas.status, 'VERIFIED');
    assert.strictEqual(aas.configuration, 'AAS');
    assert.strictEqual(aas.topology.knownOppositePairs.length, 1);

    // SSA - 2 Solutions (Ambiguous case: A=30°, a=7, b=10 -> b*sin(30°)=5 < 7 < 10)
    const ssa2 = geometryEngine.solveGeneralTriangle({ A: 30, a: 7, b: 10 });
    assert.strictEqual(ssa2.status, 'VERIFIED');
    assert.strictEqual(ssa2.configuration, 'SSA_TWO_AMBIGUOUS');
    assert.strictEqual(ssa2.solutions.length, 2);
    assert(Math.abs(ssa2.solutions[0].B + ssa2.solutions[1].B - 180) < 1e-3);

    // SSA - 1 Unique Solution (a >= b: A=30°, a=12, b=10)
    const ssa1 = geometryEngine.solveGeneralTriangle({ A: 30, a: 12, b: 10 });
    assert.strictEqual(ssa1.status, 'VERIFIED');
    assert.strictEqual(ssa1.configuration, 'SSA_ONE');
    assert.strictEqual(ssa1.solutions.length, 1);

    // SSA - 0 Solutions (a < b*sin(A): A=30°, a=3, b=10 -> sin(B)=1.667 > 1)
    const ssa0 = geometryEngine.solveGeneralTriangle({ A: 30, a: 3, b: 10 });
    assert.strictEqual(ssa0.status, 'FAILED');
    assert.strictEqual(ssa0.configuration, 'SSA_ZERO');
    assert.strictEqual(ssa0.error, 'SSA_NO_SOLUTION');

    // AAA - Underdetermined
    const aaa = geometryEngine.solveGeneralTriangle({ A: 50, B: 60, C: 70 });
    assert.strictEqual(aaa.status, 'UNDERDETERMINED');
    assert.strictEqual(aaa.configuration, 'AAA_UNDERDETERMINED');

    // Impossible angle sum
    const badAng = geometryEngine.solveGeneralTriangle({ A: 100, B: 90, c: 5 });
    assert.strictEqual(badAng.status, 'FAILED');
    assert.strictEqual(badAng.error, 'ANGLE_SUM_VIOLATION');
  });

  // =========================================================================
  // 2. KATEX COPY-PASTE NORMALIZATION & VERBATIM 3-TURN INCIDENT REPLAY
  // =========================================================================
  await check('3. KaTeX copy-paste normalizer + ProblemModeler accurately parse verbatim Turn 1 and detect PREMISE_METHOD_CONFLICT', () => {
    const norm = normalizePastedKatexText(VERBATIM_TURN_1);
    assert(norm.includes('△ABC') && norm.includes('A=40°') && norm.includes('b=7 cm') && norm.includes('c=10 cm'));

    const model = buildProblemModel(VERBATIM_TURN_1);
    assert(model !== null, 'ProblemModel must not be null for verbatim Turn 1');
    assert.strictEqual(model.domain, 'geometry');
    assert.strictEqual(model.subtype, 'GENERAL_TRIANGLE');
    assert.strictEqual(model.configuration, 'SAS');
    assert.strictEqual(model.knowns.A.value, 40);
    assert.strictEqual(model.knowns.b.value, 7);
    assert.strictEqual(model.knowns.c.value, 10);
    assert.deepStrictEqual(model.unknowns, ['a', 'B', 'C']);
    assert.strictEqual(model.topology.knownIncludedAngle, 'A');
    assert.strictEqual(model.premiseAudit.hasPremiseConflict, true);
    assert.strictEqual(model.premiseAudit.conflicts[0].statedMethod, METHODS.LAW_OF_SINES);
    assert.strictEqual(model.premiseAudit.conflicts[0].requiredMethod, METHODS.LAW_OF_COSINES);

    const ctx = formatProblemModelContext(model, { tutorMode: true });
    assert(ctx.includes('CRITICAL PREMISE-CONFLICT DETECTED'));
    assert(ctx.includes('INCLUDED ANGLE FACT'));
    assert(ctx.includes('Law of Cosines'));
    assert(ctx.includes('DO NOT SPOIL FINAL NUMERIC ANSWERS IN TUTOR MODE'));
  });

  await check('4. Persistent ActiveProblemModel survives Turn 2 & Turn 3 follow-ups and Challenge Self-Audit catches prior-turn errors', () => {
    const historyAtTurn2 = [
      { role: 'user', content: VERBATIM_TURN_1 },
      { role: 'assistant', content: BAD_TURN_1_RESPONSE }
    ];
    const turn2Input = 'yes there were some problems in there lets work on them';
    const stateTurn2 = extractActiveProblemState(historyAtTurn2, [], { excludeUnverifiedUserSteps: true });
    assert(stateTurn2.active && stateTurn2.active.problemModel, 'ActiveProblemModel must persist on Turn 2');
    assert.strictEqual(stateTurn2.active.problemModel.configuration, 'SAS');

    const intentTurn2 = classifyStudentIntent(turn2Input, historyAtTurn2, stateTurn2);
    assert.strictEqual(intentTurn2.intent, INTENTS.METHOD_OR_ERROR_CHALLENGE);

    const auditTurn2 = auditStudentChallenge({
      studentText: turn2Input,
      studentIntent: intentTurn2,
      conversationHistory: historyAtTurn2,
      problemModel: stateTurn2.active.problemModel
    });
    assert.strictEqual(auditTurn2.triggered, true);
    assert.strictEqual(auditTurn2.priorHadErrors, true, 'Self-audit must detect that Bad Turn 1 failed premise disclosure');

    const historyAtTurn3 = [
      ...historyAtTurn2,
      { role: 'user', content: turn2Input },
      { role: 'assistant', content: 'Great—let us sort out the points giving you trouble. First ratio: b/sin(B) = a/sin(A).' }
    ];
    const turn3Input = "so shouldn't we use the law of cosines here?";
    const stateTurn3 = extractActiveProblemState(historyAtTurn3, [], { excludeUnverifiedUserSteps: true });
    assert(stateTurn3.active && stateTurn3.active.problemModel, 'ActiveProblemModel must persist on Turn 3');
    assert.strictEqual(stateTurn3.active.problemModel.configuration, 'SAS');

    const intentTurn3 = classifyStudentIntent(turn3Input, historyAtTurn3, stateTurn3);
    assert.strictEqual(intentTurn3.intent, INTENTS.METHOD_OR_ERROR_CHALLENGE);
    assert.strictEqual(intentTurn3.proposedMethod, METHODS.LAW_OF_COSINES);

    const auditTurn3 = auditStudentChallenge({
      studentText: turn3Input,
      studentIntent: intentTurn3,
      conversationHistory: historyAtTurn3,
      problemModel: stateTurn3.active.problemModel
    });
    assert.strictEqual(auditTurn3.triggered, true);
    assert.strictEqual(auditTurn3.studentProposedValidMethod, true);
    assert.strictEqual(auditTurn3.methodVerdict.status, 'VALID_AND_REQUIRED');

    const challengeCtx = formatChallengeResolutionContext(auditTurn3);
    assert(challengeCtx.includes('ANTI-ANCHORING') && challengeCtx.includes('Law of Cosines') && challengeCtx.includes('VALID_AND_REQUIRED'));
  });

  // =========================================================================
  // 3. STAGE-2 STRUCTURAL VERIFIER (ADVERSARIAL NEGATIVE + CLEAN POSITIVE)
  // =========================================================================
  await check('5. Stage-2 Structural Verifier catches ALL 4 falsehoods in Bad Turn 3 and misses in Bad Turn 1, while passing Good Tutor Response cleanly', async () => {
    const model = buildProblemModel(VERBATIM_TURN_1);

    // Negative Control A: Bad Turn 3 (previously passed equation-only verifier with 0 errors!)
    const bad3Stage2 = verifyStructuralAndConceptualClaims(BAD_TURN_3_RESPONSE, model);
    assert.strictEqual(bad3Stage2.verified, false, 'Bad Turn 3 MUST be rejected by Stage-2 verifier');
    const codes = new Set(bad3Stage2.violations.map(v => v.code));
    assert(codes.has('TOPOLOGY_CONTRADICTION'), `Expected TOPOLOGY_CONTRADICTION, got ${[...codes].join(', ')}`);
    assert(codes.has('NONEXISTENT_KNOWN_PAIR_CLAIM'), `Expected NONEXISTENT_KNOWN_PAIR_CLAIM, got ${[...codes].join(', ')}`);
    assert(codes.has('INAPPLICABLE_METHOD_ENDORSED'), `Expected INAPPLICABLE_METHOD_ENDORSED, got ${[...codes].join(', ')}`);
    assert(codes.has('VALID_METHOD_FALSELY_REJECTED'), `Expected VALID_METHOD_FALSELY_REJECTED, got ${[...codes].join(', ')}`);
    assert(codes.has('UNDERDETERMINED_EQUATION_CLAIMED_SOLVABLE'), `Expected UNDERDETERMINED_EQUATION_CLAIMED_SOLVABLE, got ${[...codes].join(', ')}`);

    // Also verify end-to-end via verifyResponseClaims()!
    const fullBad3Audit = await verifyResponseClaims(BAD_TURN_3_RESPONSE, "so shouldn't we use the law of cosines here?", undefined, { problemModel: model });
    assert(fullBad3Audit.invalidClaims.length >= 4, `verifyResponseClaims must surface Stage-2 violations, got ${fullBad3Audit.invalidClaims.length}`);

    // Negative Control B: Bad Turn 1 (silently obeyed Law of Sines premise without flagging conflict)
    const bad1Stage2 = verifyStructuralAndConceptualClaims(BAD_TURN_1_RESPONSE, model);
    assert.strictEqual(bad1Stage2.verified, false, 'Bad Turn 1 MUST be rejected for UNFLAGGED_PREMISE_CONFLICT');
    assert(bad1Stage2.violations.some(v => v.code === 'UNFLAGGED_PREMISE_CONFLICT'));

    // Positive Control: Good Tutor Response passes BOTH Stage-1 and Stage-2 with 0 invalid claims!
    const goodStage2 = verifyStructuralAndConceptualClaims(GOOD_TUTOR_RESPONSE, model);
    assert.strictEqual(goodStage2.verified, true, `Good Tutor Response must pass Stage-2 cleanly; got violations: ${JSON.stringify(goodStage2.violations)}`);
    const fullGoodAudit = await verifyResponseClaims(GOOD_TUTOR_RESPONSE, VERBATIM_TURN_1, undefined, { problemModel: model });
    assert.strictEqual(fullGoodAudit.invalidClaims.length, 0, `Good Tutor Response must have 0 invalid claims, got: ${JSON.stringify(fullGoodAudit.invalidClaims)}`);

    // Stray markdown emphasis hygiene ("known* angle" -> "known angle")
    assert.strictEqual(sanitizeStrayMarkdownEmphasis('relate that pair to the known* angle A'), 'relate that pair to the known angle A');
    assert.strictEqual(sanitizeStrayMarkdownEmphasis('this is *italic* text and **bold** text'), 'this is *italic* text and **bold** text');
  });

  // =========================================================================
  // 4. CROSS-DOMAIN METHOD-PRECONDITION AUDITING
  // =========================================================================
  await check('6. Cross-domain Method-Precondition Registry detects premise conflicts across Calculus, Algebra, Physics, and Probability', () => {
    // Calculus: L'Hôpital on non-indeterminate limit (x+3)/(x+1) as x -> 1 gives 4/2 = 2
    const limModel = buildProblemModel("Use L'Hôpital's rule to evaluate lim_{x -> 1} (x + 3)/(x + 1)");
    assert(limModel && limModel.premiseAudit.hasPremiseConflict, 'Must flag L\'Hôpital precondition conflict on 4/2');
    assert.strictEqual(limModel.premiseAudit.conflicts[0].reasonCode, 'NON_INDETERMINATE_FORM');

    // Algebra: Quadratic formula on linear equation 3x + 5 = 11
    const linModel = buildProblemModel('Use the quadratic formula to solve 3x + 5 = 11');
    assert(linModel && linModel.premiseAudit.hasPremiseConflict, 'Must flag quadratic formula conflict on degree-1 equation');
    assert.strictEqual(linModel.premiseAudit.conflicts[0].reasonCode, 'NON_QUADRATIC_DEGREE');

    // Physics: Constant-acceleration kinematics on a(t) = 3t
    const kinModel = buildProblemModel('Using constant-acceleration kinematics, find velocity when a(t) = 3t + 2');
    assert(kinModel && kinModel.premiseAudit.hasPremiseConflict, 'Must flag constant-acceleration kinematics conflict on variable a(t)');
    assert.strictEqual(kinModel.premiseAudit.conflicts[0].reasonCode, 'NON_CONSTANT_ACCELERATION');

    // Physics: Conservation of mechanical energy with kinetic friction
    const energyModel = buildProblemModel('Use conservation of mechanical energy for a block sliding down a rough ramp with kinetic friction μ_k = 0.2');
    assert(energyModel && energyModel.premiseAudit.hasPremiseConflict, 'Must flag conservation of mechanical energy conflict with friction');
    assert.strictEqual(energyModel.premiseAudit.conflicts[0].reasonCode, 'NON_CONSERVATIVE_WORK_PRESENT');

    // Probability: Independence product rule on dependent events
    const probModel = buildProblemModel('Events A and B are dependent (drawn without replacement). Find P(A∩B) = P(A)*P(B).');
    assert(probModel && probModel.premiseAudit.hasPremiseConflict, 'Must flag independence rule conflict on dependent events');
    assert.strictEqual(probModel.premiseAudit.conflicts[0].reasonCode, 'EVENTS_NOT_INDEPENDENT');

    // Geometry: Pythagorean theorem on non-right SAS triangle (A=40°, b=7, c=10)
    const pythModel = buildProblemModel('Use the Pythagorean theorem on triangle ABC where A = 40°, b = 7, c = 10');
    assert(pythModel && pythModel.premiseAudit.hasPremiseConflict, 'Must flag Pythagorean theorem conflict on non-right SAS triangle');
    assert.strictEqual(pythModel.premiseAudit.conflicts[0].statedMethod, METHODS.PYTHAGOREAN_THEOREM);
  });

  // =========================================================================
  // 5. DETERMINISTIC SAFE FALLBACK & PRACTICE GENERATOR SELF-AUDIT
  // =========================================================================
  await check('7. SafeResponseConstructor generates certified fallback honoring Tutor Mode, and PracticeProblemGenerator rejects premise conflicts', () => {
    const model = buildProblemModel(VERBATIM_TURN_1);
    const activeState = { active: { problemModel: model } };

    // Tutor Mode fallback: flags premise conflict, states Law of Cosines formula, does NOT spoil final numeric answer
    const tutorFallback = constructSafeVerifiedResponse({
      userPrompt: VERBATIM_TURN_1,
      activeProblemState: activeState,
      tutorMode: true
    });
    assert(tutorFallback && tutorFallback.source === 'DETERMINISTIC_PROBLEM_MODEL');
    assert(tutorFallback.content.includes('SAS') && tutorFallback.content.includes('a^2 = b^2 + c^2 - 2bc\\cos(A)'));
    assert(!tutorFallback.content.includes('6.4617'), 'Tutor Mode fallback must not spoil final numeric value');

    // Normal Mode fallback: includes full verified solution
    const normalFallback = constructSafeVerifiedResponse({
      userPrompt: VERBATIM_TURN_1,
      activeProblemState: activeState,
      tutorMode: false
    });
    assert(normalFallback && normalFallback.content.includes('6.4617') && normalFallback.content.includes('44.13'));

    // PracticeProblemGenerator: rejects deliberately flawed SAS "Using the Law of Sines" candidate
    const badPracticeValidation = validateProblemStructure({
      domain: DOMAINS.TRIGONOMETRY,
      subtype: SUBTYPES.LAW_OF_SINES,
      problemText: 'Using the Law of Sines: In △ABC, A = 40°, b = 7 cm, c = 10 cm. Find angle B and side a.',
      expression: 'A = 40°, b = 7 cm, c = 10 cm'
    });
    assert.strictEqual(badPracticeValidation.valid, false, 'Practice validator MUST reject mislabeled Law of Sines SAS problem');

    // PracticeProblemGenerator: generates valid Law of Sines & Law of Cosines problems across all difficulties
    for (const diff of ['easier', 'similar', 'harder']) {
      const los = generatePracticeProblem({
        difficulty: diff,
        conversationHistory: [{ role: 'user', content: 'Give me a law of sines practice problem' }]
      });
      assert.strictEqual(los.subtype, SUBTYPES.LAW_OF_SINES);
      const losModel = buildProblemModel(los.problemText);
      assert(losModel && !losModel.premiseAudit.hasPremiseConflict, `Generated Law of Sines (${diff}) must have zero premise conflicts`);

      const loc = generatePracticeProblem({
        difficulty: diff,
        conversationHistory: [{ role: 'user', content: 'Give me a law of cosines practice problem' }]
      });
      assert.strictEqual(loc.subtype, SUBTYPES.LAW_OF_COSINES);
      const locModel = buildProblemModel(loc.problemText);
      assert(locModel && !locModel.premiseAudit.hasPremiseConflict, `Generated Law of Cosines (${diff}) must have zero premise conflicts`);
    }
  });

  // =========================================================================
  // 6. AST-FIRST ARITHMETIC INVARIANT ENGINE (REPORT PY-1233fe5d REGRESSION)
  // =========================================================================
  await check('8. Report PY-1233fe5d & AST Arithmetic Invariant Engine: compound trig passes, bare trig range errors fail, AST log/div0/BigNumber underflow accurate, MathIR ignores deg/rad', async () => {
    // 1. Exact replay of PY-1233fe5d claim: Law of Cosines compound expression
    const py1233 = mathjsVerifier.verify({
      domain: 'arithmetic',
      claim_type: 'arithmetic',
      data: {
        expression: '7^2 + 10^2 - 2*(7)*(10)cos(40 deg)',
        proposed_value: 41.7538,
        is_approximate: true,
        tolerance: 0.005
      }
    });
    assert.strictEqual(py1233.verified, true, `PY-1233fe5d Law of Cosines step must verify cleanly, got: ${JSON.stringify(py1233)}`);
    assert.strictEqual(py1233.status, 'VERIFIED');

    // 2. Compound STEM trig formulas MUST NEVER falsely trigger TRIGONOMETRIC_RANGE_VIOLATION
    const compoundPositives = [
      { expression: '20 * cos(30 deg)', proposed_value: 17.3205, is_approximate: true, tolerance: 0.005 },
      { expression: '0.5 * 7 * 10 * sin(40 deg)', proposed_value: 22.4976, is_approximate: true, tolerance: 0.005 },
      { expression: '50 * 4 * cos(60 deg)', proposed_value: 100, is_approximate: true, tolerance: 0.005 },
      { expression: '8 * sin(65 deg) / sin(35 deg)', proposed_value: 12.6407, is_approximate: true, tolerance: 0.005 },
      { expression: 'sec(60 deg) - 2', proposed_value: 0, is_approximate: true, tolerance: 1e-6 },
      { expression: '0.5 * sec(0)', proposed_value: 0.5 },
      { expression: '1 - cos(0)', proposed_value: 0 }
    ];
    for (const tc of compoundPositives) {
      const r = mathjsVerifier.verify({ domain: 'arithmetic', claim_type: 'arithmetic', data: tc });
      assert.strictEqual(r.verified, true, `Compound trig "${tc.expression} = ${tc.proposed_value}" must verify, got: ${JSON.stringify(r)}`);
    }

    // 3. Bare trig range violations MUST STILL fail with TRIGONOMETRIC_RANGE_VIOLATION
    const bareTrigNegatives = [
      { expression: 'cos(40 deg)', proposed_value: 41.7538, is_approximate: true, tolerance: 0.005 },
      { expression: 'sin(30 deg)', proposed_value: 1.5 },
      { expression: '-cos(60 deg)', proposed_value: -2.0 },
      { expression: '(sec(60 deg))', proposed_value: 0.5 },
      { expression: 'csc(30 deg)', proposed_value: 0.2 }
    ];
    for (const tc of bareTrigNegatives) {
      const r = mathjsVerifier.verify({ domain: 'arithmetic', claim_type: 'arithmetic', data: tc });
      assert.strictEqual(r.verified, false, `Bare trig range violation "${tc.expression} = ${tc.proposed_value}" must fail`);
      assert.strictEqual(r.error_type, 'TRIGONOMETRIC_RANGE_VIOLATION', `Expected TRIGONOMETRIC_RANGE_VIOLATION for "${tc.expression}", got ${r.error_type}`);
    }

    // 4. AST-evaluated log domain, zero denominator, and BigNumber underflow checks
    const logPos = mathjsVerifier.verifyArithmetic({ expression: 'log(0.5)', proposed_value: -0.6931, is_approximate: true, tolerance: 0.005 });
    assert.strictEqual(logPos.verified, true, `verifyArithmetic log(0.5) must verify cleanly, got: ${JSON.stringify(logPos)}`);

    const logExprPos = mathjsVerifier.verifyArithmetic({ expression: 'log(-2 + 10)', proposed_value: 2.0794, is_approximate: true, tolerance: 0.005 });
    assert.strictEqual(logExprPos.verified, true, `verifyArithmetic log(-2 + 10) must verify cleanly, got: ${JSON.stringify(logExprPos)}`);

    const logExprNeg = mathjsVerifier.verifyArithmetic({ expression: 'log(3 - 5)', proposed_value: 0 });
    assert.strictEqual(logExprNeg.verified, false);
    assert.strictEqual(logExprNeg.status, 'DOMAIN_ERROR');

    const divZeroEval = mathjsVerifier.verifyArithmetic({ expression: '1 / (5 - 5)', proposed_value: 0 });
    assert.strictEqual(divZeroEval.verified, false);
    assert.strictEqual(divZeroEval.status, 'DIVISION_BY_ZERO');

    const genuineUnderflow = mathjsVerifier.verifyArithmetic({ expression: '10^(-400)', proposed_value: 0 });
    assert.strictEqual(genuineUnderflow.verified, false);
    assert.strictEqual(genuineUnderflow.error_type, 'FLOATING_POINT_UNDERFLOW');

    // 5. MathIR must NOT pollute free variables with angle unit keywords (deg/rad)
    const ir = buildMathIR('7^2 + 10^2 - 2*(7)*(10)*cos(40*deg)');
    assert(!ir.variables.includes('deg'), `MathIR.variables must not include unit keyword "deg", got: ${JSON.stringify(ir.variables)}`);

    // 6. Certified deterministic SAS fallback (Normal Mode with 7^2 + 10^2 - 2(7)(10)cos(40°) ≈ 41.7538) MUST pass full Stage-1 + Stage-2 re-verification!
    const model = buildProblemModel(VERBATIM_TURN_1);
    const normalFallback = constructSafeVerifiedResponse({
      userPrompt: VERBATIM_TURN_1,
      activeProblemState: { active: { problemModel: model } },
      tutorMode: false
    });
    const fallbackAudit = await verifyResponseClaims(normalFallback.content, VERBATIM_TURN_1, undefined, { problemModel: model });
    assert.strictEqual(fallbackAudit.invalidClaims.length, 0, `Certified deterministic SAS fallback must have 0 invalid claims, got: ${JSON.stringify(fallbackAudit.invalidClaims)}`);
  });

  console.log('\n======================================================================');
  console.log(`PROBLEM MODEL & CHALLENGE AUDIT RESULTS: ${passed}/${passed + failed} PASSED (${failed} failed)`);
  console.log('======================================================================');
  process.exit(failed > 0 ? 1 : 0);
})();
