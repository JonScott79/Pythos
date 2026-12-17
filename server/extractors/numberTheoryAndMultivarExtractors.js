/**
 * server/extractors/numberTheoryAndMultivarExtractors.js
 *
 * Modular claim extractors (v1.9.17) for:
 * 1. Number Theory & Combinatorics:
 *    - Modular exponentiation / remainder (e.g. "remainder when 7^{2026} is divided by 100")
 *    - Primality (e.g. "Is 2^{31}-1 prime?")
 *    - GCD & LCM (e.g. "Find the GCD and LCM of 252 and 198")
 *    - Distinct word arrangements / permutations with repetition (e.g. "MISSISSIPPI")
 * 2. Taylor / Maclaurin polynomials (e.g. "third-degree Taylor polynomial for e^x centered at 0")
 * 3. Implicit differentiation (e.g. "Given x^2+xy+y^2=7, find dy/dx at (1,2)")
 */

function cleanText(str) {
  let s = String(str || '')
    // Strip LaTeX/Unicode thousands separators between digits (e.g. 34\,650 or 34\u202f650 -> 34650)
    .replace(/(?<=\d)(?:\\[,;:\s]|[\u2009\u202f\u00a0])+(?=\d)/g, '')
    .replace(/[\u2009\u202f\u00a0]/g, '')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\u2212/g, '-');
  let prev;
  do {
    prev = s;
    s = s.replace(/\\(?:text|mathrm|textbf|textit|mathbf|operatorname)\s*\{([^{}]*)\}/g, ' $1 ');
  } while (s !== prev);
  s = s.replace(/\\(gcd|lcm)\b/gi, ' $1 ');
  return s.replace(/\s+/g, ' ').trim();
}

