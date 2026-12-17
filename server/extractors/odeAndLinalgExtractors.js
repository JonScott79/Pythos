/**
 * server/extractors/odeAndLinalgExtractors.js
 *
 * Modular claim extractors for:
 * 1. Ordinary Differential Equation (ODE) solutions + initial conditions
 * 2. Linear Algebra claims (eigenvalues, determinant, dot product/orthogonality, 3D cross product)
 * 3. Physics SI & physical unit conversions
 */

function stripMathDelims(str) {
  return String(str || '')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\langle\b/g, '⟨')
    .replace(/\\rangle\b/g, '⟩')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractOdeSolutionClaims({ text, promptStr, normalizeSymbolicSide, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  const pClean = stripMathDelims(promptStr);
  const hasOdeMarker =
    /\b(?:d\^2[a-zA-Z]\s*\/\s*d[a-zA-Z]\^2|d[a-zA-Z]\s*\/\s*d[a-zA-Z]|differential\s+equation)\b/i.test(pClean) ||
    /\\(?:d|t)?frac\s*\{\s*d(?:\^2)?\s*[a-zA-Z]\s*\}\s*\{\s*d\s*[a-zA-Z](?:\^2)?\s*\}/i.test(promptStr) ||
    /\b[a-zA-Z]'{1,2}\s*(?:\([a-zA-Z]\))?\s*(?:[+\-=])/i.test(pClean);

  if (!hasOdeMarker) return out;
  // Skip implicit differentiation prompts ("Given x^2+xy+y^2=7, find dy/dx at (1,2)")
  if (/\bfind\s+(?:\\(?:d|t)?frac\{dy\}\{dx\}|dy\/dx)\b/i.test(pClean)) return out;

  // Extract the ODE equation from delimited math or prose
  let odeRaw = null;
  let depVar = 'y';
  let indepVar = 'x';

  const delims = [...String(promptStr).matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
  for (const m of delims) {
    const inner = (m[1] || m[2] || m[3] || m[4] || '').trim();
    if (inner.includes('=') && (/(?:d\^?2?[a-zA-Z]\s*\/\s*d[a-zA-Z]|\\(?:d|t)?frac\s*\{\s*d|[a-zA-Z]')/i.test(inner))) {
      odeRaw = inner;
      break;
    }
  }
  if (!odeRaw) {
    const m = pClean.match(/((?:\\(?:d|t)?frac\s*\{\s*d(?:\^2)?\s*[a-zA-Z]\s*\}\s*\{\s*d\s*[a-zA-Z](?:\^2)?\s*\}|d\^?2?[a-zA-Z]\s*\/\s*d[a-zA-Z]\^?2?|[a-zA-Z]'{1,2}(?:\([a-zA-Z]\))?)[^,.;\n]*=[^,.;\n]+)/i);
    if (m && m[1]) {
      odeRaw = m[1]
        .replace(/\s+\b(?:given|with|where|subject\s+to|if|for|when|and)\b[\s\S]*$/i, '')
        .trim();
    }
  }
  if (!odeRaw) return out;

  const dvMatch = odeRaw.match(/d(?:\^2)?\s*([a-zA-Z])\s*(?:\/|\}\s*\{\s*)d\s*([a-zA-Z])/);
  if (dvMatch) {
    depVar = dvMatch[1];
    indepVar = dvMatch[2];
  } else {
    const primeM = odeRaw.match(/\b([a-zA-Z])'{1,2}(?:\(([a-zA-Z])\))?/);
    if (primeM) {
      depVar = primeM[1];
      if (primeM[2]) indepVar = primeM[2];
    }
  }

  // Extract initial conditions like y(0) = 2, y'(0) = 1
  const initialConditions = [];
  const icRe = new RegExp(`\\b(${depVar}'{0,2}\\s*\\(\\s*[^)]+\\s*\\)\\s*=\\s*[-+]?[a-zA-Z0-9.\\\\/{}^()+\\-*]+)`, 'g');
  let icM;
  while ((icM = icRe.exec(pClean)) !== null) {
    const ic = icM[1].replace(/[.,;]+$/, '').trim();
    if (!initialConditions.includes(ic)) initialConditions.push(ic);
  }

  // Extract proposed solution y = ... from last boxed match or concluding math block
  let proposedSol = null;
  const boxed = extractBoxedMatches(text);
  if (boxed.length > 0) {
    const lastB = stripMathDelims(boxed[boxed.length - 1].content).replace(/[.,;]+$/, '').trim();
    if (lastB) {
      proposedSol = lastB;
    }
  }
  if (!proposedSol) {
    const solRe = new RegExp(`\\b${depVar}(?:\\(\\s*${indepVar}\\s*\\))?\\s*=\\s*([^\\n,.;$]+)`, 'g');
    let sm;
    let lastMatch = null;
    while ((sm = solRe.exec(stripMathDelims(text))) !== null) {
      if (!/^[0-9.+-]+$/.test(sm[1].trim())) {
        lastMatch = `${depVar} = ${sm[1].trim()}`;
      }
    }
    proposedSol = lastMatch;
  }
  if (!proposedSol) return out;

  // Normalize RHS of proposedSol cleanly (convert e^{3x} -> exp(3*x) via normalizeSymbolicSide)
  const eqIdx = proposedSol.indexOf('=');
  const rhsSolRaw = eqIdx !== -1 ? proposedSol.slice(eqIdx + 1).trim() : proposedSol;
  const normRhsSol = normalizeSymbolicSide(rhsSolRaw);
  if (!normRhsSol) return out;

  out.push({
    domain: 'calculus',
    claim_type: 'ode_solution',
    raw_match: `${odeRaw} => ${depVar} = ${rhsSolRaw}`,
    data: {
      ode: odeRaw,
      dependent_var: depVar,
      independent_var: indepVar,
      proposed_solution: `${depVar} = ${normRhsSol}`,
      initial_conditions: initialConditions,
      forceSympy: true,
      userPrompt: promptStr
    },
    userPrompt: promptStr
  });
  return out;
}

function extractLatexOrBracketMatrix(src) {
  if (!src) return null;
  const envM = String(src).match(/\\begin\{[bpvV]?matrix\}([\s\S]*?)\\end\{[bpvV]?matrix\}/);
  if (envM) return envM[0];
  const brM = String(src).match(/\[\s*\[[^\]]+\](?:\s*,\s*\[[^\]]+\])+\s*\]/);
  if (brM) return brM[0];
  return null;
}

function extractLinearAlgebraClaims({ text, promptStr, normalizeSymbolicSide, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  const pClean = stripMathDelims(promptStr);
  const rClean = stripMathDelims(text);
  const boxed = extractBoxedMatches(text);
  const lastBoxStr = boxed.length > 0 ? stripMathDelims(boxed[boxed.length - 1].content) : '';

  // 1. Eigenvalues
  if (/\beigenvalues?\b/i.test(pClean)) {
    const matStr = extractLatexOrBracketMatrix(promptStr);
    if (matStr) {
      let proposedList = null;
      const unwrapLatexTextCommands = (raw) => {
        let s = String(raw || '');
        let prev;
        do {
          prev = s;
          s = s.replace(
            /\\(?:text|mathrm|textbf|textit|textrm|textsf|texttt|mbox|hbox|operatorname|mathbf|mathit|mathsf|boldsymbol)\s*\{([^{}]*)\}/g,
            ' $1 '
          );
        } while (s !== prev);
        return s;
      };

      const stripOuterEnclosingPair = (rawStr) => {
        const s = String(rawStr || '').trim();
        const pairs = [['{', '}'], ['[', ']'], ['(', ')']];
        for (const [open, close] of pairs) {
          if (s.startsWith(open) && s.endsWith(close)) {
            let depth = 0;
            let wrapsWhole = true;
            for (let i = 0; i < s.length - 1; i++) {
              if (s[i] === open) depth++;
              else if (s[i] === close) depth--;
              if (depth === 0) {
                wrapsWhole = false;
                break;
              }
            }
            if (wrapsWhole) return s.slice(1, -1).trim();
          }
        }
        return s;
      };

      const RESERVED_EIG_WORDS = new Set(['pi', 'sqrt', 'cbrt', 'sin', 'cos', 'tan', 'log', 'ln', 'exp', 'abs', 'oo']);
      const isValidEigenvalueToken = (tok) => {
        if (!tok || !/^[-+*/^0-9.()a-zA-Z_]+$/.test(tok)) return false;
        // Reject English prose words (2+ letters that aren't recognized math constants/functions)
        const multiLetterWords = tok.match(/[a-zA-Z]{2,}/g) || [];
        if (multiLetterWords.some(w => !RESERVED_EIG_WORDS.has(w.toLowerCase()))) return false;
        return /\d|[a-zA-Z]/.test(tok);
      };

      const parseEigList = (str) => {
        let cleaned = unwrapLatexTextCommands(str)
          .replace(/\*\*|\*/g, '')
          .replace(/\u2212/g, '-')
          .replace(/\\(?:quad|qquad|left|right|bigl|bigr|Bigl|Bigr)\b/g, ' ')
          .replace(/\\[,;!: ]/g, ' ')
          // Strip full leading prose prefix such as "The eigenvalues of A are ..." or "eigenvalues: ..."
          .replace(/^[\s\S]*?\beigenvalues?\b[^=:\n]*?(?:\bare\b|\bis\b|:|=)\s*/i, '')
          .replace(/\\lambda(?:_\{?\d+\}?)?\s*=\s*/gi, '')
          .replace(/\b(?:lambda|λ|L)(?:_\{?\d+\}?)?\s*=\s*/gi, '')
          .replace(/\b(?:and|or)\b/gi, ',')
          .replace(/\\\{|\\\}/g, '')
          .trim();
        cleaned = stripOuterEnclosingPair(cleaned)
          .replace(/[.,;]+$/, '')
          .trim();
        const items = cleaned.split(/[,;]+/)
          .map(x => x
            .trim()
            .replace(/^(?:\\lambda|lambda|λ|[a-zA-Z])(?:_\{?\d+\}?)?\s*=\s*/i, '')
            .replace(/^[.,;:\s]+|[.,;:\s]+$/g, '')
            .trim()
          )
          .filter(Boolean)
          .map(x => normalizeSymbolicSide(x))
          .filter(isValidEigenvalueToken);
        return items.length >= 1 ? items : null;
      };
      if (lastBoxStr) proposedList = parseEigList(lastBoxStr);
      if (!proposedList) {
        const eigM =
          rClean.match(/\beigenvalues?\s+(?:of\s+[^.\n]{0,120}?\s+)?(?:are|is|:)\s*([^\n.?!]+)/i) ||
          rClean.match(/((?:\\lambda|lambda|λ|L)_\{?1\}?\s*=\s*[^,\n.;]+(?:\s*[,;]\s*(?:\\lambda|lambda|λ|L)_\{?\d+\}?\s*=\s*[^,\n.;]+)+)/i);
        if (eigM) proposedList = parseEigList(eigM[1]);
      }
      if (proposedList) {
        out.push({
          domain: 'linear_algebra',
          claim_type: 'eigenvalues',
          raw_match: `eigenvalues = [${proposedList.join(', ')}]`,
          data: {
            operation: 'eigenvalues',
            matrix: matStr,
            proposed_eigenvalues: proposedList,
            forceSympy: true,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
      }
    }
  }

  // 2. Determinant
  if (/\b(?:determinant|det\s*\()\b/i.test(pClean) && !/\beigenvalues?\b/i.test(pClean)) {
    const matStr = extractLatexOrBracketMatrix(promptStr);
    if (matStr) {
      let propDet = null;
      if (lastBoxStr) {
        const cleanedBox = lastBoxStr.replace(/^det\s*\([^)]*\)\s*=\s*/i, '').replace(/[.,;]+$/, '').trim();
        const normDet = normalizeSymbolicSide(cleanedBox);
        if (normDet && /^[-+*/^0-9.()]+$/.test(normDet)) propDet = normDet;
      }
      if (!propDet) {
        const detM = rClean.match(/\b(?:determinant|det(?:\s*\([A-Z]\))?)\s*(?:is|equals?|=)\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)/i);
        if (detM) propDet = detM[1].replace(/\s+/g, '');
      }
      if (propDet) {
        out.push({
          domain: 'linear_algebra',
          claim_type: 'determinant',
          raw_match: `det = ${propDet}`,
          data: {
            operation: 'determinant',
            matrix: matStr,
            proposed_determinant: propDet,
            forceSympy: true,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
      }
    }
  }

  // 3. 3D Cross Product: (1,2,3) x (4,5,6)
  const crossPromptM = pClean.match(/\(\s*([^()]+,[^()]+,[^()]+)\s*\)\s*(?:\\times|×|\bx\b)\s*\(\s*([^()]+,[^()]+,[^()]+)\s*\)/i) ||
    (/\bcross\s+product\b/i.test(pClean) && pClean.match(/\(\s*([^()]+,[^()]+,[^()]+)\s*\)[\s\S]*?\(\s*([^()]+,[^()]+,[^()]+)\s*\)/));
  if (crossPromptM) {
    const va = crossPromptM[1].split(',').map(s => normalizeSymbolicSide(s.trim()));
    const vb = crossPromptM[2].split(',').map(s => normalizeSymbolicSide(s.trim()));
    if (va.length === 3 && vb.length === 3) {
      const parseIjkVector = (src) => {
        const s = String(src || '')
          .replace(/\\(?:mathbf|vec|hat|boldsymbol)\s*\{\s*([ijk])\s*\}/gi, '$1')
          .replace(/\\(?:hat|vec)\s*([ijk])\b/gi, '$1')
          .replace(/\u2212/g, '-')
          .replace(/\s+/g, '');
        if (!/[ijk]/i.test(s)) return null;
        const terms = s.match(/[+-]?(?:\d+(?:\.\d+)?(?:\/\d+)?)?[ijk]/gi);
        if (!terms || terms.length === 0) return null;
        // Ensure the string is essentially a linear combination of i, j, k (possibly after '=')
        const rhsOnly = s.includes('=') ? s.slice(s.lastIndexOf('=') + 1) : s;
        const rhsTerms = rhsOnly.match(/[+-]?(?:\d+(?:\.\d+)?(?:\/\d+)?)?[ijk]/gi);
        if (!rhsTerms || rhsTerms.join('') !== rhsOnly) return null;
        const comps = { i: '0', j: '0', k: '0' };
        for (const t of rhsTerms) {
          const axis = t.slice(-1).toLowerCase();
          const coeff = t.slice(0, -1);
          comps[axis] = (coeff === '' || coeff === '+') ? '1' : (coeff === '-' ? '-1' : coeff.replace(/^\+/, ''));
        }
        return [comps.i, comps.j, comps.k];
      };

      const parseTupleVector = (src) => {
        const cleaned = String(src || '').replace(/\u2212/g, '-');
        const m = cleaned.match(/[(\[<⟨]\s*([-+*/^0-9.\s]+)\s*,\s*([-+*/^0-9.\s]+)\s*,\s*([-+*/^0-9.\s]+)\s*[)\]>⟩]/);
        if (m) return [m[1].replace(/\s+/g, ''), m[2].replace(/\s+/g, ''), m[3].replace(/\s+/g, '')];
        // Also support column vector \begin{bmatrix} -3 \\ 6 \\ -3 \end{bmatrix}
        const colM = cleaned.match(/\\begin\{[bp]?matrix\}\s*([-+*/^0-9.\s]+)\s*\\\\\s*([-+*/^0-9.\s]+)\s*\\\\\s*([-+*/^0-9.\s]+)\s*\\end\{[bp]?matrix\}/);
        if (colM) return [colM[1].replace(/\s+/g, ''), colM[2].replace(/\s+/g, ''), colM[3].replace(/\s+/g, '')];
        return null;
      };

      let propVec = null;
      if (lastBoxStr) {
        propVec = parseTupleVector(lastBoxStr) || parseIjkVector(lastBoxStr);
      }
      if (!propVec) {
        // Only take vectors explicitly appearing after '=' so we never grab input vector vb!
        const eqVecs = [...rClean.replace(/\u2212/g, '-').matchAll(/=\s*[(\[<⟨]\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*[)\]>⟩]/g)];
        if (eqVecs.length > 0) {
          const lastV = eqVecs[eqVecs.length - 1];
          propVec = [lastV[1].replace(/\s+/g, ''), lastV[2].replace(/\s+/g, ''), lastV[3].replace(/\s+/g, '')];
        }
      }
      if (propVec) {
        out.push({
          domain: 'linear_algebra',
          claim_type: 'cross_product',
          raw_match: `(${va.join(',')}) x (${vb.join(',')}) = (${propVec.join(',')})`,
          data: {
            operation: 'cross_product',
            vector_a: va,
            vector_b: vb,
            proposed_vector: propVec,
            forceSympy: true,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
      }
    }
  }

  // 4. Dot Product / Perpendicularity / Orthogonality
  if (/\b(?:perpendicular|orthogonal|dot\s+product)\b/i.test(pClean) && !crossPromptM) {
    const vecs = [...pClean.matchAll(/[(\[<⟨]\s*([-+]?\d+(?:\.\d+)?(?:\s*,\s*[-+]?\d+(?:\.\d+)?)+)\s*[)\]>⟩]/g)];
    if (vecs.length >= 2) {
      const va = vecs[0][1].split(',').map(s => s.trim());
      const vb = vecs[1][1].split(',').map(s => s.trim());
      if (va.length === vb.length && va.length >= 2) {
        const saysNotOrth = /\b(?:no\b[,.!\s]|not\s+(?:perpendicular|orthogonal)|aren'?t\s+(?:perpendicular|orthogonal))\b/i.test(rClean);
        const saysOrth = !saysNotOrth && /\b(?:yes\b|are\s+(?:indeed\s+)?(?:perpendicular|orthogonal)|perpendicular|orthogonal)\b/i.test(rClean);
        let propDotVal = null;
        const dotPhraseM = rClean.match(/\bdot\s+product\s+(?:is|equals?|=)\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)(?=\s|$|[.,;])/i);
        if (dotPhraseM) {
          propDotVal = dotPhraseM[1].replace(/\s+/g, '');
        } else {
          const cdotChainM = rClean.match(/\\cdot[^\n?!]+/);
          if (cdotChainM && cdotChainM[0].includes('=')) {
            const chainSegs = cdotChainM[0].split('=').map(s => s.replace(/[.,;:]+$/, '').trim()).filter(Boolean);
            const finalSeg = chainSegs[chainSegs.length - 1];
            if (finalSeg && /^[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?$/.test(finalSeg)) {
              propDotVal = finalSeg.replace(/\s+/g, '');
            }
          }
        }
        const payload = {
          operation: 'dot_product',
          vector_a: va,
          vector_b: vb,
          forceSympy: true,
          userPrompt: promptStr
        };
        if (propDotVal !== null) payload.proposed_dot_product = propDotVal;
        if (saysOrth || saysNotOrth) payload.proposed_orthogonal = saysOrth;
        if (payload.proposed_dot_product !== undefined || payload.proposed_orthogonal !== undefined) {
          out.push({
            domain: 'linear_algebra',
            claim_type: 'dot_product',
            raw_match: `(${va.join(',')}) . (${vb.join(',')})`,
            data: payload,
            userPrompt: promptStr
          });
        }
      }
    }
  }

  return out;
}

function extractUnitConversionClaims({ text, promptStr, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  const pClean = stripMathDelims(promptStr);
  const convPromptM = pClean.match(/\bconvert\s+([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*(km\/h|km\/hr|kph|m\/s|mph|cm\/s|ft\/s|km|cm|mm|mi|ft|in|yd|m|kg|mg|g|lb|lbs|oz|ms|min|hr|hrs|hour|hours|h|s|sec|seconds|deg|degrees|°|rad|radians|kJ|cal|kcal|Wh|kWh|J|kW|MW|W|kPa|MPa|atm|bar|Pa|mA|A|mV|kV|V|kOhm|MOhm|Ohm|Ω|Hz|kHz|MHz|GHz|°C|C|°F|F|K)\s+(?:to|into)\s+(meters\s+per\s+second|metres\s+per\s+second|kilometers\s+per\s+hour|miles\s+per\s+hour|km\/h|km\/hr|kph|m\/s|mph|cm\/s|ft\/s|km|cm|mm|mi|ft|in|yd|meters?|metres?|m|kg|mg|grams?|g|lb|lbs|oz|ms|min|minutes?|hr|hrs|hours?|h|seconds?|sec|s|degrees?|deg|°|radians?|rad|kJ|cal|kcal|Wh|kWh|joules?|J|kW|MW|watts?|W|kPa|MPa|atm|bar|Pa|mA|A|mV|kV|V|kOhm|MOhm|Ohm|Ω|Hz|kHz|MHz|GHz|°C|celsius|C|°F|fahrenheit|F|kelvin|K)\b/i);
  if (!convPromptM) return out;

  const srcVal = convPromptM[1].replace(/\s+/g, '');
  const srcUnit = convPromptM[2].trim();
  const tgtUnit = convPromptM[3].trim();

  // Extract proposed numeric/pi target value from last boxed match or concluding conversion equality
  let tgtVal = null;
  const boxed = extractBoxedMatches(text);
  const valRe = /([-+]?(?:\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|(?:\\?pi|π)(?:\s*\/\s*\d+)?|\d+\s*(?:\\?pi|π)(?:\s*\/\s*\d+)?))/i;
  if (boxed.length > 0) {
    const lastB = stripMathDelims(boxed[boxed.length - 1].content)
      .replace(/\\text\{[^{}]*\}/g, ' ')
      .replace(/\\mathrm\{[^{}]*\}/g, ' ')
      .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)')
      .trim();
    const rhsOfEq = lastB.includes('=') ? lastB.slice(lastB.lastIndexOf('=') + 1).trim() : lastB;
    const vm = rhsOfEq.match(valRe);
    if (vm) tgtVal = vm[1].replace(/\s+/g, '');
  }
  if (!tgtVal) {
    const rClean = stripMathDelims(text)
      .replace(/\\text\{([^{}]*)\}/g, ' $1 ')
      .replace(/\\mathrm\{([^{}]*)\}/g, ' $1 ')
      .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1)/($2)');
    const eqConvM = rClean.match(/=\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*(?:m\/s|km\/h|mph|km|cm|mm|m|kg|g|s|min|h|rad|deg|°|J|kJ|W|kW|Pa|K|C|F)\b/gi);
    if (eqConvM && eqConvM.length > 0) {
      const lastHit = eqConvM[eqConvM.length - 1].match(valRe);
      if (lastHit) tgtVal = lastHit[1].replace(/\s+/g, '');
    }
  }
  if (!tgtVal) return out;

  out.push({
    domain: 'physics',
    claim_type: 'unit_conversion',
    raw_match: `${srcVal} ${srcUnit} = ${tgtVal} ${tgtUnit}`,
    data: {
      source_value: srcVal,
      source_unit: srcUnit,
      target_value: tgtVal,
      target_unit: tgtUnit,
      forceSympy: true,
      userPrompt: promptStr
    },
    userPrompt: promptStr
  });
  return out;
}

module.exports = {
  extractOdeSolutionClaims,
  extractLinearAlgebraClaims,
  extractUnitConversionClaims
};
