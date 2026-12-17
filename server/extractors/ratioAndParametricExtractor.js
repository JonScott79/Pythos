/**
 * server/extractors/ratioAndParametricExtractor.js
 *
 * Deterministic extraction and verification for:
 * 1. Colon-separated proportionality ratios (e.g. "a : b : c = 1 : \sqrt{3} : 2",
 *    "\sin 30^{\circ} : \sin 60^{\circ} : \sin 90^{\circ} = 1 : \sqrt{3} : 2").
 * 2. Parametric scale-factor solutions on AAA underdetermined triangles
 *    (e.g. "a = k, b = k\sqrt{3}, c = 2k" or "a = \frac{1}{2}k, b = \frac{\sqrt{3}}{2}k, c = k").
 * 3. Unsupported fixed-number fabrication guard on AAA triangles (rejects boxed
 *    fixed numerical side lengths when no scale parameter or length was given).
 *
 * Strict Verification Contract:
 * - Never suppresses UNKNOWN claims: unparseable expressions return UNKNOWN.
 * - Rejects incomplete ratios (mismatched arity) and non-proportional ratios.
 * - Preserves fail-closed verification across all existing claim types.
 */

const math = require('mathjs');

function normalizeRatioTokenToMathjs(rawToken, defaultDegrees = false) {
  if (!rawToken || typeof rawToken !== 'string') return '';
  let s = rawToken
    .replace(/[\u2009\u202f\u00a0]/g, ' ')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\\(?:times|cdot)\b/g, '*')
    .replace(/[×·]/g, '*')
    .replace(/\\div\b|÷/g, '/')
    .replace(/\\pi\b|π/g, 'pi')
    .trim();

  // Unwrap \text{...}, \mathrm{...}, etc.
  let prev;
  do {
    prev = s;
    s = s.replace(/\\(?:text|mathrm|textbf|textit|mathbf|operatorname|boxed)\s*\{([^{}]*)\}/g, '$1');
  } while (s !== prev);

  // Normalize valid LaTeX single-token shorthand (\frac12, \frac1{2}, \frac{1}2, \sqrt3)
  s = s
    .replace(/\\(?:d|t)?frac\s*([0-9])\s*([0-9])/g, '\\frac{$1}{$2}')
    .replace(/\\(?:d|t)?frac\s*([0-9])\s*\{/g, '\\frac{$1}{')
    .replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*([0-9])/g, '\\frac{$1}{$2}')
    .replace(/\\sqrt\s*([0-9])(?![0-9])/g, 'sqrt($1)');

  // Expand braced \sqrt{...} and \frac{...}{...} iteratively (innermost first so \tfrac{\sqrt{3}c}{2} works!)
  let guard = 0;
  while ((/\\sqrt\s*\{([^{}]+)\}/.test(s) || /\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/.test(s)) && guard++ < 16) {
    s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, 'sqrt($1)');
    s = s.replace(/\\(?:d|t)?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '(($1)/($2))');
  }
  s = s.replace(/√\s*\(([^)]+)\)/g, 'sqrt($1)').replace(/√\s*([0-9]+(?:\.[0-9]+)?)/g, 'sqrt($1)');

  // Convert trig with degrees (e.g. \sin 30^{\circ}, sin(30°), sin 30 deg)
  s = s.replace(
    /\\?(sin|cos|tan|sec|csc|cot)\s*(?:\(\s*([-+]?[0-9.]+)\s*(?:\^\s*\{?\s*\\?circ\s*\}?|°|\s*deg(?:rees?)?)?\s*\)|\s+([-+]?[0-9.]+)(?![a-zA-Z\\π(])\s*(?:\^\s*\{?\s*\\?circ\s*\}?|°|\s*deg(?:rees?)?)?)/gi,
    (m, fn, argP, argB) => {
      const arg = (argP || argB || '').trim();
      const isDeg = /°|circ|deg/i.test(m) || defaultDegrees;
      return `${fn.toLowerCase()}(${arg}${isDeg ? ' deg' : ''})`;
    }
  );

  s = s
    .replace(/\^\s*\{?\s*\\?circ\s*\}?/gi, '')
    .replace(/°/g, '')
    .replace(/\\(sin|cos|tan|sec|csc|cot)\b/gi, '$1')
    .replace(/(\d)\s*([a-zA-Z(])/g, (m, d, next) => (next === 'd' ? m : `${d}*${next}`))
    .replace(/(\))\s*(\()/g, '$1*$2')
    .replace(/(\))\s*([a-zA-Z0-9])/g, '$1*$2')
    .replace(/\b([a-zA-Z])\s+(sqrt|sin|cos|tan)\b/g, '$1*$2')
    .replace(/\b([a-zA-Z])\s*\(\s*sqrt\b/g, '$1*(sqrt')
    .replace(/([a-zA-Z])\s*\\?(sqrt\()/g, '$1*$2')
    .replace(/[.,;]+$/, '')
    .trim();

  return s;
}

function evalScalarConstant(exprStr) {
  if (!exprStr || typeof exprStr !== 'string') return null;
  try {
    const val = math.evaluate(exprStr);
    const num = typeof val === 'number' ? val : Number(val);
    return Number.isFinite(num) ? num : null;
  } catch (_) {
    return null;
  }
}

/**
 * Extracts triangle angles in degrees from a prompt if it describes a triangle with 3 angles summing to 180°.
 * Returns { angles: [A, B, C], isUnderdeterminedAAA: boolean } or null.
 */
function extractPromptTriangleAngles(promptStr = '') {
  if (!promptStr || !/\btriangle\b/i.test(promptStr)) return null;
  const clean = String(promptStr)
    .replace(/\^\s*\{?\s*\\?circ\s*\}?/gi, '°')
    .replace(/\bdeg(?:rees?)?\b/gi, '°');
  const angleMatches = [...clean.matchAll(/(\d+(?:\.\d+)?)\s*°/g)];
  if (angleMatches.length < 2) return null;

  const angles = angleMatches.slice(0, 3).map(m => parseFloat(m[1])).filter(n => Number.isFinite(n) && n > 0 && n < 180);
  if (angles.length === 2 && angles[0] + angles[1] < 180) {
    angles.push(180 - angles[0] - angles[1]);
  }
  if (angles.length !== 3) return null;
  const sum = angles[0] + angles[1] + angles[2];
  if (Math.abs(sum - 180) > 1e-6) return null;

  const hasGivenLength = /\b(?:side|leg|base|height|hypotenuse|perimeter|area)\s*(?:=|is|of)\s*\d|\d+\s*(?:cm|mm|m|km|in|ft|units?)\b/i.test(promptStr);
  return {
    angles,
    isUnderdeterminedAAA: !hasGivenLength
  };
}

function areVectorsProportional(vecA, vecB, tol = 1e-5) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length !== vecB.length || vecA.length < 2) {
    return false;
  }
  if (vecA.some(v => !Number.isFinite(v) || v <= 0) || vecB.some(v => !Number.isFinite(v) || v <= 0)) {
    return false;
  }
  const scale = vecB[0] / vecA[0];
  if (!Number.isFinite(scale) || scale <= 0) return false;
  for (let i = 1; i < vecA.length; i++) {
    const ratio = vecB[i] / vecA[i];
    if (Math.abs(ratio - scale) > tol * Math.max(1, Math.abs(scale))) {
      return false;
    }
  }
  return true;
}

