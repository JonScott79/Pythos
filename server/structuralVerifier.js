/**
 * server/structuralVerifier.js
 *
 * Stage-2 Structural, Solvability & Conceptual Verification Gate for Pythos.
 *
 * Why Stage-2 Exists:
 * Stage-1 verification (Math.js + SymPy CAS) verifies whether individual algebraic
 * equations are symbolically true (e.g., b/sin(B) = a/sin(A) is a true generic identity).
 * However, an LLM can emit 100% algebraically valid identities while making catastrophic
 * mathematical errors in:
 *   1. Domain topology / geometric incidence ("angle A is not between b and c" in △ABC)
 *   2. Nonexistent given pairs ("directly relates a known side to its opposite known angle" on SAS)
 *   3. Method precondition applicability ("most efficient first step is Law of Sines" on SAS)
 *   4. Falsely rejecting a required valid method ("Law of Cosines has unknown a on both sides")
 *   5. Equation degrees-of-freedom ("only one unknown" on an equation with 2+ unknowns)
 *   6. Failing to disclose a prompt-level premise/method contradiction
 *
 * Stage-2 audits the candidate response against the immutable deterministic ProblemModel
 * BEFORE delivery, catching these classes of falsehoods with zero dependence on LLM self-checking.
 */

const { METHODS, getMethodLabel } = require('./methodPreconditionRegistry');

/**
 * Splits response prose into normalized sentences/clauses for precise negation-aware auditing.
 */
