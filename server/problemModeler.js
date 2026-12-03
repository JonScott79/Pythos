/**
 * server/problemModeler.js
 *
 * Deterministic Problem Modeling & Constraint-Graph Engine for Pythos.
 *
 * Converts raw user problem statements (including pasted KaTeX/textbook problems)
 * into a structured, immutable ProblemModel containing:
 *   - domain, subtype, entities, knowns, unknowns
 *   - exact topology (e.g. opposite angle-side pairs, included angle, adjacent sides)
 *   - solvability & degrees of freedom (validFirstSteps vs. blockedFirstSteps)
 *   - premiseAudit (detects contradictions between prompt-stated methods/premises and given data)
 *   - verifiedSolution (authoritative deterministic numerical/symbolic solution)
 *
 * Designed to persist across multi-turn conversations in ActiveProblemState so
 * ground truth NEVER decays on follow-up turns or student challenges.
 */

const math = require('mathjs');
const geometryEngine = require('./engines/geometryEngine');
const { normalizePastedKatexText } = require('./inputInterpreter');
const {
  METHODS,
  extractMentionedMethods,
  getMethodLabel,
  auditProblemPremises
} = require('./methodPreconditionRegistry');

/**
 * Extracts triangle parameters (sides a, b, c and angles A, B, C) from natural/LaTeX/KaTeX text.
 * Guards strictly against matching English articles ("a") or non-triangle algebraic variables.
 */
