/**
 * server/methodPreconditionRegistry.js
 *
 * Cross-Domain Mathematical Method Precondition & Premise-Conflict Registry for Pythos.
 *
 * Core Architectural Principle:
 * Every named mathematical or physical method has formal preconditions.
 * Before Pythos accepts a prompt's stated method (e.g. "Using the Law of Sines",
 * "Apply L'Hôpital's rule", "Use the Pythagorean theorem", "Use constant-acceleration
 * kinematics", "Multiply P(A)*P(B)"), it deterministically verifies whether those
 * preconditions hold on the problem's given quantities.
 *
 * If preconditions are violated, Pythos detects PREMISE_METHOD_CONFLICT upfront rather
 * than blindly following a flawed worksheet instruction or inventing false justifications.
 */

const METHODS = Object.freeze({
  LAW_OF_SINES: 'LAW_OF_SINES',
  LAW_OF_COSINES: 'LAW_OF_COSINES',
  PYTHAGOREAN_THEOREM: 'PYTHAGOREAN_THEOREM',
  LHOPITAL_RULE: 'LHOPITAL_RULE',
  QUADRATIC_FORMULA: 'QUADRATIC_FORMULA',
  CONSTANT_ACCELERATION_KINEMATICS: 'CONSTANT_ACCELERATION_KINEMATICS',
  CONSERVATION_OF_MECHANICAL_ENERGY: 'CONSERVATION_OF_MECHANICAL_ENERGY',
  INDEPENDENCE_PRODUCT_RULE: 'INDEPENDENCE_PRODUCT_RULE'
});

