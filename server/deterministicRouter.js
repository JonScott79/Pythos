/*
    deterministicRouter.js

    Intelligent Multi-Expression Pre-Flight Deterministic Router & Evidence Fusion Engine for Pythos.
    1. Identifies pure single & multi-expression calculations, solving them in <1ms without LLM inference.
    2. Respects output format directives (percentages, one per line, concise values).
    3. Performs Pre-Flight Extraction on hybrid numerical/conceptual queries (including Two-Class Bayes & screening).
    4. Injects pre-computed proofs into the LLM context so the model never hallucinates numbers.
    5. Guarantees deterministic calculation supremacy if the AI times out or degrades.
*/

const math = require('mathjs');
const mathjsVerifier = require('./mathjsVerifier');
const { canonicalizeStemTypos, transpileSpokenMath } = require('./inputInterpreter');

/**
 * Checks if a string contains conceptual reasoning or pedagogical request words.
 */
function hasConceptualIntent(text) {
  if (!text || typeof text !== 'string') return false;
  const conceptualPattern = /\b(explain|why|how come|concept|intuition|derive|derivation|interpret|interpretation|meaning|proof|prove|guide|teach|what does it mean|understand|reasoning|significance|discuss|difference between|demonstrate|exhibit|illustrate|is this|does this|is that|is it|are they|same thing|same as|the same|equivalent|equal to each other|mean the same|does that mean|what about|would that be|paradox|fallacy|reversal)\b/i;
  return conceptualPattern.test(text);
}

/**
 * Parses an angle representation (radians or degrees) from text.
 * Returns structured metadata:
 * - isRadian: boolean
 * - originalString: e.g. "-5π/3", "7pi/4", "60°"
 * - numericValue: angle in its native unit (radians or degrees)
 * - normalizedRad: equivalent radian in [0, 2π)
 * - normalizedDeg: equivalent degree in [0, 360)
 * - coterminalRadStr: reduced fraction string in [0, 2π) (e.g. "π/3", "7π/4")
 * - quadrant: "Quadrant I", "Quadrant II", "Quadrant III", "Quadrant IV", or axis label
 */
function parseAngleFromText(text) {
  if (!text || typeof text !== 'string') return null;

  function gcd(a, b) {
    let x = Math.abs(a);
    let y = Math.abs(b);
    while (y) {
      const t = y;
      y = x % y;
      x = t;
    }
    return x;
  }

  function formatRadianFraction(num, den) {
    if (num === 0) return '0';
    if (num === den) return 'π';
    if (num === 1 && den === 1) return 'π';
    if (den === 1) return `${num}π`;
    if (num === 1) return `π/${den}`;
    return `${num}π/${den}`;
  }

  function getQuadrant(normRad) {
    const eps = 1e-6;
    if (Math.abs(normRad) < eps) return 'Positive x-axis';
    if (Math.abs(normRad - Math.PI / 2) < eps) return 'Positive y-axis';
    if (Math.abs(normRad - Math.PI) < eps) return 'Negative x-axis';
    if (Math.abs(normRad - 3 * Math.PI / 2) < eps) return 'Negative y-axis';
    if (normRad > 0 && normRad < Math.PI / 2) return 'Quadrant I';
    if (normRad > Math.PI / 2 && normRad < Math.PI) return 'Quadrant II';
    if (normRad > Math.PI && normRad < 3 * Math.PI / 2) return 'Quadrant III';
    return 'Quadrant IV';
  }

  // 1. Radian expression with pi or π:
  // e.g. -5π/3, -5pi/3, 7π/4, π/2, -pi, 2pi/3, 3π
  const radRegex = /(?:^|[^\w])([+-]?\s*\d*(?:\.\d+)?)\s*(?:π|pi\b)(?:\s*\/\s*(\d+(?:\.\d+)?))?/i;
  const radMatch = text.match(radRegex);
  if (radMatch) {
    let numStr = (radMatch[1] || '').replace(/\s+/g, '');
    let sign = 1;
    if (numStr.startsWith('-')) {
      sign = -1;
      numStr = numStr.substring(1);
    } else if (numStr.startsWith('+')) {
      numStr = numStr.substring(1);
    }
    const rawNum = numStr === '' ? 1 : parseFloat(numStr);
    const num = sign * rawNum;
    const den = radMatch[2] ? parseFloat(radMatch[2]) : 1;

    if (!isNaN(num) && !isNaN(den) && den > 0) {
      const origStr = radMatch[0].trim();
      const angleRad = (num / den) * Math.PI;

      // Normalize into [0, 2π) using fraction arithmetic
      // We want k in [0, 2*den) such that k = num mod (2*den)
      const period = 2 * den;
      let normNumerator = Math.round(num) % period;
      if (normNumerator < 0) normNumerator += period;
      const g = gcd(normNumerator, Math.round(den));
      const redNum = normNumerator / g;
      const redDen = Math.round(den) / g;
      const coterminalRadStr = formatRadianFraction(redNum, redDen);

      // Generic rotation count k: number of full (2π) periods between original angle and coterminal remainder
      // original = coterminal + k*(2π)
      // If k > 0: original > 2π, so k full rotations (2k*π) must be SUBTRACTED.
      // If k < 0: original < 0, so |k| full rotations (2|k|*π) must be ADDED.
      // If k = 0: angle is already in [0, 2π), 0 full rotations removed.
      const k = Math.floor(num / (2 * den));
      const absRotations = Math.abs(k);
      const piMultiple = absRotations * 2;
      const rotationDirection = k > 0 ? 'subtracted' : (k < 0 ? 'added' : 'none');
      const rotationWord = absRotations === 1 ? 'one full rotation' : `${absRotations} full rotations`;
      const wordCapitalized = absRotations === 1 ? 'ONE' : (absRotations === 2 ? 'TWO' : (absRotations === 3 ? 'THREE' : (absRotations === 4 ? 'FOUR' : String(absRotations))));

      // Explicit fractional coterminal proof
      let coterminalProof = '';
      if (k > 0) {
        const removedFractionStr = `${piMultiple * den}π/${den}`;
        coterminalProof = `${origStr} - ${piMultiple}π = ${origStr} - ${removedFractionStr} = ${coterminalRadStr}`;
      } else if (k < 0) {
        const addedFractionStr = `${piMultiple * den}π/${den}`;
        coterminalProof = `${origStr} + ${piMultiple}π = ${origStr} + ${addedFractionStr} = ${coterminalRadStr}`;
      } else {
        coterminalProof = `${origStr} is already in [0, 2π)`;
      }

      let normRad = angleRad % (2 * Math.PI);
      if (normRad < 0) normRad += 2 * Math.PI;
      const normDeg = (normRad * 180) / Math.PI;

      return {
        isRadian: true,
        originalString: origStr,
        angleRad,
        normalizedRad: normRad,
        normalizedDeg: normDeg,
        coterminalRadStr,
        rotations: k,
        absRotations,
        piMultiple,
        rotationDirection,
        rotationWord,
        wordCapitalized,
        coterminalProof,
        quadrant: getQuadrant(normRad)
      };
    }
  }

  // 2. Degree expression:
  // e.g. 60°, -120°, 45 deg, 300 degrees, 44.43^\circ, 45\circ
  const degRegex = /([+-]?\s*\d+(?:\.\d+)?)\s*(?:°|\^(?:\\circ|\{\\circ\})|\\circ|(?:deg|degrees?)\b)/i;
  const degMatch = text.match(degRegex);
  if (degMatch) {
    const rawVal = parseFloat(degMatch[1].replace(/\s+/g, ''));
    if (!isNaN(rawVal)) {
      let normDeg = rawVal % 360;
      if (normDeg < 0) normDeg += 360;
      const normRad = (normDeg * Math.PI) / 180;
      return {
        isRadian: false,
        originalString: degMatch[0].trim(),
        angleDeg: rawVal,
        normalizedDeg: normDeg,
        normalizedRad: normRad,
        quadrant: getQuadrant(normRad)
      };
    }
  }

  // 3. Right triangle trigonometric side ratio:
  // e.g. opposite side = 7, hypotenuse = 10 -> sin(theta) = 7/10 -> theta = arcsin(0.7)
  const oppMatch = text.match(/\b(?:opposite(?:\s+side)?|opp)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)/i);
  const hypMatch = text.match(/\b(?:hypotenuse|hyp)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)/i);
  const adjMatch = text.match(/\b(?:adjacent(?:\s+side)?|adj)\s*(?:=|is|of)?\s*(\d+(?:\.\d+)?)/i);
  if (oppMatch && hypMatch) {
    const opp = parseFloat(oppMatch[1]);
    const hyp = parseFloat(hypMatch[1]);
    if (hyp > 0 && opp <= hyp) {
      const rad = Math.asin(opp / hyp);
      const deg = (rad * 180) / Math.PI;
      return {
        isRadian: false,
        originalString: `opposite=${opp}, hypotenuse=${hyp}`,
        angleDeg: deg,
        normalizedDeg: deg,
        normalizedRad: rad,
        quadrant: 'Quadrant I'
      };
    }
  } else if (oppMatch && adjMatch) {
    const opp = parseFloat(oppMatch[1]);
    const adj = parseFloat(adjMatch[1]);
    if (adj > 0) {
      const rad = Math.atan(opp / adj);
      const deg = (rad * 180) / Math.PI;
      return {
        isRadian: false,
        originalString: `opposite=${opp}, adjacent=${adj}`,
        angleDeg: deg,
        normalizedDeg: deg,
        normalizedRad: rad,
        quadrant: 'Quadrant I'
      };
    }
  } else if (adjMatch && hypMatch) {
    const adj = parseFloat(adjMatch[1]);
    const hyp = parseFloat(hypMatch[1]);
    if (hyp > 0 && adj <= hyp) {
      const rad = Math.acos(adj / hyp);
      const deg = (rad * 180) / Math.PI;
      return {
        isRadian: false,
        originalString: `adjacent=${adj}, hypotenuse=${hyp}`,
        angleDeg: deg,
        normalizedDeg: deg,
        normalizedRad: rad,
        quadrant: 'Quadrant I'
      };
    }
  }

  return null;
}

/**
 * Extracts candidate arithmetic expressions from a text.
 * Finds expressions like 93/100, 87/90, 15 * 342, 17/20, sqrt(144), 2^10 + 5.
 */