function extractGeneralTriangleParams(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  const text = normalizePastedKatexText(rawText)
    .replace(/\u2212/g, '-')
    .replace(/\^\{\s*\\circ\s*\}|\^\\circ|\\circ|∘/g, '°')
    .replace(/\\triangle\s*/g, '△')
    .replace(/\\angle\s*/g, '∠')
    .replace(/\\(?:text|mathrm)\{([^}]*)\}/g, '$1')
    .replace(/\\\(|\\\)|\\\[|\\\]|\$/g, ' ');

  const hasTriangleSignal =
    /△\s*[A-Z]{3}|\btriangle\b|\blaw\s+of\s+(?:sines?|cosines?)\b|\boblique\s+triangle\b|\bsolve\s+(?:the\s+)?triangle\b/i.test(text);
  if (!hasTriangleSignal) return null;

  // Exclude pure conceptual/identity questions without numeric triangle parameters
  if (/\b(?:pythagorean\s+(?:trigonometric\s+)?identit(?:y|ies)|trigonometric\s+identit(?:y|ies))\b/i.test(text) && !/[A-Ca-c]\s*=\s*\d/.test(text)) {
    return null;
  }

  const sides = { a: null, b: null, c: null };
  const angles = { A: null, B: null, C: null };
  const units = { a: null, b: null, c: null, A: 'deg', B: 'deg', C: 'deg' };

  // 1. Extract uppercase angles A, B, C:
  // Supports: "A = 40°", "∠A = 40°", "angle A = 40 degrees", "m∠A = 40", "A = 40 deg", "A = 1.2 rad"
  const anglePattern = /(?:(?:angle|m\s*∠|∠)\s*|\b)([ABC])\s*(?:=|is)\s*([0-9]+(?:\.[0-9]+)?)\s*(°|deg(?:rees?)?|rad(?:ians?)?)?(?![a-zA-Z0-9_])/g;
  let m;
  while ((m = anglePattern.exec(text)) !== null) {
    const key = m[1];
    const val = parseFloat(m[2]);
    const unitRaw = (m[3] || '').toLowerCase();
    // Avoid matching "Area = 40" or "Problem A = ..." unless it's strictly a single capital A/B/C
    // Check character before match isn't part of a word
    const before = m.index > 0 ? text.slice(Math.max(0, m.index - 12), m.index) : '';
    if (/\b(?:problem|part|option|choice|question|case|step|area)\s*$/i.test(before)) continue;
    // If no degree/radian marker, still accept if preceded by angle/∠ or if lowercase sides appear in the triangle text
    const hasAngleMarker = Boolean(unitRaw) || /(?:angle|∠)\s*$/i.test(m[0].slice(0, m[0].indexOf(key)));
    if (!Number.isFinite(val)) continue;
    if (hasAngleMarker || /\b[abc]\s*=\s*\d/.test(text)) {
      if (angles[key] === null) {
        angles[key] = unitRaw.startsWith('rad') ? (val * 180) / Math.PI : val;
        units[key] = unitRaw.startsWith('rad') ? 'rad' : 'deg';
      }
    }
  }

  // 2. Extract lowercase sides a, b, c:
  // Supports: "b = 7 cm", "c = 10", "side a = 5 m"
  const sidePattern = /(?:(?:side\s+)?\b)([abc])\s*=\s*([0-9]+(?:\.[0-9]+)?)\s*(cm|mm|m|km|in|inches|ft|feet|yd|yards|mi|units?)?(?![a-zA-Z0-9_°])/g;
  while ((m = sidePattern.exec(text)) !== null) {
    const key = m[1];
    const val = parseFloat(m[2]);
    const unitStr = m[3] || null;
    if (!Number.isFinite(val)) continue;
    // Skip if this looks like an angle assignment in lowercase ("a = 40°")
    const afterChar = text[m.index + m[0].length] || '';
    if (afterChar === '°') continue;
    if (sides[key] === null) {
      sides[key] = val;
      if (unitStr) units[key] = unitStr;
    }
  }

  // Also support "sides 7, 8, and 9" or "sides of 7, 8, 9" when no explicit a=,b=,c= found
  const knownSideCount = Object.values(sides).filter(v => v !== null).length;
  const knownAngleCount = Object.values(angles).filter(v => v !== null).length;
  if (knownSideCount === 0 && knownAngleCount === 0) {
    const tripleSides = text.match(/sides?\s+(?:of\s+)?([0-9]+(?:\.[0-9]+)?)\s*(?:cm|m|ft|in)?\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*(?:cm|m|ft|in)?\s*(?:,|and)\s*([0-9]+(?:\.[0-9]+)?)/i);
    if (tripleSides) {
      sides.a = parseFloat(tripleSides[1]);
      sides.b = parseFloat(tripleSides[2]);
      sides.c = parseFloat(tripleSides[3]);
    }
  }

  // Also support unlabeled three-angle statements:
  // - "three angles of 60°", "three 60° angles", "three equal 60° angles", "all angles are 60°", "all three angles are 60°"
  // - "angles are 60°, 60°, 70°", "angles of 60°, 60°, and 70°"
  if (Object.values(angles).every(v => v === null)) {
    const threeEqualAngles =
      text.match(/(?:three\s+(?:equal\s+)?angles\s+(?:of|measuring|are|=)\s*|all\s+(?:three\s+)?angles\s+(?:are|equal|measure)\s*)([0-9]+(?:\.[0-9]+)?)\s*(?:°|\^\{\\circ\}|\^\\circ|deg(?:rees?)?)?/i) ||
      text.match(/three\s+(?:equal\s+|congruent\s+)?([0-9]+(?:\.[0-9]+)?)\s*(?:°|\^\{\\circ\}|\^\\circ|deg(?:rees?)?)\s+angles\b/i);
    if (threeEqualAngles) {
      const angVal = parseFloat(threeEqualAngles[1]);
      if (Number.isFinite(angVal) && angVal > 0) {
        angles.A = angVal;
        angles.B = angVal;
        angles.C = angVal;
      }
    } else {
      const tripleAngles = text.match(/angles?\s+(?:are|of|=|:)?\s*([0-9]+(?:\.[0-9]+)?)\s*(?:°|\^\{\\circ\}|\^\\circ|deg(?:rees?)?)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*(?:°|\^\{\\circ\}|\^\\circ|deg(?:rees?)?)\s*(?:,\s*(?:and\s+)?|\s+and\s+)([0-9]+(?:\.[0-9]+)?)\s*(?:°|\^\{\\circ\}|\^\\circ|deg(?:rees?)?)/i);
      if (tripleAngles) {
        angles.A = parseFloat(tripleAngles[1]);
        angles.B = parseFloat(tripleAngles[2]);
        angles.C = parseFloat(tripleAngles[3]);
      }
    }
  }

  // Also check explicit "right triangle" with right angle at C/A/B if not already stated
  if (/\bright\s+triangle\b/i.test(text) && angles.A === null && angles.B === null && angles.C === null) {
    const rightAt = text.match(/right\s+angle\s+at\s+([ABC])\b/i);
    if (rightAt) {
      angles[rightAt[1].toUpperCase()] = 90;
    }
  }

  const totalKnown =
    Object.values(sides).filter(v => v !== null).length +
    Object.values(angles).filter(v => v !== null).length;
  if (totalKnown < 3) return null;

  return { sides, angles, units, normalizedText: text };
}