function extractNumberTheoryClaims({ text, promptStr, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  const pClean = cleanText(promptStr);
  const rClean = cleanText(text);
  const boxed = extractBoxedMatches(text);
  const lastBoxStr = boxed.length > 0 ? cleanText(boxed[boxed.length - 1].content) : '';

  // 1. Modular exponentiation / remainder: "remainder when 7^{2026} is divided by 100" or "7^2026 mod 100"
  const modPromptM =
    pClean.match(/\bremainder\s+when\s+(\d+)\s*\^\s*\{?\s*(\d+)\s*\}?\s+is\s+divided\s+by\s+(\d+)/i) ||
    pClean.match(/(\d+)\s*\^\s*\{?\s*(\d+)\s*\}?\s*(?:\\?bmod|\\?pmod|\bmod\b)\s*\{?\s*(\d+)\s*\}?/i);
  if (modPromptM) {
    const [, base, exp, mod] = modPromptM;
    let propRem = null;
    if (lastBoxStr) {
      const bm = lastBoxStr.match(/(?:=|is)?\s*(-?\d+)\s*$/);
      if (bm) propRem = bm[1];
    }
    if (!propRem) {
      const remMatches = [...rClean.matchAll(/\bremainder\s+(?:is|equals?|=)\s*\*?\*?(-?\d+)\*?\*?\b/gi)];
      if (remMatches.length > 0) {
        propRem = remMatches[remMatches.length - 1][1];
      } else {
        const congMatches = [...rClean.matchAll(/\\equiv\s*(-?\d+)\s*(?:\\?pmod|\(\s*mod)/gi)];
        if (congMatches.length > 0) propRem = congMatches[congMatches.length - 1][1];
      }
    }
    if (propRem !== null) {
      out.push({
        domain: 'number_theory',
        claim_type: 'modular_arithmetic',
        raw_match: `${base}^${exp} mod ${mod} = ${propRem}`,
        data: {
          operation: 'modular_arithmetic',
          base,
          exponent: exp,
          modulus: mod,
          proposed_remainder: propRem,
          forceSympy: true,
          userPrompt: promptStr
        },
        userPrompt: promptStr
      });
    }
  }

  // 2. Primality: "Is 2^{31} - 1 prime?", "Is 97 prime?"
  const primePromptM = pClean.match(/\bis\s+(\d+\s*\^\s*\{?\s*\d+\s*\}?\s*[-+]\s*\d+|\d[\d,]*)\s+(?:a\s+)?prime\b/i);
  if (primePromptM) {
    const numExpr = primePromptM[1].replace(/[,\s{}]+/g, '');
    const conclusionSrc = lastBoxStr || rClean.slice(-450);
    const saysNotPrime = /\b(?:no\b[,.!\s]|not\s+(?:a\s+)?prime|is\s+composite|composite\s+number)\b/i.test(conclusionSrc);
    const saysPrime = !saysNotPrime && /\b(?:yes\b|is\s+(?:a\s+)?(?:mersenne\s+)?prime|prime\s+number)\b/i.test(conclusionSrc);
    if (saysPrime || saysNotPrime) {
      out.push({
        domain: 'number_theory',
        claim_type: 'primality',
        raw_match: `isprime(${numExpr}) = ${saysPrime}`,
        data: {
          operation: 'primality',
          number: numExpr,
          proposed_is_prime: saysPrime,
          forceSympy: true,
          userPrompt: promptStr
        },
        userPrompt: promptStr
      });
    }
  }

  // 3. GCD & LCM: "Find the GCD and LCM of 252 and 198"
  const gcdLcmPromptM = pClean.match(/\b(?:gcd|greatest\s+common\s+divisor|lcm|least\s+common\s+multiple)\b[\s\S]{0,60}?\bof\s+(\d[\d,]*)\s+and\s+(\d[\d,]*)/i);
  if (gcdLcmPromptM) {
    const a = gcdLcmPromptM[1].replace(/,/g, '');
    const b = gcdLcmPromptM[2].replace(/,/g, '');
    const extractFinalIntForLabel = (labelReStr) => {
      // 1. Prefer explicit value in \boxed{...}
      if (lastBoxStr) {
        const bm = lastBoxStr.match(new RegExp(`\\b${labelReStr}(?:\\s*\\([^)]*\\))?\\s*(?:=|is|equals?)\\s*(\\d[\\d,]*)(?!\\s*(?:\\^|\\\\cdot|\\\\times|\\*|\\/))`, 'i'));
        if (bm) return bm[1].replace(/,/g, '');
      }
      // 2. Scan all matches in response (handling equality chains like "GCD(252,198) = 2^1 * 3^2 = 18",
      // stopping at sentence boundaries or the sibling label so GCD never bleeds into LCM!)
      const reChain = new RegExp(`\\b${labelReStr}(?:\\s*\\([^)]*\\))?\\s*(?:=|is|equals?)\\s*([\\s\\S]+?)(?=\\.(?:\\s|$)|\\b(?:and|gcd|lcm|greatest\\s+common|least\\s+common)\\b|[?!;\\n]|$)`, 'gi');
      let best = null;
      let m;
      while ((m = reChain.exec(rClean)) !== null) {
        const segs = m[1].split('=').map(s => s.replace(/\*\*|\*/g, '').replace(/[.,;:]+$/, '').trim()).filter(Boolean);
        for (let i = segs.length - 1; i >= 0; i--) {
          const solo = segs[i].match(/^(\d[\d,]*)(?:\s*(?:\.|,|$))/);
          if (solo && !/[\^*/\\]/.test(segs[i])) {
            best = solo[1].replace(/,/g, '');
            break;
          }
        }
      }
      return best;
    };
    const propGcd = extractFinalIntForLabel('(?:gcd|greatest\\s+common\\s+divisor)');
    const propLcm = extractFinalIntForLabel('(?:lcm|least\\s+common\\s+multiple)');
    if (propGcd || propLcm) {
      const payload = {
        operation: 'gcd_lcm',
        numbers: [a, b],
        forceSympy: true,
        userPrompt: promptStr
      };
      if (propGcd) payload.proposed_gcd = propGcd;
      if (propLcm) payload.proposed_lcm = propLcm;
      out.push({
        domain: 'number_theory',
        claim_type: 'gcd_lcm',
        raw_match: `gcd/lcm(${a}, ${b})`,
        data: payload,
        userPrompt: promptStr
      });
    }
  }

  // 4. Word arrangements with repetition: "distinct arrangements ... letters of MISSISSIPPI"
  const wordPermM = pClean.match(/\b(?:arrangements?|permutations?|anagrams?)\b[\s\S]{0,80}?\b(?:letters?\s+(?:of|in)\s+(?:the\s+word\s+)?|word\s+)["'“”]?([A-Z]{4,})["'“”]?/i);
  if (wordPermM) {
    const word = wordPermM[1].toUpperCase();
    let propCount = null;
    if (lastBoxStr) {
      const bm = lastBoxStr.match(/(\d[\d,]*)\s*$/);
      if (bm) propCount = bm[1].replace(/,/g, '');
    }
    if (!propCount) {
      const wayMatches = [...rClean.matchAll(/(?:=|are|is)\s*\*?\*?(\d[\d,]*)\*?\*?\s*(?:(?:distinct|different)\s+)?(?:arrangements?|permutations?|ways?)/gi)];
      if (wayMatches.length > 0) {
        propCount = wayMatches[wayMatches.length - 1][1].replace(/,/g, '');
      } else {
        const eqMatches = [...rClean.matchAll(/=\s*(\d[\d,]*)(?=\s*(?:$|\.|,|\\|\n))/gm)];
        if (eqMatches.length > 0) {
          propCount = eqMatches[eqMatches.length - 1][1].replace(/,/g, '');
        }
      }
    }
    if (propCount) {
      out.push({
        domain: 'number_theory',
        claim_type: 'combinatorics',
        raw_match: `arrangements(${word}) = ${propCount}`,
        data: {
          operation: 'combinatorics',
          word,
          proposed_count: propCount,
          forceSympy: true,
          userPrompt: promptStr
        },
        userPrompt: promptStr
      });
    }
  }

  // 5. Integer right-triangle perimeter Diophantine claim (e.g. perimeter 2026 impossibility)
  if (/\b(?:right[- ]angled?\s+triangle|right\s+triangle|pythagorean\s+triple)\b/i.test(pClean) &&
      /\b(?:integer|whole[- ]number|natural|pythagorean\s+triple|diophantine)\b/i.test(pClean)) {
    const pythPerimM = pClean.match(/\bperimeter\s+(?:of|is|equals?|=|be|to\s+be)?\s*(?:exact(?:ly)?\s+)?(\d[\d,]*)\b/i);
    if (pythPerimM) {
      const P = pythPerimM[1].replace(/,/g, '');
      const conclusionSrc = lastBoxStr || rClean.slice(-600);
      const claimsImpossible = /\b(?:no\s+(?:such\s+|positive\s+)?(?:integer(?:[- ]sided?)?\s+)?(?:right\s+triangle|pythagorean\s+triple|solution|solutions|integer\s+solutions?)|impossible|does\s+not\s+exist|cannot\s+exist|unsatisfiable|no\s+solution)\b/i.test(conclusionSrc) ||
        /\bno\s+(?:positive\s+)?integer(?:[- ]sided?)?\s+right\s+triangle\b/i.test(rClean);
      // Detect bogus general perimeter divisibility rule ("perimeter of any/every right triangle/Pythagorean triple must be divisible by 4 / 12")
      const usesInvalidDivRule =
        /\b(?:perimeter\s+of\s+(?:any|every|all|a)\s+(?:integer\s+|primitive\s+)?(?:right\s+triangle|pythagorean\s+triple)[\s\S]{0,60}?(?:must\s+be\s+|is\s+always\s+)?divisible\s+by\s+(?:4|8|12)|(?:must\s+be|always)\s+(?:a\s+multiple\s+of|divisible\s+by)\s+(?:4|8|12)[\s\S]{0,60}?not\s+divisible\s+by\s+(?:4|8|12))\b/i.test(rClean) &&
        !/\b(?:not\s+required\s+to\s+be\s+divisible\s+by\s+(?:4|12)|false\s+rule|counterexample[\s\S]{0,40}30)\b/i.test(rClean);

      // Extract any proposed concrete triple (a, b, c) if the response claims a solution exists
      let proposedTriple = null;
      if (!claimsImpossible) {
        const tripM = (lastBoxStr || rClean).match(/\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/) ||
          rClean.match(/\ba\s*=\s*(\d+)\s*,\s*b\s*=\s*(\d+)\s*,\s*(?:and\s+)?c\s*=\s*(\d+)\b/i);
        if (tripM) {
          proposedTriple = [tripM[1], tripM[2], tripM[3]];
        }
      }

      if (claimsImpossible || proposedTriple) {
        out.push({
          domain: 'number_theory',
          claim_type: 'pythagorean_perimeter',
          raw_match: claimsImpossible
            ? `pythagorean_perimeter(${P}): impossible`
            : `pythagorean_perimeter(${P}): (${proposedTriple.join(', ')})`,
          data: {
            operation: 'pythagorean_perimeter',
            perimeter: P,
            proposed_exists: !claimsImpossible,
            ...(proposedTriple ? { proposed_triple: proposedTriple } : {}),
            uses_invalid_divisibility_rule: usesInvalidDivRule,
            forceSympy: true,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
      }

      // Also verify inline primality claim for P/2 (e.g. "1013 is prime")
      const halfP = Math.floor(Number(P) / 2);
      if (Number(P) % 2 === 0 && halfP >= 2) {
        const halfRe = new RegExp(`\\b${halfP}\\s+is\\s+(?:a\\s+)?(prime|not\\s+prime|composite)\\b`, 'i');
        const hm = rClean.match(halfRe);
        if (hm) {
          const propIsPrime = /^prime$/i.test(hm[1].trim());
          out.push({
            domain: 'number_theory',
            claim_type: 'primality',
            raw_match: `isprime(${halfP}) = ${propIsPrime}`,
            data: {
              operation: 'primality',
              number: String(halfP),
              proposed_is_prime: propIsPrime,
              forceSympy: true,
              userPrompt: promptStr
            },
            userPrompt: promptStr
          });
        }
      }
    }
  }

  return out;
}

function extractTaylorAndImplicitDiffClaims({ text, promptStr, normalizeSymbolicSide, extractBoxedMatches }) {
  const out = [];
  if (!text || !promptStr) return out;

  const pClean = cleanText(promptStr);
  const rClean = cleanText(text);
  const boxed = extractBoxedMatches(text);
  const lastBoxStr = boxed.length > 0 ? cleanText(boxed[boxed.length - 1].content) : '';

  // 1. Taylor / Maclaurin polynomial prompts
  if (/\b(?:taylor|maclaurin)\s+(?:polynomial|series|expansion)\b/i.test(pClean)) {
    const ordWords = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5 };
    let degree = null;
    const degWordM = pClean.match(/\b(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th)[-\s]+(?:degree|order)\b/i);
    const degNumM = pClean.match(/\b(?:degree|order)\s*(\d+)\b/i);
    if (degWordM) degree = ordWords[degWordM[1].toLowerCase()];
    else if (degNumM) degree = parseInt(degNumM[1], 10);

    let center = '0';
    const centerM = pClean.match(/\b(?:centered\s+at|about|at)\s+(?:[a-zA-Z]\s*=\s*)?(zero|[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|\\?pi(?:\s*\/\s*\d+)?)\b/i);
    if (centerM) {
      center = /^zero$/i.test(centerM[1]) ? '0' : normalizeSymbolicSide(centerM[1]);
    }

    const fnM = pClean.match(/\b(?:for|of)\s+(?:f\([a-zA-Z]\)\s*=\s*)?([^\n,.;]+?)(?:\s+(?:centered|about|at\b|around|up\s+to|of\s+degree)|[.,;?!]|$)/i);
    if (degree !== null && fnM && fnM[1]) {
      const fnNorm = normalizeSymbolicSide(fnM[1].trim());
      let propPoly = null;
      if (lastBoxStr) {
        const rhs = lastBoxStr.includes('=') ? lastBoxStr.slice(lastBoxStr.lastIndexOf('=') + 1).trim() : lastBoxStr;
        const cleanedPoly = rhs.replace(/\+\s*(?:\\cdots|\.\.\.|O\([^)]*\)).*$/, '').trim();
        propPoly = normalizeSymbolicSide(cleanedPoly);
      }
      if (!propPoly) {
        const tm = rClean.match(/\b[PT]_\{?\d+\}?\([a-zA-Z]\)\s*(?:=|\\approx|≈)\s*([^\n.;]+)/);
        if (tm) {
          propPoly = normalizeSymbolicSide(tm[1].replace(/\+\s*(?:\\cdots|\.\.\.|O\([^)]*\)).*$/, '').trim());
        }
      }
      if (fnNorm && propPoly) {
        out.push({
          domain: 'calculus',
          claim_type: 'taylor_series',
          raw_match: `Taylor_${degree}(${fnNorm}) = ${propPoly}`,
          data: {
            function: fnNorm,
            variable: 'x',
            center,
            degree,
            proposed_polynomial: propPoly,
            forceSympy: true,
            userPrompt: promptStr
          },
          userPrompt: promptStr
        });
      }
    }
  }

  // 2. Implicit differentiation: "Given x^2+xy+y^2=7, find dy/dx at (1,2)"
  const isImplicitPrompt =
    /\bfind\s+(?:\\(?:d|t)?frac\s*\{\s*dy\s*\}\s*\{\s*dx\s*\}|dy\s*\/\s*dx|y')\b/i.test(promptStr) &&
    pClean.includes('=');
  if (isImplicitPrompt) {
    let eqRaw = null;
    const delims = [...String(promptStr).matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
    for (const m of delims) {
      const inner = cleanText(m[1] || m[2] || m[3] || m[4] || '');
      if (inner.includes('=') && /\bx\b/.test(inner) && /\by\b/.test(inner)) {
        eqRaw = inner;
        break;
      }
    }
    if (!eqRaw) {
      const em = pClean.match(/(?:given|for|if)\s+([^,.;\n]+?=[^,.;\n]+)/i);
      if (em && /x/.test(em[1]) && /y/.test(em[1])) eqRaw = em[1].trim();
    }
    if (eqRaw) {
      const eqParts = eqRaw.split('=');
      if (eqParts.length === 2) {
        const normEq = `${normalizeSymbolicSide(eqParts[0])} = ${normalizeSymbolicSide(eqParts[1])}`;
        const ptM = pClean.match(/\bat\s+(?:the\s+point\s+)?\(\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*\)/i);
        const point = ptM ? { x: ptM[1].replace(/\s+/g, ''), y: ptM[2].replace(/\s+/g, '') } : null;

        let propVal = null;
        if (lastBoxStr) {
          const rhs = lastBoxStr.includes('=') ? lastBoxStr.slice(lastBoxStr.lastIndexOf('=') + 1).trim() : lastBoxStr;
          propVal = normalizeSymbolicSide(rhs);
        }
        if (!propVal) {
          const dm = rClean.match(/(?:\\(?:d|t)?frac\s*\{\s*dy\s*\}\s*\{\s*dx\s*\}|dy\s*\/\s*dx)[^=\n]{0,25}=\s*([-+]?(?:\\(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|\d+(?:\.\d+)?(?:\s*\/\s*\d+)?))/gi);
          if (dm && dm.length > 0) {
            const lastD = dm[dm.length - 1];
            propVal = normalizeSymbolicSide(lastD.slice(lastD.lastIndexOf('=') + 1).trim());
          }
        }
        if (propVal) {
          out.push({
            domain: 'calculus',
            claim_type: 'implicit_differentiation',
            raw_match: `implicit dy/dx(${normEq}) = ${propVal}`,
            data: {
              equation: normEq,
              dependent_var: 'y',
              independent_var: 'x',
              ...(point ? { point } : {}),
              proposed_derivative: propVal,
              forceSympy: true,
              userPrompt: promptStr
            },
            userPrompt: promptStr
          });
        }
      }
    }
  }

  return out;
}

module.exports = {
  extractNumberTheoryClaims,
  extractTaylorAndImplicitDiffClaims
};