function matchesTriangleAngleSines(values, anglesDeg, tol = 1e-5) {
  if (!Array.isArray(values) || !Array.isArray(anglesDeg) || values.length !== anglesDeg.length) return false;
  const targetSines = anglesDeg.map(a => Math.sin((a * Math.PI) / 180));
  if (areVectorsProportional(targetSines, values, tol)) return true;
  // Also allow permutation when side ordering is not fixed to angle ordering
  const sortedTarget = [...targetSines].sort((x, y) => x - y);
  const sortedValues = [...values].sort((x, y) => x - y);
  return areVectorsProportional(sortedTarget, sortedValues, tol);
}

/**
 * Extracts ratio_proportion and parametric_triangle_solution claims from a response.
 */
function extractRatioAndParametricClaims({ text, promptStr, extractBoxedMatches }) {
  const out = [];
  if (!text || typeof text !== 'string') return out;

  const promptDeg = /°|circ|\bdeg(?:rees?)?\b/i.test(promptStr || '');
  const triInfo = extractPromptTriangleAngles(promptStr || '');

  // Prepare math blocks & lines for ratio scanning
  const stripped = text
    .replace(/\\boxed\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '$1')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ');

  const mathBlocks = [
    ...[...stripped.matchAll(/\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$|\\\(([\s\S]*?)\\\)|\$([^$\n]+)\$/g)].map(m => (m[1] || m[2] || m[3] || m[4] || '').trim())
  ].filter(Boolean);

  // Also scan bare (undelimited) lines containing colon ratios and '=' without duplicating delimited mathBlocks
  // Exclude visualization tags ([GEOMETRY:...], [GRAPH:...], [SIM:...]) and Markdown prose label lines (**Label:** ...)
  const rawLines = stripped
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l =>
      l.includes(':') &&
      l.includes('=') &&
      !/\\\[|\\\]|\\\(|\\\)|\$/.test(l) &&
      !/^\[(?:GEOMETRY|GRAPH|SIM|PLOT|DIAGRAM|TABLE)\s*:/i.test(l) &&
      !/\*\*[^*]+:\*\*/.test(l)
    );
  const candidateChunks = [...new Set([...mathBlocks.filter(b => b.includes(':') && b.includes('=')), ...rawLines])];

  const isMathRatioTerm = (term) => {
    const t = String(term || '').trim();
    if (!t || t.length > 48) return false;
    // Reject Markdown formatting, UI tags, em-dashes, or prose sentences
    if (/[[\]*`—–!?]/.test(t)) return false;
    // Strip known math functions, LaTeX commands, Greek letters, and units; reject if multi-letter English prose words remain
    const strippedMath = t
      .replace(/\\(?:d|t)?frac\b|\\sqrt\b|\\(?:sin|cos|tan|sec|csc|cot|circ|pi|alpha|beta|gamma|delta|theta|phi|psi|omega|lambda|mu|sigma|tau|cdot|times|div|pm|mp|left|right|text|mathrm|operatorname)\b/gi, ' ')
      .replace(/\b(?:sin|cos|tan|sec|csc|cot|sqrt|cbrt|abs|pi|deg|rad)\b/gi, ' ');
    if (/\b[a-zA-Z]{2,}\b/.test(strippedMath)) return false;
    return true;
  };

  const seenRatioKeys = new Set();

  for (const chunk of candidateChunks) {
    // Strip leading prose before a ratio chain (e.g. "ratio is a : b : c = 1 : \sqrt{3} : 2")
    const cleaned = chunk
      .replace(/\\begin\{[^}]+\}|\\end\{[^}]+\}/g, ' ')
      .replace(/&/g, '')
      .replace(/\\\\/g, '\n');

    for (const subline of cleaned.split('\n')) {
      if (!subline.includes(':') || !subline.includes('=')) continue;
      // Exclude UI component tags, Markdown bold labels, and prose colons
      if (/\[(?:GEOMETRY|GRAPH|SIM|PLOT|DIAGRAM|TABLE)\s*:/i.test(subline)) continue;
      if (/\*\*[^*]+:\*\*/.test(subline)) continue;
      if (/\b(?:step|note|example|answer|solution|case|bottom\s+line|result|where|for|configuration|theorem|given)\b[^=]*:/i.test(subline)) continue;
      if (/->|\\to|\\mapsto|\\in\b/.test(subline)) continue;

      const eqSegs = subline.split(/(?<![<>!:])=(?![=>])/).map(s => s.replace(/^[.,;\s]+|[.,;\s]+$/g, '').trim()).filter(Boolean);
      if (eqSegs.length < 2) continue;

      // Clean leading prose from the first segment (e.g. "The side ratio is a : b : c")
      eqSegs[0] = eqSegs[0].replace(/^.*?\b(?:is|are|gives?|becomes?|in\s+the\s+proportion|ratios?)\s+/i, '').trim();

      for (let i = 0; i < eqSegs.length - 1; i++) {
        const leftRaw = eqSegs[i];
        const rightRaw = eqSegs[i + 1];
        if (!leftRaw.includes(':') && !rightRaw.includes(':')) continue;

        const leftTerms = leftRaw.split(':').map(t => t.replace(/^\(\s*|\s*\)$/g, '').trim()).filter(Boolean);
        const rightTerms = rightRaw.split(':').map(t => t.replace(/^\(\s*|\s*\)$/g, '').trim()).filter(Boolean);

        // Must have at least 2 terms on at least one side to be a genuine ratio equality
        if (leftTerms.length < 2 && rightTerms.length < 2) continue;
        // Every term on both sides must be a clean mathematical term (never Markdown/prose labels like "**Configuration:**")
        if (!leftTerms.every(isMathRatioTerm) || !rightTerms.every(isMathRatioTerm)) continue;

        const key = `${leftTerms.join(':')}==${rightTerms.join(':')}`;
        if (seenRatioKeys.has(key)) continue;
        seenRatioKeys.add(key);

        const leftIsPureVarLabels = leftTerms.every(t => /^[a-zA-Z](?:_\{?[a-zA-Z0-9]+\}?)?$/.test(t));
        const rightIsPureVarLabels = rightTerms.every(t => /^[a-zA-Z](?:_\{?[a-zA-Z0-9]+\}?)?$/.test(t));

        // Case 1: Symbolic side-label ratio (e.g. "a : b : c = 1 : \sqrt{3} : 2") grounded to prompt triangle angles
        if (leftIsPureVarLabels && !rightIsPureVarLabels) {
          if (triInfo) {
            out.push({
              domain: 'geometry',
              claim_type: 'ratio_proportion',
              raw_match: `${leftRaw} = ${rightRaw}`,
              data: {
                mode: 'triangle_side_ratio',
                labels: leftTerms,
                proposed_terms: rightTerms,
                prompt_angles_deg: triInfo.angles,
                default_degrees: promptDeg || true,
                userPrompt: promptStr
              },
              userPrompt: promptStr
            });
          } else if (leftTerms.length !== rightTerms.length) {
            out.push({
              domain: 'arithmetic',
              claim_type: 'ratio_proportion',
              raw_match: `${leftRaw} = ${rightRaw}`,
              data: {
                mode: 'arity_mismatch',
                lhs_terms: leftTerms,
                rhs_terms: rightTerms,
                userPrompt: promptStr
              },
              userPrompt: promptStr
            });
          }
          continue;
        }

        // Case 2: Evaluable ratio-to-ratio equality (e.g. "\sin 30^\circ : \sin 60^\circ : \sin 90^\circ = 1 : \sqrt{3} : 2")
        if (!leftIsPureVarLabels && !rightIsPureVarLabels) {
          out.push({
            domain: 'arithmetic',
            claim_type: 'ratio_proportion',
            raw_match: `${leftRaw} = ${rightRaw}`,
            data: {
              mode: 'ratio_equality',
              lhs_terms: leftTerms,
              rhs_terms: rightTerms,
              default_degrees: promptDeg,
              userPrompt: promptStr
            },
            userPrompt: promptStr
          });
        }
      }
    }
  }

  // 2. Parametric scale-factor solutions & unsupported fixed-number fabrication on AAA underdetermined triangles
  if (triInfo && triInfo.isUnderdeterminedAAA) {
    // Check for parametric side assignments: a = <expr>, b = <expr>, c = <expr>
    const boxedList = typeof extractBoxedMatches === 'function' ? extractBoxedMatches(text) : [];
    const searchSources = [
      ...boxedList.map(b => ({ src: b.content, isBoxed: true })),
      ...mathBlocks.map(b => ({ src: b, isBoxed: false }))
    ];

    let emittedParametric = false;
    for (const { src, isBoxed } of searchSources) {
      if (emittedParametric) break;
      const cleanSrc = src
        .replace(/\\begin\{[^}]+\}|\\end\{[^}]+\}/g, ' ')
        .replace(/&/g, '')
        .replace(/\\\\/g, ',')
        .replace(/\\(?:left|right|bigl|bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
        .replace(/\\[,;!: ]/g, ' ');

      const assignMatches = [...cleanSrc.matchAll(/\b([abc])\s*=\s*([^,\n;]+)/g)];
      if (assignMatches.length < 2) continue;

      const bySide = {};
      for (const m of assignMatches) {
        const side = m[1];
        // For chained equalities like "a = k * 1 = k", take the final simplified segment
        const rhsSegs = m[2].split('=').map(s => s.trim()).filter(Boolean);
        bySide[side] = rhsSegs[rhsSegs.length - 1];
      }
      const sidesFound = Object.keys(bySide);
      if (sidesFound.length < 2) continue;

      // Detect whether expressions share a scale parameter (e.g. k, t, s, c, R) vs fixed numbers
      const normExprs = {};
      const freeSyms = new Set();
      for (const side of sidesFound) {
        const norm = normalizeRatioTokenToMathjs(bySide[side], true);
        normExprs[side] = norm;
        const strippedFns = norm.replace(/\b(?:sin|cos|tan|sec|csc|cot|sqrt|cbrt|abs|pi|deg)\b/gi, '');
        for (const sym of strippedFns.match(/\b[a-zA-Z]\b/g) || []) {
          freeSyms.add(sym);
        }
      }

      if (freeSyms.size === 1) {
        const paramName = [...freeSyms][0];
        // If two sides are expressed directly in terms of the third side (e.g. a = c/2, b = (sqrt(3)/2)*c),
        // the third side itself IS the scale parameter (c = c), completing the 3-side parametric family.
        // Genuinely incomplete 2-side solutions using an external parameter (e.g. a = k, b = sqrt(3)*k without c)
        // remain 2-sided and are still rejected as INCOMPLETE_PARAMETRIC_SOLUTION.
        if (sidesFound.length === 2 && ['a', 'b', 'c'].includes(paramName) && !normExprs[paramName]) {
          normExprs[paramName] = paramName;
        }
        out.push({
          domain: 'geometry',
          claim_type: 'parametric_triangle_solution',
          raw_match: sidesFound.map(s => `${s} = ${bySide[s]}`).join(', '),
          data: {
            sides: normExprs,
            parameter: paramName,
            prompt_angles_deg: triInfo.angles,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
        emittedParametric = true;
      } else if (freeSyms.size === 0 && isBoxed && sidesFound.length === 3) {
        // Boxed fixed numeric side lengths on an underdetermined AAA triangle with NO scale parameter!
        out.push({
          domain: 'geometry',
          claim_type: 'parametric_triangle_solution',
          raw_match: sidesFound.map(s => `${s} = ${bySide[s]}`).join(', '),
          data: {
            sides: normExprs,
            parameter: null,
            unsupported_fixed_numbers: true,
            prompt_angles_deg: triInfo.angles,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
        emittedParametric = true;
      }
    }
  }

  return out;
}

/**
 * Deterministically verifies `ratio_proportion` and `parametric_triangle_solution` claims.
 * Strictly fail-closed: returns UNKNOWN for unparseable terms; rejects incomplete, non-proportional,
 * or unsupported fixed-number AAA specifications.
 */
function verifyRatioOrParametricClaim(claim) {
  if (!claim || !claim.data) {
    return { verified: false, status: 'UNKNOWN', reason: 'Missing claim data' };
  }

  if (claim.claim_type === 'ratio_proportion') {
    const { mode, lhs_terms, rhs_terms, labels, proposed_terms, prompt_angles_deg, default_degrees } = claim.data;

    if (mode === 'arity_mismatch') {
      return {
        verified: false,
        engine: 'deterministic_ratio',
        status: 'INCOMPLETE_RATIO',
        error_type: 'INCOMPLETE_RATIO',
        details: `Ratio arity mismatch: LHS has ${lhs_terms.length} terms while RHS has ${rhs_terms.length} terms.`
      };
    }

    if (mode === 'triangle_side_ratio') {
      const expectedArity = Array.isArray(prompt_angles_deg) ? prompt_angles_deg.length : 3;
      if (!Array.isArray(proposed_terms) || proposed_terms.length !== expectedArity) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'INCOMPLETE_RATIO',
          error_type: 'INCOMPLETE_RATIO',
          details: `Expected ${expectedArity} ratio terms for triangle angles (${prompt_angles_deg.join('°, ')}°), got ${proposed_terms?.length || 0}.`
        };
      }
      const normTerms = proposed_terms.map(t => normalizeRatioTokenToMathjs(t, Boolean(default_degrees)));
      const vals = normTerms.map(evalScalarConstant);
      if (vals.some(v => v === null)) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'UNKNOWN',
          reason: `Could not evaluate one or more ratio terms: ${JSON.stringify(normTerms)}`
        };
      }
      if (vals.some(v => v <= 0)) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'INCORRECT_RATIO',
          error_type: 'INCORRECT_RATIO',
          details: `Triangle side-length ratio terms must be strictly positive, got [${vals.join(', ')}].`
        };
      }
      if (matchesTriangleAngleSines(vals, prompt_angles_deg)) {
        return {
          verified: true,
          engine: 'deterministic_ratio',
          status: 'VERIFIED',
          details: `Triangle side ratio (${proposed_terms.join(' : ')}) is strictly proportional to Law of Sines for angles (${prompt_angles_deg.join('°, ')}°).`
        };
      }
      return {
        verified: false,
        engine: 'deterministic_ratio',
        status: 'INCORRECT_RATIO',
        error_type: 'INCORRECT_RATIO',
        details: `Proposed ratio (${proposed_terms.join(' : ')}) is NOT proportional to sin(${prompt_angles_deg.join('°):sin(')}°).`
      };
    }

    if (mode === 'ratio_equality') {
      if (!Array.isArray(lhs_terms) || !Array.isArray(rhs_terms) || lhs_terms.length !== rhs_terms.length) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'INCOMPLETE_RATIO',
          error_type: 'INCOMPLETE_RATIO',
          details: `Ratio term count mismatch: LHS has ${lhs_terms?.length || 0} terms while RHS has ${rhs_terms?.length || 0} terms.`
        };
      }
      const lhsNorm = lhs_terms.map(t => normalizeRatioTokenToMathjs(t, Boolean(default_degrees)));
      const rhsNorm = rhs_terms.map(t => normalizeRatioTokenToMathjs(t, Boolean(default_degrees)));
      const lhsVals = lhsNorm.map(evalScalarConstant);
      const rhsVals = rhsNorm.map(evalScalarConstant);
      if (lhsVals.some(v => v === null) || rhsVals.some(v => v === null)) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'UNKNOWN',
          reason: `Could not evaluate ratio equality terms: LHS=${JSON.stringify(lhsNorm)}, RHS=${JSON.stringify(rhsNorm)}`
        };
      }
      if (areVectorsProportional(lhsVals, rhsVals)) {
        return {
          verified: true,
          engine: 'deterministic_ratio',
          status: 'VERIFIED',
          details: `Ratio equality (${lhs_terms.join(' : ')}) = (${rhs_terms.join(' : ')}) verified proportionally.`
        };
      }
      return {
        verified: false,
        engine: 'deterministic_ratio',
        status: 'INCORRECT_RATIO',
        error_type: 'INCORRECT_RATIO',
        details: `Ratio (${lhs_terms.join(' : ')}) is NOT proportional to (${rhs_terms.join(' : ')}).`
      };
    }
  }

  if (claim.claim_type === 'parametric_triangle_solution') {
    const { sides, parameter, unsupported_fixed_numbers, prompt_angles_deg } = claim.data;
    if (unsupported_fixed_numbers) {
      return {
        verified: false,
        engine: 'deterministic_ratio',
        status: 'UNSUPPORTED_NUMERICAL_SPECIFICATION',
        error_type: 'UNSUPPORTED_NUMERICAL_SPECIFICATION',
        details: `AAA triangle (${prompt_angles_deg.join('°, ')}°) is underdetermined without a given length; boxed fixed numeric side lengths cannot be uniquely determined without a positive scale factor.`
      };
    }

    const sideKeys = Object.keys(sides || {});
    if (sideKeys.length !== 3) {
      return {
        verified: false,
        engine: 'deterministic_ratio',
        status: 'INCOMPLETE_PARAMETRIC_SOLUTION',
        error_type: 'INCOMPLETE_PARAMETRIC_SOLUTION',
        details: `Expected parametric expressions for all 3 triangle sides, got ${sideKeys.length} (${sideKeys.join(', ')}).`
      };
    }

    const coeffs = [];
    for (const sk of ['a', 'b', 'c']) {
      const expr = sides[sk];
      if (!expr) {
        return {
          verified: false,
          engine: 'deterministic_ratio',
          status: 'INCOMPLETE_PARAMETRIC_SOLUTION',
          error_type: 'INCOMPLETE_PARAMETRIC_SOLUTION',
          details: `Missing side ${sk} in parametric triangle solution.`
        };
      }
      try {
        const v0 = Number(math.evaluate(expr, { [parameter]: 0 }));
        const v1 = Number(math.evaluate(expr, { [parameter]: 1 }));
        const v2 = Number(math.evaluate(expr, { [parameter]: 2 }));
        if (!Number.isFinite(v0) || !Number.isFinite(v1) || !Number.isFinite(v2)) {
          return { verified: false, engine: 'deterministic_ratio', status: 'UNKNOWN', reason: `Non-finite evaluation for ${sk} = ${expr}` };
        }
        // Must be strictly linear homogeneous in the scale factor: f(0) = 0, f(2) = 2*f(1), f(1) > 0
        if (Math.abs(v0) > 1e-7 || Math.abs(v2 - 2 * v1) > 1e-6 || v1 <= 0) {
          return {
            verified: false,
            engine: 'deterministic_ratio',
            status: 'INCORRECT_PARAMETRIC_RATIO',
            error_type: 'INCORRECT_PARAMETRIC_RATIO',
            details: `Side ${sk} = ${expr} is not a positive linear scaling in parameter ${parameter}.`
          };
        }
        coeffs.push(v1);
      } catch (e) {
        return { verified: false, engine: 'deterministic_ratio', status: 'UNKNOWN', reason: `Failed to evaluate ${sk} = ${expr}: ${e.message}` };
      }
    }

    if (matchesTriangleAngleSines(coeffs, prompt_angles_deg)) {
      return {
        verified: true,
        engine: 'deterministic_ratio',
        status: 'VERIFIED',
        details: `Parametric AAA triangle side lengths in scale factor ${parameter} verified proportional to sin(${prompt_angles_deg.join('°):sin(')}°).`
      };
    }
    return {
      verified: false,
      engine: 'deterministic_ratio',
      status: 'INCORRECT_PARAMETRIC_RATIO',
      error_type: 'INCORRECT_PARAMETRIC_RATIO',
      details: `Parametric side coefficients [${coeffs.map(c => Number(c.toFixed(4))).join(', ')}] do not match Law of Sines for angles (${prompt_angles_deg.join('°, ')}°).`
    };
  }

  return { verified: false, status: 'UNKNOWN', reason: 'Unsupported ratio/parametric claim type' };
}

module.exports = {
  normalizeRatioTokenToMathjs,
  extractPromptTriangleAngles,
  extractRatioAndParametricClaims,
  verifyRatioOrParametricClaim
};