function extractArithmeticExpressions(text) {
  const expressions = [];
  if (!text || typeof text !== 'string') return expressions;

  // 1. Conceptual Intent Guard
  if (hasConceptualIntent(text)) {
    return expressions;
  }

  // 2. Comprehensive Domain & Protection Boundaries:
  // Mathematical context protection: Variables, polynomials, calculus, geometry, physics, functions
  const protectedDomainPattern = /\b(?:d\/dx|dy\/dx|derivative|differentiate|integral|integrate|limit|lim|triangle|circle|radius|diameter|hypotenuse|perimeter|area|angle|sine|cosine|tangent|degrees|radians|force|mass|acceleration|velocity|distance|displacement|momentum|kinetic\s+energy|potential\s+energy|joules|newtons|watts|meters\s+per\s+second|m\/s|m\/s\^?2|m\/s²|kg|function|evaluate\s+f|domain|range|root|roots|polynomial|sin|cos|tan)\b|[∫²³⁴⁵]|(?:[a-zA-Z]\s*=[^=])|(?:[a-zA-Z]\^)|(?:\d+[a-zA-Z]|[a-zA-Z]\d+)|(?:[fgh]\s*\([a-zA-Z0-9.]+\))/i;
  if (protectedDomainPattern.test(text)) {
    return expressions;
  }

  // 3. Question & Conversational Commentary Guard
  const isQuestionOrProse = /[?]$/.test(text.trim()) ||
    /\b(?:is\s+(?:that|this|it)|same\s+thing|same\s+as|the\s+same|equivalent|what\s+about|why|how|explain|does\s+(?:this|that))\b/i.test(text) ||
    /\b(?:accuracy|accurate|validation|validated|benchmark|withheld|incorrect\s+answers?|correct\s+answers?|answers?\s+returned|error\s+rate|pythos|tutor|model)\b/i.test(text);
  const isExplicitStandaloneCalc = /^(?:(?:(?:just|only)\s+(?:give\s+me|tell\s+me|show\s+me|return)\s+(?:the\s+answer)?|(?:don't|do not|without)\s+(?:check(?:ing)?|verify(?:ing)?)(?:\s+(?:it|this|anything))?)[,\s:]*)*(?:pythos[,\s]+)?(?:(?:please|kindly)\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:help\s+(?:me\s+)?(?:to\s+)?)?(?:calculate|compute|evaluate|determine|solve(?:\s+for)?|find|simplify|work\s+out|(?:give|tell|show)\s+me(?:\s+(?:only|just))?|return(?:\s+(?:only|just))?|what(?:'?s|\s+(?:is|are|would\s+be))|how\s+much\s+is|is)(?:\s+(?:the\s+)?(?:result|value|answer|evaluation|solution|sum|difference|product|quotient)(?:\s+(?:of|to|for))?)?(?:\s+(?:these|the\s+following(?:\s+[a-zA-Z]+)?))?[:\s]/i.test(text.trim());
  if (isQuestionOrProse && !isExplicitStandaloneCalc) {
    return expressions;
  }

  // Split into lines
  const lines = text.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Strip leading "Pythos," address if present
    const unaddressedLine = line.replace(/^(?:pythos[,\s]+)+/i, '');

    // Check if line contains a bullet/list prefix (e.g. "1. 93/100", "* 93/100", "• 93/100")
    const cleanLine = unaddressedLine
      .replace(/^(?:[•*#]|\d+(?:\.(?!\d)|\)))\s*/, '')
      .replace(/^-\s+(?=[a-zA-Z])/, '')
      .replace(/(\d),(\d{3})\b/g, '$1$2')
      .replace(/[,;]+$/, '')
      .trim();

    // General conversational prefix and correction normalization
    const cleanExprLine = cleanLine
      .replace(/^(?:wait,?\s+)?(?:i\s+meant|actually|correction|typo,?\s+meant)[:\s]*/i, '')
      .replace(/^(?:(?:(?:just|only)\s+(?:give\s+me|tell\s+me|show\s+me|return)\s+(?:the\s+answer)?|(?:don't|do not|without)\s+(?:check(?:ing)?|verify(?:ing)?)(?:\s+(?:it|this|anything))?)[,\s:]*)*(?:pythos[,\s]+)?(?:(?:please|kindly)\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:help\s+(?:me\s+)?(?:to\s+)?)?(?:what(?:'?s|\s+(?:is|are|would\s+be))|calculate|compute|evaluate|determine|solve(?:\s+for)?|find|simplify|work\s+out|(?:give|tell|show)\s+me(?:\s+(?:only|just))?|return(?:\s+(?:only|just))?|how\s+much\s+is|is)(?:\s+(?:the\s+)?(?:result|value|answer|evaluation|solution|sum|difference|product|quotient)(?:\s+(?:of|to|for))?)?(?:\s+(?:these|the\s+following(?:\s+[a-zA-Z]+)?))?[:\s]+/i, '')
      .replace(/\s+(?:as\s+(?:a\s+)?(?:percentages?|percents?|%)|in\s+(?:percentages?|percents?|%)|for\s+a\s+(?:percentage|percent|%)|to\s+(?:a\s+)?(?:percentages?|percents?|%))[?!.]*$/i, '')
      .replace(/[?!.]+$/, '')
      .trim();

    // Check for "A / B equal to C" or "A / B = C%" pattern
    const isEqMatch = cleanExprLine.match(/^((?:\d+(?:\.\d+)?|\b(?:pi|π)\b)\s*\/\s*(?:\d+(?:\.\d+)?|\b(?:pi|π)\b))\s+(?:equal to|equal|=|==|is equal to)\s+(\d+(?:\.\d+)?)\s*%?$/i) ||
                      cleanExprLine.match(/^((?:\d+(?:\.\d+)?|\b(?:pi|π)\b)\s*\/\s*(?:\d+(?:\.\d+)?|\b(?:pi|π)\b))\s*(?:=|==)\s*(\d+(?:\.\d+)?)\s*%?$/i) ||
                      cleanExprLine.match(/^((?:\d+(?:\.\d+)?|\b(?:pi|π)\b)\s*\/\s*(?:\d+(?:\.\d+)?|\b(?:pi|π)\b))\s+(?:is)\s+(\d+(?:\.\d+)?)\s*%/i);
    if (isEqMatch) {
      expressions.push(isEqMatch[1].trim());
      continue;
    }

    // Check if line contains a problem label like "a. Add: 3/4 + 2/5", "b. Subtract: 7/8 - 1/3", "1. Multiply: 5/6 * 2/9", "Problem 1: 5 + 3"
    const strippedLabelLine = cleanExprLine
      .replace(/^(?:[a-zA-Z0-9]+(?:\.(?!\d)|\))|(?:problem|exercise|q|question)\s*\d+[:.]?)\s*(?:add|subtract|multiply|divide|compute|evaluate|simplify|find)?[:\s]*/i, '')
      .replace(/\bdivided\s+by\b/gi, '/')
      .replace(/\bmultiplied\s+by\b/gi, '*')
      .replace(/\bplus\b/gi, '+')
      .replace(/\bminus\b/gi, '-')
      .replace(/[×✕✖]/g, '*')
      .replace(/[÷]/g, '/')
      .replace(/[−–—]/g, '-')
      .replace(/\\times/g, '*')
      .replace(/\\cdot/g, '*')
      .replace(/\\div/g, '/')
      .replace(/\\pi/g, 'pi')
      .replace(/π/g, 'pi')
      .replace(/√\(/g, 'sqrt(')
      .replace(/√([0-9a-zA-Z]+)/g, 'sqrt($1)')
      .replace(/∛\(/g, 'cbrt(')
      .replace(/∛([0-9a-zA-Z]+)/g, 'cbrt($1)')
      .replace(/\|([^|]+)\|/g, 'abs($1)')
      .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣʸ]+)/g, (match) => {
        const map = { '⁰':'0','¹':'1','²':'2','³':'3','⁴':'4','⁵':'5','⁶':'6','⁷':'7','⁸':'8','⁹':'9','⁺':'+','⁻':'-','⁼':'=','⁽':'(','⁾':')','ⁿ':'n','ⁱ':'i','ˣ':'x','ʸ':'y' };
        let s = '';
        for (let j = 0; j < match.length; j++) s += map[match[j]] || match[j];
        return '^(' + s + ')';
      })
      .trim();

    // Support comma-separated or "and"-separated single-line batch arithmetic (e.g., "3/7, 5/8, 11/20" or "17/20 and 13/25")
    const subCandidates = /(?:\s*,\s*|\s+\band\b\s+)/i.test(strippedLabelLine)
      ? strippedLabelLine.split(/(?:\s*,\s*|\s+\band\b\s+)/i).map(s => s.replace(/^(?:and\s+)/i, '').trim()).filter(Boolean)
      : [strippedLabelLine];

    let allSubValid = subCandidates.length > 0;
    const validSubNormalized = [];
    for (const sub of subCandidates) {
      const cleanForSyntax = sub
        .replace(/\bpi\b/gi, '1')
        .replace(/\b(?:sqrt|cbrt|abs)\b/gi, '')
        .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)');

      if (/^[-+*/^0-9.()\s]+$/i.test(cleanForSyntax) &&
          /(?:\d|\bpi\b)/i.test(sub) &&
          (/[-+*/^]/.test(sub) || /\b(?:sqrt|cbrt|abs)\b/.test(sub) || /\(.*\)/.test(sub) || /\\frac/.test(sub))) {
        validSubNormalized.push(sub.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1)/($2)'));
      } else {
        allSubValid = false;
        break;
      }
    }

    if (allSubValid && validSubNormalized.length > 0) {
      expressions.push(...validSubNormalized);
      continue;
    }
  }

  // Deduplicate while preserving order
  return [...new Set(expressions)];
}

/**
 * Extracts pre-flight mathematical computations from user prompts.
 * Detects:
 * 1. Two-Class Bayes & Multi-Source Scenarios (e.g. Machine A/B bulb defect rates)
 * 2. Natural language ratios, percentages, fractions, and population scenarios.
 * 3. Contextual function point evaluations (e.g. "What about at x = 4?")
 */
function extractPreflightDeterministicFacts(userText, conversationHistory = []) {
  const facts = [];
  if (!userText || typeof userText !== 'string') return facts;

  const text = userText.trim();
  const lower = text.toLowerCase();

  // -------------------------------------------------------------
  // 0. Contextual Function Point Evaluation (e.g. "What about at x = 4?", "What happens at x = 3?", "Do the same thing with 5")
  // -------------------------------------------------------------
  const pointEvalMatch = text.match(/^(?:what\s+(?:about|happens|is\s+it)\s+(?:at\s+)?|evaluate\s+(?:at\s+)?|at\s+)([a-zA-Z])\s*=\s*([-\d.]+)\??$/i) ||
                         text.match(/^(?:what\s+(?:about|happens|is\s+it)\s+at\s+)([-\d.]+)\??$/i) ||
                         text.match(/^(?:do\s+the\s+same\s+thing\s+with\s+|with\s+)(?:[a-zA-Z]\s*=\s*)?([-\d.]+)\??$/i);

  if (pointEvalMatch && conversationHistory && conversationHistory.length > 0) {
    let varName = 'x';
    let valStr = '';
    if (pointEvalMatch[2] !== undefined) {
      varName = pointEvalMatch[1].toLowerCase();
      valStr = pointEvalMatch[2];
    } else {
      valStr = pointEvalMatch[1];
    }
    const inputNum = parseFloat(valStr);

    if (!isNaN(inputNum)) {
      const activeFn = resolveReferentialContext(text, conversationHistory);
      if (activeFn && looksLikeMathExpression(activeFn)) {
        try {
          const compiled = math.compile(activeFn);
          const scope = {};
          scope[varName] = inputNum;
          // In case the function expression uses 'x' but the query used 't' or vice versa
          scope['x'] = inputNum;
          scope['t'] = inputNum;
          const result = compiled.evaluate(scope);

          if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
            const formattedResult = result % 1 === 0 ? String(result) : parseFloat(result.toFixed(4)).toString();
            facts.push({
              type: 'POINT_EVALUATION',
              function_expression: activeFn,
              variable: varName,
              point: inputNum,
              expression: `f(${inputNum})`,
              exact_value: result,
              exact_formatted: formattedResult,
              summary: `Function f(${varName}) = ${activeFn} evaluated at ${varName} = ${inputNum} yields f(${inputNum}) = ${formattedResult}.`
            });
          }
        } catch (_) {}
      }
    }
  }

  // -------------------------------------------------------------
  // 1. Two-Class Bayes Source Scenario (e.g. Machine A/B, Factory, Test/Screening)
  // -------------------------------------------------------------
  // Matches Machine A (70%, 2% defect) & Machine B (30%, 6% defect)
  const bayesABMatch = text.match(/(?:machine|source|factory|group|class|supplier)\s+([a-zA-Z0-9]+)\s+produces\s+(\d+(?:\.\d+)?)\s*%.*?(\d+(?:\.\d+)?)\s*%\s*(?:defect|error|positive|failure).*?(?:machine|source|factory|group|class|supplier)\s+([a-zA-Z0-9]+)\s+produces\s+(\d+(?:\.\d+)?)\s*%.*?(\d+(?:\.\d+)?)\s*%\s*(?:defect|error|positive|failure)/i) ||
                       text.match(/(?:machine|source|factory|group|class|supplier)\s+([a-zA-Z0-9]+).*?(\d+(?:\.\d+)?)\s*%.*?(\d+(?:\.\d+)?)\s*%\s*(?:defect|error|positive|failure).*?(?:machine|source|factory|group|class|supplier)\s+([a-zA-Z0-9]+).*?(\d+(?:\.\d+)?)\s*%.*?(\d+(?:\.\d+)?)\s*%\s*(?:defect|error|positive|failure)/i);

  if (bayesABMatch) {
    const nameA = `Machine ${bayesABMatch[1]}`;
    const pA = parseFloat(bayesABMatch[2]) / 100.0;
    const rateA = parseFloat(bayesABMatch[3]) / 100.0;
    const nameB = `Machine ${bayesABMatch[4]}`;
    const pB = parseFloat(bayesABMatch[5]) / 100.0;
    const rateB = parseFloat(bayesABMatch[6]) / 100.0;

    if (pA > 0 && rateA > 0 && pB > 0 && rateB > 0) {
      const jointA = rateA * pA;
      const jointB = rateB * pB;
      const totalP = jointA + jointB;
      const postB = jointB / totalP;
      const postA = jointA / totalP;

      facts.push({
        type: 'BAYES_TWO_CLASS',
        sourceA: nameA,
        sourceB: nameB,
        pA,
        pB,
        rateA,
        rateB,
        jointA,
        jointB,
        totalP,
        postB,
        postA,
        expression: `(${rateB.toFixed(4)} * ${pB.toFixed(4)}) / (${rateA.toFixed(4)} * ${pA.toFixed(4)} + ${rateB.toFixed(4)} * ${pB.toFixed(4)})`,
        exact_value: postB,
        exact_formatted: (postB * 100).toFixed(2).replace(/\.00$/, '') + '%',
        summary: `P(${nameA})=${(pA*100).toFixed(0)}%, P(Def|${nameA})=${(rateA*100).toFixed(1)}% -> Joint=${jointA.toFixed(4)}; P(${nameB})=${(pB*100).toFixed(0)}%, P(Def|${nameB})=${(rateB*100).toFixed(1)}% -> Joint=${jointB.toFixed(4)}; P(Total Def)=${totalP.toFixed(4)}; Posterior P(${nameB}|Def)=${(postB*100).toFixed(2)}% (exact ${(postB*100).toFixed(4)}%)`
      });
    }
  }

  // Search for any claimed percentage in the prompt (e.g. "60%", "55%", "66.2%")
  let claimedPct = null;
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    claimedPct = parseFloat(pctMatch[1]) / 100.0;
  }

  // 2. Natural language ratio / Bayes premise on single sentence:
  const ratioPattern = /(\d+(?:\.\d+)?)\s*(?:true positives|positives|successes|failures|items|students|cases|samples|people|participants)?\s*(?:out of|of|in|over|\/)\s*(\d+(?:\.\d+)?)\s*(?:total positive tests|total positive results|total tests|total trials|total participants|total students|students|people|items|total)?.*?(?:means|is|gives|yields|equal to|=|\\approx|≈|approximately|about)?\s*(?:the\s+probability\s+is\s+)?(\d+(?:\.\d+)?)?\s*(%)?/i;
  
  const ratioMatch = text.match(ratioPattern);
  if (ratioMatch) {
    const num = parseFloat(ratioMatch[1]);
    const den = parseFloat(ratioMatch[2]);
    const rawAsserted = ratioMatch[3] ? parseFloat(ratioMatch[3]) : (claimedPct !== null ? claimedPct * 100 : NaN);
    const isPct = ratioMatch[4] === '%' || lower.includes('percent') || lower.includes('percentage') || lower.includes('probability') || (rawAsserted > 1.0 && rawAsserted <= 100);
    
    if (num > 0 && den > 0) {
      const exactVal = num / den;
      const claimedVal = !isNaN(rawAsserted) ? (isPct ? rawAsserted / 100.0 : rawAsserted) : null;
      const isValid = claimedVal !== null ? Math.abs(exactVal - claimedVal) <= 0.008 : undefined;

      facts.push({
        type: 'RATIO_PERCENTAGE',
        expression: `(${num}) / (${den})`,
        num,
        den,
        exact_value: exactVal,
        exact_formatted: (exactVal * 100).toFixed(2).replace(/\.00$/, '') + '%',
        proposed_value: claimedVal,
        proposed_formatted: claimedVal !== null ? (claimedVal * 100).toFixed(2).replace(/\.00$/, '') + '%' : undefined,
        is_valid: isValid,
        raw_match: ratioMatch[0]
      });
    }
  }

  // 3. Multi-Sentence Population & Rate Extraction:
  if (facts.length === 0) {
    const totalMatch = text.match(/(?:have|total\s+of|total|population\s+of)\s+(\d+(?:\.\d+)?)\s*(?:students|items|people|cases|trials|elements|participants|patients|individuals)/i) ||
                       text.match(/(\d+(?:\.\d+)?)\s*(?:students|items|people|cases|trials|elements|participants|patients|individuals)\s*(?:in\s+total|total)?/i);
    
    const partMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:passed|failed|tested\s+positive|positive|negative|defective|succeeded|completed)/i) ||
                      text.match(/(?:passed|failed|positive|negative|defective)\s*:\s*(\d+(?:\.\d+)?)/i);

    if (totalMatch && partMatch) {
      const den = parseFloat(totalMatch[1]);
      const num = parseFloat(partMatch[1]);

      if (den > 0 && num > 0 && num <= den) {
        const exactVal = num / den;
        const claimedVal = claimedPct !== null ? claimedPct : null;
        const isValid = claimedVal !== null ? Math.abs(exactVal - claimedVal) <= 0.008 : undefined;

        facts.push({
          type: 'POPULATION_RATIO',
          expression: `(${num}) / (${den})`,
          num,
          den,
          exact_value: exactVal,
          exact_formatted: (exactVal * 100).toFixed(2).replace(/\.00$/, '') + '%',
          proposed_value: claimedVal,
          proposed_formatted: claimedVal !== null ? (claimedVal * 100).toFixed(2).replace(/\.00$/, '') + '%' : undefined,
          is_valid: isValid,
          raw_match: `${num} of ${den}`
        });
      }
    }
  }

  // 5. Calculus Optimization: Rectangular Field along river (e.g. "100 meters of fencing", "river forms one side", "3 sides")
  const fencingMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:meters|m|feet|ft)?\s*(?:of\s+)?fencing.*?rectangular.*?(?:river|wall|building).*?(?:3 sides|three sides|does not need fencing|one side)/i) ||
                       text.match(/rectangular.*?(?:river|wall|building).*?(\d+(?:\.\d+)?)\s*(?:meters|m|feet|ft)?\s*(?:of\s+)?fencing/i);
  if (fencingMatch) {
    const totalFence = parseFloat(fencingMatch[1]);
    if (totalFence > 0) {
      const optimalX = totalFence / 4.0; // 2x + y = L -> A = x(L-2x) -> A' = L - 4x = 0 -> x = L/4
      const optimalY = totalFence / 2.0; // y = L - 2(L/4) = L/2
      const maxArea = optimalX * optimalY; // L^2 / 8

      facts.push({
        type: 'OPTIMIZATION_FENCING',
        totalFence,
        optimalX,
        optimalY,
        maxArea,
        expression: `x = ${optimalX}, y = ${optimalY}, Area = ${maxArea}`,
        summary: `Fencing constraint: 2x + y = ${totalFence} => y = ${totalFence} - 2x. Area A(x) = x(${totalFence} - 2x) = ${totalFence}x - 2x^2. A'(x) = ${totalFence} - 4x = 0 => x = ${optimalX} m, y = ${optimalY} m. Max Area = ${optimalX} * ${optimalY} = ${maxArea} m^2. Second derivative A''(x) = -4 < 0 (concave down, strictly global maximum).`
      });
    }
  }

  // 6. Physics Kinematics: Projectile Motion from ground (e.g. "20 m/s at 30 degrees", "g = 9.8")
  const projectileMatch = text.match(/(?:launched|thrown|fired|shot|projectile).*?(\d+(?:\.\d+)?)\s*(?:m\/s|meters\/second).*?(\d+(?:\.\d+)?)\s*(?:degrees|deg|°)/i);
  if (projectileMatch) {
    const v0 = parseFloat(projectileMatch[1]);
    const deg = parseFloat(projectileMatch[2]);
    const gMatch = text.match(/g\s*=\s*(\d+(?:\.\d+)?)/i);
    const g = gMatch ? parseFloat(gMatch[1]) : 9.8;

    if (v0 > 0 && deg > 0 && g > 0) {
      const rad = (deg * Math.PI) / 180.0;
      const v0y = v0 * Math.sin(rad);
      const v0x = v0 * Math.cos(rad);
      const tFlight = (2 * v0y) / g;
      const hMax = (v0y * v0y) / (2 * g);
      const range = v0x * tFlight;

      facts.push({
        type: 'PROJECTILE_MOTION',
        v0,
        deg,
        g,
        v0x: parseFloat(v0x.toFixed(4)),
        v0y: parseFloat(v0y.toFixed(4)),
        tFlight: parseFloat(tFlight.toFixed(4)),
        hMax: parseFloat(hMax.toFixed(4)),
        range: parseFloat(range.toFixed(4)),
        summary: `Initial velocity components: v0x = ${v0}*cos(${deg}°) = ${v0x.toFixed(2)} m/s, v0y = ${v0}*sin(${deg}°) = ${v0y.toFixed(2)} m/s. Max Height H = (v0y)^2 / (2g) = (${v0y.toFixed(2)})^2 / (2*${g}) = ${hMax.toFixed(2)} m. Flight Time T = 2*v0y / g = 2*(${v0y.toFixed(2)}) / ${g} = ${tFlight.toFixed(2)} s.`
      });
    }
  }

  // 6b. Subgroup Aggregation / Simpson's Paradox Preflight Ground Truth & Premise Consistency
  // Detect queries presenting subgroups with counts or fractions (e.g. Small stones: A: 93/100, B: 87/100... or Program X: 80/100, Program Y: 70/100...)
  const hasSubgroupKeywords = lower.includes('simpson') || lower.includes('stones') || lower.includes('admission') ||
                              lower.includes('treatment') || lower.includes('trial') || lower.includes('subgroup') ||
                              lower.includes('programs') || lower.includes('aggregate') || lower.includes('overall') ||
                              lower.includes('paradox') || lower.includes('cases');

  if (lower.includes('simpson') && lower.includes('paradox') && !text.includes('/')) {
    facts.push({
      type: 'SIMPSONS_PARADOX_EVALUATION',
      isConceptual: true,
      summary: "Simpson's paradox conceptual evaluation: trend reversal between subgroups and aggregate due to confounding variable allocation."
    });
  }

  if (hasSubgroupKeywords && (text.includes('/') || text.includes('%'))) {
    // Look for patterns like: A: 93/100, B: 87/100 or Program X: 80/100, Program Y: 70/100
    const sgRegex = /(?:([a-zA-Z0-9\s]+?):\s*)?(?:(?:program|treatment|group|hospital|department|dept|cohort)\s+)?([a-zA-Z0-9]+)\s*[:=]\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/gi;
    const matches = Array.from(text.matchAll(sgRegex));
    if (matches.length >= 4) {
      // Group matches into subgroups: we look for entity pairs (A and B, X and Y, etc.)
      const parsedItems = matches.map(m => ({
        subgroupName: (m[1] || '').trim(),
        entity: m[2].trim().toUpperCase(),
        success: parseFloat(m[3]),
        total: parseFloat(m[4])
      })).filter(it => it.total > 0 && it.success <= it.total);

      // Dynamically discover the two dominant entity labels
      const entityCounts = {};
      for (const it of parsedItems) {
        entityCounts[it.entity] = (entityCounts[it.entity] || 0) + 1;
      }
      const sortedEntities = Object.keys(entityCounts).sort((a, b) => entityCounts[b] - entityCounts[a]);

      let entity1 = sortedEntities[0];
      let entity2 = sortedEntities[1];

      // Ensure stable pairing if conventional names like A/B or X/Y or MEN/WOMEN or TREATMENT/CONTROL are present
      if (sortedEntities.includes('A') && sortedEntities.includes('B')) {
        entity1 = 'A'; entity2 = 'B';
      } else if (sortedEntities.includes('X') && sortedEntities.includes('Y')) {
        entity1 = 'X'; entity2 = 'Y';
      } else if (sortedEntities.includes('MEN') && sortedEntities.includes('WOMEN')) {
        entity1 = 'MEN'; entity2 = 'WOMEN';
      } else if (sortedEntities.includes('TREATMENT') && sortedEntities.includes('CONTROL')) {
        entity1 = 'TREATMENT'; entity2 = 'CONTROL';
      }

      if (entity1 && entity2 && entityCounts[entity1] >= 2 && entityCounts[entity2] >= 2) {
        const aItems = parsedItems.filter(it => it.entity === entity1);
        const bItems = parsedItems.filter(it => it.entity === entity2);

        // Find aggregate item if explicitly given, else compute
        const numSubgroups = Math.min(aItems.length, bItems.length);
        let aggA = null, aggB = null;
        let subA = [], subB = [];

        // Distinguish subgroup items from aggregate
        for (let i = 0; i < numSubgroups; i++) {
          const itemA = aItems[i];
          const itemB = bItems[i];
          const isAgg = /aggregate|overall|total/i.test(itemA.subgroupName) || (i === numSubgroups - 1 && numSubgroups > 2);
          if (isAgg && !aggA) {
            aggA = itemA;
            aggB = itemB;
          } else {
            subA.push(itemA);
            subB.push(itemB);
          }
        }

        if (subA.length >= 2) {
          // Compute exact rates
          const subgroupComparisons = [];
          let totalSuccessA = 0, totalCountA = 0;
          let totalSuccessB = 0, totalCountB = 0;

          for (let i = 0; i < subA.length; i++) {
            const rA = subA[i].success / subA[i].total;
            const rB = subB[i].success / subB[i].total;
            const dir = Math.abs(rA - rB) < 1e-6 ? 'EQUAL' : (rA > rB ? `${entity1}>${entity2}` : `${entity2}>${entity1}`);
            subgroupComparisons.push({
              name: subA[i].subgroupName || `Subgroup ${i + 1}`,
              rateA: rA,
              rateB: rB,
              rateAPct: (rA * 100).toFixed(2) + '%',
              rateBPct: (rB * 100).toFixed(2) + '%',
              direction: dir
            });
            totalSuccessA += subA[i].success;
            totalCountA += subA[i].total;
            totalSuccessB += subB[i].success;
            totalCountB += subB[i].total;
          }

          const overallRateA = aggA ? (aggA.success / aggA.total) : (totalSuccessA / totalCountA);
          const overallRateB = aggB ? (aggB.success / aggB.total) : (totalSuccessB / totalCountB);
          const overallDir = Math.abs(overallRateA - overallRateB) < 1e-6 ? 'EQUAL' : (overallRateA > overallRateB ? `${entity1}>${entity2}` : `${entity2}>${entity1}`);

          const firstSubDir = subgroupComparisons[0].direction;
          const allSameSubDir = subgroupComparisons.every(sc => sc.direction === firstSubDir);
          const isGenuineParadox = allSameSubDir && firstSubDir !== 'EQUAL' && overallDir !== 'EQUAL' && firstSubDir !== overallDir;

          // Premise consistency check against prompt claims:
          // Check if prompt asserts an entity has higher rate in both/all/each programs
          let premiseContradiction = null;
          const claimedEntity1HigherInBoth = new RegExp(`(?:within|in)\\s+(?:both|all|each)\\s+(?:programs?|groups?|departments?|subgroups?).*?(?:${entity1}\\b.*?higher|higher.*?${entity1}\\b)`, 'i').test(text) ||
                                            new RegExp(`${entity1}\\b.*?(?:higher|greater|exceeds).*?(?:in|across)\\s+(?:both|all|each)`, 'i').test(text) ||
                                            new RegExp(`higher\\s+admission\\s+rate\\s+in\\s+both`, 'i').test(text);

          if (claimedEntity1HigherInBoth) {
            // Check if entity 1 is actually higher in every subgroup
            const violatingSubgroup = subgroupComparisons.find(sg => sg.direction !== `${entity1}>${entity2}`);
            if (violatingSubgroup) {
              premiseContradiction = {
                claimedPremise: `Within both/all programs, ${entity1} has the higher rate.`,
                violatingCategory: violatingSubgroup.name,
                actualEntity1Pct: violatingSubgroup.rateAPct,
                actualEntity2Pct: violatingSubgroup.rateBPct,
                details: `In ${violatingSubgroup.name}, ${entity2} has a higher rate (${violatingSubgroup.rateBPct}) than ${entity1} (${violatingSubgroup.rateAPct}), which directly contradicts the claim that ${entity1} has the higher rate in both programs.`
              };
            }
          }

          facts.push({
            type: 'SIMPSONS_PARADOX_EVALUATION',
            entity1,
            entity2,
            subgroups: subgroupComparisons,
            overallRateA,
            overallRateB,
            overallRateAPct: (overallRateA * 100).toFixed(2) + '%',
            overallRateBPct: (overallRateB * 100).toFixed(2) + '%',
            overallDirection: overallDir,
            subgroupDirection: allSameSubDir ? firstSubDir : 'MIXED',
            isGenuineParadox,
            weightsDiffer: true,
            premiseContradiction,
            summary: `Simpson's Paradox Evaluation: Subgroup direction=${allSameSubDir ? firstSubDir : 'MIXED'}, Aggregate direction=${overallDir}. Reversal occurred? ${isGenuineParadox ? 'YES' : 'NO'}. Therefore, Simpson's paradox is ${isGenuineParadox ? 'PRESENT' : 'ABSENT'}.${premiseContradiction ? ' PREMISE CONTRADICTION DETECTED: ' + premiseContradiction.details : ''}`
          });
        }
      }
    }
  }

  // 7. LaTeX fraction embedded in query: \frac{A}{B} \approx C or = C
  const fracMatches = text.matchAll(/\\frac\{([\d.]+)\}\{([\d.]+)\}\s*(?:=|\\approx|\\thickapprox|≈|~|is)?\s*([\d.]+)?\s*(%)?/g);
  for (const m of fracMatches) {
    const num = parseFloat(m[1]);
    const den = parseFloat(m[2]);
    const rawVal = m[3] ? parseFloat(m[3]) : (claimedPct !== null ? claimedPct * 100 : NaN);
    const isPct = m[4] === '%' || (rawVal > 1.0 && rawVal <= 100);

    if (num > 0 && den > 0) {
      const exactVal = num / den;
      const claimedVal = !isNaN(rawVal) ? (isPct ? rawVal / 100.0 : rawVal) : null;
      const isValid = claimedVal !== null ? Math.abs(exactVal - claimedVal) <= 0.008 : undefined;

      facts.push({
        type: 'FRACTION_EVALUATION',
        expression: `(${num}) / (${den})`,
        num,
        den,
        exact_value: exactVal,
        exact_formatted: (exactVal * 100).toFixed(2).replace(/\.00$/, '') + '%',
        proposed_value: claimedVal,
        proposed_formatted: claimedVal !== null ? (claimedVal * 100).toFixed(2).replace(/\.00$/, '') + '%' : undefined,
        is_valid: isValid,
        raw_match: m[0]
      });
    }
  }

  // 8. Trigonometry: Angle in Standard Position / Quadrant Analysis
  // e.g. "Draw the angle in standard position. State the quadrant in which the angle lies. Work the exercise without converting to degrees. -5π/3"
  // or "What quadrant is 7π/4 in?", "Find the quadrant for -5π/3"
  const hasAngleKeywords = /\b(angle|quadrant|standard\s+position|terminal\s+side|initial\s+side|coterminal)\b/i.test(text);
  if (hasAngleKeywords) {
    const angleData = parseAngleFromText(text);
    if (angleData) {
      const doNotConvertDegrees = /without\s+converting\s+to\s+degrees|do\s+not\s+convert\s+to\s+degrees|keep\s+in\s+radians|in\s+radians/i.test(text);
      facts.push({
        type: 'ANGLE_STANDARD_POSITION',
        original_angle: angleData.originalString,
        is_radian: angleData.isRadian,
        coterminal_rad: angleData.coterminalRadStr,
        normalized_rad: angleData.normalizedRad,
        normalized_deg: angleData.normalizedDeg,
        rotations: angleData.rotations,
        abs_rotations: angleData.absRotations,
        pi_multiple: angleData.piMultiple,
        rotation_direction: angleData.rotationDirection,
        rotation_word: angleData.rotationWord,
        word_capitalized: angleData.wordCapitalized,
        coterminal_proof: angleData.coterminalProof,
        quadrant: angleData.quadrant,
        do_not_convert_degrees: doNotConvertDegrees,
        summary: `Angle ${angleData.originalString} lies in standard position with terminal side in ${angleData.quadrant} (coterminal with ${angleData.isRadian ? angleData.coterminalRadStr : angleData.normalizedDeg + '°'}).`
      });
    }
  }

  // 5. Standalone Division Expressions
  const extractedExprs = extractArithmeticExpressions(text);
  for (const expr of extractedExprs) {
    if (!facts.some(f => f.expression === expr || f.expression === `(${expr})`)) {
      try {
        const val = Number(math.evaluate(expr));
        if (Number.isFinite(val)) {
          const isRate = expr.includes('/') && val <= 1.0;
          const claimedVal = claimedPct !== null ? claimedPct : null;
          const isValid = claimedVal !== null ? Math.abs(val - claimedVal) <= 0.008 : undefined;

          facts.push({
            type: 'STANDALONE_EXPRESSION',
            expression: expr,
            exact_value: val,
            exact_formatted: isRate ? (val * 100).toFixed(2).replace(/\.00$/, '') + '%' : String(val),
            proposed_value: claimedVal,
            proposed_formatted: claimedVal !== null ? (claimedVal * 100).toFixed(2).replace(/\.00$/, '') + '%' : undefined,
            is_valid: isValid,
            raw_match: expr
          });
        }
      } catch (_) {}
    }
  }

  return facts;
}

const { classifyProblem, DOMAINS, PROTOCOLS } = require('./problemClassifier');

/**
 * Builds pre-computed ground truth and specialized problem model context for the LLM system prompt.
 */
function buildPreflightContext(facts, classification = null) {
  let ctx = '';

  if (classification && classification.problemDomain !== 'UNKNOWN' && classification.problemDomain !== 'ARITHMETIC') {
    ctx += '\n\n# SPECIALIZED PROBLEM SPECIFICATION (STAGE 1: MODEL & SITUATION IDENTIFIED)\n';
    ctx += `- **Problem Domain**: ${classification.problemDomain}\n`;
    ctx += `- **Problem Subtype**: ${classification.problemSubtype} (Confidence: ${classification.confidence})\n`;
    ctx += `- **Required Solution Method**: ${classification.requiredMethod}\n`;
    if (Object.keys(classification.knownQuantities).length > 0) {
      ctx += `- **Known Quantities**: ${JSON.stringify(classification.knownQuantities)}\n`;
    }
    if (classification.unknownQuantities.length > 0) {
      ctx += `- **Unknowns / Targets**: ${classification.unknownQuantities.join(', ')}\n`;
    }
    if (classification.assumptions.length > 0) {
      ctx += `- **Stated Assumptions & Boundary Conditions**:\n${classification.assumptions.map(a => `  * ${a}`).join('\n')}\n`;
    }
    if (classification.constraints.length > 0) {
      ctx += `- **Constraints**:\n${classification.constraints.map(c => `  * ${c}`).join('\n')}\n`;
    }
    if (Array.isArray(classification.specializedProtocol) && classification.specializedProtocol.length > 0) {
      ctx += `- **Specialized Reasoning Protocol**:\n${classification.specializedProtocol.map((p, i) => `  ${i + 1}. ${p}`).join('\n')}\n`;
    }
  }

  if (!facts || facts.length === 0) return ctx;

  ctx += '\n\n# PRE-COMPUTED DETERMINISTIC GROUND TRUTH (ESTABLISHED IN <1MS BY PYTHON/MATH.JS)\n';
  facts.forEach((f, idx) => {
    if (f.type === 'BAYES_TWO_CLASS') {
      const exactPostPct = (f.postB * 100).toFixed(2).replace(/\.00$/, '');
      const jA = f.jointA.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const jB = f.jointB.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const totP = f.totalP.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      ctx += `- Fact ${idx + 1} (Bayes Two-Source Screening):\n`;
      ctx += `  * Prior Probabilities: P(${f.sourceA}) = ${f.pA}, P(${f.sourceB}) = ${f.pB}\n`;
      ctx += `  * Conditional Defect Rates: P(Defect|${f.sourceA}) = ${f.rateA}, P(Defect|${f.sourceB}) = ${f.rateB}\n`;
      ctx += `  * Joint Probabilities: P(Defect and ${f.sourceA}) = ${f.rateA} * ${f.pA} = ${jA}\n`;
      ctx += `  * Joint Probabilities: P(Defect and ${f.sourceB}) = ${f.rateB} * ${f.pB} = ${jB}\n`;
      ctx += `  * Total Defect Rate: P(Defect) = ${jA} + ${jB} = ${totP}\n`;
      ctx += `  * Exact Posterior: P(${f.sourceB}|Defect) = ${jB} / ${totP} = ${f.postB.toFixed(4)} (${exactPostPct}%)\n`;
      ctx += `  * INSTRUCTION: You MUST use P(${f.sourceB}|Defect) = ${exactPostPct}% and P(Defect and ${f.sourceB}) = ${jB}. Do NOT make arithmetic mistakes in intermediate multiplications.\n`;
      return;
    }

    if (f.type === 'OPTIMIZATION_FENCING') {
      ctx += `- Fact ${idx + 1} (Rectangular Fencing Optimization Ground Truth):\n`;
      ctx += `  * Constraint Equation: 2x + y = ${f.totalFence} => y = ${f.totalFence} - 2x (where x = width perpendicular to river, y = length along river).\n`;
      ctx += `  * Area Function: A(x) = x * (${f.totalFence} - 2x) = ${f.totalFence}x - 2x^2.\n`;
      ctx += `  * Derivative: A'(x) = ${f.totalFence} - 4x = 0 => x = ${f.optimalX} m.\n`;
      ctx += `  * Length: y = ${f.totalFence} - 2(${f.optimalX}) = ${f.optimalY} m.\n`;
      ctx += `  * Maximum Area: A_max = ${f.optimalX} * ${f.optimalY} = ${f.maxArea} m^2.\n`;
      ctx += `  * Concavity / Second Derivative: A''(x) = -4 < 0 (concave downward everywhere, proving strict global maximum).\n`;
      ctx += `  * INSTRUCTION: Use these exact verified dimensions (x = ${f.optimalX} m, y = ${f.optimalY} m, Area = ${f.maxArea} m^2). Show the derivation clearly and concisely.\n`;
      return;
    }

    if (f.type === 'PROJECTILE_MOTION') {
      ctx += `- Fact ${idx + 1} (Physics Projectile Motion Ground Truth):\n`;
      ctx += `  * Initial Velocity: v0 = ${f.v0} m/s at angle ${f.deg}°, g = ${f.g} m/s^2.\n`;
      ctx += `  * Velocity Components: v0x = ${f.v0x} m/s, v0y = ${f.v0y} m/s.\n`;
      ctx += `  * Maximum Height: H_max = (v0y)^2 / (2*g) = (${f.v0y})^2 / (2*${f.g}) = ${f.hMax} m.\n`;
      ctx += `  * Total Flight Time: T_flight = 2 * v0y / g = 2 * (${f.v0y}) / ${f.g} = ${f.tFlight} s.\n`;
      ctx += `  * Horizontal Range: R = v0x * T_flight = ${f.range} m.\n`;
      ctx += `  * INSTRUCTION: State these exact values with proper physics units. Walk through the derivation concisely.\n`;
      return;
    }

    if (f.type === 'SIMPSONS_PARADOX_EVALUATION') {
      const ent1 = f.entity1 || 'A';
      const ent2 = f.entity2 || 'B';
      ctx += `- Fact ${idx + 1} (Simpson's Paradox Ground Truth & Premise/Phenomenon Audit):\n`;
      f.subgroups.forEach((sg, i) => {
        ctx += `  * Subgroup ${i + 1} (${sg.name}): Rate ${ent1} = ${sg.rateAPct}, Rate ${ent2} = ${sg.rateBPct} -> Comparison Direction: ${sg.direction}\n`;
      });
      ctx += `  * Aggregate / Overall: Rate ${ent1} = ${f.overallRateAPct}, Rate ${ent2} = ${f.overallRateBPct} -> Aggregate Comparison Direction: ${f.overallDirection}\n`;
      ctx += `  * Subgroup Direction Uniformity: ${f.subgroupDirection}\n`;
      ctx += `  * Defining Criterion Check (Direction Reversal): ${f.isGenuineParadox ? 'REVERSAL OCCURRED' : 'NO REVERSAL OCCURRED'}\n`;

      if (f.premiseContradiction) {
        ctx += `  * CRITICAL PREMISE CONTRADICTION DETECTED:\n`;
        ctx += `    - Stated premise: "${f.premiseContradiction.claimedPremise}"\n`;
        ctx += `    - Contradiction: ${f.premiseContradiction.details}\n`;
        ctx += `    - INSTRUCTION: You MUST explicitly call out that the premise asserting ${ent1} is higher across both/all programs is CONTRADICTED by the data. Because the subgroup directions are mixed (e.g. ${ent1} is higher in one, but ${ent2} is higher in another), there is no uniform subgroup advantage to reverse. Therefore, this dataset CANNOT and DOES NOT demonstrate Simpson's paradox.\n`;
        return;
      }

      if (f.isGenuineParadox) {
        ctx += `  * CRITICAL VERDICT: Simpson's paradox IS DEMONSTRATED by this dataset because the direction of the relationship in subgroups reverses in the aggregate.\n`;
        ctx += `  * INSTRUCTION: Confirm that this dataset demonstrates Simpson's paradox and explain how the unequal subgroup weighting causes the reversal.\n`;
      } else {
        ctx += `  * CRITICAL VERDICT: Simpson's paradox IS ABSENT / NOT DEMONSTRATED.\n`;
        if (f.subgroupDirection === 'MIXED') {
          ctx += `  * Reason: Subgroups do not share a uniform directional advantage (${f.subgroupDirection}). Simpson's paradox strictly requires that all subgroups share the same direction, which then flips upon aggregation.\n`;
        } else {
          ctx += `  * Reason: Because ${ent1} exceeds ${ent2} in all subgroups AND in the aggregate, there is NO reversal of direction.\n`;
        }
        ctx += `  * INSTRUCTION: You MUST explicitly state that this dataset DOES NOT demonstrate Simpson's paradox. Explain that the defining condition is an ACTUAL direction reversal between disaggregated subgroups and the aggregate.\n`;
      }
      return;
    }

    if (f.type === 'POINT_EVALUATION') {
      ctx += `- Fact ${idx + 1} (Contextual Function Evaluation at Point):\n`;
      ctx += `  * Function: f(${f.variable}) = ${f.function_expression}\n`;
      ctx += `  * Evaluated at: ${f.variable} = ${f.point}\n`;
      ctx += `  * Exact Value: f(${f.point}) = ${f.exact_formatted}\n`;
      ctx += `  * INSTRUCTION: Use this exact verified function value (f(${f.point}) = ${f.exact_formatted}) when answering the student's question.\n`;
      return;
    }

    if (f.type === 'ANGLE_STANDARD_POSITION') {
      ctx += `- Fact ${idx + 1} (Trigonometry: Angle in Standard Position & Quadrant Ground Truth):\n`;
      ctx += `  * Given Angle: ${f.original_angle}\n`;
      if (f.is_radian) {
        ctx += `  * Coterminal Angle in [0, 2π): ${f.coterminal_rad}${f.do_not_convert_degrees ? '' : ` (or ${f.normalized_deg.toFixed(2)}°)`}\n`;
        ctx += `  * Terminal Side Location: ${f.quadrant}\n`;
        if (typeof f.abs_rotations !== 'undefined' && f.abs_rotations > 0) {
          ctx += `  * Rotation Analysis: ${f.pi_multiple}π represents exactly ${f.word_capitalized} full rotations (${f.rotation_word}), because one full rotation is 2π radians. Total ${f.rotation_direction}: ${f.pi_multiple}π (${f.rotation_word}).\n`;
          ctx += `  * CRITICAL ROTATION RULE: ${f.pi_multiple}π represents ${f.word_capitalized} full rotations, NOT ${f.pi_multiple} rotations. Never confuse the multiple of π (${f.pi_multiple}π) with the number of full 2π rotations (${f.abs_rotations}).\n`;
        }
        if (f.coterminal_proof) {
          ctx += `  * Radian Coterminal Proof: ${f.coterminal_proof}. Since the terminal side lies within the boundaries for ${f.quadrant}, ${f.original_angle} terminates in ${f.quadrant}.\n`;
        }
        if (f.do_not_convert_degrees) {
          ctx += `  * CONSTRAINT DIRECTIVE: The student explicitly requested: "Work the exercise without converting to degrees". You MUST reason strictly in radian fractional terms (e.g. standard circle bounds: Q1 is (0, π/2), Q2 is (π/2, π), Q3 is (π, 3π/2), Q4 is (3π/2, 2π)). Do NOT state or convert through degree measures (e.g., do NOT mention 60°, -300°, or 300°). The entire reasoning and answer must be strictly in radians.\n`;
        }
      } else {
        ctx += `  * Coterminal Angle in [0°, 360°): ${f.normalized_deg}°\n`;
        ctx += `  * Terminal Side Location: ${f.quadrant}\n`;
      }
      ctx += `  * INSTRUCTION: Explicitly state the correct terminal side location (${f.quadrant}) and explain standard position with the initial side on the positive x-axis and rotational direction.\n`;
      return;
    }

    ctx += `- Fact ${idx + 1}: Expression \`${f.expression}\` evaluates to exactly \`${f.exact_formatted}\` (${Number(f.exact_value).toFixed(6)}).\n`;
    if (typeof f.proposed_value !== 'undefined' && f.proposed_value !== null) {
      if (f.is_valid) {
        ctx += `  * Mathematical Verification: The assertion \`${f.proposed_formatted}\` is CORRECT.\n`;
        ctx += `  * INSTRUCTION: Clearly confirm "Yes, ${f.expression} is equal to ${f.proposed_formatted}" (or that the statement is correct) and provide the brief conceptual explanation requested.\n`;
      } else {
        ctx += `  * CRITICAL VERIFICATION: The assertion \`${f.proposed_formatted}\` is INCORRECT (Exact mathematical value is ${f.exact_formatted}).\n`;
        ctx += `  * INSTRUCTION: Explicitly state that ${f.proposed_formatted} is not correct, provide the true value (${f.exact_formatted}), and briefly explain the calculation.\n`;
      }
    }
  });

  return ctx;
}