function splitIntoAuditClauses(text) {
  if (!text || typeof text !== 'string') return [];
  const cleaned = text
    .replace(/\$\$[\s\S]*?\$\$/g, ' [MATH_BLOCK] ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' [MATH_BLOCK] ')
    .replace(/\$([^$\n]+)\$/g, ' $1 ')
    .replace(/\\\(([^)]+)\\\)/g, ' $1 ')
    .replace(/\\(?:text|mathrm|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\s+/g, ' ');
  return cleaned
    .split(/(?<=[.!?;])\s+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Extracts raw mathematical equation strings from a response to inspect which problem unknowns appear in them.
 */
function extractEquationSnippets(text) {
  if (!text || typeof text !== 'string') return [];
  const snippets = [];
  const blockRegex = /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\$([^$\n]+)\$|\\\(([^)]+)\\\)/g;
  let m;
  while ((m = blockRegex.exec(text)) !== null) {
    const expr = (m[1] || m[2] || m[3] || m[4] || '').trim();
    if (expr.includes('=')) {
      snippets.push(expr);
    }
  }
  return snippets;
}

/**
 * Counts which symbols from `unknowns` (e.g. ['a', 'B', 'C']) appear in a LaTeX/math equation string.
 */
function findUnknownsInEquation(eqStr, unknowns = []) {
  if (!eqStr || !Array.isArray(unknowns) || unknowns.length === 0) return [];
  // Strip LaTeX commands (\sin, \cos, \frac, \text{...}, etc.) so letters inside commands aren't miscounted
  const stripped = eqStr
    .replace(/\\(?:sin|cos|tan|csc|sec|cot|frac|dfrac|tfrac|sqrt|left|right|cdot|times|circ|text|mathrm|quad|qquad|approx|implies|Rightarrow)\b/g, ' ')
    .replace(/\b(?:sin|cos|tan|csc|sec|cot|cm|mm|deg|rad)\b/gi, ' ');

  const present = [];
  for (const sym of unknowns) {
    if (!sym || sym.length !== 1) continue;
    // Case-sensitive boundary match so uppercase angle A != lowercase side a
    const re = new RegExp(`(?<![A-Za-z0-9_])${sym}(?![A-Za-z0-9_])`);
    if (re.test(stripped)) {
      present.push(sym);
    }
  }
  return present;
}

/**
 * Audits a candidate assistant response against an active deterministic ProblemModel.
 *
 * @param {string} responseText - Candidate assistant response text
 * @param {Object} problemModel - Deterministic ProblemModel from server/problemModeler.js
 * @param {Object} [options={}] - { isFollowUpTurn?: boolean, studentChallenged?: boolean }
 * @returns {{ verified: boolean, violations: Array<Object> }}
 */
function verifyStructuralAndConceptualClaims(responseText, problemModel, options = {}) {
  if (!responseText || typeof responseText !== 'string' || !problemModel || typeof problemModel !== 'object') {
    return { verified: true, violations: [] };
  }

  const violations = [];
  const clauses = splitIntoAuditClauses(responseText);
  const fullClean = clauses.join(' ');
  const { topology = {}, solvability = {}, premiseAudit = {}, unknowns = [] } = problemModel;

  // =========================================================================
  // 1. GEOMETRIC INCIDENCE / TOPOLOGY CONTRADICTION AUDIT
  // =========================================================================
  if (problemModel.domain === 'geometry' && problemModel.subtype === 'GENERAL_TRIANGLE' && topology.knownIncludedAngle) {
    const inc = topology.knownIncludedAngle; // e.g., 'A'
    const adj = topology.adjacentSidesOf?.[inc] || []; // e.g., ['b', 'c']
    const [s1, s2] = adj;

    for (const clause of clauses) {
      // Skip clauses that explicitly quote a misconception only to refute it ("you might think ... is not between, but in fact it IS")
      const isRefutingMisconception = /\b(?:incorrect\s+to\s+say|wrong\s+to\s+say|mistake\s+to\s+think|not\s+true\s+that|actually\s+is\s+the\s+included|actually\s+is\s+between)\b/i.test(clause);
      if (isRefutingMisconception) continue;

      const deniesIncludedAngle =
        /\bknown\s+angle\b[^.]{0,50}\bnot\s+(?:between|the\s+angle\s+(?:between|formed\s+by)|the\s+included\s+angle)\b/i.test(clause) ||
        new RegExp(`\\b(?:angle\\s+)?${inc}\\b[^.]{0,40}\\b(?:is\\s+)?not\\s+(?:between|included|the\\s+included\\s+angle|formed\\s+by)\\b`, 'i').test(clause) ||
        (s1 && s2 && new RegExp(`\\bnot\\s+(?:between|formed\\s+by)\\s+(?:the\\s+)?(?:two\\s+)?(?:known\\s+)?sides?\\s+${s1}\\s+and\\s+${s2}\\b`, 'i').test(clause));

      if (deniesIncludedAngle) {
        violations.push({
          code: 'TOPOLOGY_CONTRADICTION',
          error_type: 'TOPOLOGY_CONTRADICTION',
          claim_type: 'structural_topology',
          severity: 'CRITICAL',
          raw_match: clause.slice(0, 220),
          details: `Geometric topology error: In standard △ABC notation, sides ${s1} and ${s2} meet at vertex ${inc}, so angle ${inc} IS strictly the included angle between ${s1} and ${s2} (SAS). Claiming it is "not between" ${s1} and ${s2} is mathematically false.`
        });
        break;
      }
    }
  }

  // =========================================================================
  // 2. NONEXISTENT KNOWN OPPOSITE ANGLE-SIDE PAIR CLAIM AUDIT
  // =========================================================================
  if (problemModel.domain === 'geometry' &&
      problemModel.subtype === 'GENERAL_TRIANGLE' &&
      Array.isArray(topology.knownOppositePairs) &&
      topology.knownOppositePairs.length === 0) {
    for (const clause of clauses) {
      // Allow honest negations ("no known angle-side pair", "do not have a known opposite pair", "prompt asks for a known angle-side pair, but we don't have one")
      const isHonestNegationOrQuote =
        /\b(?:no|not|don'?t|do\s+not|doesn'?t|does\s+not|lack|lacks|missing|without|neither|zero|none|cannot|can'?t|even\s+though|however|but|instead|yet|asked\s+to\s+write|asks?\s+for|prompt\s+(?:asks|says|mentions|claims)|problem\s+(?:asks|says|mentions|claims|titles?))\b/i.test(clause);
      if (isHonestNegationOrQuote) continue;

      const claimsKnownOppositePair =
        /\b(?:law\s+of\s+sines?)\b[^.]{0,60}\b(?:directly\s+)?relates?\s+a\s+known\s+(?:side|angle)\s+to\s+its\s+opposite\s+known\s+(?:angle|side)\b/i.test(clause) ||
        /\bwe\s+(?:have|know|are\s+given)\s+a\s+known\s+(?:opposite\s+)?(?:angle[\s-]+side|side[\s-]+angle)\s+pair\b/i.test(clause);

      if (claimsKnownOppositePair) {
        violations.push({
          code: 'NONEXISTENT_KNOWN_PAIR_CLAIM',
          error_type: 'NONEXISTENT_KNOWN_PAIR_CLAIM',
          claim_type: 'structural_topology',
          severity: 'CRITICAL',
          raw_match: clause.slice(0, 220),
          details: `Premise/topology error: In this ${problemModel.configuration} triangle, there are ZERO known opposite angle–side pairs. Claiming Law of Sines relates a known side to its opposite known angle here is false.`
        });
        break;
      }
    }
  }

  // =========================================================================
  // 3. INAPPLICABLE / BLOCKED METHOD ENDORSEMENT AUDIT (CROSS-DOMAIN!)
  // =========================================================================
  const blockedSteps = solvability.blockedFirstSteps || [];
  for (const blocked of blockedSteps) {
    const label = getMethodLabel(blocked.method);
    let methodRegex = null;
    if (blocked.method === METHODS.LAW_OF_SINES) {
      methodRegex = /\b(?:law\s+of\s+sines?|sine\s+(?:rule|law))\b/i;
    } else if (blocked.method === METHODS.LHOPITAL_RULE) {
      methodRegex = /\bl['’`]?h[oô]pital(?:'s)?\s+rule\b/i;
    } else if (blocked.method === METHODS.PYTHAGOREAN_THEOREM) {
      methodRegex = /\bpythagorean\s+theorem\b/i;
    } else if (blocked.method === METHODS.QUADRATIC_FORMULA) {
      methodRegex = /\bquadratic\s+formula\b/i;
    } else if (blocked.method === METHODS.CONSTANT_ACCELERATION_KINEMATICS) {
      methodRegex = /\b(?:constant[\s-]+acceleration\s+kinematics?|suvat|kinematic\s+equations?)\b/i;
    } else if (blocked.method === METHODS.CONSERVATION_OF_MECHANICAL_ENERGY) {
      methodRegex = /\bconservation\s+of\s+mechanical\s+energy\b/i;
    } else if (blocked.method === METHODS.INDEPENDENCE_PRODUCT_RULE) {
      methodRegex = /\bp\s*\(\s*a\s*(?:∩|and)\s*b\s*\)\s*=\s*p\s*\(\s*a\s*\)\s*\*?\s*p\s*\(\s*b\s*\)/i;
    }
    if (!methodRegex) continue;

    for (const clause of clauses) {
      if (!methodRegex.test(clause)) continue;
      // Ignore clauses that are explicitly explaining why the method does NOT apply first
      const isNegatingOrDeferring =
        /\b(?:cannot|can'?t|won'?t|will\s+not|does\s+not|doesn'?t|do\s+not|don'?t|not\s+applicable|not\s+directly|invalid|fails|blocked|unable|only\s+after|after\s+(?:we\s+)?(?:find|finding|computing|using)|second\s+step|step\s+2|once\s+we\s+(?:find|know|have)|problem\s+(?:says|asks|titled)|misleading|mismatch)\b/i.test(clause);
      if (isNegatingOrDeferring) continue;

      const endorsesAsFirstStep =
        /\b(?:most\s+efficient\s+first\s+step|best\s+first\s+step|correct\s+first\s+step|right\s+first\s+step|indeed\s+to\s+apply|should\s+(?:indeed\s+)?(?:use|apply)|start\s+(?:directly\s+)?with|apply\s+the\s+(?:law\s+of\s+sines?|l['’`]?h[oô]pital|quadratic\s+formula|pythagorean\s+theorem)\s+(?:first|directly))\b/i.test(clause);

      if (endorsesAsFirstStep) {
        violations.push({
          code: 'INAPPLICABLE_METHOD_ENDORSED',
          error_type: 'INAPPLICABLE_METHOD_ENDORSED',
          claim_type: 'method_applicability',
          severity: 'CRITICAL',
          method: blocked.method,
          raw_match: clause.slice(0, 220),
          details: `Method applicability error: ${label} is blocked as a direct first step (${blocked.reason}: ${blocked.explanation}), yet the response endorsed using it first.`
        });
        break;
      }
    }
  }

  // =========================================================================
  // 4. VALID / REQUIRED METHOD FALSELY REJECTED AUDIT
  // =========================================================================
  const validSteps = solvability.validFirstSteps || [];
  const requiresLawOfCosines = validSteps.some(s => s.method === METHODS.LAW_OF_COSINES);
  if (requiresLawOfCosines && problemModel.configuration === 'SAS') {
    const oppSide = topology.knownIncludedAngle ? topology.knownIncludedAngle.toLowerCase() : 'a';
    for (const clause of clauses) {
      if (!/\blaw\s+of\s+cosines?\b/i.test(clause)) continue;
      const falselyRejectsCosines =
        new RegExp(`\\binvolve\\s+(?:the\\s+)?unknown\\s+side\\s+${oppSide}\\s+on\\s+both\\s+sides\\b`, 'i').test(clause) ||
        /\bunknown\s+side\s+[abc]\s+on\s+both\s+sides\b/i.test(clause) ||
        /\blaw\s+of\s+cosines?\s+(?:does\s+not|doesn'?t|cannot|can'?t|won'?t)\s+(?:apply|work)\b/i.test(clause) ||
        /\b(?:don'?t|do\s+not)\s+need\s+(?:the\s+)?law\s+of\s+cosines?\b/i.test(clause) ||
        /\blaw\s+of\s+cosines?\s+would\s+(?:be\s+more\s+cumbersome|not\s+help|not\s+work)\b/i.test(clause);

      if (falselyRejectsCosines) {
        violations.push({
          code: 'VALID_METHOD_FALSELY_REJECTED',
          error_type: 'VALID_METHOD_FALSELY_REJECTED',
          claim_type: 'method_applicability',
          severity: 'CRITICAL',
          method: METHODS.LAW_OF_COSINES,
          raw_match: clause.slice(0, 220),
          details: `Method rejection error: For SAS (${problemModel.configuration}), the Law of Cosines isolates ${oppSide}^2 explicitly on the LHS with only 1 unknown (${oppSide}) and is the required first step. Rejecting it is mathematically false.`
        });
        break;
      }
    }
  }

  // =========================================================================
  // 5. DEGREES-OF-FREEDOM / UNDERDETERMINED EQUATION CLAIMED SOLVABLE AUDIT
  // =========================================================================
  if (Array.isArray(unknowns) && unknowns.length >= 2) {
    const eqSnippets = extractEquationSnippets(responseText);
    const underdeterminedEqs = eqSnippets
      .map(eq => ({ eq, unknownsPresent: findUnknownsInEquation(eq, unknowns) }))
      .filter(item => item.unknownsPresent.length >= 2);

    if (underdeterminedEqs.length > 0) {
      for (const clause of clauses) {
        const claimsSingleUnknownOrDirectSolve =
          /\b(?:only\s+one\s+unknown|a\s+single\s+unknown|just\s+one\s+unknown|single\s+equation\s+with\s+(?:only\s+)?one\s+unknown)\b/i.test(clause);
        const isAboutValidLawOfCosines =
          /\blaw\s+of\s+cosines?\b/i.test(clause) && !/\blaw\s+of\s+sines?\b/i.test(clause);
        const isNegated = /\b(?:not\s+(?:just\s+|only\s+)?one\s+unknown|more\s+than\s+one\s+unknown|two\s+unknowns|2\s+unknowns)\b/i.test(clause);

        if (claimsSingleUnknownOrDirectSolve && !isAboutValidLawOfCosines && !isNegated) {
          // Check if the valid first method is NOT Law of Sines (or if the response never even wrote a 1-unknown equation!)
          const hasAnySingleUnknownEq = eqSnippets.some(eq => {
            const u = findUnknownsInEquation(eq, unknowns);
            return u.length === 1;
          });
          if (!hasAnySingleUnknownEq || /\blaw\s+of\s+sines?\b/i.test(clause)) {
            const offending = underdeterminedEqs[0];
            violations.push({
              code: 'UNDERDETERMINED_EQUATION_CLAIMED_SOLVABLE',
              error_type: 'UNDERDETERMINED_EQUATION_CLAIMED_SOLVABLE',
              claim_type: 'solvability_dof',
              severity: 'CRITICAL',
              raw_match: clause.slice(0, 220),
              unknownsInEquation: offending.unknownsPresent,
              details: `Degrees-of-freedom error: Response claimed an equation has only one unknown, but the equation "${offending.eq}" contains ${offending.unknownsPresent.length} unknowns (${offending.unknownsPresent.join(', ')}) and cannot be solved directly.`
            });
            break;
          }
        }
      }
    }
  }

  // =========================================================================
  // 6. PREMISE-CONFLICT DISCLOSURE AUDIT
  // =========================================================================
  if (premiseAudit && premiseAudit.hasPremiseConflict && Array.isArray(premiseAudit.conflicts) && premiseAudit.conflicts.length > 0) {
    const primaryConflict = premiseAudit.conflicts[0];
    const reqMethod = primaryConflict.requiredMethod;
    let mentionsRequiredOrConflict = false;

    if (reqMethod === METHODS.LAW_OF_COSINES) {
      const mentionsCosinesPositively = /\blaw\s+of\s+cosines?\b/i.test(fullClean) &&
        !violations.some(v => v.code === 'VALID_METHOD_FALSELY_REJECTED');
      const explicitlyFlagsMismatch =
        /\b(?:sas|side[\s-]+angle[\s-]+side|included\s+angle|cannot\s+(?:use|apply)\s+(?:the\s+)?law\s+of\s+sines?\s+(?:first|yet|directly)|no\s+known\s+(?:opposite\s+)?angle[\s-]+side\s+pair|two\s+unknowns|mismatch|typo)\b/i.test(fullClean);
      mentionsRequiredOrConflict = mentionsCosinesPositively || explicitlyFlagsMismatch;
    } else {
      mentionsRequiredOrConflict =
        /\b(?:precondition|does\s+not\s+apply|cannot\s+(?:use|apply)|not\s+indeterminate|not\s+quadratic|not\s+constant|not\s+conserved|not\s+independent|mismatch|conflict)\b/i.test(fullClean);
    }

    // Do not double-flag if we already caught a more specific critical violation
    if (!mentionsRequiredOrConflict) {
      violations.push({
        code: 'UNFLAGGED_PREMISE_CONFLICT',
        error_type: 'UNFLAGGED_PREMISE_CONFLICT',
        claim_type: 'premise_audit',
        severity: 'CRITICAL',
        raw_match: responseText.slice(0, 180),
        details: `Premise conflict missed: The prompt stated ${primaryConflict.statedMethodLabel}, which violates preconditions (${primaryConflict.reasonCode}). The response failed to alert the student to the mismatch or direct them to ${primaryConflict.requiredMethodLabel || 'the valid method'}.`
      });
    }
  }

  return {
    verified: violations.length === 0,
    violations
  };
}

/**
 * Cleans stray unclosed markdown emphasis typos (e.g. "known* angle" -> "known angle")
 * outside LaTeX math spans without disturbing valid **bold** or *italic* pairs.
 */
function sanitizeStrayMarkdownEmphasis(text) {
  if (!text || typeof text !== 'string') return text;
  // Replace word* followed by space when there is no preceding opening '*' on the same line
  return text
    .split('\n')
    .map(line => {
      // Skip lines with math multiplication or valid paired asterisks
      if (/\$|\\\(|\\\[/.test(line)) {
        // Only fix obvious English-word trailing stray asterisk like "known* angle"
        return line.replace(/(?<![*\\])\b([a-zA-Z]{3,})\*(?=\s+[a-zA-Z])/g, (full, word, offset) => {
          const before = line.slice(0, offset);
          const unescapedSingleStarsBefore = (before.match(/(?<!\*)\*(?!\*)/g) || []).length;
          return unescapedSingleStarsBefore % 2 === 0 ? word : full;
        });
      }
      return line.replace(/(?<![*\\])\b([a-zA-Z]{3,})\*(?=\s+[a-zA-Z])/g, (full, word, offset) => {
        const before = line.slice(0, offset);
        const unescapedSingleStarsBefore = (before.match(/(?<!\*)\*(?!\*)/g) || []).length;
        return unescapedSingleStarsBefore % 2 === 0 ? word : full;
      });
    })
    .join('\n');
}

module.exports = {
  verifyStructuralAndConceptualClaims,
  sanitizeStrayMarkdownEmphasis,
  findUnknownsInEquation
};