/**
 * Extracts a cross-domain precondition model for Calculus, Algebra, Physics, or Probability
 * when a named method is explicitly stated in the prompt.
 */
function buildCrossDomainPreconditionModel(rawText) {
  const text = normalizePastedKatexText(rawText);
  const mentioned = extractMentionedMethods(text);
  if (mentioned.length === 0) return null;

  // 1. Calculus: L'Hôpital's rule precondition check on lim_{x -> c} num / den
  if (mentioned.includes(METHODS.LHOPITAL_RULE)) {
    const limMatch = text.match(/(?:lim(?:it)?(?:\s+as)?\s*(?:_\{)?\s*([a-zA-Z])\s*(?:->|\\to|→|approaches)\s*([-+]?\d+(?:\.\d+)?)\s*\}?)\s*(?:of\s+)?(?:\$|\(|\\\[)?\s*(?:\\frac\{([^{}]+)\}\{([^{}]+)\}|\(([^()]+)\)\s*\/\s*\(([^()]+)\))/i);
    if (limMatch) {
      const varName = limMatch[1];
      const pt = parseFloat(limMatch[2]);
      const numStr = (limMatch[3] || limMatch[5] || '').trim();
      const denStr = (limMatch[4] || limMatch[6] || '').trim();
      if (numStr && denStr && Number.isFinite(pt)) {
        try {
          const numVal = Number(math.evaluate(numStr, { [varName]: pt }));
          const denVal = Number(math.evaluate(denStr, { [varName]: pt }));
          if (Number.isFinite(numVal) && Number.isFinite(denVal)) {
            const isZeroOverZero = Math.abs(numVal) < 1e-9 && Math.abs(denVal) < 1e-9;
            const directForm = `${numVal}/${denVal}`;
            const model = {
              modelId: `limit_${Date.now()}`,
              domain: 'calculus',
              subtype: 'LIMIT_EVALUATION',
              configuration: isZeroOverZero ? 'INDETERMINATE_0_OVER_0' : 'NON_INDETERMINATE',
              knowns: { [varName]: { value: pt, unit: null }, numeratorAtPoint: { value: numVal }, denominatorAtPoint: { value: denVal } },
              unknowns: ['limit'],
              topology: { numerator: numStr, denominator: denStr, approachPoint: pt, variable: varName },
              solvability: {
                isWellPosed: true,
                lhopitalApplicable: isZeroOverZero,
                directForm,
                validFirstSteps: isZeroOverZero
                  ? [{ method: METHODS.LHOPITAL_RULE, target: 'limit', unknownCount: 1, reason: `Direct substitution yields 0/0, so L'Hôpital's rule applies.` }]
                  : [{ method: 'DIRECT_SUBSTITUTION_OR_ALGEBRA', target: 'limit', unknownCount: 1, reason: `Direct substitution yields ${directForm} (not 0/0 or ∞/∞); L'Hôpital's rule is invalid here.` }],
                blockedFirstSteps: isZeroOverZero
                  ? []
                  : [{ method: METHODS.LHOPITAL_RULE, reason: 'NON_INDETERMINATE_FORM', minUnknownsInAnyEquation: 0, explanation: `Direct substitution yields ${directForm}, which is NOT an indeterminate form (0/0 or ∞/∞). Applying L'Hôpital's rule produces a wrong answer.` }]
              },
              verifiedSolution: Math.abs(denVal) > 1e-9 ? { exactValue: numVal / denVal } : { exactValue: 'DNE / ±∞ (vertical asymptote)' }
            };
            model.premiseAudit = auditProblemPremises(text, model);
            return model;
          }
        } catch (_) {}
      }
    }
  }

  // 2. Algebra: Quadratic Formula precondition check (degree != 2)
  if (mentioned.includes(METHODS.QUADRATIC_FORMULA)) {
    const eqMatch = text.match(/([-+0-9a-zA-Z\s^*().]+)=([-+0-9a-zA-Z\s^*().]+)/);
    if (eqMatch) {
      const eqStr = `${eqMatch[1]} = ${eqMatch[2]}`.trim();
      const hasCubicOrHigher = /\^\s*[3-9]/.test(eqStr);
      const hasZeroX2 = /(?:^|[+\s])0\s*\*?\s*[a-zA-Z]\s*\^\s*2\b/.test(eqStr);
      const hasX2 = /[a-zA-Z]\s*\^\s*2\b/.test(eqStr) && !hasZeroX2;
      const degree = hasCubicOrHigher ? 3 : (hasX2 ? 2 : 1);
      if (degree !== 2) {
        const model = {
          modelId: `poly_${Date.now()}`,
          domain: 'algebra',
          subtype: 'POLYNOMIAL_EQUATION',
          configuration: degree === 1 ? 'LINEAR_DEGREE_1' : `DEGREE_${degree}`,
          knowns: { equation: { value: eqStr } },
          unknowns: ['x'],
          topology: { degree },
          solvability: {
            isWellPosed: true,
            degree,
            validFirstSteps: [{ method: degree === 1 ? 'LINEAR_ISOLATION' : 'HIGHER_DEGREE_SOLVER', target: 'x', unknownCount: 1, reason: `Equation has degree ${degree}, not 2.` }],
            blockedFirstSteps: [{ method: METHODS.QUADRATIC_FORMULA, reason: 'NON_QUADRATIC_DEGREE', minUnknownsInAnyEquation: 0, explanation: `Quadratic formula requires a ≠ 0 (degree 2), but this equation has degree ${degree}.` }]
          },
          verifiedSolution: null
        };
        model.premiseAudit = auditProblemPremises(text, model);
        return model;
      }
    }
  }

  // 3. Physics: Constant-Acceleration Kinematics vs time-varying a(t)
  if (mentioned.includes(METHODS.CONSTANT_ACCELERATION_KINEMATICS)) {
    const hasTimeVaryingAccel = /\ba\s*\(\s*t\s*\)\s*=\s*[^.;,\n]*(?<![a-zA-Z])t(?![a-zA-Z])/i.test(text) || /\bacceleration\s+(?:varies|depends\s+on\s+time|is\s+given\s+by\s+a\(t\))/i.test(text);
    if (hasTimeVaryingAccel) {
      const model = {
        modelId: `kin_${Date.now()}`,
        domain: 'physics',
        subtype: 'KINEMATICS',
        configuration: 'VARIABLE_ACCELERATION',
        knowns: {},
        unknowns: ['v(t)', 'x(t)'],
        topology: { accelerationType: 'TIME_VARYING' },
        solvability: {
          isWellPosed: true,
          isConstantAcceleration: false,
          validFirstSteps: [{ method: 'CALCULUS_INTEGRATION', target: 'v(t)', unknownCount: 1, reason: 'Acceleration depends on time t, so integrate a(t) directly.' }],
          blockedFirstSteps: [{ method: METHODS.CONSTANT_ACCELERATION_KINEMATICS, reason: 'NON_CONSTANT_ACCELERATION', minUnknownsInAnyEquation: 0, explanation: 'SUVAT / constant-acceleration equations are invalid when a(t) varies with time.' }]
        },
        verifiedSolution: null
      };
      model.premiseAudit = auditProblemPremises(text, model);
      return model;
    }
  }

  // 4. Physics: Conservation of Mechanical Energy when friction/drag is present
  if (mentioned.includes(METHODS.CONSERVATION_OF_MECHANICAL_ENERGY)) {
    const hasFrictionOrDrag = /\b(?:friction|kinetic\s+friction|coefficient\s+of\s+friction|μ_?k|mu_?k|air\s+resistance|drag\s+force|non[\s-]+conservative\s+work)\b/i.test(text) &&
      !/\b(?:frictionless|no\s+friction|neglect(?:ing)?\s+(?:friction|air\s+resistance)|ignore\s+friction|without\s+friction)\b/i.test(text);
    if (hasFrictionOrDrag) {
      const model = {
        modelId: `energy_${Date.now()}`,
        domain: 'physics',
        subtype: 'WORK_ENERGY',
        configuration: 'NON_CONSERVATIVE_WORK',
        knowns: {},
        unknowns: ['v', 'W_nc'],
        topology: { nonConservativeForcesPresent: true },
        solvability: {
          isWellPosed: true,
          hasNonConservativeWork: true,
          validFirstSteps: [{ method: 'WORK_ENERGY_THEOREM', target: 'energy', unknownCount: 1, reason: 'Non-conservative work (friction/drag) is present; use ΔK + ΔU = W_nc.' }],
          blockedFirstSteps: [{ method: METHODS.CONSERVATION_OF_MECHANICAL_ENERGY, reason: 'NON_CONSERVATIVE_WORK_PRESENT', minUnknownsInAnyEquation: 0, explanation: 'Mechanical energy is not conserved when friction or drag removes energy from the system.' }]
        },
        verifiedSolution: null
      };
      model.premiseAudit = auditProblemPremises(text, model);
      return model;
    }
  }

  // 5. Probability: Independence Product Rule when events are dependent / without replacement / mutually exclusive
  if (mentioned.includes(METHODS.INDEPENDENCE_PRODUCT_RULE)) {
    const isDependent = /\b(?:dependent|not\s+independent|without\s+replacement|mutually\s+exclusive|disjoint)\b/i.test(text);
    if (isDependent) {
      const model = {
        modelId: `prob_${Date.now()}`,
        domain: 'probability',
        subtype: 'JOINT_PROBABILITY',
        configuration: 'DEPENDENT_EVENTS',
        knowns: {},
        unknowns: ['P(A∩B)'],
        topology: { independent: false },
        solvability: {
          isWellPosed: true,
          isIndependent: false,
          validFirstSteps: [{ method: 'GENERAL_MULTIPLICATION_RULE', target: 'P(A∩B)', unknownCount: 1, reason: 'Events are not independent; use P(A∩B) = P(A)P(B|A).' }],
          blockedFirstSteps: [{ method: METHODS.INDEPENDENCE_PRODUCT_RULE, reason: 'EVENTS_NOT_INDEPENDENT', minUnknownsInAnyEquation: 0, explanation: 'P(A∩B) = P(A)P(B) fails for dependent or mutually exclusive events.' }]
        },
        verifiedSolution: null
      };
      model.premiseAudit = auditProblemPremises(text, model);
      return model;
    }
  }

  return null;
}

/**
 * Builds a unified deterministic ProblemModel from raw problem text.
 * Returns null if the input does not match a structured modelable problem.
 */
function buildProblemModel(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;

  // 1. General Euclidean Triangle Model (SSS, SAS, ASA, AAS, SSA Ambiguous, AAA, Impossible)
  const triParams = extractGeneralTriangleParams(rawText);
  if (triParams) {
    const { sides, angles, units, normalizedText } = triParams;
    const solverResult = geometryEngine.solveGeneralTriangle({
      a: sides.a,
      b: sides.b,
      c: sides.c,
      A: angles.A,
      B: angles.B,
      C: angles.C,
      unit: 'degrees'
    });

    const knowns = {};
    for (const k of ['a', 'b', 'c']) {
      if (sides[k] !== null) knowns[k] = { value: sides[k], unit: units[k] || null, kind: 'side' };
    }
    for (const k of ['A', 'B', 'C']) {
      if (angles[k] !== null) knowns[k] = { value: angles[k], unit: 'deg', kind: 'angle' };
    }
    const unknowns = ['a', 'b', 'c', 'A', 'B', 'C'].filter(k => !(k in knowns));

    const isAAA = solverResult.configuration === 'AAA_UNDERDETERMINED';
    const isImpossibleAngleSum = solverResult.error === 'ANGLE_SUM_VIOLATION';
    const knownAngleSum = [angles.A, angles.B, angles.C]
      .filter(v => typeof v === 'number' && Number.isFinite(v))
      .reduce((acc, v) => acc + v, 0);

    const normalizedConfig = isAAA ? 'AAA' : (solverResult.configuration || 'UNKNOWN');
    const baseSolvability = solverResult.solvability || {
      isWellPosed: solverResult.status === 'VERIFIED',
      solutionCount: Array.isArray(solverResult.solutions) ? solverResult.solutions.length : 0,
      validFirstSteps: [],
      blockedFirstSteps: []
    };
    const solvability = {
      ...baseSolvability,
      ...(isAAA ? { status: 'UNDERDETERMINED_SCALE', reason: solverResult.reason } : {}),
      ...(isImpossibleAngleSum ? { status: 'IMPOSSIBLE_ANGLE_SUM', angleSum: knownAngleSum, reason: solverResult.reason } : {})
    };

    const model = {
      modelId: `triangle_${normalizedConfig.toLowerCase()}`,
      domain: 'geometry',
      subtype: 'GENERAL_TRIANGLE',
      sourceText: normalizedText,
      configuration: normalizedConfig,
      status: solverResult.status,
      knowns,
      unknowns,
      topology: solverResult.topology || {
        oppositePairs: { A: 'a', B: 'b', C: 'c' },
        knownOppositePairs: [],
        adjacentSidesOf: { A: ['b', 'c'], B: ['a', 'c'], C: ['a', 'b'] },
        includedAngleOf: { 'b,c': 'A', 'a,c': 'B', 'a,b': 'C' },
        knownIncludedAngle: null
      },
      solvability,
      verifiedSolution: solverResult.status === 'VERIFIED' ? {
        solutions: solverResult.solutions || [],
        exactResult: solverResult.exactResult,
        formattedResult: solverResult.formattedResult,
        derivationSteps: solverResult.derivationSteps || [],
        verificationEvidence: solverResult.verificationEvidence || null
      } : {
        error: solverResult.error || null,
        reason: solverResult.reason || null,
        solutions: []
      }
    };

    model.premiseAudit = auditProblemPremises(normalizedText, model);
    return model;
  }

  // 2. Cross-Domain Precondition Models (Calculus, Algebra, Physics, Probability)
  const crossDomain = buildCrossDomainPreconditionModel(rawText);
  if (crossDomain) {
    crossDomain.sourceText = normalizePastedKatexText(rawText);
    return crossDomain;
  }

  return null;
}

/**
 * Formats an authoritative, immutable system prompt context block from a ProblemModel.
 * Respects Tutor Mode (does not spoil final numeric answers prematurely when tutorMode is on,
 * while strictly enforcing topology, method preconditions, and premise-conflict disclosure).
 */
function formatProblemModelContext(problemModel, options = {}) {
  if (!problemModel || typeof problemModel !== 'object') return '';
  const { tutorMode = false } = options;

  const lines = [
    `\n\n# AUTHORITATIVE DETERMINISTIC PROBLEM MODEL (${problemModel.domain.toUpperCase()} / ${problemModel.subtype})`,
    `- **Configuration**: ${problemModel.configuration} (status: ${problemModel.status || 'VERIFIED'})`
  ];

  // Knowns & Unknowns
  const knownEntries = Object.entries(problemModel.knowns || {}).map(([k, v]) => {
    const valStr = typeof v === 'object' && v !== null ? `${v.value}${v.unit === 'deg' ? '°' : (v.unit ? ' ' + v.unit : '')}` : String(v);
    return `${k} = ${valStr}`;
  });
  if (knownEntries.length > 0) {
    lines.push(`- **Given Knowns**: ${knownEntries.join(', ')}`);
  }
  if (Array.isArray(problemModel.unknowns) && problemModel.unknowns.length > 0) {
    lines.push(`- **Unknowns**: ${problemModel.unknowns.join(', ')}`);
  }

  // Exact Triangle Topology Facts
  if (problemModel.subtype === 'GENERAL_TRIANGLE' && problemModel.topology) {
    const t = problemModel.topology;
    const knownPairsStr = (t.knownOppositePairs || []).length > 0
      ? t.knownOppositePairs.map(p => `(${p.angle}, ${p.side})`).join(', ')
      : 'NONE (zero known opposite angle–side pairs)';
    lines.push(`- **Exact Triangle Topology**:`);
    lines.push(`  * Opposite pairs: (A, a), (B, b), (C, c)`);
    lines.push(`  * Known opposite pairs: ${knownPairsStr}`);
    if (t.knownIncludedAngle) {
      const adj = t.adjacentSidesOf?.[t.knownIncludedAngle] || [];
      lines.push(`  * **INCLUDED ANGLE FACT**: Angle ${t.knownIncludedAngle} IS STRICTLY THE INCLUDED ANGLE formed between known sides ${adj.join(' and ')} (side ${t.knownIncludedAngle.toLowerCase()} is opposite ${t.knownIncludedAngle} and is UNKNOWN). NEVER claim angle ${t.knownIncludedAngle} is "not between" ${adj.join(' and ')}.`);
    }
  }

  // Valid vs Blocked First Steps
  const validSteps = problemModel.solvability?.validFirstSteps || [];
  const blockedSteps = problemModel.solvability?.blockedFirstSteps || [];
  if (validSteps.length > 0) {
    lines.push(`- **Valid Directly-Solvable First Step(s) (1 unknown)**:`);
    for (const vs of validSteps) {
      lines.push(`  * **${getMethodLabel(vs.method)}** -> solves \`${vs.target}\`${vs.latex ? ` via $${vs.latex}$` : ''}. Reason: ${vs.reason}`);
    }
  }
  if (blockedSteps.length > 0) {
    lines.push(`- **BLOCKED / INAPPLICABLE First Step(s) (DO NOT ENDORSE AS DIRECTLY SOLVABLE)**:`);
    for (const bs of blockedSteps) {
      lines.push(`  * **${getMethodLabel(bs.method)}** [BLOCKED: ${bs.reason}${bs.minUnknownsInAnyEquation ? `, min unknowns in any equation = ${bs.minUnknownsInAnyEquation}` : ''}] — ${bs.explanation}`);
    }
  }

  // Premise Conflict Directive (TRUTH OVER PREMISE!)
  if (problemModel.premiseAudit && problemModel.premiseAudit.hasPremiseConflict) {
    lines.push(`\n## CRITICAL PREMISE-CONFLICT DETECTED (TRUTH OVER PREMISE MANDATE)`);
    for (const c of problemModel.premiseAudit.conflicts) {
      lines.push(`- **Conflict**: The prompt asks to use **${c.statedMethodLabel}**, which VIOLATES mathematical preconditions (${c.reasonCode}).`);
      lines.push(`- **Mathematical Reality**: ${c.explanation}`);
      if (c.requiredMethodLabel) {
        lines.push(`- **Required Valid First Method**: **${c.requiredMethodLabel}**`);
      }
      if (Array.isArray(c.likelyTypoHints) && c.likelyTypoHints.length > 0) {
        lines.push(`- **Possible Source Typo Note**: ${c.likelyTypoHints.join(' ')}`);
      }
    }
    lines.push(`- **MANDATORY PEDAGOGICAL ACTION**:`);
    lines.push(`  1. Immediately and politely alert the student upfront to the mismatch between the problem's title/stated method and the actual given values.`);
    lines.push(`  2. Explain clearly WHY the stated method cannot be solved directly first (e.g. exact topology + count of unknowns).`);
    lines.push(`  3. Briefly mention the likely worksheet typo if applicable, AND offer to start cleanly with the mathematically valid method (${problemModel.premiseAudit.conflicts[0]?.requiredMethodLabel || 'the valid first step'}).`);
    lines.push(`  4. NEVER play along with an underdetermined or invalid first step just to match the prompt's wording!`);
  }

  // Verified Numerical Solution (for grounding; respect Tutor Mode withholding)
  if (problemModel.verifiedSolution) {
    if (problemModel.verifiedSolution.error) {
      lines.push(`- **Deterministic Impossibility / Failure**: ${problemModel.verifiedSolution.reason}`);
    } else if (problemModel.verifiedSolution.formattedResult) {
      if (tutorMode) {
        lines.push(`- **Authoritative Verified Ground Truth (FOR INTERNAL ACCURACY ONLY — DO NOT SPOIL FINAL NUMERIC ANSWERS IN TUTOR MODE UNLESS STUDENT ASKS)**: ${problemModel.verifiedSolution.formattedResult}`);
      } else {
        lines.push(`- **Authoritative Verified Solution**: ${problemModel.verifiedSolution.formattedResult}`);
        if (Array.isArray(problemModel.verifiedSolution.derivationSteps) && problemModel.verifiedSolution.derivationSteps.length > 0) {
          lines.push(`- **Verified Step Plan**:\n${problemModel.verifiedSolution.derivationSteps.map(s => `  * ${s}`).join('\n')}`);
        }
      }
    }
  }

  lines.push(`- **IMMUTABLE ACCURACY INVARIANT**: Never contradict the topology, method preconditions, unknown counts, or verified numerical values above on this turn OR any follow-up turn.\n`);
  return lines.join('\n');
}

module.exports = {
  extractGeneralTriangleParams,
  buildCrossDomainPreconditionModel,
  buildProblemModel,
  formatProblemModelContext
};