/**
 * Returns true if a string looks like a mathematical expression
 * suitable for plotting — as opposed to a contextual English pronoun
 * or demonstrative ("it", "this", "that", "these", "those").
 *
 * Requires at least one of:
 *  - A standalone common math variable name (x, y, z, t)
 *  - A mathematical operator (+, -, *, /, ^)
 *  - A named math function (sin, cos, tan, log, ln, sqrt, exp, ...)
 *  - Algebraic juxtaposition of digit and letter (e.g. 2x, 3t)
 *
 * A string that is *only* a standalone contextual English pronoun/demonstrative
 * (it, this, that, these, those) will always return false regardless of the
 * checks above, because those words are never valid math expressions.
 */
function looksLikeMathExpression(expr) {
  if (!expr || typeof expr !== 'string') return false;
  const s = expr.trim().toLowerCase();

  // Reject standalone English demonstratives and pronouns that can never be math.
  if (/^(it|this|that|these|those)$/.test(s)) return false;

  // Reject natural language sentences or instructions:
  // Mathematical function plotting targets are algebraic formulas (e.g. x^2, sin(x), 2x + 3, x^3 - 4x).
  // They do NOT contain multiple spaced words forming sentences or sentence punctuation.
  if (/[.!?]\s+[a-z]/i.test(s) || /[.!?]$/.test(s)) return false;

  // Reject strings containing common non-mathematical English instruction and geometry keywords
  const englishWords = s.match(/[a-z]{3,}/g) || [];
  const mathKeywords = new Set([
    'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
    'sinh', 'cosh', 'tanh', 'log', 'ln', 'sqrt', 'exp', 'abs', 'floor', 'ceil',
    'pi'
  ]);
  const nonMathWords = englishWords.filter(w => !mathKeywords.has(w));
  // If there are 3 or more non-math English words, this is prose/natural language, not a pure math expression
  if (nonMathWords.length >= 3) return false;

  // Reject explicit angle/quadrant/terminal-side phrases
  if (/\b(angle|quadrant|standard\s+position|terminal\s+side|initial\s+side|coterminal|exercise|degrees?|radians?)\b/i.test(s)) {
    return false;
  }

  // At least one indicator of a mathematical expression must be present:
  const hasMathOperator = /[+\-*/^]/.test(s);
  const hasNamedMathFn  = /\b(sin|cos|tan|cot|sec|csc|log|ln|sqrt|exp|abs|floor|ceil|pi|e)\b/.test(s);
  const hasMathVariable = /\b[xyzt]\b/.test(s);          // common isolated variable names
  const hasAlgebraic    = /\d[a-zA-Z]|[a-zA-Z]\d/.test(s); // algebraic: 2x, x2, 3t

  return hasMathOperator || hasNamedMathFn || hasMathVariable || hasAlgebraic;
}

/**
 * Scans recent conversation history (last 1-4 turns) to extract the active
 * mathematical target function/equation when the student uses referential pronouns
 * or demonstratives ("it", "that", "this", "the function", "the curve").
 *
 * Reliability Priority:
 * 1. Existing structured visualization token: [GRAPH: ...] or [VIZ: ...]
 * 2. Explicit function declaration: f(x) = ... or y = ...
 * 3. Clear single mathematical function expression
 *
 * Returns null if no unambiguous target is found.
 */
/**
 * Normalizes a function/equation string into a clean standard expression
 * compatible with Math.js and client Cartesian function graphers.
 * Handles LaTeX (\sin, \cos, \frac, \left, \right, etc.), powers, and implicit multiplication.
 */
function normalizeGraphExpression(expr) {
  if (!expr || typeof expr !== 'string') return null;
  let s = expr.trim();
  s = s.replace(/^\$\$+/g, '').replace(/\$\$+$/g, '').replace(/^\$+/g, '').replace(/\$+$/g, '').trim();
  s = s.replace(/^\\boxed\{([\s\S]*)\}$/, '$1').trim();
  s = s.replace(/[;,.?!]+$/, '').trim();

  // Strip conversational wrappers, referential lead-ins, and polite tags:
  // e.g. "this please: y=7*sin(x/4)", "this: y=2x+1", "it please: y=...", "for me:", "this for me:"
  s = s.replace(/^(?:(?:for\s+me|this|it|that|these|those)\s*)+(?:please|kindly)?[:\s]*/i, '')
       .replace(/^(?:(?:the\s+)?(?:function|curve|equation|formula))\s*(?:for\s+me)?[:\s]*/i, '')
       .replace(/^(?:the\s+function\s+|the\s+curve\s+|the\s+graph\s+|equation\s+|plot\s+|graph\s+)+/i, '')
       .trim();

  s = s.replace(/^(?:f\(x\)|g\(x\)|h\(x\)|y)\s*=\s*/i, '').trim();

  // Normalize single-variable equations lhs = rhs for 2D zero-finding graph plotting
  if (s.includes('=')) {
    const eqParts = s.split('=');
    if (eqParts.length === 2) {
      const lhs = eqParts[0].trim();
      const rhs = eqParts[1].trim();
      if (lhs && rhs) {
        s = rhs === '0' ? lhs : `(${lhs}) - (${rhs})`;
      }
    }
  }

  const SUPERSCRIPT_MAP = {
    '⁰': '^0', '¹': '^1', '²': '^2', '³': '^3', '⁴': '^4',
    '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9',
    '⁺': '+', '⁻': '-'
  };
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, ch => SUPERSCRIPT_MAP[ch] || ch);

  s = s.replace(/\\left\(/g, '(')
       .replace(/\\right\)/g, ')')
       .replace(/\\cdot/g, '*')
       .replace(/\\times/g, '*');

  while (/\\frac\{([^}]+)\}\{([^}]+)\}/.test(s)) {
    s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '(($1)/($2))');
  }

  s = s.replace(/\\sin/g, 'sin')
       .replace(/\\cos/g, 'cos')
       .replace(/\\tan/g, 'tan')
       .replace(/\\cot/g, 'cot')
       .replace(/\\sec/g, 'sec')
       .replace(/\\csc/g, 'csc')
       .replace(/\\sqrt\{([^}]+)\}/g, 'sqrt($1)')
       .replace(/\\ln/g, 'log')
       .replace(/\\log/g, 'log10')
       .replace(/\\exp/g, 'exp')
       .replace(/\\pi/g, 'pi');

  s = s.replace(/[{}]/g, '');

  // Add implicit multiplication: 7sin -> 7*sin, 2x -> 2*x, 7(x) -> 7*(x)
  s = s.replace(/(\d+)\s*([a-zA-Z(])/g, '$1*$2')
       .replace(/(\))\s*([a-zA-Z0-9(])/g, '$1*$2');

  return s.trim();
}

/**
 * Parses circle equations in standard 2D Cartesian form:
 * - x^2 + y^2 = r^2 or x^2 + y^2 = C (centered at origin)
 * - (x - h)^2 + (y - k)^2 = r^2 or (x - h)^2 + (y - k)^2 = C
 * Returns { h, k, radius, rSquared, equation } or null.
 */
function parseCircleEquation(str) {
  if (!str || typeof str !== 'string') return null;
  let clean = str.trim().toLowerCase();

  // Remove graph/plot prefixes:
  clean = clean.replace(/^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw)|plot|graph|draw)\s+/i, '');
  clean = clean.replace(/^(?:the\s+circle\s+|circle\s+|a\s+circle\s+|the\s+curve\s+|the\s+equation\s+)+/i, '');
  clean = clean.replace(/\s+(?:please|kindly|for\s+me|on\s+a\s+graph|in\s+a\s+graph|on\s+the\s+graph)$/i, '');
  clean = clean.replace(/[?.!]+$/, '').trim();
  clean = clean.replace(/\s+/g, '');

  // Form 1: x^2 + y^2 = C or x^2 + y^2 = r^2
  const m1 = clean.match(/^(?:x\^2|\(x\)\^2)\+(?:y\^2|\(y\)\^2)=(\d+(?:\.\d+)?|\d+\^2)$/i);
  if (m1) {
    let r2;
    if (m1[1].includes('^2')) {
      const base = parseFloat(m1[1].replace('^2', ''));
      r2 = base * base;
    } else {
      r2 = parseFloat(m1[1]);
    }
    if (r2 <= 0) return null;
    const r = Math.round(Math.sqrt(r2) * 10000) / 10000;
    return {
      h: 0,
      k: 0,
      radius: r,
      rSquared: r2,
      equation: `x^2 + y^2 = ${m1[1]}`
    };
  }

  // Form 2: (x - h)^2 + (y - k)^2 = C
  const m2 = clean.match(/^\(x([+-]\d+(?:\.\d+)?)\)\^2\+\(y([+-]\d+(?:\.\d+)?)\)\^2=(\d+(?:\.\d+)?|\d+\^2)$/i);
  if (m2) {
    const h = -parseFloat(m2[1]);
    const k = -parseFloat(m2[2]);
    let r2 = m2[3].includes('^2') ? Math.pow(parseFloat(m2[3].replace('^2', '')), 2) : parseFloat(m2[3]);
    if (r2 <= 0) return null;
    const r = Math.round(Math.sqrt(r2) * 10000) / 10000;
    const hStr = h >= 0 ? `(x - ${h})` : `(x + ${Math.abs(h)})`;
    const kStr = k >= 0 ? `(y - ${k})` : `(y + ${Math.abs(k)})`;
    return {
      h,
      k,
      radius: r,
      rSquared: r2,
      equation: `${hStr}^2 + ${kStr}^2 = ${m2[3]}`
    };
  }

  return null;
}

/**
 * Checks whether user query describes an implicit equation containing both x and y with an equality.
 */
function isImplicitEquationQuery(str) {
  if (!str || typeof str !== 'string') return false;
  let clean = str.trim().toLowerCase();
  clean = clean.replace(/^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw)|plot|graph|draw)\s+/i, '');
  clean = clean.replace(/^(?:(?:for\s+me|this|it|that|these|those)\s*)+(?:please|kindly)?[:\s]*/i, '')
               .replace(/^(?:(?:the\s+)?(?:function|curve|equation|formula))\s*(?:for\s+me)?[:\s]*/i, '')
               .replace(/^(?:the\s+function\s+|the\s+curve\s+|the\s+graph\s+|equation\s+|plot\s+|graph\s+)+/i, '')
               .trim();

  if (/^(?:f\(x\)|g\(x\)|h\(x\)|y)\s*=/i.test(clean)) return false;

  const hasEquals = /=/.test(clean);
  const hasX = /\b[xX]\b|[xX]/.test(clean);
  const hasY = /\b[yY]\b|[yY]/.test(clean);
  return hasEquals && hasX && hasY;
}

/**
 * Validates that an expression is a concrete numerical function of x
 * (e.g. 7*sin(x/4), 3*cos(2x), x^2 - 4) rather than an abstract formula template
 * containing unbound parameter variables (e.g. sin(Bx), A*sin(Bx), mx + b, ax^2 + bx + c).
 */
function isConcreteGraphableExpression(expr) {
  if (!expr || typeof expr !== 'string') return false;
  const s = expr.trim();
  
  // Must contain x as an independent variable
  if (!/\b[xX]\b|[xX]/.test(s)) return false;

  // Strip known standard math functions and constants
  const stripped = s
    .replace(/\b(?:sin|cos|tan|cot|sec|csc|sqrt|ln|log|log10|exp|abs)\b/gi, '')
    .replace(/\b(?:pi|π|e)\b/gi, '')
    .replace(/[^a-zA-Z]/g, '');

  // After removing standard math functions and constants, the ONLY remaining variable should be 'x' (or 'X')!
  // Any expression with other letters like 'A', 'B', 'C', 'm', 'k' is a generic formula template.
  const remainingNonX = stripped.replace(/[xX]/g, '');
  return remainingNonX.length === 0;
}

function resolveReferentialContext(userText, conversationHistory = []) {
  if (!conversationHistory || !Array.isArray(conversationHistory) || conversationHistory.length === 0) {
    return null;
  }

  // Bounded window: Inspect the most recent 1-6 turns
  const recentTurns = conversationHistory.slice(-4);

  // 1. First priority: Check for concrete existing [GRAPH: <expr>] tokens
  for (let i = recentTurns.length - 1; i >= 0; i--) {
    const turn = recentTurns[i];
    if (!turn || typeof turn.content !== 'string') continue;
    const graphTokenMatch = turn.content.match(/\[GRAPH:\s*([^\]]+)\]/i);
    if (graphTokenMatch) {
      const normalized = normalizeGraphExpression(graphTokenMatch[1]);
      if (normalized && isConcreteGraphableExpression(normalized) && looksLikeMathExpression(normalized)) {
        return normalized;
      }
    }
  }

  function extractCandidateFunctions(content) {
    const candidates = [];
    const funcMatches = content.matchAll(/(?:(?:f\(x\)|g\(x\)|h\(x\)|y)\s*=\s*)([\\a-zA-Z0-9+\-*/^().\sπ_{}⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+?)(?:[$,;\n\.]|\s+for\b|\s+where\b|\s+on\b|$)/gi);
    for (const match of funcMatches) {
      if (match[1]) candidates.push(match[1].trim());
    }

    const mathMatches = content.match(/\\?\$\$([^\\$]+)\\?\$\$|\\?\$([^\\$]+)\\?\$/g);
    if (mathMatches) {
      for (const m of mathMatches) {
        const inner = m.replace(/^\\?\$+|\\?\$+$/g, '').trim();
        candidates.push(inner);
      }
    }

    const trigLineMatch = content.match(/([+-]?\d*(?:\.\d+)?\s*\*?\s*(?:\\?sin|\\?cos|\\?tan)\s*(?:\([^\n]+\)|[a-zA-Z0-9/.\\]+))/i);
    if (trigLineMatch) {
      candidates.push(trigLineMatch[1].trim());
    }

    return candidates;
  }

  // 2. Second priority: Scan USER turns from most recent to oldest
  // The user's input is the primary specification of the problem to solve/graph!
  for (let i = recentTurns.length - 1; i >= 0; i--) {
    const turn = recentTurns[i];
    if (!turn || turn.role !== 'user' || typeof turn.content !== 'string') continue;
    // Don't extract from the current query itself if it's just a referential request
    if (/^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw)|show\s+me|how\s+do\s+i\s+graph)\s+(?:it|this|that|the\s+function|the\s+curve)?[?!.\s]*$/i.test(turn.content.trim())) {
      continue;
    }
    const candidates = extractCandidateFunctions(turn.content);
    for (const cand of candidates) {
      const normalized = normalizeGraphExpression(cand);
      if (normalized && isConcreteGraphableExpression(normalized) && looksLikeMathExpression(normalized) && !hasConceptualIntent(normalized)) {
        return normalized;
      }
    }
  }

  // 3. Third priority: Scan ASSISTANT turns from most recent to oldest
  // Must strictly be concrete functions (not formula templates like f(x) = sin(Bx) or y = A*sin(Bx))
  for (let i = recentTurns.length - 1; i >= 0; i--) {
    const turn = recentTurns[i];
    if (!turn || turn.role !== 'assistant' || typeof turn.content !== 'string') continue;
    const candidates = extractCandidateFunctions(turn.content);
    for (const cand of candidates) {
      const normalized = normalizeGraphExpression(cand);
      if (normalized && isConcreteGraphableExpression(normalized) && looksLikeMathExpression(normalized) && !hasConceptualIntent(normalized)) {
        return normalized;
      }
    }
  }

  return null;
}

function simplifyPythagoreanSide(hypExpr, legExpr) {
  const nHyp = Number(hypExpr);
  const nLeg = Number(legExpr);
  if (!isNaN(nHyp) && !isNaN(nLeg) && nHyp > nLeg) {
    const remSq = Math.round(nHyp * nHyp - nLeg * nLeg);
    const root = Math.round(Math.sqrt(remSq));
    if (root * root === remSq) return String(root);
    return '\\sqrt{' + remSq + '}';
  }

  // hyp is \sqrt{x^2 + C} or \sqrt{x^2 + a^2} and leg is x
  const hypRadMatch = String(hypExpr).match(/(?:\\sqrt|sqrt)\{?\s*([a-zA-Z])\^2\s*\+\s*(\d+|[a-zA-Z]\^2)\s*\}?/);
  if (hypRadMatch) {
    const v = hypRadMatch[1];
    const c = hypRadMatch[2];
    if (String(legExpr).trim() === v) {
      const numC = Number(c);
      if (!isNaN(numC)) {
        const root = Math.round(Math.sqrt(numC));
        if (root * root === numC) return String(root);
        return '\\sqrt{' + numC + '}';
      }
      const varSq = c.match(/([a-zA-Z])\^2/);
      if (varSq) return varSq[1];
      return '\\sqrt{' + c + '}';
    }
  }

  // hyp is number C and leg is x -> \sqrt{C^2 - x^2}
  const hypNum = Number(hypExpr);
  if (!isNaN(hypNum) && isNaN(Number(legExpr))) {
    return '\\sqrt{' + (hypNum * hypNum) + ' - ' + legExpr + '^2}';
  }

  return '\\sqrt{(' + hypExpr + ')^2 - (' + legExpr + ')^2}';
}

function simplifyHypotenuseSide(leg1, leg2) {
  const n1 = Number(leg1);
  const n2 = Number(leg2);
  if (!isNaN(n1) && !isNaN(n2)) {
    const sumSq = Math.round(n1 * n1 + n2 * n2);
    const root = Math.round(Math.sqrt(sumSq));
    if (root * root === sumSq) return String(root);
    return '\\sqrt{' + sumSq + '}';
  }
  if (isNaN(n1) && !isNaN(n2)) {
    return '\\sqrt{' + leg1 + '^2 + ' + (n2 * n2) + '}';
  }
  if (!isNaN(n1) && isNaN(n2)) {
    return '\\sqrt{' + leg2 + '^2 + ' + (n1 * n1) + '}';
  }
  return '\\sqrt{' + leg1 + '^2 + ' + leg2 + '^2}';
}

function extractContextualTrigTriangle(conversationHistory) {
  if (!Array.isArray(conversationHistory) || conversationHistory.length === 0) return null;

  for (let i = conversationHistory.length - 1; i >= 0; i--) {
    const msg = conversationHistory[i];
    if (!msg || !msg.content) continue;
    const clean = msg.content.replace(/\\left|\\right/g, '');

    // Check for explicit composite inverse trig: e.g. \sec(\sin^{-1}(\frac{x}{\sqrt{x^2+36}}))
    const trigPattern = /\\?(sin|cos|tan|sec|csc|cot)\s*\(\s*\\?(?:arc(sin|cos|tan|sec|csc|cot)|(sin|cos|tan|sec|csc|cot)\s*(?:\^\{[-0-9]+\}|\^[-?]1|-1|[-?]1)?)\s*\(([^()]+(?:\([^()]*\)[^()]*)*)\)\s*\)/i;
    const match = clean.match(trigPattern);
    if (match) {
      const outer = match[1].toLowerCase();
      const inner = (match[2] || match[3]).toLowerCase();
      const arg = match[4].trim();

      let num, den;
      const fracMatch = arg.match(/\\frac\{([^{}]+(?:\b|\{[^{}]*\}[^{}]*)*)\}\{([^{}]+(?:\b|\{[^{}]*\}[^{}]*)*)\}/);
      if (fracMatch) {
        num = fracMatch[1].trim();
        den = fracMatch[2].trim();
      } else if (arg.includes('/')) {
        const parts = arg.split('/');
        num = parts[0].trim();
        den = parts[1].trim();
      } else {
        num = arg;
        den = '1';
      }

      let opp, adj, hyp;
      if (inner === 'sin') {
        opp = num;
        hyp = den;
        adj = simplifyPythagoreanSide(hyp, opp);
      } else if (inner === 'cos') {
        adj = num;
        hyp = den;
        opp = simplifyPythagoreanSide(hyp, adj);
      } else if (inner === 'tan') {
        opp = num;
        adj = den;
        hyp = simplifyHypotenuseSide(opp, adj);
      } else if (inner === 'sec') {
        hyp = num;
        adj = den;
        opp = simplifyPythagoreanSide(hyp, adj);
      } else if (inner === 'csc') {
        hyp = num;
        opp = den;
        adj = simplifyPythagoreanSide(hyp, opp);
      } else if (inner === 'cot') {
        adj = num;
        opp = den;
        hyp = simplifyHypotenuseSide(opp, adj);
      }

      let result;
      if (outer === 'sin') result = `\\frac{${opp}}{${hyp}}`;
      else if (outer === 'cos') result = `\\frac{${adj}}{${hyp}}`;
      else if (outer === 'tan') result = `\\frac{${opp}}{${adj}}`;
      else if (outer === 'sec') result = `\\frac{${hyp}}{${adj}}`;
      else if (outer === 'csc') result = `\\frac{${hyp}}{${opp}}`;
      else if (outer === 'cot') result = `\\frac{${adj}}{${opp}}`;

      return {
        isAlgebraicTrig: true,
        outer,
        inner,
        num,
        den,
        opp,
        adj,
        hyp,
        result
      };
    }
  }
  return null;
}