const METHOD_PATTERNS = Object.freeze([
  {
    id: METHODS.LAW_OF_SINES,
    label: 'Law of Sines',
    regex: /\b(?:law\s+of\s+sines?|sine\s+(?:rule|law))\b/i
  },
  {
    id: METHODS.LAW_OF_COSINES,
    label: 'Law of Cosines',
    regex: /\b(?:law\s+of\s+cosines?|cosine\s+(?:rule|law))\b/i
  },
  {
    id: METHODS.PYTHAGOREAN_THEOREM,
    label: 'Pythagorean Theorem',
    regex: /\b(?:pythagorean\s+theorem|pythagoras'?s?\s+theorem)\b/i
  },
  {
    id: METHODS.LHOPITAL_RULE,
    label: "L'Hôpital's Rule",
    regex: /\b(?:l['’`]?h[oô]pital(?:'s)?\s+rule)\b/i
  },
  {
    id: METHODS.QUADRATIC_FORMULA,
    label: 'Quadratic Formula',
    regex: /\b(?:quadratic\s+formula)\b/i
  },
  {
    id: METHODS.CONSTANT_ACCELERATION_KINEMATICS,
    label: 'Constant-Acceleration Kinematics (SUVAT)',
    regex: /\b(?:constant[\s-]+acceleration\s+kinematics?|kinematic\s+equations?|suvat)\b/i
  },
  {
    id: METHODS.CONSERVATION_OF_MECHANICAL_ENERGY,
    label: 'Conservation of Mechanical Energy',
    regex: /\b(?:conservation\s+of\s+mechanical\s+energy|mechanical\s+energy\s+is\s+conserved)\b/i
  },
  {
    id: METHODS.INDEPENDENCE_PRODUCT_RULE,
    label: 'Independence Product Rule P(A∩B) = P(A)P(B)',
    regex: /(?:\bp\s*\(\s*a\s*(?:∩|and|\\cap)\s*b\s*\)\s*=\s*p\s*\(\s*a\s*\)\s*(?:\*|·|\\cdot)?\s*p\s*\(\s*b\s*\)|\bmultiply\s+(?:the\s+)?probabilities?\s+assuming\s+independence\b)/i
  }
]);

/**
 * Extracts all named mathematical methods mentioned in a prompt or student turn.
 */
function extractMentionedMethods(text) {
  if (!text || typeof text !== 'string') return [];
  const found = [];
  for (const entry of METHOD_PATTERNS) {
    if (entry.regex.test(text)) {
      found.push(entry.id);
    }
  }
  return found;
}

/**
 * Human-readable display label for a canonical method ID.
 */
function getMethodLabel(methodId) {
  const match = METHOD_PATTERNS.find(m => m.id === methodId);
  return match ? match.label : String(methodId || 'Unknown Method');
}

/**
 * Audits all mentioned methods and explicit premise claims against a structured ProblemModel.
 * Returns a deterministic PremiseAudit object:
 * {
 *   statedMethods: string[],
 *   statedClaims: string[],
 *   hasPremiseConflict: boolean,
 *   conflicts: Array<{
 *     code: string,
 *     statedMethod: string,
 *     requiredMethod: string | null,
 *     explanation: string,
 *     likelyTypoHints: string[]
 *   }>
 * }
 */
function auditProblemPremises(rawText, problemModel) {
  const text = typeof rawText === 'string' ? rawText : '';
  const statedMethods = extractMentionedMethods(text);
  const statedClaims = [];
  const conflicts = [];

  if (!problemModel || typeof problemModel !== 'object') {
    return { statedMethods, statedClaims, hasPremiseConflict: false, conflicts };
  }

  // -------------------------------------------------------------------------
  // 1. GENERAL TRIANGLE PRECONDITION AUDITING
  // -------------------------------------------------------------------------
  if (problemModel.domain === 'geometry' && problemModel.subtype === 'GENERAL_TRIANGLE') {
    const config = problemModel.configuration;
    const topology = problemModel.topology || {};
    const solvability = problemModel.solvability || {};
    const blockedIds = new Set((solvability.blockedFirstSteps || []).map(b => b.method));
    const validFirst = (solvability.validFirstSteps || [])[0] || null;

    if (/\bknown\s+angle[\s\u2010-\u2015-]+side\s+pair\b/i.test(text) ||
        /\bknown\s+opposite\s+(?:angle|side)\s+pair\b/i.test(text)) {
      statedClaims.push('known angle-side pair');
    }

    // Check stated methods against blockedFirstSteps
    for (const methodId of statedMethods) {
      if (blockedIds.has(methodId)) {
        const blockInfo = (solvability.blockedFirstSteps || []).find(b => b.method === methodId);
        const likelyTypoHints = [];

        if (methodId === METHODS.LAW_OF_SINES && config === 'SAS' && topology.knownIncludedAngle) {
          const inc = topology.knownIncludedAngle;
          const opp = inc.toLowerCase();
          const adjSides = (topology.adjacentSidesOf && topology.adjacentSidesOf[inc]) || [];
          const firstAdj = adjSides[0];
          const firstAdjVal = problemModel.knowns?.[firstAdj]?.value;
          if (firstAdj && firstAdjVal !== undefined) {
            likelyTypoHints.push(
              `If the problem had meant side ${opp} = ${firstAdjVal} (opposite angle ${inc}) instead of ${firstAdj} = ${firstAdjVal}, then (${inc}, ${opp}) would form a known opposite pair and Law of Sines could be used first (SSA case).`
            );
          }
        }

        conflicts.push({
          code: 'METHOD_PRECONDITION_VIOLATED',
          statedMethod: methodId,
          statedMethodLabel: getMethodLabel(methodId),
          requiredMethod: validFirst ? validFirst.method : null,
          requiredMethodLabel: validFirst ? getMethodLabel(validFirst.method) : null,
          reasonCode: blockInfo?.reason || 'PRECONDITION_NOT_MET',
          explanation: blockInfo?.explanation ||
            `${getMethodLabel(methodId)} cannot be applied directly as the first step for a ${config} triangle.`,
          likelyTypoHints
        });
      }
    }

    // Check explicit false premise claim "known angle-side pair" when knownOppositePairs is empty
    if (statedClaims.includes('known angle-side pair') &&
        Array.isArray(topology.knownOppositePairs) &&
        topology.knownOppositePairs.length === 0) {
      const alreadyFlaggedLawOfSines = conflicts.some(c => c.statedMethod === METHODS.LAW_OF_SINES);
      if (!alreadyFlaggedLawOfSines) {
        conflicts.push({
          code: 'FALSE_GIVEN_PAIR_PREMISE',
          statedMethod: METHODS.LAW_OF_SINES,
          statedMethodLabel: getMethodLabel(METHODS.LAW_OF_SINES),
          requiredMethod: validFirst ? validFirst.method : null,
          requiredMethodLabel: validFirst ? getMethodLabel(validFirst.method) : null,
          reasonCode: 'NO_KNOWN_OPPOSITE_PAIR',
          explanation: `The prompt asks for a "known angle–side pair", but in this ${config} triangle no angle and its opposite side are both given.`,
          likelyTypoHints: []
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. CROSS-DOMAIN PRECONDITION AUDITING (CALCULUS, ALGEBRA, PHYSICS, PROBABILITY)
  // -------------------------------------------------------------------------
  if (problemModel.domain === 'calculus' && problemModel.subtype === 'LIMIT_EVALUATION') {
    if (statedMethods.includes(METHODS.LHOPITAL_RULE) && problemModel.solvability?.lhopitalApplicable === false) {
      conflicts.push({
        code: 'METHOD_PRECONDITION_VIOLATED',
        statedMethod: METHODS.LHOPITAL_RULE,
        statedMethodLabel: getMethodLabel(METHODS.LHOPITAL_RULE),
        requiredMethod: 'DIRECT_SUBSTITUTION_OR_ALGEBRA',
        requiredMethodLabel: 'Direct Substitution / Limit Analysis',
        reasonCode: 'NON_INDETERMINATE_FORM',
        explanation: `L'Hôpital's rule requires an indeterminate form (0/0 or ∞/∞), but direct evaluation gives ${problemModel.solvability.directForm || 'a non-indeterminate form'}.`,
        likelyTypoHints: []
      });
    }
  }

  if (problemModel.domain === 'algebra' && problemModel.subtype === 'POLYNOMIAL_EQUATION') {
    if (statedMethods.includes(METHODS.QUADRATIC_FORMULA) && problemModel.solvability?.degree !== 2) {
      conflicts.push({
        code: 'METHOD_PRECONDITION_VIOLATED',
        statedMethod: METHODS.QUADRATIC_FORMULA,
        statedMethodLabel: getMethodLabel(METHODS.QUADRATIC_FORMULA),
        requiredMethod: problemModel.solvability?.degree === 1 ? 'LINEAR_ISOLATION' : 'HIGHER_DEGREE_SOLVER',
        requiredMethodLabel: problemModel.solvability?.degree === 1 ? 'Linear Equation Isolation' : 'Polynomial Factoring / Root Solving',
        reasonCode: 'NON_QUADRATIC_DEGREE',
        explanation: `The quadratic formula requires a degree-2 polynomial with leading coefficient a ≠ 0, but this equation has degree ${problemModel.solvability?.degree}.`,
        likelyTypoHints: []
      });
    }
  }

  if (problemModel.domain === 'physics' && problemModel.subtype === 'KINEMATICS') {
    if (statedMethods.includes(METHODS.CONSTANT_ACCELERATION_KINEMATICS) && problemModel.solvability?.isConstantAcceleration === false) {
      conflicts.push({
        code: 'METHOD_PRECONDITION_VIOLATED',
        statedMethod: METHODS.CONSTANT_ACCELERATION_KINEMATICS,
        statedMethodLabel: getMethodLabel(METHODS.CONSTANT_ACCELERATION_KINEMATICS),
        requiredMethod: 'CALCULUS_INTEGRATION',
        requiredMethodLabel: 'Calculus Integration of a(t)',
        reasonCode: 'NON_CONSTANT_ACCELERATION',
        explanation: 'Constant-acceleration kinematic formulas (v = v₀ + at, Δx = v₀t + ½at²) are invalid because acceleration varies with time a(t). Integrate a(t) directly instead.',
        likelyTypoHints: []
      });
    }
  }

  if (problemModel.domain === 'physics' && problemModel.subtype === 'WORK_ENERGY') {
    if (statedMethods.includes(METHODS.CONSERVATION_OF_MECHANICAL_ENERGY) && problemModel.solvability?.hasNonConservativeWork === true) {
      conflicts.push({
        code: 'METHOD_PRECONDITION_VIOLATED',
        statedMethod: METHODS.CONSERVATION_OF_MECHANICAL_ENERGY,
        statedMethodLabel: getMethodLabel(METHODS.CONSERVATION_OF_MECHANICAL_ENERGY),
        requiredMethod: 'WORK_ENERGY_THEOREM',
        requiredMethodLabel: 'Work–Energy Theorem (including non-conservative work)',
        reasonCode: 'NON_CONSERVATIVE_WORK_PRESENT',
        explanation: 'Mechanical energy (K + U) is not conserved when friction, drag, or non-conservative external work is acting; use ΔK + ΔU = W_nc instead.',
        likelyTypoHints: []
      });
    }
  }

  if (problemModel.domain === 'probability' && problemModel.subtype === 'JOINT_PROBABILITY') {
    if (statedMethods.includes(METHODS.INDEPENDENCE_PRODUCT_RULE) && problemModel.solvability?.isIndependent === false) {
      conflicts.push({
        code: 'METHOD_PRECONDITION_VIOLATED',
        statedMethod: METHODS.INDEPENDENCE_PRODUCT_RULE,
        statedMethodLabel: getMethodLabel(METHODS.INDEPENDENCE_PRODUCT_RULE),
        requiredMethod: 'GENERAL_MULTIPLICATION_RULE',
        requiredMethodLabel: 'General Multiplication Rule P(A∩B) = P(A)P(B|A)',
        reasonCode: 'EVENTS_NOT_INDEPENDENT',
        explanation: 'P(A∩B) = P(A)P(B) requires events A and B to be independent, which is violated here (dependent or mutually exclusive events). Use P(A∩B) = P(A)P(B|A).',
        likelyTypoHints: []
      });
    }
  }

  return {
    statedMethods,
    statedClaims,
    hasPremiseConflict: conflicts.length > 0,
    conflicts
  };
}

/**
 * Evaluates a specific method proposed by a student (e.g. "so shouldn't we use the law of cosines here?")
 * against the active ProblemModel.
 */
function evaluateProposedMethod(methodId, problemModel) {
  if (!methodId || !problemModel || !problemModel.solvability) {
    return { status: 'UNKNOWN', methodId, reason: 'No active structured ProblemModel available.' };
  }

  const validList = problemModel.solvability.validFirstSteps || [];
  const blockedList = problemModel.solvability.blockedFirstSteps || [];

  const validMatch = validList.find(s => s.method === methodId);
  if (validMatch) {
    const isUniqueOrPrimary = validList.length === 1 || validList[0].method === methodId;
    return {
      status: isUniqueOrPrimary ? 'VALID_AND_REQUIRED' : 'VALID_ALTERNATIVE',
      methodId,
      methodLabel: getMethodLabel(methodId),
      step: validMatch,
      reason: validMatch.reason || `${getMethodLabel(methodId)} is valid and directly solvable here.`
    };
  }

  const blockedMatch = blockedList.find(b => b.method === methodId);
  if (blockedMatch) {
    return {
      status: 'INAPPLICABLE',
      methodId,
      methodLabel: getMethodLabel(methodId),
      reasonCode: blockedMatch.reason,
      reason: blockedMatch.explanation || `${getMethodLabel(methodId)} cannot be applied directly as the first step here.`,
      recommendedAlternative: validList[0] || null
    };
  }

  // Domain-specific non-triangle checks
  if (methodId === METHODS.LHOPITAL_RULE && problemModel.solvability.lhopitalApplicable === false) {
    return {
      status: 'INAPPLICABLE',
      methodId,
      methodLabel: getMethodLabel(methodId),
      reasonCode: 'NON_INDETERMINATE_FORM',
      reason: `L'Hôpital's rule does not apply because the direct form (${problemModel.solvability.directForm}) is not indeterminate (0/0 or ∞/∞).`
    };
  }
  if (methodId === METHODS.CONSTANT_ACCELERATION_KINEMATICS && problemModel.solvability.isConstantAcceleration === false) {
    return {
      status: 'INAPPLICABLE',
      methodId,
      methodLabel: getMethodLabel(methodId),
      reasonCode: 'NON_CONSTANT_ACCELERATION',
      reason: 'Constant-acceleration kinematic equations do not apply when acceleration depends on time.'
    };
  }

  return { status: 'UNKNOWN', methodId, methodLabel: getMethodLabel(methodId), reason: 'Method applicability not directly constrained by current model.' };
}

module.exports = {
  METHODS,
  METHOD_PATTERNS,
  extractMentionedMethods,
  getMethodLabel,
  auditProblemPremises,
  evaluateProposedMethod
};