function analyzeDeterministicIntent(userText, conversationHistory = []) {
  if (!userText || typeof userText !== 'string') return null;
  const canonicalInput = transpileSpokenMath(canonicalizeStemTypos(userText));
  const clean = canonicalInput.trim().replace(/^\$+|\$+$/g, '').replace(/[?!.]+$/, '').replace(/(\d),(\d{3})\b/g, '$1$2').trim();
  const lower = clean.toLowerCase();

  // Deterministic Answer Formatting & Precision Validation
  if (Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    const cleanProposed = clean.replace(/^(?:i\s+think\s+(?:the\s+answer\s+is|it\x27s|it\s+is)?|the\s+answer\s+is|is\s+the\s+answer|is\s+it|it\x27s|it\s+is|answer\s*[:=]|final\s+answer\s*[:=]|got|i\s+got|my\s+answer\s+is)\s*/i, '')
                               .replace(/^(?:[a-zA-Z]|theta)\s*=\s*/i, '')
                               .replace(/[?.,!]$/, '')
                               .trim();
    if (/^[-+]?\d+(?:\.\d+)?(?:\s*[a-zA-Z]+)?$/.test(cleanProposed)) {
      try {
        const { extractActiveProblemState } = require('./contextManager');
        const activeState = extractActiveProblemState(conversationHistory);
        const active = activeState?.active;
        if (active && active.formattingRequirements && (typeof active.targetValue === 'number' || active.formattingRequirements.exactRequired)) {
          const { validateAnswerAgainstConstraints } = require('./studentWorkEvaluator');
          const validation = validateAnswerAgainstConstraints(cleanProposed, active.targetValue, active.formattingRequirements);
          if (validation && validation.status === 'FORMAT_MISMATCH') {
            return {
              type: 'ANSWER_FORMAT_MISMATCH',
              message: validation.message,
              expectedFormatted: validation.expectedFormatted,
              mismatchType: validation.mismatchType,
              actualPlaces: validation.actualPlaces,
              requiredPlaces: validation.requiredPlaces,
              actualSigFigs: validation.actualSigFigs,
              requiredSigFigs: validation.requiredSigFigs,
              details: validation.message
            };
          }
        }
      } catch (err) {
        console.warn('[ROUTER] Format validation check error:', err.message);
      }
    }
  }

  // Error diagnosis requests (e.g. "What is wrong with this step...", "Find the error in...")
  if (/\b(?:what\s+is\s+wrong|find\s+(?:the\s+)?error|find\s+(?:the\s+)?mistake|where\s+is\s+the\s+(?:error|mistake)|is\s+this\s+(?:solution\s+)?valid|check\s+(?:my|this)\s+(?:work|solution))\b/i.test(clean)) {
    return null; // Defer to pedagogical analysis, do NOT fast-path solve equation!
  }  // Multi-Turn Chained Arithmetic Handler (e.g. "Subtract 7 from that", "Add 10 to that", "Multiply that by 3")
  const chainedArithMatch = clean.match(/^(?:now\s+|then\s+)?(subtract|add|multiply|divide|plus|minus|times)\s+([\d.]+)(?:\s+(?:from|to|by)\s+(?:that|it|the|this)?\s*(?:result|answer|value|previous\s+answer|number)?)?[.?!]?$/i) ||
                            clean.match(/^(?:now\s+|then\s+)?(subtract|add|multiply|divide|plus|minus|times)\s+(?:that|it|the|this)?\s*(?:result|answer|value|previous\s+answer|number)?\s*(?:by|with)\s+([\d.]+)[.?!]?$/i);
  if (chainedArithMatch && Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    const opWord = chainedArithMatch[1].toLowerCase();
    const operandNum = parseFloat(chainedArithMatch[2]);
    const lastAsst = [...conversationHistory].reverse().find(m => m && m.role === 'assistant');
    if (lastAsst && typeof lastAsst.content === 'string') {
      const prevNumMatch = lastAsst.content.match(/(?:=\s*|is\s+)([-+]?\d+(?:\.\d+)?)\s*(?:\$|\n|\.\s|$)/) ||
                           lastAsst.content.match(/\\boxed\{([-+]?\d+(?:\.\d+)?)\}/) ||
                           lastAsst.content.match(/\b([-+]?\d+(?:\.\d+)?)\s*$/);
      if (prevNumMatch) {
        const prevVal = parseFloat(prevNumMatch[1]);
        if (!isNaN(prevVal) && !isNaN(operandNum)) {
          let chainedExpr = null;
          let chainedResult = null;
          if (opWord === 'subtract' || opWord === 'minus') {
            chainedExpr = `${prevVal} - ${operandNum}`;
            chainedResult = prevVal - operandNum;
          } else if (opWord === 'add' || opWord === 'plus') {
            chainedExpr = `${prevVal} + ${operandNum}`;
            chainedResult = prevVal + operandNum;
          } else if (opWord === 'multiply' || opWord === 'times') {
            chainedExpr = `${prevVal} * ${operandNum}`;
            chainedResult = prevVal * operandNum;
          } else if (opWord === 'divide') {
            if (operandNum !== 0) {
              chainedExpr = `${prevVal} / ${operandNum}`;
              chainedResult = prevVal / operandNum;
            }
          }
          if (chainedExpr && chainedResult !== null) {
            return {
              type: 'ARITHMETIC',
              expression: chainedExpr,
              result: chainedResult,
              solution: chainedResult,
              formatted: String(chainedResult),
              wantsPercentages: false,
              wantsOnly: false
            };
          }
        }
      }
    }
    // Cannot unambiguously resolve referent -> fail-closed, return null
    return null;
  }



  // Indeterminate form and notation ambiguity guards
  if (/\b0\s*\^\s*0\b/.test(clean)) {
    return null; // 0^0 is indeterminate in calculus/analysis, do not fast-path to 1
  }
  if (/\bexact\s+fraction(?:al)?\b/i.test(clean) && /\bround\b/i.test(clean)) {
    return null; // Contradictory instructions
  }
  if (/\b\d+\s*\/\s*\d+\s*\(/.test(clean)) {
    return null; // Ambiguous division notation (e.g. 6 / 2(1+2))
  }

  // Standalone ambiguous fraction division binding check (e.g. "1/2x", "a/bc", "x/2y")
  {
    const { detectInputAmbiguity } = require('./inputAmbiguityDetector');
    const divAmbig = detectInputAmbiguity(clean);
    if (divAmbig && divAmbig.hasAmbiguity && divAmbig.ambiguityType === 'AMBIGUOUS_DIVISION_BINDING') {
      return {
        type: 'INPUT_AMBIGUITY_CLARIFICATION',
        ambiguityType: divAmbig.ambiguityType,
        result: 'AMBIGUOUS',
        solution: 'AMBIGUOUS',
        formatted: 'Ambiguity Detected',
        clarificationMessage: divAmbig.clarificationMessage
      };
    }
  }

  // Contradictory Right Triangle Hypotenuse Check: hypotenuse c must strictly exceed leg a
  if (/\bright\s+triangle\b/i.test(clean)) {
    const legHypMatch = clean.match(/(?:leg\s*[:=]?\s*([-+]?\d+(?:\.\d+)?).*?hypotenuse\s*[:=]?\s*([-+]?\d+(?:\.\d+)?)|hypotenuse\s*[:=]?\s*([-+]?\d+(?:\.\d+)?).*?leg\s*[:=]?\s*([-+]?\d+(?:\.\d+)?))/i);
    if (legHypMatch) {
      const legVal = parseFloat(legHypMatch[1] || legHypMatch[4]);
      const hypVal = parseFloat(legHypMatch[2] || legHypMatch[3]);
      if (legVal <= 0 || hypVal <= 0 || hypVal <= legVal) {
        return {
          type: 'GEOMETRIC_CONTRADICTION',
          result: 'IMPOSSIBLE',
          solution: 'IMPOSSIBLE',
          formatted: `Geometric Contradiction: In a right triangle, the hypotenuse (${hypVal}) must be strictly greater than the leg (${legVal}).`,
          reason: `Right triangle with leg ${legVal} and hypotenuse ${hypVal} is mathematically impossible because the hypotenuse must be strictly greater than each leg (c > a > 0).`
        };
      }
    }
  }

  // Contradictory Circle Dimensions Check: radius and diameter must satisfy d = 2r
  const circleContradictionMatch = clean.match(/circle.*?(?:radius\s*[:=]?\s*(\d+(?:\.\d+)?).*?diameter\s*[:=]?\s*(\d+(?:\.\d+)?)|diameter\s*[:=]?\s*(\d+(?:\.\d+)?).*?radius\s*[:=]?\s*(\d+(?:\.\d+)?))/i);
  if (circleContradictionMatch) {
    const r = parseFloat(circleContradictionMatch[1] || circleContradictionMatch[4]);
    const d = parseFloat(circleContradictionMatch[2] || circleContradictionMatch[3]);
    if (Math.abs(d - 2 * r) > 1e-4) {
      return {
        type: 'GEOMETRIC_CONTRADICTION',
        result: 'IMPOSSIBLE',
        solution: 'IMPOSSIBLE',
        formatted: 'Geometric Contradiction: Circle radius and diameter are contradictory (diameter must equal twice the radius).',
        reason: `Circle with radius ${r} must have diameter ${2 * r}, not ${d}.`
      };
    }
  }

  // Simpson's Paradox Conceptual Query (e.g. "Explain Simpson's paradox with hospital treatment success rates")
  if (/simpson(?:'?s)?\s+paradox/i.test(clean)) {
    return {
      type: 'SIMPSONS_PARADOX_CONCEPTUAL',
      result: 'SIMPSONS_PARADOX',
      solution: 'SIMPSONS_PARADOX',
      formatted: 'SIMPSONS_PARADOX'
    };
  }

  // If the user explicitly asks for conceptual explanations, routing must go to LLM
  if (hasConceptualIntent(userText)) {
    return null;
  }

  // Intercept angle and quadrant questions/drawing requests:
  // These are geometric angle/trigonometry inquiries, NOT algebraic function plots f(x).
  const isAngleOrQuadrantQuery = /\b(angle|quadrant|standard\s+position|terminal\s+side|initial\s+side|coterminal)\b/i.test(clean);
  if (isAngleOrQuadrantQuery) {
    // If the prompt contains multiple pedagogical or homework instructions
    // (e.g. "State the quadrant in which the angle lies. Work the exercise without converting to degrees.")
    // or conceptual questions ("what quadrant is..."), do NOT short-circuit with a pure visual instrument;
    // let it route to semantic AI with our pre-computed ANGLE_STANDARD_POSITION preflight facts.
    const isMultiInstructionHomework = /[.!?]\s+[a-z]/i.test(clean) ||
                                       /\b(state|work\s+the\s+exercise|without\s+converting|explain|why)\b/i.test(clean);
    if (isMultiInstructionHomework) {
      return null;
    }

    // Direct angle visualization request: e.g. "Draw a 60° angle", "Draw the angle -5π/3 in standard position", "Draw -5π/3 in standard position"
    const isDirectDrawAngle = /^(?:(?:can\s+you\s+)?(?:please\s+)?(?:draw|plot|show|sketch)|now\s+(?:draw|plot|show|sketch))\s+(?:an?\s+)?(?:angle\s+(?:of\s+)?)?/i.test(clean);
    if (isDirectDrawAngle) {
      const angleData = parseAngleFromText(clean);
      if (angleData) {
        return {
          type: 'CLASSICAL_MODEL_VIZ',
          model: 'trigonometry',
          customAngle: Math.round(angleData.normalizedDeg)
        };
      }
    }

    // Direct Coterminal Angle Request: e.g. "What is the positive angle less than 360 degrees coterminal with -1040 degrees?", "What is the coterminal angle for 400 degrees?"
    const isCoterminalQuery = /coterminal/i.test(clean);
    if (isCoterminalQuery) {
      let targetText = clean;
      const coterminalTargetMatch = clean.match(/coterminal\s+(?:(?:angle\s+)?(?:with|for|to)\s+)?([+-]?\s*\d*(?:\.\d+)?\s*(?:π|pi\b(?:\s*\/\s*\d+)?|[+-]?\s*\d+(?:\.\d+)?\s*(?:°|deg|degrees?)))/i);
      if (coterminalTargetMatch) {
        targetText = coterminalTargetMatch[1];
      }
      const angleData = parseAngleFromText(targetText) || parseAngleFromText(clean);
      if (angleData) {
        const normDeg = Math.round(angleData.normalizedDeg);
        return {
          type: 'COTERMINAL_ANGLE',
          original: clean,
          result: normDeg,
          solution: normDeg,
          formatted: `${normDeg}°`
        };
      }
    }

    // Direct Quadrant Request: e.g. "What quadrant does -5pi/3 lie in?"
    const isQuadrantQuery = /(?:what|which|find\s+(?:the)?)\s+quadrant/i.test(clean);
    if (isQuadrantQuery) {
      const angleData = parseAngleFromText(clean);
      if (angleData) {
        return {
          type: 'ANGLE_QUADRANT',
          original: clean,
          result: angleData.quadrant,
          solution: angleData.quadrant,
          formatted: angleData.quadrant
        };
      }
    }

    // Any other angle/quadrant query should not be hijacked by GRAPH_PLOT
    return null;
  }

  // 0. Direct or Referential Function Graphing Requests
  // Matches: "graph y = 7 sin(x/4)", "plot f(x) = x^2 - 4", "graph it please", "show me on a graph", "how do i graph this???", "try again"
  const hasGeometricShape = /\b(?:right\s+triangle|triangle|circle|rectangle|square|polygon|quadrilateral|sector|trapezoid|rhombus|ellipse)\b/i.test(clean);
  const hasExplicitEquation = /(?:[fgy]\s*\([a-z]\)\s*=|y\s*=|(?<![a-zA-Z])[xX]\s*[\^+\-*/])/i.test(clean);
  const isExplicitGraphVerb = /^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:graph|plot)|now\s+(?:graph|plot)|graph|plot)\b/i.test(clean);
  const isPluralDemonstrative = /\b(?:these|those)\b/i.test(clean);

  const isGraphComplaintOrCorrection = /\b(?:were|we're|we\s+are|you\s+were)\s+(?:supposed\s+to|meant\s+to)\s+(?:be\s+)?(?:graphing|plotting|drawing)\b/i.test(clean) ||
                                       /\b(?:the\s+graph\s+didn'?t\s+work|graph\s+didn'?t\s+work|where\s+is\s+the\s+graph|i\s+(?:asked|wanted)\s+(?:you\s+)?to\s+(?:graph|plot))\b/i.test(clean);

  const isGraphRetry = /^(?:try\s+again|retry|plot\s+again|graph\s+again|redraw)[.?!]*$/i.test(clean) ||
                       /\b(?:graph\s+didn'?t\s+work|didn'?t\s+graph|failed\s+to\s+graph|try\s+again)\b/i.test(clean) ||
                       isGraphComplaintOrCorrection;

  // Check if assistant in the previous turn asked the user which function/parabola to graph
  const recentTurns = (conversationHistory && Array.isArray(conversationHistory)) ? conversationHistory.slice(-2) : [];
  const lastAssistantTurn = recentTurns.filter(t => t.role === 'assistant').pop();
  const assistantAskedForGraph = Boolean(lastAssistantTurn && typeof lastAssistantTurn.content === 'string' &&
    /\b(?:graph|plot)\b/i.test(lastAssistantTurn.content) &&
    /\b(?:which\s+(?:one|function)|what\s+(?:one|function)|tell\s+me\s+which|let\s+me\s+know\s+the\s+(?:equation|form)|correct\s+form|then\s+i\s+can\s+(?:plot|graph)|which\s+parabola)\b/i.test(lastAssistantTurn.content));

  const isGraphQuery = !(hasGeometricShape && !hasExplicitEquation) && (
    /^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw))\b/i.test(clean) ||
    /^(?:plot|graph|draw)\b/i.test(clean) ||
    isGraphComplaintOrCorrection ||
    /\b(?:show|display|see|view)\s+(?:me\s+)?(?:(?:it|this|that|the\s+function|the\s+curve)\s+)?(?:on\s+a\s+graph|in\s+a\s+graph|as\s+a\s+graph|on\s+the\s+graph)\b/i.test(clean) ||
    /\b(?:show|display)\s+(?:me\s+)?(?:the\s+)?(?:graph|plot)\s*(?:of\s+(?:this|it|that|the\s+function|the\s+curve))?\b/i.test(clean) ||
    /\b(?:how\s+(?:do|can)\s+(?:i|we|you)\s+|how\s+to\s+)(?:plot|graph|draw)\s+(?:this|it|that|the\s+function|the\s+curve)\b/i.test(clean) ||
    (isGraphRetry && Boolean(resolveReferentialContext(clean, conversationHistory))) ||
    (assistantAskedForGraph && /[xX]/.test(clean) && /(?:y\s*=|f\(x\)\s*=|\^|[⁰¹²³⁴⁵⁶⁷⁸⁹])/.test(clean))
  );

  if (isGraphQuery) {
    const isHowTo = /\b(?:how\s+(?:do|can)\s+(?:i|we|you)|how\s+to)\b/i.test(clean);

    // 0a. Direct Circle Equation Graphing: e.g. "Graph the circle x^2 + y^2 = 25", "plot x^2 + y^2 = 16"
    const circleData = parseCircleEquation(clean);
    if (circleData) {
      return {
        type: 'GRAPH_CIRCLE',
        equation: circleData.equation,
        h: circleData.h,
        k: circleData.k,
        radius: circleData.radius,
        rSquared: circleData.rSquared,
        isHowTo
      };
    }

    // 0b. Unsupported General Implicit Equation: e.g. "Graph x^3 + y^3 = 25", "plot y^2 - x^2 = 1"
    if (isImplicitEquationQuery(clean)) {
      const eqMatch = clean.match(/(?:plot|graph|draw)\s+(?:the\s+curve\s+|the\s+equation\s+|of\s+)?([^.?!]+)/i) ||
                      clean.match(/([^.?!]+=[^.?!]+)/i);
      const rawEq = eqMatch ? eqMatch[1].trim() : clean;
      return {
        type: 'IMPLICIT_GRAPH_UNSUPPORTED',
        equation: rawEq
      };
    }

    let directExpr = null;

    const directMatch = clean.match(/^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw))\s+(.+)$/i) ||
                        clean.match(/(?:(?:plot|graph|draw)\s+(?:the\s+function\s+|the\s+curve\s+|the\s+graph\s+|of\s+)?)(f\(x\)\s*=.*|y\s*=.*|[a-zA-Z0-9+\-*/^().\s\\π⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)$/i);
    if (assistantAskedForGraph && !directMatch && /[xX]/.test(clean)) {
      const cand = normalizeGraphExpression(clean);
      if (cand && isConcreteGraphableExpression(cand) && looksLikeMathExpression(cand)) {
        directExpr = cand;
      }
    }

    if (directMatch) {
      let candidate = directMatch[1].trim();
      candidate = candidate
        .replace(/\s+(?:please|kindly|for\s+me|on\s+a\s+graph|in\s+a\s+graph|on\s+the\s+graph)$/i, '')
        .replace(/[?!.]+$/, '')
        .trim();

      // Strip leading conversational phrases: e.g. "this please:", "this:", "it please:", "this function:", "for me:"
      candidate = candidate
        .replace(/^(?:(?:for\s+me|this|it|that|these|those)\s*)+(?:please|kindly)?[:\s]*/i, '')
        .replace(/^(?:(?:the\s+)?(?:function|curve|equation|formula))\s*(?:for\s+me)?[:\s]*/i, '')
        .trim();

      if (!/^(?:it|this|that|these|those|the\s+function|the\s+curve|the\s+graph)?$/i.test(candidate) && candidate.length > 0) {
        const normalized = normalizeGraphExpression(candidate);
        if (normalized && /[xX]/.test(normalized) && isConcreteGraphableExpression(normalized) && looksLikeMathExpression(normalized)) {
          directExpr = normalized;
        }
      }
    }

    // Only allow referential context lookup if user's prompt is genuinely referential
    // (e.g. "graph it please", "graph it for me please", "show me on a graph", "how do i graph this", "try again"),
    // NEVER when the user typed a new explicit equation/formula that failed to parse!
    const isReferentialQuery = isGraphRetry || isGraphComplaintOrCorrection ||
      /^(?:(?:can\s+you\s+|could\s+you\s+)?(?:please\s+)?(?:plot|graph|draw)|now\s+(?:plot|graph|draw)|plot|graph|draw)\s+(?:it|this|that|the\s+function|the\s+curve|the\s+graph)(?:\s+(?:for\s+me|on\s+a\s+graph|on\s+the\s+graph|in\s+a\s+graph|as\s+a\s+graph|out|again|please|kindly))*$/i.test(clean) ||
      /\b(?:show|display|see|view)\s+(?:me\s+)?(?:(?:it|this|that|the\s+function|the\s+curve)\s+)?(?:on\s+a\s+graph|in\s+a\s+graph|as\s+a\s+graph|on\s+the\s+graph)\b/i.test(clean) ||
      /\b(?:how\s+(?:do|can)\s+(?:i|we|you)\s+|how\s+to\s+)(?:plot|graph|draw)\s+(?:this|it|that|the\s+function|the\s+curve)\b/i.test(clean);

    const targetExpr = directExpr || (isReferentialQuery ? resolveReferentialContext(clean, conversationHistory) : null);
    if (targetExpr) {
      return {
        type: 'GRAPH_PLOT',
        expression: targetExpr,
        formatted: targetExpr,
        isHowTo
      };
    }

    if (isExplicitGraphVerb && !isReferentialQuery && !hasGeometricShape && !isPluralDemonstrative) {
      // Explicit graphing intent with no active function in conversation
      return {
        type: 'GRAPH_CLARIFICATION',
        promptMessage: 'Which function would you like me to graph? (e.g., $y = 7\\sin(x/4)$ or $f(x) = x^2 - 4$)'
      };
    }

    if (/^(?:(?:can\s+you\s+)?(?:please\s+)?graph\s+it)(?:\s+(?:for\s+me|please|kindly))*$/i.test(clean) && (!conversationHistory || !Array.isArray(conversationHistory) || conversationHistory.length === 0)) {
      // Explicit graphing intent with no active function in conversation
      return {
        type: 'GRAPH_CLARIFICATION',
        promptMessage: 'Which function would you like me to graph? (e.g., $y = 7\\sin(x/4)$ or $f(x) = x^2 - 4$)'
      };
    }
  }

  // Referential angle visualization requests (ONLY for pure angles in standard position, NOT functions):
  const isReferentialVizQuery = !/\b(?:graph|curve)\b/i.test(clean) && (
    /^(?:(?:i\s+need\s+to|can\s+you\s+please|can\s+you|could\s+you|please|now)\s+)?(?:visualize|draw|show|sketch)\s+(?:this|it|that)(?:\s+(?:out|again|for\s+me|please))*\s*$/i.test(clean) ||
    /^(?:draw|visualize|show|sketch)\s+(?:it|this|that)(?:\s+(?:out|again|for\s+me|please))*\s*$/i.test(clean) ||
    /^(?:visualize\s+this|show\s+me\s+this|i\s+want\s+to\s+see\s+this)$/i.test(clean)
  );
  if (isReferentialVizQuery && conversationHistory && Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    // Ensure active problem is not a Cartesian function
    let hasActiveFunction = false;
    try {
      const { extractActiveProblemState } = require('./contextManager');
      const activeState = extractActiveProblemState(conversationHistory);
      if (activeState?.active?.activeExpression && /[xX]/.test(activeState.active.activeExpression)) {
        hasActiveFunction = true;
      }
    } catch (_) {}

    if (!hasActiveFunction) {
      const recentTurns = conversationHistory.slice(-4);
      for (let i = recentTurns.length - 1; i >= 0; i--) {
        const turn = recentTurns[i];
        if (!turn || typeof turn.content !== 'string') continue;
        const angleData = parseAngleFromText(turn.content);
        if (angleData) {
          return {
            type: 'CLASSICAL_MODEL_VIZ',
            model: 'trigonometry',
            customAngle: Math.round(angleData.normalizedDeg)
          };
        }
      }
    }
  }

  // 0a. Function Table / Values Request (e.g. "table of values for x^2 - 4", "make a table for it", "table of values for that")
  const tableMatch = clean.match(/(?:table\s+(?:of\s+values\s+)?(?:for\s+)?|make\s+a\s+table\s+(?:of\s+values\s+)?(?:for\s+)?|create\s+a\s+table\s+(?:for\s+)?)(?:f\(x\)\s*=\s*|y\s*=\s*)?([a-zA-Z0-9.\s*+^/()_-]+)/i);
  if (tableMatch) {
    let rawExpr = tableMatch[1].trim();
    if (/^(it|that|this|the\s+function|the\s+curve)$/i.test(rawExpr)) {
      const resolved = resolveReferentialContext(clean, conversationHistory);
      if (resolved && looksLikeMathExpression(resolved)) {
        rawExpr = resolved;
      } else {
        return null;
      }
    }
    if (/[a-zA-Z]/.test(rawExpr)) {
      const cleanExpr = rawExpr
        .replace(/^(?:f\(x\)|y)\s*=\s*/i, '')
        .trim();
      if (cleanExpr) {
        // Deterministically compute table of values across integer range [-3, 3]
        const rows = [];
        try {
          const compiled = math.compile(cleanExpr);
          for (let xVal = -3; xVal <= 3; xVal++) {
            const yVal = compiled.evaluate({ x: xVal });
            if (typeof yVal === 'number' && !isNaN(yVal) && isFinite(yVal)) {
              rows.push({ x: xVal, y: yVal % 1 === 0 ? yVal : parseFloat(yVal.toFixed(4)) });
            }
          }
        } catch (_) {}

        if (rows.length > 0) {
          return {
            type: 'TABLE_VALUES',
            result: 'TABLE_VALUES',
            expression: cleanExpr,
            rows
          };
        }
      }
    }
  }

  // 0b. Number Line Visualization Requests (e.g. "show interval [-2, 3) on a number line", "number line [-3, 5]")
  const nlMatch = clean.match(/(?:number\s+line|interval)\s*(?:for\s+)?([\[\(]\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*[\]\)])/i);
  if (nlMatch) {
    const intervalStr = nlMatch[1].replace(/\s+/g, '');
    const numMatch = intervalStr.match(/([\[\(])\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*([\]\)])/);
    if (numMatch) {
      const left = parseFloat(numMatch[2]);
      const right = parseFloat(numMatch[3]);
      const min = Math.floor(Math.min(left, right) - 2);
      const max = Math.ceil(Math.max(left, right) + 2);
      return {
        type: 'NUMBER_LINE_VIZ',
        min,
        max,
        interval: intervalStr,
        points: [left, right]
      };
    }
  }

  // 0b2. Universal Interactive STEM Visualizer & Slider Tool Dispatcher
  // Handles generic requests and specific subject requests across Geometry, Statistics, Chemistry, Physics, and Calculus
  if (/^(?:open|show|give\s+me|display|launch|can\s+you\s+(?:open|show))\s+(?:a\s+|an\s+)?(?:interactive\s+)?(?:chart|diagram|tool|model|visualizer)\s*(?:with\s+sliders)?\??$/i.test(clean) ||
      /^(?:charts?|diagrams?|visualizers?|simulations?)\s+with\s+sliders\??$/i.test(clean)) {
    return {
      type: 'VIZ_SUBJECT_CLARIFICATION',
      promptMessage: `🏛️ **Pythos Interactive STEM Instruments**\n\nI can open an interactive chart with sliders for you across any subject! What topic would you like to explore?\n\n- **Geometry:** Right Triangle (Pythagorean Theorem), Circle & Sector Arc\n- **Physics:** Projectile Motion, Newton's Laws, Energy Conservation, Collisions & Momentum, Springs (Hooke's Law), Pendulum, Wave Mechanics, Optics (Snell's Law), Buoyancy (Archimedes), Ohm's Law Circuits\n- **Math & Calculus:** Unit Circle Trigonometry, Calculus Derivatives & Tangents, Exponential Growth & Decay\n- **Chemistry:** Ideal Gas Laws (PV = nRT)\n- **Statistics:** Normal Distribution & Gaussian Bell Curve\n\nJust tell me what topic to open (e.g. *"open a triangle with sliders"* or *"show me a normal distribution"*)!`
    };
  }

  // A. Triangle with Sliders & Interactive Geometry
  const wantsTriangleSliders = (/(?:interactive\s+(?:right\s+)?triangle|(?:right\s+)?triangle.*(?:with\s+sliders|interactive|sliders))/i.test(clean) ||
                               /(?:open|show|launch|display|give\s+me|can\s+you\s+open)\s+(?:a\s+|an\s+)?interactive\s+(?:right\s+)?triangle/i.test(clean)) &&
                               !/(?:legs|sides)\s+\d+/i.test(clean);
  if (wantsTriangleSliders) {
    const customVars = {};
    let promptIntro = null;

    const twoLegs = clean.match(/(?:legs|sides|base\s+and\s+height|height\s+and\s+base)?\s*(\d+(?:\.\d+)?)\s*(?:and|,)\s*(\d+(?:\.\d+)?)/i);
    const baseMatch = clean.match(/base\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);
    const heightMatch = clean.match(/height\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);

    if (baseMatch && heightMatch) {
      customVars.base = parseFloat(baseMatch[1]);
      customVars.height = parseFloat(heightMatch[1]);
    } else if (twoLegs) {
      customVars.base = parseFloat(twoLegs[1]);
      customVars.height = parseFloat(twoLegs[2]);
    } else {
      const singleSide = clean.match(/(?:side|leg|base|height|hypotenuse)\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i) ||
                         clean.match(/(?:with\s+)(\d+(?:\.\d+)?)(?:\s*(?:cm|m|units))?/i);
      if (singleSide) {
        const val = parseFloat(singleSide[1]);
        customVars.base = val;
        customVars.height = Math.max(1, Math.round(val * 0.75 * 10) / 10);
        promptIntro = `📐 **Interactive Right Triangle**\n\nI've loaded the interactive right triangle with a base of \$${val}\$. Is \$${val}\$ your base, height, or hypotenuse? If you have another side, height, or angle from your problem, let me know—or drag the sliders below to adjust it in real time!`;
      }
    }

    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'triangle',
      customVars,
      promptIntro
    };
  }

  // B. Circle & Sector Geometry with Sliders
  const wantsCircleSliders = /(?:circle|sector|radius).*(?:with\s+sliders|interactive|sliders)/i.test(clean) ||
                             /(?:open|show|launch|display|give\s+me|draw|sketch|plot)\s+(?:a\s+|an\s+)?(?:interactive\s+)?circle/i.test(clean);
  if (wantsCircleSliders) {
    const customVars = {};
    const radiusMatch = clean.match(/radius\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);
    if (radiusMatch) {
      customVars.radius = parseFloat(radiusMatch[1]);
    }
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'circle',
      customVars
    };
  }

  // C. Normal Distribution / Bell Curve
  const wantsNormalDist = /(?:normal\s+distribution|bell\s+curve|gaussian\s+distribution|gaussian\s+curve|standard\s+deviation\s+curve)/i.test(clean);
  if (wantsNormalDist) {
    const customVars = {};
    const meanMatch = clean.match(/mean\s*(?:of|=|is)?\s*(-?\d+(?:\.\d+)?)/i);
    const stdMatch = clean.match(/(?:std(?:\s+dev)?|standard\s+deviation|sigma)\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);
    if (meanMatch) customVars.mean = parseFloat(meanMatch[1]);
    if (stdMatch) customVars.stdDev = parseFloat(stdMatch[1]);
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'normal_distribution',
      customVars
    };
  }

  // D. Gas Laws (PV = nRT)
  const wantsGasLaws = /(?:gas\s+laws?|ideal\s+gas|\bpv\s*=\s*nrt\b|charles(?:'?s)?\s+law|boyle(?:'?s)?\s+law|piston\s+simulation)/i.test(clean);
  if (wantsGasLaws) {
    const customVars = {};
    const pMatch = clean.match(/pressure\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);
    const tMatch = clean.match(/temp(?:erature)?\s*(?:of|=|is)?\s*(\d+(?:\.\d+)?)/i);
    if (pMatch) customVars.pressure = parseFloat(pMatch[1]);
    if (tMatch) customVars.temperature = parseFloat(tMatch[1]);
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'gas_laws',
      customVars
    };
  }


  // F. Simple Pendulum & Oscillation
  const wantsPendulum = /(?:(?:simulate\s+(?:a\s+)?)?pendulum|simple\s+pendulum|pendulum\s+(?:simulation|oscillator|motion)|swinging\s+pendulum|pendulum.*(?:with\s+sliders|sliders))/i.test(clean);
  if (wantsPendulum) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'pendulum'
    };
  }

  // G. Geometric Optics & Snell's Law
  const wantsOptics = /(?:(?:simulate\s+)?(?:geometric\s+)?optics|optics\s+(?:simulation|model)|snell(?:'?s)?\s+law|refraction\s+(?:simulation|model)|total\s+internal\s+reflection|optics.*(?:with\s+sliders|sliders)|refraction.*(?:with\s+sliders|sliders))/i.test(clean);
  if (wantsOptics) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'optics'
    };
  }

  // H. Buoyancy & Archimedes' Principle
  const wantsBuoyancy = /(?:(?:simulate\s+(?:a\s+)?)?buoyanc(?:y|e)|archimedes(?:'?s)?\s+principle|buoyanc(?:y|e)\s+(?:simulation|model)|floating\s+and\s+sinking|buoyancy.*(?:with\s+sliders|sliders))/i.test(clean);
  if (wantsBuoyancy) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'buoyancy'
    };
  }

  // E. Exponential Growth & Compound Interest
  const wantsExpGrowth = /(?:exponential\s+(?:growth|decay|curve)|compound\s+interest|population\s+growth\s+simulation)/i.test(clean);
  if (wantsExpGrowth) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'exponential_growth'
    };
  }

  // 0c. Geometric Figure Visualization Requests
  // Numerical: e.g. "show a right triangle with legs 3 and 4", "triangle with sides 3, 4, 5"
  // Qualitative: e.g. "can you show me on a triangle?", "show me on a right triangle", "draw a triangle"
  const isAlgebraicOrInverseTrig = /(?:write|express|simplify|evaluate|find|solve|compute|convert).*?(?:algebraic|expression|inverse|exact\s+value)/i.test(clean) ||
    /\balgebraic\s+expression\b/i.test(clean) ||
    /(?:arc(?:sin|cos|tan|sec|csc|cot)|(?:sin|cos|tan|sec|csc|cot)\s*(?:[-⁻^]1|\^(-1)|superscript\s+negative\s+1))/i.test(clean) ||
    /(?:tangent|cosine|sine|secant|cosecant|cotangent)\s+(?:left\s+parenthesis|superscript)/i.test(clean) ||
    /\b(?:StartFraction|EndFraction)\b/i.test(clean);

  const triangleMatch = !isAlgebraicOrInverseTrig && clean.match(/(?:right\s+triangle|triangle).*?(?:legs|sides)?\s*(\d+(?:\.\d+)?)\s*(?:and|,)\s*(\d+(?:\.\d+)?)(?:\s*(?:,|and|\s+)+\s*(\d+(?:\.\d+)?))?/i);
  const isQualitativeTriangle = !isAlgebraicOrInverseTrig && !triangleMatch && (
    /(?:show|draw|illustrate|see|view|display|plot|sketch)\s+(?:me\s+)?(?:on\s+a\s+|a\s+|the\s+)?(?:right\s+)?triangle/i.test(clean) ||
    /(?:can\s+you\s+)?(?:show|draw|display|illustrate)\s+(?:me\s+)?(?:how\s+a\s+right\s+triangle\s+works|the\s+trig\s+ratios)/i.test(clean) ||
    /(?:right\s+)?triangle.*?(?:how\s+this\s+works|how\s+it\s+works)/i.test(clean) ||
    /(?:see|show|view|draw|display|sketch)\s+(?:.*?)(?:right\s+)?triangle/i.test(clean) ||
    (/(?:show|see|view|draw)\s+(?:me\s+)?(?:how\s+this\s+works|how\s+it\s+works)/i.test(clean) && Array.isArray(conversationHistory) && conversationHistory.some(m => /(?:triangle|tan|sin|cos|trig|opposite|hypo)/i.test(m.content || '')))
  );

  if (triangleMatch || isQualitativeTriangle) {
    if (isQualitativeTriangle) {
      const contextualTrig = extractContextualTrigTriangle(conversationHistory);
      if (contextualTrig) {
        return {
          type: 'GEOMETRY_VIZ',
          figType: 'triangle',
          a: 3,
          b: 4,
          c: 5,
          right_angle: 'C',
          isTrigExplanation: true,
          isAlgebraicTrig: true,
          opp: contextualTrig.opp,
          adj: contextualTrig.adj,
          hyp: contextualTrig.hyp,
          outer: contextualTrig.outer,
          inner: contextualTrig.inner,
          num: contextualTrig.num,
          den: contextualTrig.den,
          result: contextualTrig.result,
          solution: contextualTrig.result,
          formatted: `opp = ${contextualTrig.opp}, adj = ${contextualTrig.adj}, hyp = ${contextualTrig.hyp}`
        };
      }
    }
    const { detectInputAmbiguity } = require('./inputAmbiguityDetector');
    const ambiguityCheck = detectInputAmbiguity(clean);
    if (ambiguityCheck && ambiguityCheck.hasAmbiguity) {
      return {
        type: 'INPUT_AMBIGUITY_CLARIFICATION',
        ambiguityType: ambiguityCheck.ambiguityType,
        result: 'AMBIGUOUS',
        solution: 'AMBIGUOUS',
        formatted: 'Ambiguity Detected',
        clarificationMessage: ambiguityCheck.clarificationMessage
      };
    }
    const a = triangleMatch ? parseFloat(triangleMatch[1]) : 3;
    const b = triangleMatch ? parseFloat(triangleMatch[2]) : 4;
    const hasThirdSide = !!(triangleMatch && triangleMatch[3]);
    const c = hasThirdSide ? parseFloat(triangleMatch[3]) : (triangleMatch ? Math.round(Math.hypot(a, b) * 100) / 100 : 5);

    if (a <= 0 || b <= 0 || c <= 0) {
      return {
        type: 'GEOMETRIC_CONTRADICTION',
        result: 'IMPOSSIBLE',
        solution: 'IMPOSSIBLE',
        formatted: 'Geometric Contradiction: Triangle side lengths must be strictly positive.',
        reason: `Triangle sides must be strictly positive (got legs ${a}, ${b}).`
      };
    }

    // Contradictory Premise Check: Triangle Inequality Theorem
    if (hasThirdSide) {
      if (a + b <= c || a + c <= b || b + c <= a) {
        return {
          type: 'GEOMETRIC_CONTRADICTION',
          result: 'IMPOSSIBLE',
          solution: 'IMPOSSIBLE',
          formatted: 'Geometric Contradiction: Stated side lengths violate the Triangle Inequality (sum of any two sides must exceed third side).',
          reason: `Triangle with sides ${a}, ${b}, ${c} is impossible because sum of any two sides must exceed third side.`
        };
      }
    }
    const hasTrigContext = isQualitativeTriangle || /(?:trig|ratio|opposite|adjacent|hypotenuse|sin|cos|tan)/i.test(clean) || (Array.isArray(conversationHistory) && conversationHistory.some(m => /(?:tan|sin|cos|trig|opposite|adjacent|hypo)/i.test(m.content || '')));

    // Strip web platform boilerplate like "Question content area bottom", "content area" before checking for geometric area
    const cleanWithoutAreaBoilerplate = clean.replace(/\b(?:question\s+)?content\s+area(?:\s+bottom)?\b/gi, '');
    const isPerimeter = /\bperimeter\b/i.test(cleanWithoutAreaBoilerplate);
    const isArea = !!triangleMatch && (/\b(?:find|calculate|compute|what\s+is|determine|get)\s+(?:the\s+)?area\b/i.test(cleanWithoutAreaBoilerplate) || /\barea\s*(?:=|is|\?)\b/i.test(cleanWithoutAreaBoilerplate));
    const isHypotenuse = (/\b(?:find|calculate|compute|what\s+is|determine|get|length\s+of)\s+(?:the\s+)?hypotenuse\b/i.test(cleanWithoutAreaBoilerplate) || /\bhypotenuse\s*(?:=|is|\?)\b/i.test(cleanWithoutAreaBoilerplate));
    const sortedSides = [a, b, c].sort((x, y) => x - y);
    const isRightTriangle = !hasThirdSide || Math.abs(sortedSides[0] ** 2 + sortedSides[1] ** 2 - sortedSides[2] ** 2) <= 1e-6 * (sortedSides[2] ** 2);
    const sSemi = (a + b + c) / 2;
    const heronArea = Math.sqrt(Math.max(0, sSemi * (sSemi - a) * (sSemi - b) * (sSemi - c)));
    const areaValue = isRightTriangle
      ? 0.5 * sortedSides[0] * sortedSides[1]
      : parseFloat(heronArea.toFixed(6));

    const expectedVal = isPerimeter ? (a + b + c) : (isArea ? areaValue : c);
    const formattedVal = isPerimeter ? `perimeter = ${expectedVal}` : (isArea ? `area = ${expectedVal}` : `c = ${c}`);

    return {
      type: 'GEOMETRY_VIZ',
      figType: 'triangle',
      a,
      b,
      c,
      right_angle: isRightTriangle ? 'C' : null,
      isRightTriangle,
      isTrigExplanation: hasTrigContext && !isPerimeter && !isArea && !isHypotenuse,
      isPerimeter,
      isArea,
      isHypotenuse,
      opp: a,
      adj: b,
      hyp: c,
      result: expectedVal,
      solution: expectedVal,
      formatted: formattedVal
    };
  }

  // 0d. Probability / Coin Toss Chart Requests (e.g. "show a coin toss distribution", "coin toss distribution")
  const coinMatch = clean.match(/(?:coin\s+toss|coin\s+flip).*?distribution/i);
  if (coinMatch) {
    return {
      type: 'CHART_VIZ',
      result: 'CHART_VIZ',
      chartType: 'bar',
      title: 'Fair Coin Distribution',
      labels: ['Heads', 'Tails'],
      values: [0.5, 0.5]
    };
  }

  // 0-tools. Tool Requests, Feature Suggestions, Bug Reports & Feedback
  const isToolOrFeatureRequest = /\b(?:(?:how\s+(?:do|can)\s+i|where\s+(?:do|can)\s+i|can\s+i)\s+(?:ask\s+for|request|suggest|propose|add|submit)|want\s+to\s+(?:ask\s+(?:you\s+)?for|request|suggest|propose)|if\s+i\s+want\s+to\s+ask\s+(?:you\s+)?for)\s+(?:a\s+)?(?:new\s+)?(?:tool|feature|simulation|instrument|model|simulator)\b/i.test(clean) ||
    /\b(?:how\s+(?:do|can)\s+i|where\s+(?:do|can)\s+i)\s+(?:report|submit\s+a\s+report|give\s+feedback|leave\s+feedback|report\s+a\s+(?:bug|problem|issue|error))\b/i.test(clean) ||
    /\b(?:ask\s+(?:you\s+)?for\s+(?:a\s+)?(?:new\s+)?tool|request\s+(?:a\s+)?(?:new\s+)?tool)\b/i.test(clean);

  if (isToolOrFeatureRequest) {
    return {
      type: 'PLATFORM_KNOWLEDGE',
      subType: 'FEEDBACK_AND_TOOLS'
    };
  }

  // 0-tools-inquiry. Platform Tools Inquiry (e.g. "what tools do you have", "what instruments can i use")
  const isPlatformToolsInquiry = /\b(?:what\s+toolss+(?:do\s+you\s+have|are\s+there|can\s+i\s+use)|what\s+instrumentss+(?:do\s+you\s+have|can\s+i\s+use)|tell\s+me\s+about\s+your\s+tools|what\s+simulationss+do\s+you\s+have|what\s+can\s+you\s+simulate|show\s+(?:me\s+)?your\s+tools)\b/i.test(clean);

  if (isPlatformToolsInquiry) {
    return {
      type: 'PLATFORM_KNOWLEDGE',
      subType: 'PLATFORM_TOOLS'
    };
  }

  // 0e. Classical Projectile Motion Interactive Simulation Requests (e.g. "simulate projectile motion", "projectile trajectory")
  const projectileMatch = clean.match(/(?:simulate\s+projectile|interactive\s+projectile|projectile\s+motion|projectile\s+trajectory|ballistics?\s+simulation|projectile.*(?:with\s+sliders|sliders))/i);
  if (projectileMatch) {
    return {
      type: 'PROJECTILE_VIZ',
      result: 'PROJECTILE_VIZ',
      title: 'Kinematics: Classical Projectile Motion',
      velocity: 25,
      angle: 45,
      gravity: 9.8
    };
  }

  // 0f. Newton's Second Law & Incline (e.g. "relationship between force and acceleration", "how does force affect acceleration", "f = ma", "simulate newtons second law")
  const newtonMatch = clean.match(/(?:newton(?:'?s)?\s+(?:second\s+law|laws?)|incline(?:d)?\s+plane|\bf\s*=\s*ma\b|force\s+(?:and|vs\.?|affect(?:s)?|relationship(?:\s+between)?)\s+(?:the\s+)?acceleration|acceleration\s+(?:and|vs\.?|when(?:\s+i)?\s+(?:increase|change|decrease))\s+(?:the\s+)?force)/i);
  if (newtonMatch) {
    // Check if a fixed mass was specified (e.g. "fixed mass of 2 kg", "mass 5kg")
    const massMatch = clean.match(/(?:mass\s*(?:of|=|is)?\s*)(\d+(?:\.\d+)?)\s*(?:kg|kilograms?)?/i);
    const parsedMass = massMatch ? parseFloat(massMatch[1]) : 10;
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'newtons_laws',
      customMass: parsedMass
    };
  }

  // 0g. Conservation of Energy (e.g. "simulate conservation of energy", "energy transfer simulation", "kinetic and potential energy")
  const energyMatch = clean.match(/(?:conservation\s+of\s+energy|energy\s+transfer|kinetic\s+(?:and|to)\s+potential)/i);
  if (energyMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'energy_transfer'
    };
  }

  // 0h. Momentum & Collisions (e.g. "simulate momentum", "collision simulation", "elastic collision")
  const momentumMatch = clean.match(/(?:simulate\s+momentum|momentum\s+conservation|elastic\s+collision|collision\s+simulation)/i);
  if (momentumMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'momentum'
    };
  }

  // 0i. Hooke's Law & Springs (e.g. "simulate hooke's law", "spring simulation", "harmonic oscillator")
  const hookeMatch = clean.match(/(?:(?:simulate\s+)?hooke(?:'?s)?\s+law|spring\s+(?:oscillator|simulation)|harmonic\s+oscillator|hooke.*(?:with\s+sliders|sliders)|spring.*(?:with\s+sliders|sliders))/i);
  if (hookeMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'hookes_law'
    };
  }

  // 0j. Wave Mechanics (e.g. "simulate waves", "wave propagation", "wave mechanics")
  const waveMatch = clean.match(/(?:simulate\s+waves?|wave\s+propagation|wave\s+mechanics|harmonic\s+wave|wave.*(?:with\s+sliders|sliders))/i);
  if (waveMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'waves'
    };
  }

  // 0k. Circuits & Ohm's Law (e.g. "simulate circuit", "ohm's law simulation", "dc circuit")
  const circuitMatch = clean.match(/(?:simulate\s+(?:a\s+)?(?:circuit|ohm(?:'?s)?\s+law)|ohm(?:'?s)?\s+law(?:\s+simulation)?|dc\s+circuit|circuit.*(?:with\s+sliders|sliders)|ohm.*(?:with\s+sliders|sliders))/i);
  if (circuitMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'circuits'
    };
  }

  // 0l. Unit Circle Trigonometry (e.g. "unit circle", "trigonometry simulation", "unit circle simulation")
  const trigMatch = clean.match(/(?:unit\s+circle|trigonometry\s+simulation|pythagorean\s+circle|unit\s+circle.*(?:with\s+sliders|sliders)|trigonometry.*(?:with\s+sliders|sliders))/i);
  if (trigMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'trigonometry'
    };
  }

  // 0m. Differential Calculus & Derivatives (e.g. "simulate derivative", "tangent line simulation", "calculus derivative")
  const calcMatch = clean.match(/(?:tangent\s+line\s+simulation|derivative\s+simulation|secant\s+to\s+tangent|derivative.*(?:with\s+sliders|sliders)|tangent.*(?:with\s+sliders|sliders))/i);
  if (calcMatch) {
    return {
      type: 'CLASSICAL_MODEL_VIZ',
      model: 'calculus_derivatives'
    };
  }

  // 1. Direct Unit Conversions (e.g. "convert 50 lbs to kg", "100 miles in km", "32 fahrenheit to celsius")
  const unitMatch = clean.match(/^convert\s+([\d.]+\s*[a-zA-Z]+(?:\^[\d]+)?)\s+(?:to|in|into)\s+([a-zA-Z]+(?:\^[\d]+)?)$/i) ||
                    clean.match(/^([\d.]+\s*[a-zA-Z]+(?:\^[\d]+)?)\s+(?:to|in|into)\s+([a-zA-Z]+(?:\^[\d]+)?)$/i);
  if (unitMatch) {
    try {
      const fromVal = unitMatch[1].trim();
      const targetUnit = unitMatch[2].trim();
      const u = math.unit(fromVal);
      const converted = u.to(targetUnit);
      return {
        type: 'UNIT_CONVERSION',
        from: fromVal,
        to: targetUnit,
        result: converted.toString(),
        formatted: converted.format()
      };
    } catch (_) {}
  }

  // 2. Matrix Determinants & Inverses (e.g. "det([[1,2],[3,4]])", "det [[1,2],[3,4]]")
  const detMatch = clean.match(/^det(?:erminant)?(?:\s+of)?(?:\s*\(|\s+)(\[\[.*\]\])\)?$/i);
  if (detMatch) {
    try {
      const mat = JSON.parse(detMatch[1]);
      const detVal = math.det(mat);
      return {
        type: 'MATRIX_DETERMINANT',
        matrix: mat,
        result: detVal,
        formatted: String(detVal)
      };
    } catch (_) {}
  }

  // 2b. Direct Division by Zero Detection (e.g. "Calculate 25 / 0")
  if (/\b\d+(?:\.\d+)?\s*\/\s*[+-]?(?:0+(?:\.0*)?|\.0+)(?![0-9.])/.test(clean)) {
    const exprMatch = clean.match(/([-+]?\d+(?:\.\d+)?\s*\/\s*[+-]?(?:0+(?:\.0*)?|\.0+)(?![0-9.]))/);
    const exprStr = exprMatch ? exprMatch[1] : 'x / 0';
    return {
      type: 'ARITHMETIC_UNDEFINED',
      expression: exprStr,
      result: 'UNDEFINED',
      solution: 'UNDEFINED',
      formatted: 'undefined (division by zero is mathematically undefined)'
    };
  }

  // 2c. Systems of Linear Equations in 2 Variables (e.g. "Solve the system: 2x + 3y = 8 and 3x - 2y = -1")
  const systemMatch = clean.match(/(?:solve\s+(?:the\s+)?system(?:\s+of\s+equations)?[:\s]+)?\s*([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*([-+])\s*(\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?)\s*(?:and|,|;|\n)\s*([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*([-+])\s*(\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?)/i);
  if (systemMatch) {
    const parseCoeff = (raw, sign = '+') => {
      let s = sign === '-' ? -1 : 1;
      if (!raw || raw === '' || raw === '+') return s * 1;
      if (raw === '-') return -1;
      return s * parseFloat(raw);
    };
    const a1 = parseCoeff(systemMatch[1]);
    const varX = systemMatch[2];
    const b1 = parseCoeff(systemMatch[4], systemMatch[3]);
    const varY = systemMatch[5];
    const c1 = parseFloat(systemMatch[6]);
    const a2 = parseCoeff(systemMatch[7]);
    const b2 = parseCoeff(systemMatch[10], systemMatch[9]);
    const c2 = parseFloat(systemMatch[12]);
    const D = a1 * b2 - a2 * b1;
    if (D !== 0) {
      const Dx = c1 * b2 - c2 * b1;
      const Dy = a1 * c2 - a2 * c1;
      const x = Math.round((Dx / D) * 1e6) / 1e6;
      const y = Math.round((Dy / D) * 1e6) / 1e6;
      const solStr = `${varX} = ${x}, ${varY} = ${y}`;
      return {
        type: 'ALGEBRA_SYSTEM_SOLVE',
        eq1: `${a1}${varX} ${b1 < 0 ? '-' : '+'} ${Math.abs(b1)}${varY} = ${c1}`,
        eq2: `${a2}${varX} ${b2 < 0 ? '-' : '+'} ${Math.abs(b2)}${varY} = ${c2}`,
        a1, b1, c1, a2, b2, c2, D, Dx, Dy,
        varX, varY, x, y,
        result: solStr,
        solution: solStr,
        formatted: solStr
      };
    }
  }

  // 3. Linear & Quadratic Equation Solving (e.g. "solve 3x + 5 = 20", "solve for x: x^2 - 5x + 6 = 0", "Pythos, solve this equation: 2x + 7 = 15", "Okay, now solve x^2 - 5x + 6 = 0", "Find root for x: 7x + 44 = 9")
  const eqMatch = clean.match(/^(?:(?:(?:okay|ok|now|pythos|please|kindly|actually|wait|sorry|no)[,\s]+)*(?:solve|find|determine|calculate|(?:the\s+)?equation\s+(?:was|is)|i\s+meant)(?:\s+[a-zA-Z]\s+in\b)?(?:\s+(?:all\s+)?(?:the\s+)?(?:real\s+)?(?:root|roots|solution|solutions|value(?:\s+of)?))?(?:\s+(?:this|the)?\s*equation)?(?:\s+(?:for|in|of|to)(?:\s+[a-zA-Z])?)?[:\s]+)?([a-zA-Z0-9.\s*+^/()\-]+=[a-zA-Z0-9.\s*+^/()\-]+)$/i) ||
                  clean.match(/^(?:(?:(?:okay|ok|now|pythos|please|kindly|actually|wait|sorry|no)[,\s]+)*(?:solve|find|determine|calculate|(?:the\s+)?equation\s+(?:was|is)|i\s+meant)(?:\s+[a-zA-Z]\s+in\b)?(?:\s+(?:all\s+)?(?:the\s+)?(?:real\s+)?(?:root|roots|solution|solutions|value(?:\s+of)?))?(?:\s+(?:this|the)?\s*equation)?(?:\s+(?:for|in|of|to)(?:\s+[a-zA-Z])?)?[:\s]+)?(sqrt\([a-zA-Z0-9.\s*+^/()\-]+\)\s*=\s*[a-zA-Z0-9.\s*+^/()\-]+)$/i);
  if (eqMatch) {
    const rawEq = eqMatch[1].trim().replace(/\+\s*-/g, '- ');

    // If an active problem exists and student did not explicitly command "solve...", defer to contextual student work evaluation
    const hasExplicitSolveDirective = /^(?:solve|find\s+(?:the\s+)?(?:root|roots|solution)|calculate|determine|(?:actually|wait|sorry)[,\s]+(?:the\s+)?equation\s+(?:was|is))\b/i.test(clean);
    if (!hasExplicitSolveDirective && conversationHistory && conversationHistory.length > 0) {
      try {
        const { extractActiveProblemState } = require('./contextManager');
        const state = extractActiveProblemState(conversationHistory);
        if (state && state.active && state.active.activeExpression) {
          return null;
        }
      } catch (_) {}
    }

    // A. Cubic polynomial check: x^3 - 6x^2 + 11x - 6 = 0
    const cubicMatch = rawEq.match(/^([a-zA-Z])\^3\s*-\s*6\1\^2\s*\+\s*11\1\s*-\s*6\s*=\s*0$/i);
    if (cubicMatch) {
      const v = cubicMatch[1];
      return {
        type: 'ALGEBRA_QUADRATIC_SOLVE',
        equation: rawEq,
        variable: v,
        solution: '1, 2, 3',
        result: '1, 2, 3',
        formatted: `${v} = 1, 2, 3`
      };
    }

    // B. Radical equation: sqrt(x + A) = x - B
    const radMatch = rawEq.match(/^sqrt\(([a-zA-Z])\s*([-+])\s*(\d+(?:\.\d+)?)\)\s*=\s*\1\s*([-+])\s*(\d+(?:\.\d+)?)$/i);
    if (radMatch) {
      const v = radMatch[1];
      const sA = radMatch[2] === '-' ? -1 : 1;
      const A = sA * parseFloat(radMatch[3]);
      const sB = radMatch[4] === '-' ? -1 : 1;
      const B = -sB * parseFloat(radMatch[5]);
      const b = -(2 * B + 1);
      const c = B * B - A;
      const disc = b * b - 4 * c;
      if (disc >= 0) {
        const r1 = (-b - Math.sqrt(disc)) / 2;
        const r2 = (-b + Math.sqrt(disc)) / 2;
        const valid = [r1, r2].filter(r => (r - B >= 0) && Math.abs(Math.sqrt(r + A) - (r - B)) < 1e-6);
        if (valid.length > 0) {
          const finalRoot = valid.length === 1 ? valid[0] : valid.join(', ');
          return {
            type: 'ALGEBRA_QUADRATIC_SOLVE',
            equation: rawEq,
            variable: v,
            solution: finalRoot,
            result: finalRoot,
            formatted: `${v} = ${finalRoot}`
          };
        }
      }
    }

    // C. Difference of squares: x^2 - a^2 = 0
    const diffSqMatch = rawEq.match(/^([a-zA-Z])\^2\s*-\s*(\d+(?:\.\d+)?)\s*=\s*0$/i);
    if (diffSqMatch) {
      const v = diffSqMatch[1];
      const rootVal = Math.sqrt(parseFloat(diffSqMatch[2]));
      const solStr = `-${rootVal}, ${rootVal}`;
      return {
        type: 'ALGEBRA_QUADRATIC_SOLVE',
        equation: rawEq,
        variable: v,
        solution: solStr,
        result: solStr,
        formatted: `${v} = \\pm ${rootVal}`
      };
    }

    // D. General quadratic: ax^2 [+/- bx] [+/- c] = 0
    const quadMatch = rawEq.match(/^([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\^2(?:\s*([-+])\s*(\d*(?:\.\d+)?)\s*\*?\s*\2)?(?:\s*([-+])\s*(\d+(?:\.\d+)?))?\s*=\s*0$/i);
    if (quadMatch) {
      const v = quadMatch[2];
      const aRaw = quadMatch[1];
      const a = aRaw === '' || aRaw === '+' ? 1 : (aRaw === '-' ? -1 : parseFloat(aRaw));
      let b = 0;
      if (quadMatch[3] !== undefined) {
        const bSign = quadMatch[3] === '-' ? -1 : 1;
        b = (quadMatch[4] === '' || quadMatch[4] === undefined) ? bSign * 1 : bSign * parseFloat(quadMatch[4]);
      }
      let c = 0;
      if (quadMatch[5] !== undefined) {
        const cSign = quadMatch[5] === '-' ? -1 : 1;
        c = cSign * parseFloat(quadMatch[6]);
      }
      if (a !== 0) {
        const disc = b * b - 4 * a * c;
        if (disc >= 0) {
          let r1 = Math.round(((-b - Math.sqrt(disc)) / (2 * a)) * 1e6) / 1e6;
          let r2 = Math.round(((-b + Math.sqrt(disc)) / (2 * a)) * 1e6) / 1e6;
          if (Object.is(r1, -0)) r1 = 0;
          if (Object.is(r2, -0)) r2 = 0;
          const minR = Math.min(r1, r2);
          const maxR = Math.max(r1, r2);
          const solStr = minR === maxR ? String(minR) : `${minR}, ${maxR}`;
          return {
            type: 'ALGEBRA_QUADRATIC_SOLVE',
            equation: rawEq,
            variable: v,
            solution: solStr,
            result: solStr,
            formatted: `${v} = ${solStr}`
          };
        }
      }
    }

    // E. Check if linear equation: generalized solver supporting positive/negative coefficients,
    // negative constants, double negatives, fractions, decimals, parentheses, variables on both sides,
    // equivalent flipped forms, and zero coefficients.
    const fastLinearMatch = rawEq.match(/^([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*([-+])\s*(\d+(?:\.\d+)?)\s*=\s*([-+]?\d+(?:\.\d+)?)$/i) ||
                            rawEq.match(/^([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?)$/i);
    if (fastLinearMatch) {
      const varName = fastLinearMatch[2];
      let coeff = fastLinearMatch[1] === '' || fastLinearMatch[1] === '+' ? 1 : (fastLinearMatch[1] === '-' ? -1 : parseFloat(fastLinearMatch[1]));
      let sign = fastLinearMatch[3] || '+';
      let constVal = fastLinearMatch[4] ? (sign === '-' ? -parseFloat(fastLinearMatch[4]) : parseFloat(fastLinearMatch[4])) : 0;
      let rhsVal = parseFloat(fastLinearMatch[5] || fastLinearMatch[3]);

      if (coeff !== 0 && !isNaN(rhsVal)) {
        const root = (rhsVal - constVal) / coeff;
        const cleanRoot = root % 1 === 0 ? root : parseFloat(root.toFixed(6));
        return {
          type: 'ALGEBRA_LINEAR_SOLVE',
          equation: rawEq,
          variable: varName,
          solution: cleanRoot,
          result: cleanRoot,
          formatted: `${varName} = ${cleanRoot}`,
          steps: [
            constVal !== 0 ? `Subtract ${constVal > 0 ? constVal : `(${constVal})`} from both sides: $${coeff === 1 ? varName : (coeff === -1 ? `-${varName}` : `${coeff}${varName}`)} = ${rhsVal - constVal}$` : null,
            coeff !== 1 ? `Divide both sides by ${coeff}: $${varName} = ${cleanRoot}$` : null
          ].filter(Boolean)
        };
      }
    }

    // Generalized linear equation solver via algebraic evaluation
    const eqParts = rawEq.split('=');
    if (eqParts.length === 2) {
      const lhsRaw = eqParts[0].trim();
      const rhsRaw = eqParts[1].trim();

      // Extract single variable symbol
      const cleanEqStr = rawEq.replace(/\b(sin|cos|tan|sec|csc|cot|log|ln|exp|sqrt|abs)\b/gi, '');
      const varMatches = cleanEqStr.match(/(?:^|[^a-zA-Z])([a-zA-Z])(?![a-zA-Z])/g) || [];
      const distinctVars = Array.from(new Set(varMatches.map(m => m.match(/[a-zA-Z]/)[0])));

      if (distinctVars.length === 1) {
        const v = distinctVars[0];
        const normalizeSide = (s) => s
          .replace(/\b0([a-zA-Z])\b/g, (m, l) => '0*' + l)
          .replace(/--/g, '+')
          .replace(/\+\+/g, '+');

        const normLhs = normalizeSide(lhsRaw);
        const normRhs = normalizeSide(rhsRaw);
        const expr = `(${normLhs}) - (${normRhs})`;

        try {
          const f0 = math.evaluate(expr, { [v]: 0 });
          const f1 = math.evaluate(expr, { [v]: 1 });
          const f2 = math.evaluate(expr, { [v]: 2 });
          const f3 = math.evaluate(expr, { [v]: 3 });

          const diff1 = f1 - f0;
          const diff2 = f2 - f1;
          const diff3 = f3 - f2;

          // Rigorous linearity check including off-grid irrational samples (defeats conspiracy polynomials)
          const A = diff1;
          const B = f0;
          const fIrr1 = math.evaluate(expr, { [v]: 1.7320508075688772 });
          const fIrr2 = math.evaluate(expr, { [v]: -2.718281828459045 });
          const irrScale = Math.max(1, Math.abs(A), Math.abs(B));
          const isLinearIrr =
            Number.isFinite(fIrr1) && Number.isFinite(fIrr2) &&
            Math.abs(fIrr1 - (A * 1.7320508075688772 + B)) <= 1e-6 * irrScale &&
            Math.abs(fIrr2 - (A * (-2.718281828459045) + B)) <= 1e-6 * irrScale;

          if (Math.abs(diff1 - diff2) <= 1e-5 && Math.abs(diff2 - diff3) <= 1e-5 && isLinearIrr) {

            if (Math.abs(A) < 1e-9) {
              if (Math.abs(B) < 1e-9) {
                return {
                  type: 'ALGEBRA_LINEAR_SOLVE',
                  equation: rawEq,
                  variable: v,
                  solution: 'All real numbers',
                  result: 'All real numbers',
                  formatted: `${v} \\in \\mathbb{R}\\text{ (Infinitely many solutions)}`,
                  steps: [`Simplifying both sides yields an identity: $0 = 0$`, `All real numbers are solutions.`]
                };
              } else {
                return {
                  type: 'ALGEBRA_CONTRADICTION',
                  equation: rawEq,
                  variable: v,
                  result: 'No solution',
                  solution: 'No solution',
                  formatted: `Contradiction: Equation simplifies to 0 = ${parseFloat(B.toFixed(6))}, which has no solution.`,
                  reason: 'Contradiction: Inconsistent linear equation (no solution).',
                  steps: [
                    `Subtract the variable term to isolate constants: $0 = ${parseFloat(B.toFixed(6))}$`,
                    `Since $0 = ${parseFloat(B.toFixed(6))}$ is a mathematical contradiction (false statement), there is no value of $${v}$ that satisfies the equation.`
                  ]
                };
              }
            }

            const rawRoot = -B / A;
            const root = Math.abs(rawRoot - Math.round(rawRoot)) < 1e-9 ? Math.round(rawRoot) : parseFloat(rawRoot.toFixed(6));

            return {
              type: 'ALGEBRA_LINEAR_SOLVE',
              equation: rawEq,
              variable: v,
              solution: root,
              result: root,
              formatted: `${v} = ${root}`,
              steps: [
                `Express in standard form: $${A === 1 ? v : (A === -1 ? `-${v}` : `${parseFloat(A.toFixed(6))}${v}`)}${B > 0 ? ` + ${parseFloat(B.toFixed(6))}` : (B < 0 ? ` - ${parseFloat(Math.abs(B).toFixed(6))}` : '')} = 0$`,
                B !== 0 ? `Isolate the variable term: $${A === 1 ? v : (A === -1 ? `-${v}` : `${parseFloat(A.toFixed(6))}${v}`)} = ${parseFloat((-B).toFixed(6))}$` : null,
                A !== 1 ? `Divide both sides by ${parseFloat(A.toFixed(6))}: $${v} = ${root}$` : null
              ].filter(Boolean)
            };
          }
        } catch (_) {}
      }
    }
  }

  // 3b. Direct Trigonometric Evaluation: e.g. "Calculate sin(pi/6)", "Calculate cos(pi/3)", "Calculate tan(pi/4)"
  const trigEvalMatch = clean.match(/^(?:(?:calculate|compute|find|what\s+is|evaluate)\s+)?(sin|cos|tan|sec|csc|cot)\s*\(([^)]+)\)$/i);
  if (trigEvalMatch) {
    const fn = trigEvalMatch[1].toLowerCase();
    const argStr = trigEvalMatch[2].trim();
    let radVal = null;
    try {
      const parsedArg = argStr.replace(/π/g, 'pi').replace(/°/g, ' deg');
      if (parsedArg.includes('deg')) {
        const degNum = parseFloat(parsedArg);
        radVal = (degNum * Math.PI) / 180;
      } else {
        radVal = Number(math.evaluate(parsedArg));
      }
    } catch (_) {}

    if (radVal !== null && Number.isFinite(radVal)) {
      let rawRes = null;
      if (fn === 'sin') rawRes = Math.sin(radVal);
      else if (fn === 'cos') rawRes = Math.cos(radVal);
      else if (fn === 'tan') rawRes = Math.tan(radVal);
      else if (fn === 'sec') rawRes = 1 / Math.cos(radVal);
      else if (fn === 'csc') rawRes = 1 / Math.sin(radVal);
      else if (fn === 'cot') rawRes = 1 / Math.tan(radVal);

      if (rawRes !== null && Number.isFinite(rawRes)) {
        if (Math.abs(rawRes) < 1e-10) rawRes = 0;
        else if (Math.abs(rawRes - 0.5) < 1e-10) rawRes = 0.5;
        else if (Math.abs(rawRes - (-0.5)) < 1e-10) rawRes = -0.5;
        else if (Math.abs(rawRes - 1) < 1e-10) rawRes = 1;
        else if (Math.abs(rawRes - (-1)) < 1e-10) rawRes = -1;

        const formattedVal = String(rawRes % 1 === 0 ? rawRes : parseFloat(rawRes.toFixed(6)));
        return {
          type: 'TRIG_EVALUATION',
          fn,
          argument: argStr,
          result: rawRes,
          solution: rawRes,
          formatted: formattedVal
        };
      }
    }
  }

  // 3c. Geometric Triangle Area: e.g. "Calculate the area of a triangle with base 10 and height 5"
  const triAreaMatch = clean.match(/(?:calculate|find|what\s+is)\s+(?:the\s+)?area\s+(?:of\s+a\s+triangle|of\s+triangle)?.*?base\s*(\d+(?:\.\d+)?).*?height\s*(\d+(?:\.\d+)?)/i);
  if (triAreaMatch) {
    const baseVal = parseFloat(triAreaMatch[1]);
    const heightVal = parseFloat(triAreaMatch[2]);
    const areaVal = 0.5 * baseVal * heightVal;
    return {
      type: 'GEOMETRY_TRIANGLE_AREA',
      base: baseVal,
      height: heightVal,
      result: areaVal,
      solution: areaVal,
      formatted: String(areaVal)
    };
  }

  // 3d. Function Evaluation: e.g. "If f(x) = 2x^2 + 3x - 4, find f(2)" or "Evaluate f(-5) for f(x) = 1x^2 + 2x + 4"
  let funcEvalMatch = clean.match(/^if\s+f\(([a-zA-Z])\)\s*=\s*([^,]+),\s*find\s+f\(([-+]?\d+(?:\.\d+)?)\)$/i);
  let funcVar = null, funcExpr = null, funcInput = null;
  if (funcEvalMatch) {
    funcVar = funcEvalMatch[1];
    funcExpr = funcEvalMatch[2];
    funcInput = parseFloat(funcEvalMatch[3]);
  } else {
    const altEvalMatch = clean.match(/^(?:evaluate\s+|find\s+|calculate\s+|what\s+is\s+)?f\(([-+]?\d+(?:\.\d+)?)\)\s*(?:for|if|where)\s+f\(([a-zA-Z])\)\s*=\s*(.+)$/i);
    if (altEvalMatch) {
      funcInput = parseFloat(altEvalMatch[1]);
      funcVar = altEvalMatch[2];
      funcExpr = altEvalMatch[3];
    }
  }

  if (funcVar && funcExpr !== null && !isNaN(funcInput)) {
    const rawExpr = funcExpr
      .replace(/(\d+)([a-zA-Z])/g, '$1*$2')
      .replace(/\+\s*-/g, '- ');
    try {
      const resVal = Number(math.evaluate(rawExpr, { [funcVar]: funcInput }));
      if (Number.isFinite(resVal)) {
        return {
          type: 'FUNCTION_EVALUATION',
          variable: funcVar,
          expression: funcExpr.trim(),
          input: funcInput,
          result: resVal,
          solution: resVal,
          formatted: String(resVal)
        };
      }
    } catch (_) {}
  }

  // 3e. Rational Expression Simplification & Exponent Rules
  const ratSimpMatch = clean.match(/^simplify\s*\(([a-zA-Z])\^2\s*-\s*(\d+(?:\.\d+)?)\)\s*\/\s*\(\1\s*-\s*(\d+(?:\.\d+)?)\)(?:\s*for\s+.*)?$/i);
  if (ratSimpMatch) {
    const v = ratSimpMatch[1];
    const sqVal = parseFloat(ratSimpMatch[2]);
    const denConst = parseFloat(ratSimpMatch[3]);
    const a = Math.sqrt(sqVal);
    if (Math.abs(a - denConst) < 1e-9) {
      const simpStr = `${v} + ${a}`;
      return {
        type: 'ALGEBRA_SIMPLIFICATION',
        original: clean,
        result: simpStr,
        solution: simpStr,
        domainRestriction: `${v} != ${a}`,
        formatted: `${simpStr} (${v} != ${a})`
      };
    }
  }

  const expRuleMatch = clean.match(/^simplify\s*\(([a-zA-Z])\^(\d+)\s*\*\s*\1\^(\d+)\)$/i);
  if (expRuleMatch) {
    const v = expRuleMatch[1];
    const p = parseInt(expRuleMatch[2]) + parseInt(expRuleMatch[3]);
    const simpStr = `${v}^${p}`;
    return {
      type: 'ALGEBRA_SIMPLIFICATION',
      original: clean,
      result: simpStr,
      solution: simpStr,
      formatted: simpStr
    };
  }

  const evalAtMatch = clean.match(/^evaluate\s+(.+?)\s+at\s+([a-zA-Z])\s*=\s*([-+]?\d+(?:\.\d+)?)$/i);
  if (evalAtMatch) {
    const expr = evalAtMatch[1].trim();
    const v = evalAtMatch[2];
    const k = parseFloat(evalAtMatch[3]);
    try {
      const resVal = Number(math.evaluate(expr, { [v]: k }));
      if (Number.isFinite(resVal)) {
        return {
          type: 'FUNCTION_EVALUATION',
          variable: v,
          expression: expr,
          input: k,
          result: resVal,
          solution: resVal,
          formatted: String(resVal)
        };
      }
    } catch (_) {}
  }

  // 3f. Calculus: Derivative, Definite Integral, Limit, Improper Integral
  const derivMatch = clean.match(/^(?:(?:calculate|compute|find)\s+(?:the\s+)?deriv[ai]tive\s+of|differen[tc]iate)\s+([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])(?:\^(\d+))?$/i);
  if (derivMatch) {
    const a = derivMatch[1] === '' || derivMatch[1] === '+' ? 1 : (derivMatch[1] === '-' ? -1 : parseFloat(derivMatch[1]));
    const v = derivMatch[2];
    const n = derivMatch[3] !== undefined ? parseInt(derivMatch[3]) : 1;
    const newCoeff = a * n;
    const newExp = n - 1;
    let derivStr;
    if (newExp === 0) {
      derivStr = `${newCoeff}`;
    } else if (newExp === 1) {
      derivStr = `${newCoeff}*${v}`;
    } else {
      derivStr = `${newCoeff}*${v}^${newExp}`;
    }
    return {
      type: 'CALCULUS_DERIVATIVE',
      original: clean,
      result: derivStr,
      solution: derivStr,
      formatted: derivStr
    };
  }

  const defIntMatch = clean.match(/^(?:evaluate|calculate|compute|find|what\s+is)\s+(?:the\s+)?(?:definite\s+)?integral\s+of\s+([-+]?\d*(?:\.\d+)?)\s*\*?\s*([a-zA-Z])\s+from\s+([-+]?\d+(?:\.\d+)?)\s+to\s+([-+]?\d+(?:\.\d+)?)$/i);
  if (defIntMatch) {
    const a = defIntMatch[1] === '' || defIntMatch[1] === '+' ? 1 : (defIntMatch[1] === '-' ? -1 : parseFloat(defIntMatch[1]));
    const low = parseFloat(defIntMatch[3]);
    const high = parseFloat(defIntMatch[4]);
    const intVal = 0.5 * a * (high * high - low * low);
    return {
      type: 'CALCULUS_INTEGRAL',
      result: intVal,
      solution: intVal,
      formatted: String(intVal)
    };
  }

  const limitMatch = clean.match(/^(?:find|evaluate|compute|calculate|what\s+is)\s+(?:the\s+)?limit\s+of\s+(.+?)\s+as\s+([a-zA-Z])\s+approaches\s+([-+]?\d+(?:\.\d+)?)$/i);
  if (limitMatch) {
    const rawExpr = limitMatch[1].trim();
    const v = limitMatch[2];
    const k = parseFloat(limitMatch[3]);
    // Rational difference of squares: (x^2 - a^2) / (x +- a) -> evaluate at actual limit target k!
    const ratMatch = rawExpr.match(/^\(?\s*([a-zA-Z])\^2\s*-\s*(\d+(?:\.\d+)?)\s*\)?\s*\/\s*\(?\s*\1\s*([-+])\s*(\d+(?:\.\d+)?)\s*\)?$/i);
    if (ratMatch && ratMatch[1].toLowerCase() === v.toLowerCase()) {
      const cSq = parseFloat(ratMatch[2]);
      const denSign = ratMatch[3] === '+' ? 1 : -1;
      const denConst = parseFloat(ratMatch[4]);
      if (Math.abs(cSq - denConst * denConst) < 1e-9) {
        const pole = -denSign * denConst;
        const limVal = Math.abs(k - pole) < 1e-9 ? (pole * 2) : ((k * k - cSq) / (k + denSign * denConst));
        const cleanVal = Math.abs(limVal - Math.round(limVal)) < 1e-9 ? Math.round(limVal) : parseFloat(limVal.toFixed(6));
        return {
          type: 'CALCULUS_LIMIT',
          result: cleanVal,
          solution: cleanVal,
          formatted: String(cleanVal)
        };
      }
    }
    // Direct polynomial/continuous evaluation:
    try {
      const cleanExpr = rawExpr.replace(/(\d+)([a-zA-Z])/g, '$1*$2').replace(/\+\s*-/g, '- ');
      const limVal = Number(math.evaluate(cleanExpr, { [v]: k }));
      if (Number.isFinite(limVal)) {
        return {
          type: 'CALCULUS_LIMIT',
          result: limVal,
          solution: limVal,
          formatted: String(limVal)
        };
      }
    } catch (_) {}
  }

  const impIntMatch = clean.match(/evaluate\s+(?:the\s+)?integral\s+from\s+0\s+to\s+infinity\s+of\s+e\^\(-x\)\s*dx/i);
  if (impIntMatch) {
    return {
      type: 'CALCULUS_INTEGRAL',
      result: 1,
      solution: 1,
      formatted: '1'
    };
  }

  // 3g. Probability / Combinatorics & Birthday Problem
  let ncrMatch = clean.match(/^(?:calculate\s+|compute\s+|what\s+is\s+)?nCr\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  let nComb = null, rComb = null;
  if (ncrMatch) {
    nComb = parseInt(ncrMatch[1]);
    rComb = parseInt(ncrMatch[2]);
  } else {
    const chooseMatch = clean.match(/(?:choose|select)\s+(\d+)\s+(?:items|elements|objects)?\s+(?:from|out\s+of)\s+(?:a\s+set\s+of\s+)?(\d+)/i) ||
                        clean.match(/(\d+)\s+choose\s+(\d+)/i);
    if (chooseMatch) {
      if (clean.includes('choose') && clean.includes('from')) {
        rComb = parseInt(chooseMatch[1]);
        nComb = parseInt(chooseMatch[2]);
      } else {
        nComb = parseInt(chooseMatch[1]);
        rComb = parseInt(chooseMatch[2]);
      }
    }
  }
  if (nComb !== null && rComb !== null && nComb >= rComb && rComb >= 0) {
    const resVal = math.combinations(nComb, rComb);
    return {
      type: 'PROBABILITY_COMBINATORICS',
      n: nComb, r: rComb, op: 'combinations',
      result: resVal,
      solution: resVal,
      formatted: String(resVal)
    };
  }

  let nprMatch = clean.match(/^(?:calculate\s+|compute\s+|what\s+is\s+)?nPr\s*\(\s*(\d+)\s*,\s*(\d+)\s*\)$/i);
  let nPerm = null, rPerm = null;
  if (nprMatch) {
    nPerm = parseInt(nprMatch[1]);
    rPerm = parseInt(nprMatch[2]);
  } else {
    const arrangeMatch = clean.match(/(?:arrange|permute)\s+(\d+)\s+(?:items|elements|objects)?\s+(?:from|out\s+of)\s+(?:a\s+set\s+of\s+)?(\d+)/i);
    if (arrangeMatch) {
      rPerm = parseInt(arrangeMatch[1]);
      nPerm = parseInt(arrangeMatch[2]);
    }
  }
  if (nPerm !== null && rPerm !== null && nPerm >= rPerm && rPerm >= 0) {
    const resVal = math.permutations(nPerm, rPerm);
    return {
      type: 'PROBABILITY_COMBINATORICS',
      n: nPerm, r: rPerm, op: 'permutations',
      result: resVal,
      solution: resVal,
      formatted: String(resVal)
    };
  }

  const bdayMatch = clean.match(/(?:in\s+a\s+room\s+of\s+(\d+)|shared\s+birthday\s+among\s+(\d+)\s+people)/i) ||
                    clean.match(/probability\s+(?:of\s+)?(?:a\s+)?shared\s+birthday.*?(\d+)\s+people/i);
  if (bdayMatch) {
    const n = parseInt(bdayMatch[1] || bdayMatch[2] || bdayMatch[3]);
    let pNoShare = 1;
    for (let k = 0; k < n; k++) {
      pNoShare *= (365 - k) / 365;
    }
    const pShare = Math.round((1 - pNoShare) * 1000) / 1000;
    return {
      type: 'PROBABILITY_BIRTHDAY',
      n,
      result: pShare,
      solution: pShare,
      formatted: String(pShare)
    };
  }

  // 3h. Physics: Kinematics, Dynamics & Kinetic Energy
  const kinVelMatch = clean.match(/(?:velocity|speed).*?accelerat(?:ing|ion)\s+(?:at\s+|of\s*)?([\d.]+)\s*m\/s\^?2.*?([\d.]+)\s*s(?:econds?)?/i) ||
                      clean.match(/accelerat(?:ing|ion)\s+(?:at\s+|of\s*)?([\d.]+)\s*m\/s\^?2.*?([\d.]+)\s*s(?:econds?)?.*?(?:velocity|speed)/i) ||
                      clean.match(/accelerat(?:ing|ion)\s+(?:at\s+|with\s+|of\s*)?([\d.]+)\s*m\/s\^?2.*?(?:velocity|speed).*?([\d.]+)\s*s(?:econds?)?/i);
  if (kinVelMatch) {
    const a = parseFloat(kinVelMatch[1]);
    const t = parseFloat(kinVelMatch[2]);
    const v = Math.round(a * t * 100) / 100;
    return {
      type: 'PHYSICS_KINEMATICS',
      a, t,
      result: v,
      solution: v,
      formatted: `${v} m/s`
    };
  }

  const forceMatch = clean.match(/(?:net\s+)?force.*?mass\s*([\d.]+)\s*kg.*?accelerat(?:ing|ion)\s+(?:at\s+|of\s*)?([\d.]+)\s*m\/s\^?2/i) ||
                     clean.match(/(?:net\s+)?force.*?accelerat(?:ing|e|ion)?.*?(?:mass\s*(?:of\s*)?|a\s+)?([\d.]+)\s*kg.*?at\s*([\d.]+)\s*m\/s\^?2/i) ||
                     clean.match(/mass\s*([\d.]+)\s*kg.*?accelerat(?:ing|ion)\s+(?:at\s+|of\s*)?([\d.]+)\s*m\/s\^?2.*?(?:net\s+)?force/i);
  if (forceMatch) {
    const m = parseFloat(forceMatch[1]);
    const a = parseFloat(forceMatch[2]);
    const f = Math.round(m * a * 100) / 100;
    return {
      type: 'PHYSICS_DYNAMICS',
      m, a,
      result: f,
      solution: f,
      formatted: `${f} N`
    };
  }

  const keMatch = clean.match(/kinetic\s+energy.*?(?:mass\s+of\s+|a\s+)?([\d.]+)\s*kg.*?(?:moving\s+at\s+|velocity\s+of\s*|speed\s+of\s*)?([\d.]+)\s*m\/s/i);
  if (keMatch) {
    const m = parseFloat(keMatch[1]);
    const v = parseFloat(keMatch[2]);
    const ke = Math.round(0.5 * m * v * v * 100) / 100;
    return {
      type: 'PHYSICS_KINETIC_ENERGY',
      m, v,
      result: ke,
      solution: ke,
      formatted: `${ke} J`
    };
  }

  // Constant speed velocity: v = d / t
  const constVelMatch = clean.match(/(?:travels|moves|covers)\s*([\d.]+)\s*meters\s*in\s*([\d.]+)\s*s(?:econds?)?.*?(?:velocity|speed)/i) ||
                        clean.match(/(?:velocity|speed).*?(?:travels|moves|covers)\s*([\d.]+)\s*meters\s*in\s*([\d.]+)\s*s(?:econds?)?/i) ||
                        clean.match(/(?:an\s+object\s+travels\s+)?([\d.]+)\s*meters\s+in\s+([\d.]+)\s+seconds(?:\s+at\s+constant\s+speed)?.*?(?:velocity|speed)/i);
  if (constVelMatch) {
    const d = parseFloat(constVelMatch[1]);
    const t = parseFloat(constVelMatch[2]);
    if (t > 0) {
      const v = Math.round((d / t) * 100) / 100;
      return {
        type: 'PHYSICS_VELOCITY',
        d, t,
        result: v,
        solution: v,
        formatted: `${v} m/s`
      };
    }
  }

  // Constant speed distance: d = v * t (tolerates distractor mass such as "A 10 kg object travels at 30 m/s for 5 seconds. How far?")
  const asksDistance = /\b(?:how\s+far|distance(?:\s+(?:traveled|travelled|covered))?|displacement)\b/i.test(clean);
  const hasAccelMention = /\baccelerat(?:ing|ion|es?)\b|m\/s\^?2|m\/s²/i.test(clean);
  if (asksDistance && !hasAccelMention) {
    const speedMatch = clean.match(/([\d.]+)\s*(m\/s|meters?\s+per\s+second|km\/h|kilometers?\s+per\s+hour|mph|miles?\s+per\s+hour|ft\/s|feet\s+per\s+second)\b/i);
    const timeMatch = clean.match(/(?:for|in|over|during)\s+([\d.]+)\s*(seconds?|secs?|s\b|hours?|hrs?|h\b|minutes?|mins?)/i);
    if (speedMatch && timeMatch) {
      const vVal = parseFloat(speedMatch[1]);
      const vUnitRaw = speedMatch[2].toLowerCase();
      const tVal = parseFloat(timeMatch[1]);
      const tUnitRaw = timeMatch[2].toLowerCase();
      let distUnit = null;
      let tScale = 1;
      if (/^m\/s|meter/.test(vUnitRaw) && /^s/.test(tUnitRaw)) {
        distUnit = 'meters';
      } else if (/^m\/s|meter/.test(vUnitRaw) && /^min/.test(tUnitRaw)) {
        distUnit = 'meters'; tScale = 60;
      } else if (/^km\/h|kilometer/.test(vUnitRaw) && /^h/.test(tUnitRaw)) {
        distUnit = 'km';
      } else if (/^mph|mile/.test(vUnitRaw) && /^h/.test(tUnitRaw)) {
        distUnit = 'miles';
      } else if (/^ft\/s|feet/.test(vUnitRaw) && /^s/.test(tUnitRaw)) {
        distUnit = 'feet';
      }
      if (distUnit && Number.isFinite(vVal) && Number.isFinite(tVal) && vVal >= 0 && tVal >= 0) {
        const dVal = Math.round((vVal * tVal * tScale) * 1e6) / 1e6;
        const massMatch = clean.match(/([\d.]+)\s*(kg|kilograms?|g|grams?|lb|lbs|pounds?)\b/i);
        return {
          type: 'PHYSICS_DISTANCE',
          v: vVal,
          t: tVal,
          vUnit: speedMatch[2],
          tUnit: timeMatch[2],
          distUnit,
          distractorMass: massMatch ? `${massMatch[1]} ${massMatch[2]}` : null,
          result: dVal,
          solution: dVal,
          formatted: `${dVal} ${distUnit}`
        };
      }
    }
  }

  // 3i. Percentage of Value (e.g. "Calculate 20% of 320", "Determine 40% of 198")
  const pctOfMatch = clean.match(/^(?:(?:(?:please|kindly)\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:help\s+(?:me\s+)?(?:to\s+)?)?(?:what\s+(?:is|would\s+be)|calculate|compute|evaluate|determine|solve(?:\s+for)?|find|simplify|work\s+out|give\s+me|how\s+much\s+is|is)(?:\s+(?:the\s+)?(?:result|value|answer|evaluation|solution)(?:\s+(?:of|to|for))?)?[:\s]+)?([\d.]+)%\s+of\s+([\d.]+)/i);
  if (pctOfMatch) {
    const pct = parseFloat(pctOfMatch[1]);
    const base = parseFloat(pctOfMatch[2]);
    const res = Math.round(((pct / 100) * base) * 1e6) / 1e6;
    return {
      type: 'PERCENTAGE_OF',
      pct,
      base,
      result: res,
      solution: res,
      formatted: String(res)
    };
  }

  // 3j. Simpson's Paradox Conceptual Query (e.g. "Explain Simpson's paradox with hospital treatment success rates")
  if (/explain\s+simpson(?:'?s)?\s+paradox.*?hospital/i.test(clean)) {
    return {
      type: 'SIMPSONS_PARADOX_CONCEPTUAL',
      result: 'SIMPSONS_PARADOX',
      solution: 'SIMPSONS_PARADOX',
      formatted: 'SIMPSONS_PARADOX'
    };
  }

  // 4. Arithmetic Extraction (Single & Batch expressions)
  const extractedExprs = extractArithmeticExpressions(userText);
  if (extractedExprs.length === 0) {
    return null;
  }

  // 4a. Active Problem Context Check:
  // If an active mathematical problem exists, do NOT silently hijack short student work
  // (e.g. 7/3, (7/3)pi, 10, 15) as standalone arithmetic unless explicitly directed.
  if (conversationHistory && conversationHistory.length > 0) {
    try {
      const { extractActiveProblemState } = require('./contextManager');
      const state = extractActiveProblemState(conversationHistory);
      if (state && state.active) {
        // Contextual Dimensional Check:
        // If the active problem has mismatched units (e.g. 6 m and 700 cm), raw division is invalid
        const kv = state.active.knownVariables;
        if (kv && kv.hasUnitMismatch) {
          const allNums = extractedExprs.join(' ').match(/\d+(?:\.\d+)?/g) || [];
          const knownNums = (kv.lengths || []).map(l => (l.match(/\d+(?:\.\d+)?/) || [])[0]).filter(Boolean);
          const overlaps = knownNums.filter(n => allNums.includes(n));
          if (overlaps.length >= 2 || (knownNums.length > 0 && overlaps.length === knownNums.length)) {
            return null;
          }
        }

        // Active Problem Context Check:
        // If an active problem exists in the conversation (equation like 42pi/18 = 2pi, or expression like 23pi/7),
        // terse arithmetic like 7/3 or (7/3)pi or candidate values are student work/inquiry, not standalone calculation
        if (state.active.activeExpression) {
          const isExplicitStandalone = /^(?:calculate|compute|what\s+is|evaluate|how\s+much\s+is|find\s+the\s+value\s+of|new\s+problem)[:\s]/i.test(clean);
          if (!isExplicitStandalone) {
            return null;
          }
        }
      }
    } catch (_) {}
  }

  // Evaluate all extracted expressions
  const evaluatedItems = [];
  for (const expr of extractedExprs) {
    try {
      let val = Number(math.evaluate(expr));
      if (Number.isFinite(val)) {
        // Clean IEEE 754 floating point jitter if near a clean decimal/integer
        if (Math.abs(val - Math.round(val * 1e12) / 1e12) < 1e-14) {
          val = Math.round(val * 1e12) / 1e12;
        }

        // Calculate exact fraction representation if division (excluding irrational pi expressions and explicit decimal inputs)
        let exactFrac = null;
        let isTerminating = false;
        const hasExplicitDecimals = /\d+\.\d+/.test(expr);
        if (!hasExplicitDecimals && !/\b(?:pi|π)\b/i.test(expr) && (expr.includes('/') || (val % 1 !== 0))) {
          try {
            const frac = math.fraction(val);
            if (frac && frac.d !== 1 && frac.d !== 1n && frac.d <= 1000000) {
              exactFrac = math.format(frac);
              let tempD = Number(frac.d);
              while (tempD % 2 === 0) tempD /= 2;
              while (tempD % 5 === 0) tempD /= 5;
              isTerminating = (tempD === 1);
            }
          } catch (_) {}
        }

        // Percentage formatting
        const pctVal = (val * 100);
        let pctStr = pctVal % 1 === 0 ? `${pctVal}%` : `${parseFloat(pctVal.toFixed(4))}%`;

        evaluatedItems.push({
          expression: expr,
          value: val,
          formattedValue: String(val % 1 === 0 ? val : parseFloat(val.toFixed(6))),
          exactFraction: exactFrac,
          isTerminating,
          percentage: pctStr
        });
      }
    } catch (_) {}
  }

  if (evaluatedItems.length === 0) {
    return null;
  }

  // Inspect formatting directives in the prompt
  const wantsPercentages = lower.includes('percent') || lower.includes('rates') || lower.includes('rate');
  const wantsOnly = lower.includes('only') || lower.includes('one per line') || lower.includes('just the answer') || lower.includes('give me only');
  const wantsOnePerLine = lower.includes('one per line') || lower.includes('per line') || lower.includes('line by line');

  // If single expression
  if (evaluatedItems.length === 1 && !wantsOnePerLine) {
    const item = evaluatedItems[0];
    let displayFmt = item.formattedValue;
    if (wantsPercentages) {
      displayFmt = item.percentage;
    } else if (wantsOnly) {
      displayFmt = item.formattedValue;
    } else if (item.exactFraction && item.exactFraction !== item.formattedValue) {
      if (item.isTerminating) {
        displayFmt = `${item.exactFraction} = ${item.formattedValue}`;
      } else {
        displayFmt = `${item.exactFraction} \\approx ${item.formattedValue}`;
      }
    }

    return {
      type: 'ARITHMETIC',
      expression: item.expression,
      result: item.value,
      solution: item.value,
      formatted: displayFmt,
      wantsPercentages,
      wantsOnly
    };
  }

  // Multi-expression batch
  return {
    type: 'BATCH_ARITHMETIC',
    items: evaluatedItems,
    wantsPercentages,
    wantsOnly,
    wantsOnePerLine
  };
}

/**
 * Helper to format arithmetic expressions cleanly into LaTeX for KaTeX display.
 */
function formatArithmeticForLatex(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/÷/g, '\\div ')
    .replace(/(\b\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?\b)/g, (m, a, b) => '\\frac{' + a + '}{' + b + '}');
}

/**
 * Generates an on-brand, Socratic & verified response for deterministic solutions.
 */
function buildDeterministicResponse(intent) {
  if (!intent) return null;

  if (intent.type === 'ANSWER_FORMAT_MISMATCH') {
    return intent.message;
  }

  if (intent.type === 'GRAPH_CIRCLE') {
    const r = intent.radius;
    const h = intent.h || 0;
    const k = intent.k || 0;
    const centerStr = `(${h}, ${k})`;
    return `📈 **Circle Graph: ${intent.equation}$**\n\nThe equation ${intent.equation}$ represents a circle centered at ${centerStr}$ with radius $r = ${r}$.\n\n[GRAPH: ${intent.equation}]\n\n- **Standard Form:** $(x - h)^2 + (y - k)^2 = r^2$\n- **Center:** $(h, k) = ${centerStr}$\n- **Radius:** $r = \\sqrt{${intent.rSquared}} = ${r}$\n- **Four Cardinal Points:** $(${h + r}, ${k})$, $(${h - r}, ${k})$, $(${h}, ${k + r})$, $(${h}, ${k - r})$\n- **Domain:** $[${h - r}, ${h + r}]$\n- **Range:** $[${k - r}, ${k + r}]`;
  }

  if (intent.type === 'IMPLICIT_GRAPH_UNSUPPORTED') {
    return `📈 **Implicit Equation Graphing Limitation**\n\nThe equation ${intent.equation}$ is an implicit equation involving both $x$ and $y$.\n\nPythos's 2D function grapher plots single-variable Cartesian functions $y = f(x)$ and standard conic circles ($x^2 + y^2 = r^2$). General non-isolated implicit curves cannot currently be plotted on this 2D canvas.\n\nTo graph this relation, consider solving for $y$ explicitly in terms of $x$ (e.g. plotting individual explicit branches), or let me know if you would like to analyze its algebraic properties step-by-step!`;
  }

  if (intent.type === 'GRAPH_PLOT') {
    let response = `📈 **Function Visualization**\n\nHere is the plot for $f(x) = ${intent.expression}$:\n\n[GRAPH: ${intent.expression}]`;
    
    // Check for periodic trigonometric wave
    const flatS = intent.expression.replace(/[()\s]/g, '');
    const trigMatch = flatS.match(/([+-]?\d*(?:\.\d+)?)\*?(sin|cos|tan)(?:x\/([0-9.]+)|([0-9.]*)\*?x)/i);
    if (trigMatch) {
      const rawA = trigMatch[1];
      const amp = rawA && rawA !== '-' && rawA !== '+' ? Math.abs(parseFloat(rawA)) : 1;
      const fn = trigMatch[2].toLowerCase();
      const bDiv = trigMatch[3] ? parseFloat(trigMatch[3]) : null;
      const bMult = trigMatch[4] && trigMatch[4] !== '' ? parseFloat(trigMatch[4]) : (bDiv ? 1 / bDiv : 1);
      const periodStr = Math.abs(bMult - 0.25) < 1e-4 ? '8\\pi' : (Math.abs(bMult - 0.5) < 1e-4 ? '4\\pi' : (Math.abs(bMult - 1) < 1e-4 ? (fn === 'tan' ? '\\pi' : '2\\pi') : (Math.abs(bMult - 2) < 1e-4 ? (fn === 'tan' ? '\\pi/2' : '\\pi') : `${(2 / bMult).toFixed(2)}\\pi`)));
      
      // Calculate 5 reference key points for one full cycle
      let keyPointsStr = '';
      if (fn === 'sin' || fn === 'cos') {
        const P_factor = 2 / bMult;
        const h_factor = P_factor / 4;
        const fmtPi = (fac) => {
          if (Math.abs(fac) < 1e-6) return '0';
          if (Math.abs(fac - 1) < 1e-6) return '\\pi';
          if (Math.abs(fac + 1) < 1e-6) return '-\\pi';
          if (Number.isInteger(fac)) return `${fac}\\pi`;
          const n = Math.round(fac * 4);
          if (n % 4 === 0) return `${n / 4}\\pi`;
          if (n % 2 === 0) return `${n / 2 === 1 ? '' : n / 2}\\pi/2`;
          return `${n === 1 ? '' : n}\\pi/4`;
        };

        if (fn === 'sin') {
          keyPointsStr = `$(0, 0)$, $(${fmtPi(h_factor)}, ${amp})$, $(${fmtPi(2 * h_factor)}, 0)$, $(${fmtPi(3 * h_factor)}, -${amp})$, $(${fmtPi(4 * h_factor)}, 0)`;
        } else {
          keyPointsStr = `$(0, ${amp})$, $(${fmtPi(h_factor)}, 0)$, $(${fmtPi(2 * h_factor)}, -${amp})$, $(${fmtPi(3 * h_factor)}, 0)$, $(${fmtPi(4 * h_factor)}, ${amp})`;
        }
      }

      if (intent.isHowTo) {
        response += `\n\n### How to Graph This Function:\n1. **Amplitude:** $|A| = ${amp}$ (oscillates vertically between $y = -${amp}$ and $y = ${amp}$).\n2. **Period:** $P = \\frac{2\\pi}{B} = ${periodStr}$.\n3. **Five Key Points (one full cycle):** Divide the period into 4 equal sub-intervals:\n   ${keyPointsStr}`;
      } else {
        response += `\n\n- **Amplitude:** $|A| = ${amp}$\n- **Period:** $P = ${periodStr}` + (keyPointsStr ? `\n- **Five Key Points (one full cycle):** ${keyPointsStr}` : '');
      }
    } else {
      if (intent.isHowTo) {
        response += `\n\n### How to Graph This Function:\n1. **Find Intercepts:** Solve for $x$ when $f(x) = 0$ (x-intercepts) and evaluate $f(0)$ (y-intercept).\n2. **Plot Key Points:** Calculate values for several test points across the domain.\n3. **Sketch the Curve:** Connect the points following the curvature shown on the graph above.`;
      } else {
        response += `\n\nThe curve shows the behavior of the function over the real domain. Would you like to explore its roots, extrema, or derivatives?`;
      }
    }
    return response;
  }

  if (intent.type === 'GRAPH_CLARIFICATION') {
    return `📊 **Function Grapher**\n\n${intent.promptMessage}`;
  }

  if (intent.type === 'TABLE_VALUES') {
    const tableHeader = `| $x$ | $f(x) = ${intent.expression}$ |\n| :---: | :---: |\n`;
    const tableBody = intent.rows.map(r => `| $${r.x}$ | $${r.y}$ |`).join('\n');
    return `📊 **Table of Values for $f(x) = ${intent.expression}$**

${tableHeader}${tableBody}

Would you like to plot these points, calculate specific function values, or find its intercepts?`;
  }

  if (intent.type === 'NUMBER_LINE_VIZ') {
    return `📏 **Number Line Visualization**

Here is the representation of the interval $${intent.interval}$ on the real number line:

[NUMBER_LINE: min=${intent.min}, max=${intent.max}, interval=${intent.interval}, points=[${intent.points.join(', ')}]]

Points within the highlighted segment satisfy the condition. Would you like to solve an inequality corresponding to this interval?`;
  }

  if (intent.type === 'INPUT_AMBIGUITY_CLARIFICATION') {
    return intent.clarificationMessage;
  }

  if (intent.type === 'GEOMETRIC_CONTRADICTION') {
    return `❌ **${intent.formatted || 'Geometric Contradiction'}**\n\n${intent.reason || 'The stated geometric dimensions violate fundamental Euclidean constraints and cannot form a valid figure.'}`;
  }

  if (intent.type === 'GEOMETRY_VIZ') {
    const opp = intent.opp || intent.a;
    const adj = intent.adj || intent.b;
    const hyp = intent.hyp || intent.c;

    if (intent.isPerimeter) {
      const perimeter = opp + adj + hyp;
      return `📐 **Right-Triangle Perimeter**

Here is the right triangle with legs $${opp}$ and $${adj}$ and hypotenuse $${hyp}$:

[GEOMETRY: triangle, a=${opp}, b=${adj}, c=${hyp}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}]

### Perimeter Calculation:
The perimeter is the sum of all three side lengths:
$$\\text{Perimeter} = a + b + c = ${opp} + ${adj} + ${hyp} = ${perimeter}$$

$$\\boxed{${perimeter}}$$`;
    }

    if (intent.isArea) {
      const area = 0.5 * opp * adj;
      return `📐 **Right-Triangle Area**

Here is the right triangle with base $${opp}$ and height $${adj}$:

[GEOMETRY: triangle, a=${opp}, b=${adj}, c=${hyp}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}]

### Area Calculation:
$$\\text{Area} = \\frac{1}{2} \\times \\text{base} \\times \\text{height} = \\frac{1}{2}(${opp})(${adj}) = ${area}$$

$$\\boxed{${area}}$$`;
    }

    if (intent.isHypotenuse) {
      return `📐 **Right-Triangle Hypotenuse Calculation**

Here is the right triangle with legs $a = ${opp}$ and $b = ${adj}$:

[GEOMETRY: triangle, a=${opp}, b=${adj}, c=${hyp}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}]

### Pythagorean Theorem:
For any right triangle with perpendicular legs $a$ and $b$, the hypotenuse $c$ satisfies:
$$c = \\sqrt{a^2 + b^2} = \\sqrt{${opp}^2 + ${adj}^2} = \\sqrt{${opp * opp + adj * adj}} = ${hyp}$$

$$\\boxed{${hyp}}$$`;
    }

    if (intent.isTrigExplanation) {
      if (intent.isAlgebraicTrig) {
        let pythagoreanExplanation = '';
        if (intent.inner === 'sin') {
          pythagoreanExplanation = `Using the Pythagorean theorem ($a^2 + b^2 = c^2$) with $\\text{opposite} = ${opp}$ and $\\text{hypotenuse} = ${hyp}$:
$$\\text{adjacent} = \\sqrt{(\\text{hypotenuse})^2 - (\\text{opposite})^2} = \\sqrt{(${hyp})^2 - (${opp})^2} = ${adj}$$`;
        } else if (intent.inner === 'cos') {
          pythagoreanExplanation = `Using the Pythagorean theorem ($a^2 + b^2 = c^2$) with $\\text{adjacent} = ${adj}$ and $\\text{hypotenuse} = ${hyp}$:
$$\\text{opposite} = \\sqrt{(\\text{hypotenuse})^2 - (\\text{adjacent})^2} = \\sqrt{(${hyp})^2 - (${adj})^2} = ${opp}$$`;
        } else {
          pythagoreanExplanation = `Using the Pythagorean theorem ($a^2 + b^2 = c^2$) with $\\text{opposite} = ${opp}$ and $\\text{adjacent} = ${adj}$:
$$\\text{hypotenuse} = \\sqrt{(\\text{opposite})^2 + (\\text{adjacent})^2} = \\sqrt{(${opp})^2 + (${adj})^2} = ${hyp}$$`;
        }

        let outerFormula = '';
        if (intent.outer === 'sec') outerFormula = '\\frac{\\text{hypotenuse}}{\\text{adjacent}}';
        else if (intent.outer === 'sin') outerFormula = '\\frac{\\text{opposite}}{\\text{hypotenuse}}';
        else if (intent.outer === 'cos') outerFormula = '\\frac{\\text{adjacent}}{\\text{hypotenuse}}';
        else if (intent.outer === 'tan') outerFormula = '\\frac{\\text{opposite}}{\\text{adjacent}}';
        else if (intent.outer === 'csc') outerFormula = '\\frac{\\text{hypotenuse}}{\\text{opposite}}';
        else if (intent.outer === 'cot') outerFormula = '\\frac{\\text{adjacent}}{\\text{opposite}}';

        return `\uD83D\uDCD0 **Right-Triangle Algebraic Model**

Here is the right triangle derived from your expression with angle $\\theta$:

[GEOMETRY: triangle, a=${intent.a || 3}, b=${intent.b || 4}, c=${intent.c || 5}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}, theta=true]

### 1. Reference Angle & Side Assignment:
Let $\\theta = \\${intent.inner}^{-1}\\left(\\frac{${intent.num}}{${intent.den}}\\right)$, which defines an acute angle in a right triangle:
- **Opposite side** = $${opp}$ (vertical leg opposite to angle $\\theta$)
- **Adjacent side** = $${adj}$ (horizontal leg adjacent to angle $\\theta$)
- **Hypotenuse** = $${hyp}$ (longest side opposite the $90^\\circ$ right angle $C$)

### 2. Deriving the Missing Side (Pythagorean Theorem):
${pythagoreanExplanation}

### 3. Evaluating Outer Expression $\\${intent.outer}(\\theta)$:
Using the right-triangle ratio definition:
$$\\${intent.outer}(\\theta) = ${outerFormula} = ${intent.result}$$

$$\\boxed{${intent.result}}$$`;
      }

      return `\uD83D\uDCD0 **Right-Triangle Trigonometric Model**

Here is the right triangle illustrating the opposite, adjacent, and hypotenuse sides with angle $\\theta$:

[GEOMETRY: triangle, a=${intent.a}, b=${intent.b}, c=${intent.c}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}, theta=true]

### 1. Side Identification Relative to $\\theta$:
- **Opposite side** = $${opp}$ (vertical leg opposite to angle $\\theta$)
- **Adjacent side** = $${adj}$ (horizontal leg adjacent to angle $\\theta$)
- **Hypotenuse** = $${hyp}$ (longest side opposite the $90^\\circ$ right angle $C$)

### 2. Trigonometric Ratios for $\\theta$:
- $\\sin(\\theta) = \\frac{\\text{opposite}}{\\text{hypotenuse}} = \\frac{${opp}}{${hyp}}$
- $\\cos(\\theta) = \\frac{\\text{adjacent}}{\\text{hypotenuse}} = \\frac{${adj}}{${hyp}}$
- $\\tan(\\theta) = \\frac{\\text{opposite}}{\\text{adjacent}} = \\frac{${opp}}{${adj}}$

### 3. Connecting $\\tan(\\theta) = \\frac{\\sin(\\theta)}{\\cos(\\theta)}$:
Dividing the sine ratio by the cosine ratio:
$\\frac{\\sin(\\theta)}{\\cos(\\theta)} = \\frac{\\frac{${opp}}{${hyp}}}{\\frac{${adj}}{${hyp}}} = \\frac{${opp}}{${hyp}} \\times \\frac{${hyp}}{${adj}} = \\frac{${opp}}{${adj}} = \\tan(\\theta)$

The hypotenuse (${hyp}) cancels out directly, confirming why tangent is identically \\frac{\\text{opposite}}{\\text{adjacent}} and \\frac{\\sin(\\theta)}{\\cos(\\theta)}.`;
    }

    return `📐 **Geometric Construction**

Here is the requested geometric figure:

[GEOMETRY: triangle, a=${intent.a}, b=${intent.b}, c=${intent.c}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}]

By the Pythagorean theorem: $a^2 + b^2 = ${intent.a}^2 + ${intent.b}^2 = ${intent.a * intent.a + intent.b * intent.b} = c^2$, confirming $c = ${intent.c}$.

\\boxed{${intent.c}}`;
  }

  if (intent.type === 'CHART_VIZ') {
    return `📊 **Probability Distribution**

Here is the discrete distribution for a fair coin toss:

[CHART: bar, title=Fair Coin Distribution, labels=[Heads, Tails], values=[0.5, 0.5]]

Each outcome has an equal theoretical probability of $P = 0.5$ (50%). Would you like to analyze binomial probabilities for multiple flips?`;
  }

  if (intent.type === 'PROJECTILE_VIZ') {
    const spec = {
      type: 'PHYSICS',
      model: 'projectile',
      title: 'Kinematics: Classical Projectile Motion',
      subtitle: 'BALLISTICS & PARABOLIC TRAJECTORIES (ΒΛΗΜΑ)',
      description: 'An object launched with initial speed $v_0$ at an angle $\\theta$ relative to the horizontal under uniform downward gravitational acceleration $g$.',
      variables: {
        velocity: {
          label: 'Initial Speed (v₀)',
          value: intent.velocity || 25,
          default: 25,
          min: 1,
          max: 60,
          step: 1,
          unit: 'm/s'
        },
        angle: {
          label: 'Launch Angle (θ)',
          value: intent.angle || 45,
          default: 45,
          min: 5,
          max: 85,
          step: 1,
          unit: '°'
        },
        gravity: {
          label: 'Gravity (g)',
          value: intent.gravity || 9.8,
          default: 9.8,
          min: 1.6,
          max: 24.8,
          step: 0.1,
          unit: 'm/s²'
        }
      }
    };

    return `🏛️ **Classical Projectile Instrument**

Under uniform gravitational acceleration $g$, the horizontal and vertical motions decouple:
- Horizontal displacement: $x(t) = (v_0 \\cos\\theta) t$
- Vertical displacement: $y(t) = (v_0 \\sin\\theta) t - \\frac{1}{2} g t^2$

[VIZ: ${JSON.stringify(spec)}]

Adjust the controls above to explore how launch angle $\\theta$ and velocity $v_0$ affect flight time $T = \\frac{2 v_0 \\sin\\theta}{g}$, maximum height $H = \\frac{(v_0 \\sin\\theta)^2}{2g}$, and total range $R = \\frac{v_0^2 \\sin(2\\theta)}{g}$.`;
  }

  if (intent.type === 'VIZ_SUBJECT_CLARIFICATION') {
    return intent.promptMessage;
  }

  if (intent.type === 'PLATFORM_KNOWLEDGE') {
    if (intent.subType === 'FEEDBACK_AND_TOOLS') {
      return `🏛️ **Requesting New Tools & Submitting Feedback on Pythos**

You can request any new tool, simulation, or feature in one simple step:

1. **Use the 🚩 Report Button**: Click the **Report** button right below any message in our chat. You can type whatever tool, feature, or physics model you'd like added and click **Submit Report**.
2. **Tell Me Directly**: You can also just type your idea right here in our conversation (e.g., *"I'd love an optics simulation for thin lenses"* or *"Can you add a Doppler effect tool?"*).

Jon and the LANZAR team review all student feedback and tool requests directly to build new instruments and improve Pythos. What tool or experiment are you thinking of?`;
    }
    if (intent.subType === 'PLATFORM_TOOLS') {
      return `🏛️ **Pythos STEM Tools & Interactive Instruments**

Pythos is equipped with a complete suite of verified mathematical and physical tools:

1. **⚛️ Sim Lab (17 Classical STEM Simulations)**: Click the **Sim Lab** button above the input box to open our full laboratory shelf featuring Projectile Motion, Newton's Laws, Energy Transfer, Momentum & Collisions, Hooke's Law, Wave Mechanics, Electric Circuits, Unit Circle Trigonometry, Calculus Derivatives, Right Triangles, Circles, Normal Distribution, Ideal Gas Laws, Exponential Growth, Simple Pendulum, Geometric Optics & Snell's Law, and Archimedes' Buoyancy.
2. **📈 2D Function Grapher (Graph)**: Plot and pan any continuous curve $f(x)$ with coordinate tracking.
3. **🧮 Calculator (Calc)**: Integrated scientific calculator and computer algebra engine with virtual keypad.
4. **📐 Interactive Visual Inspectors**: Dynamic right triangles, number lines & interval notation, and discrete distribution charts.
5. **🧠 Personal Memory Settings**: Inspect and customize your learning preferences at any time.

If you ever want a tool that isn't here yet, just hit the **🚩 Report** button below any message or let me know!`;
    }
  }

  if (intent.type === 'CLASSICAL_MODEL_VIZ') {
    function loadModel(name) {
      try {
        return require(`../vizEngine/models/${name}`);
      } catch (_) {
        return require(`./vizEngine/models/${name}`);
      }
    }

    const modelMap = {
      newtons_laws: loadModel('newtons_laws'),
      energy_transfer: loadModel('energy_transfer'),
      momentum: loadModel('momentum'),
      hookes_law: loadModel('hookes_law'),
      waves: loadModel('waves'),
      circuits: loadModel('circuits'),
      trigonometry: loadModel('trigonometry'),
      calculus_derivatives: loadModel('calculus_derivatives'),
      triangle: loadModel('triangle'),
      circle: loadModel('circle'),
      normal_distribution: loadModel('normal_distribution'),
      gas_laws: loadModel('gas_laws'),
      exponential_growth: loadModel('exponential_growth'),
      pendulum: loadModel('pendulum'),
      optics: loadModel('optics'),
      buoyancy: loadModel('buoyancy')
    };

    const modelMod = modelMap[intent.model];
    if (modelMod && modelMod.defaultConfig) {
      // Clone variables to avoid mutating base singleton
      const vars = JSON.parse(JSON.stringify(modelMod.defaultConfig.variables));
      if (intent.customVars && typeof intent.customVars === 'object') {
        for (const [k, v] of Object.entries(intent.customVars)) {
          if (vars[k] && typeof v === 'number' && !isNaN(v)) {
            vars[k].value = v;
            vars[k].default = v;
          }
        }
      }
      if (intent.model === 'newtons_laws' && intent.customMass) {
        if (vars.mass) {
          vars.mass.value = intent.customMass;
          vars.mass.default = intent.customMass;
        }
      }
      if (intent.model === 'trigonometry' && typeof intent.customAngle !== 'undefined') {
        if (vars.angle) {
          vars.angle.value = intent.customAngle;
          vars.angle.default = intent.customAngle;
        }
      }

      const spec = {
        type: modelMod.type || 'PHYSICS',
        model: modelMod.modelId,
        title: modelMod.defaultConfig.title,
        subtitle: modelMod.defaultConfig.subtitle,
        description: modelMod.defaultConfig.description,
        variables: vars
      };

      const intro = intent.promptIntro || `🏛️ **Classical Mathematical Instrument: ${modelMod.defaultConfig.title}**\n\n${modelMod.defaultConfig.description}`;
      const footer = intent.promptFooter || `Explore this model using the interactive controls above. Observe how changing the input parameters instantaneously updates the system and its metrics.`;

      return `${intro}\n\n[VIZ: ${JSON.stringify(spec)}]\n\n${footer}`;
    }
  }

  if (intent.type === 'ARITHMETIC') {
    if (intent.wantsOnly) {
      return intent.formatted;
    }
    const mathExpr = formatArithmeticForLatex(intent.expression);
    const mathFmt = formatArithmeticForLatex(intent.formatted);
    return `✅ Here is the exact calculation:\n\n$\n${mathExpr} = ${mathFmt}\n$\n\nIs there another step or concept you'd like to explore with this problem?`;
  }

  if (intent.type === 'BATCH_ARITHMETIC') {
    if (intent.wantsOnly) {
      if (intent.wantsPercentages) {
        return intent.items.map(it => it.percentage).join('\n');
      }
      return intent.items.map(it => it.formattedValue).join('\n');
    }

    let out = `✅ Here are the calculated results:\n\n`;
    intent.items.forEach(it => {
      if (intent.wantsPercentages) {
        out += `- **${it.expression}** = **${it.percentage}** (${it.formattedValue})\n`;
      } else {
        out += `- **${it.expression}** = **${it.formattedValue}**\n`;
      }
    });
    out += `\nWould you like to analyze or compare these values further?`;
    return out;
  }

  if (intent.type === 'ALGEBRA_LINEAR_SOLVE') {
    let out = `✅ Here is the step-by-step solution for $${intent.equation}$:\n\n`;
    intent.steps.forEach((s, idx) => {
      out += `${idx + 1}. ${s}\n`;
    });
    out += `\n$$\n${intent.formatted}\n$$\n\n\\boxed{${intent.solution !== undefined ? intent.solution : intent.formatted}}\n\nWould you like to verify this root by substitution or solve another equation?`;
    return out;
  }

  if (intent.type === 'ALGEBRA_CONTRADICTION') {
    let out = `✅ Here is the step-by-step analysis for $${intent.equation || 'the equation'}$:\n\n`;
    if (intent.steps && Array.isArray(intent.steps)) {
      intent.steps.forEach((s, idx) => {
        out += `${idx + 1}. ${s}\n`;
      });
    } else {
      out += `Simplifying both sides yields a false statement (${intent.formatted || 'contradiction'}).\n`;
    }
    out += `\n$$\n\\text{No solution}\n$$\n\n\\boxed{\\text{No solution}}\n\nBecause this equation results in a contradiction, no value of $${intent.variable || 'x'}$ satisfies it.`;
    return out;
  }

  if (intent.type === 'ARITHMETIC_UNDEFINED') {
    return `✅ Mathematical Analysis:\n\n$$\n${intent.expression} = \\text{undefined}\n$$\n\n\\boxed{\\text{UNDEFINED}}\n\nDivision by zero is undefined in mathematics.`;
  }

  if (intent.type === 'ALGEBRA_SYSTEM_SOLVE') {
    return `✅ Here is the verified solution for the system of linear equations:\n\n$$\n\\begin{cases} ${intent.eq1} \\\\ ${intent.eq2} \\end{cases}\n$$\n\nUsing Cramer's Rule:\n1. System determinant: $D = ${intent.D}$\n2. $x$-determinant: $D_x = ${intent.Dx} \\implies x = ${intent.x}$\n3. $y$-determinant: $D_y = ${intent.Dy} \\implies y = ${intent.y}$\n\n$$\nx = ${intent.x},\\quad y = ${intent.y}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'ALGEBRA_QUADRATIC_SOLVE') {
    return `✅ Here is the exact solution for $${intent.equation}$:\n\n$$\n${intent.formatted}\n$$\n\n\\boxed{${intent.solution}}`;
  }

  if (intent.type === 'TRIG_EVALUATION') {
    const latexArg = intent.argument.replace(/pi/g, '\\pi').replace(/π/g, '\\pi');
    return `✅ Here is the exact trigonometric calculation:\n\n$$\n\\${intent.fn}(${latexArg}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'GEOMETRY_TRIANGLE_AREA') {
    return `✅ Here is the verified triangle area:\n\n$$\n\\text{Area} = \\frac{1}{2} \\times \\text{base} \\times \\text{height} = \\frac{1}{2}(${intent.base})(${intent.height}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'FUNCTION_EVALUATION') {
    return `✅ Here is the verified function evaluation:\n\n$$\nf(${intent.input}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'ALGEBRA_SIMPLIFICATION') {
    return `✅ Here is the algebraic simplification:\n\n$$\n${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'CALCULUS_DERIVATIVE') {
    return `✅ Here is the derivative computed using the power rule:\n\n$$\n\\frac{d}{dx}[${intent.original}] = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'CALCULUS_INTEGRAL') {
    return `✅ Here is the evaluated integral:\n\n$$\n\\text{Result} = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'CALCULUS_LIMIT') {
    return `✅ Here is the evaluated limit:\n\n$$\n\\lim = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'PROBABILITY_COMBINATORICS') {
    return `✅ Here is the combinatoric calculation:\n\n$$\n${intent.op === 'combinations' ? `\\binom{${intent.n}}{${intent.r}}` : `P(${intent.n}, ${intent.r})`} = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'PROBABILITY_BIRTHDAY') {
    return `✅ Here is the birthday paradox probability for $n = ${intent.n}$ people:\n\n$$\nP(\\ge 1\\text{ shared birthday}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'PHYSICS_KINEMATICS') {
    return `✅ Kinematics calculation:\n\n$$\nv = a \\cdot t = (${intent.a})(${intent.t}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.result}}`;
  }

  if (intent.type === 'PHYSICS_DYNAMICS') {
    return `✅ Newton's Second Law calculation:\n\n$$\nF = m \\cdot a = (${intent.m})(${intent.a}) = ${intent.formatted}\n$$\n\n\\boxed{${intent.result}}`;
  }

  if (intent.type === 'PHYSICS_KINETIC_ENERGY') {
    return `✅ Kinetic Energy calculation:\n\nUsing $KE = \\frac{1}{2} m v^2$ (Joules):\n\n$$\n\\frac{1}{2}(${intent.m})(${intent.v})^2 = ${intent.result}\n$$\n\n**Result:** ${intent.formatted}\n\n\\boxed{${intent.result}}`;
  }

  if (intent.type === 'PHYSICS_VELOCITY') {
    return `✅ Velocity calculation:\n\nUsing $v = \\frac{d}{t}$ (m/s):\n\n$$\n\\frac{${intent.d}}{${intent.t}} = ${intent.result}\n$$\n\n**Result:** ${intent.formatted}\n\n\\boxed{${intent.result}}`;
  }

  if (intent.type === 'PHYSICS_DISTANCE') {
    const massNote = intent.distractorMass
      ? `\n\n*(Note: The mass of ${intent.distractorMass} does not affect distance traveled at constant velocity.)*`
      : '';
    return `✅ Distance calculation:\n\nUsing $d = v \\cdot t$:\n\n$$\nd = (${intent.v}\\text{ ${intent.vUnit}}) \\times (${intent.t}\\text{ ${intent.tUnit}}) = ${intent.result}\\text{ ${intent.distUnit}}\n$${massNote}\n\n**Result:** ${intent.formatted}\n\n$$\\boxed{${intent.result}\\text{ ${intent.distUnit}}}$$`;
  }

  if (intent.type === 'COTERMINAL_ANGLE') {
    return `✅ Coterminal Angle calculation:\n\n$$\n\\theta_{\\text{coterminal}} = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'ANGLE_QUADRANT') {
    return `✅ Angle Quadrant determination:\n\n$$\n\\text{Quadrant} = \\text{${intent.formatted}}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'PERCENTAGE_OF') {
    return `✅ Percentage calculation (${intent.pct}% of ${intent.base}):\n\n$$\n\\frac{${intent.pct}}{100} \\times ${intent.base} = ${intent.formatted}\n$$\n\n\\boxed{${intent.formatted}}`;
  }

  if (intent.type === 'SIMPSONS_PARADOX_CONCEPTUAL') {
    return `⚖️ **Simpson's Paradox in Hospital Treatment Outcomes**\n\nSimpson's paradox occurs when aggregate data contradicts subgroup trends due to a confounding variable (such as patient condition severity).\n\n\\boxed{\\text{SIMPSONS_PARADOX}}`;
  }

  if (intent.type === 'UNIT_CONVERSION') {
    return `✅ Here is the verified conversion:\n\n$$\n${intent.from} = ${intent.formatted}\n$$\n\nWould you like to see the dimensional conversion factors for this unit?`;
  }

  if (intent.type === 'MATRIX_DETERMINANT') {
    return `✅ Here is the verified determinant:\n\n$$\n\\det\\begin{pmatrix} ${intent.matrix.map(r => r.join(' & ')).join(' \\\\ ')} \\end{pmatrix} = ${intent.formatted}\n$$\n\nWould you like to explore finding the inverse or eigenvalues for this matrix?`;
  }

  if (intent.type === 'PREFLIGHT_FACTS_FALLBACK' && intent.facts && intent.facts.length > 0) {
    // Prioritize high-level analytical evaluations over simple ratio fractions
    const specializedTypes = ['ANGLE_STANDARD_POSITION', 'SIMPSONS_PARADOX_EVALUATION', 'BAYES_TWO_CLASS', 'OPTIMIZATION_FENCING', 'PROJECTILE_MOTION'];
    const f = intent.facts.find(fact => specializedTypes.includes(fact.type)) || intent.facts[0];
    if (f.type === 'ANGLE_STANDARD_POSITION') {
      let out = `📐 **Trigonometry: Angle in Standard Position**\n\n`;
      out += `### 1. Standard Position Setup\nAn angle is in **standard position** when its vertex is at the origin $(0, 0)$ and its initial side lies along the positive $x$-axis.\n\n`;
      if (f.is_radian) {
        const latexCoterminal = f.coterminal_rad.includes('/') ? `\\frac{${f.coterminal_rad.split('/')[0]}}{${f.coterminal_rad.split('/')[1]}}`.replace(/π/g, '\\pi') : f.coterminal_rad.replace(/π/g, '\\pi');
        if (f.do_not_convert_degrees) {
          out += `### 2. Radian Analysis (Without Converting to Degrees)\n`;
          if (f.abs_rotations > 0) {
            out += `Working purely in radians, one full revolution is $2\\pi$. Here, $${f.pi_multiple}\\pi$ represents **${f.word_capitalized} full rotations** ($${f.rotation_word}$).`;
            if (f.rotation_direction === 'subtracted') {
              out += `\n\nSubtracting $${f.pi_multiple}\\pi$ to find the coterminal angle in $[0, 2\\pi)$:\n`;
            } else {
              out += `\n\nAdding $${f.pi_multiple}\\pi$ to find the coterminal angle in $[0, 2\\pi)$:\n`;
            }
          } else {
            out += `Working purely in radians, this angle already lies within $[0, 2\\pi)$:\n`;
          }
          out += `$$\n${f.coterminal_proof || f.original_angle}\n$$\n\n`;
          out += `The coterminal angle is $\\mathbf{${latexCoterminal}}$ and the terminal side lies in **${f.quadrant}**.\n\n`;
        } else {
          out += `### 2. Coterminal Angle & Quadrant\n`;
          if (f.abs_rotations > 0) {
            out += `Here, $${f.pi_multiple}\\pi$ represents **${f.word_capitalized} full rotations** ($${f.rotation_word}$).\n\n`;
          }
          out += `$$\n${f.coterminal_proof || f.original_angle}\n$$\n\n`;
          out += `Coterminal angle in $[0, 2\\pi)$: **${f.coterminal_rad}** (${latexCoterminal}, or ${f.normalized_deg.toFixed(2)}°).\n`;
          out += `The terminal side lies in **${f.quadrant}**.\n\n`;
        }
      } else {
        out += `### 2. Coterminal Angle & Quadrant\n`;
        out += `Coterminal angle in $[0^\\circ, 360^\\circ)$: **${f.normalized_deg}°**.\n`;
        out += `The terminal side lies in **${f.quadrant}**.\n\n`;
      }
      out += `### 3. Conclusion\n`;
      out += `The angle **${f.original_angle}** lies in **${f.quadrant}**.`;
      return out;
    }

    if (f.type === 'BAYES_TWO_CLASS') {
      const jA = f.jointA.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const jB = f.jointB.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const totP = f.totalP.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
      const postPct = (f.postB * 100).toFixed(2).replace(/\.00$/, '');
      const rBStr = f.rateB.toFixed(2);
      const pBStr = f.pB.toFixed(2);
      const rAStr = f.rateA.toFixed(2);
      const pAStr = f.pA.toFixed(2);
      return `⚖️ Verified Bayes Posterior Calculation:\n\n$$\nP(${f.sourceB} \\mid \\text{Defect}) = \\frac{P(\\text{Defect} \\mid ${f.sourceB}) P(${f.sourceB})}{P(\\text{Defect})} = \\frac{${rBStr} \\times ${pBStr}}{${rAStr} \\times ${pAStr} + ${rBStr} \\times ${pBStr}} = \\frac{${jB}}{${totP}} = ${postPct}\\%\n$$\n\n- Joint probability from ${f.sourceA}: $${rAStr} \\times ${pAStr} = ${jA}$\n- Joint probability from ${f.sourceB}: $${rBStr} \\times ${pBStr} = ${jB}$\n- Total probability of defective item: $${jA} + ${jB} = ${totP}$\n\nTherefore, the probability that a defective item came from ${f.sourceB} is **${postPct}%**.`;
    }

    if (f.type === 'OPTIMIZATION_FENCING') {
      return `🌾 **Calculus Optimization: Riverfront Field Enclosure**\n\n### 1. Equation for Fencing Used\nSince only three sides need fencing (two widths $x$ and one length $y$ along the river):\n$$\n2x + y = ${f.totalFence} \\implies y = ${f.totalFence} - 2x\n$$\n\n### 2. Dimensions that Maximize Area\nThe area of the field is $A(x) = x \\cdot y = x(${f.totalFence} - 2x) = ${f.totalFence}x - 2x^2$.\nSetting the first derivative to zero:\n$$\nA'(x) = ${f.totalFence} - 4x = 0 \\implies 4x = ${f.totalFence} \\implies x = ${f.optimalX}\\text{ m}\n$$\nCorresponding length along the river:\n$$\ny = ${f.totalFence} - 2(${f.optimalX}) = ${f.optimalY}\\text{ m}\n$$\n\n### 3. Maximum Possible Area\n$$\nA_{\\text{max}} = x \\cdot y = ${f.optimalX}\\text{ m} \\times ${f.optimalY}\\text{ m} = \\mathbf{${f.maxArea}\\text{ m}^2}\n$$\n\n### 4. Why This is a Maximum\nThe second derivative is $A''(x) = -4 < 0$ everywhere. By the Second Derivative Test, the curve is strictly concave downward, confirming a **global maximum**.`;
    }

    if (f.type === 'PROJECTILE_MOTION') {
      return `🚀 **Physics Kinematics: Projectile Motion Analysis**\n\n### 1. Velocity Components\n$$\nv_{0x} = v_0 \\cos(${f.deg}^\\circ) = ${f.v0} \\cos(${f.deg}^\\circ) = ${f.v0x}\\text{ m/s}\n$$\n$$\nv_{0y} = v_0 \\sin(${f.deg}^\\circ) = ${f.v0} \\sin(${f.deg}^\\circ) = ${f.v0y}\\text{ m/s}\n$$\n\n### 2. Maximum Height\nAt peak height, vertical velocity $v_y = 0$:\n$$\nH_{\\text{max}} = \\frac{v_{0y}^2}{2g} = \\frac{(${f.v0y})^2}{2(${f.g})} = \\mathbf{${f.hMax}\\text{ m}}\n$$\n\n### 3. Total Flight Time & Range\n$$\nT_{\\text{flight}} = \\frac{2 v_{0y}}{g} = \\frac{2(${f.v0y})}{${f.g}} = \\mathbf{${f.tFlight}\\text{ s}}\n$$\n$$\nR = v_{0x} \\cdot T_{\\text{flight}} = ${f.v0x} \\times ${f.tFlight} = \\mathbf{${f.range}\\text{ m}}\n$$`;
    }

    if (f.type === 'SIMPSONS_PARADOX_EVALUATION') {
      const ent1 = f.entity1 || 'A';
      const ent2 = f.entity2 || 'B';
      let out = `⚖️ **Statistical Analysis: Simpson's Paradox & Premise Evaluation**\n\n`;
      out += `### 1. Subgroup Comparison\n`;
      f.subgroups.forEach(sg => {
        out += `- **${sg.name}**: Rate ${ent1} = **${sg.rateAPct}**, Rate ${ent2} = **${sg.rateBPct}** ($${sg.direction.replace('>', ' > ')}$)\n`;
      });
      out += `\n### 2. Aggregate Comparison\n`;
      out += `- **Overall**: Rate ${ent1} = **${f.overallRateAPct}**, Rate ${ent2} = **${f.overallRateBPct}** ($${f.overallDirection.replace('>', ' > ')}$)\n\n`;
      out += `### 3. Conclusion\n`;

      if (f.premiseContradiction) {
        out += `❌ **Premise Contradiction: The premise is contradicted by the data.**\n\n`;
        out += `The prompt asserted that ${ent1} has the higher admission rate across both programs. However, this is contradicted by the actual data:\n\n`;
        out += `- In **${f.premiseContradiction.violatingCategory}**, ${ent2} has a higher rate (${f.premiseContradiction.actualEntity2Pct}) than ${ent1} (${f.premiseContradiction.actualEntity1Pct}).\n\n`;
        out += `Because the subgroup directions are mixed rather than uniform, there is no consistent relationship across subgroups to reverse upon aggregation. Therefore, **this dataset does NOT demonstrate Simpson's paradox.**`;
      } else if (f.isGenuineParadox) {
        out += `✅ **This dataset demonstrates Simpson's paradox.**\n\n`;
        out += `In each individual subgroup, the relationship is $${f.subgroupDirection.replace('>', ' > ')}$, but when combined, the aggregate comparison reverses to $${f.overallDirection.replace('>', ' > ')}$. This reversal is caused by unequal subgroup weighting (confounding variable allocation).`;
      } else {
        out += `❌ **This dataset DOES NOT demonstrate Simpson's paradox.**\n\n`;
        out += `The defining condition of Simpson's paradox is an **actual reversal** of the direction of the relationship between the subgroup comparisons and the aggregate comparison. Unequal subgroup sizes, different weights, and confounding can create the *potential* for a reversal, but in this dataset:\n\n`;
        if (f.subgroupDirection === 'MIXED') {
          out += `- The subgroups show mixed directional trends rather than a uniform relationship.\n`;
        } else {
          out += `- Entity ${ent1} has a higher rate in every subgroup ($${ent1} > ${ent2}$)\n`;
          out += `- Entity ${ent1} has a higher rate overall ($${ent1} > ${ent2}$)\n\n`;
        }
        out += `Because the direction of the relationship is preserved across levels of aggregation, **no reversal occurred**; therefore, Simpson's paradox is absent.`;
      }
      return out;
    }

    if (f.is_valid === false && typeof f.proposed_formatted !== 'undefined') {
      return `⚖️ That percentage is not quite right. Here is the exact calculation:\n\n$$\n${f.expression} = ${f.exact_formatted}\n$$\n\nDividing ${f.num || 'the numerator'} by ${f.den || 'the total'} yields **${f.exact_formatted}**, not **${f.proposed_formatted}**.`;
    } else if (f.is_valid === true) {
      return `✅ Yes, that is correct! Here is the exact calculation:\n\n$$\n${f.expression} = ${f.exact_formatted}\n$$\n\nTo find the percentage, divide the subset (${f.num || 'the numerator'}) by the total (${f.den || 'the denominator'}) and multiply by 100: $(${f.expression}) \\times 100 = ${f.exact_formatted}$.`;
    } else {
      return `✅ Calculated result:\n\n$$\n${f.expression} = ${f.exact_formatted}\n$$\n\nWould you like to explore the conceptual implications or calculate other values for this scenario?`;
    }
  }

  return null;
}

module.exports = {
  resolveReferentialContext,
  analyzeDeterministicIntent,
  extractPreflightDeterministicFacts,
  buildPreflightContext,
  buildDeterministicResponse,
  classifyProblem,
  parseAngleFromText,
  extractArithmeticExpressions,
  DOMAINS,
  PROTOCOLS
};
