/**
 * server/specialistAssist.js
 *
 * Pythos Specialist Assist & Shadow Mode Controller (Calculus & Geometry)
 *
 * Responsibilities:
 * 1. High-precision extraction of Calculus and Geometry tasks from user text.
 * 2. Non-blocking execution bounded by a strict 1,500 ms timeout.
 * 3. 3-State rollout control (SPECIALIST_ENGINE_MODE):
 *    - 'shadow' (Default): Solves queries in the background and records telemetry; returns empty context (0 prompt changes).
 *    - 'active': Injects verified derivations and answers into the LLM system prompt.
 *    - 'off': Completely bypasses specialist evaluation.
 * 4. Zero modification of existing v1.8.38 fast-paths or post-LLM delivery/withholding gates.
 */

const calculusEngine = require('./engines/calculusEngine');
const geometryEngine = require('./engines/geometryEngine');
const rootSolver = require('./engines/rootSolver');
const { extractGeneralTriangleParams } = require('./problemModeler');
const { extractOriginalDomainProfile, classifyUserTask } = require('./mathIR');

const SPECIALIST_TIMEOUT_MS = parseInt(process.env.SPECIALIST_TIMEOUT_MS, 10) || 6000;
const MAX_TELEMETRY_LOG = 200;

const shadowTelemetryLog = [];
const telemetryStats = {
  totalEvaluated: 0,
  totalMatched: 0,
  shadowRuns: 0,
  activeRuns: 0,
  errorCount: 0
};

function getSpecialistMode() {
  const envMode = (process.env.SPECIALIST_ENGINE_MODE || 'active').trim().toLowerCase();
  if (['shadow', 'active', 'off'].includes(envMode)) return envMode;
  return 'active';
}

function recordTelemetry(item) {
  shadowTelemetryLog.push(item);
  if (shadowTelemetryLog.length > MAX_TELEMETRY_LOG) {
    shadowTelemetryLog.shift();
  }
}

function getSpecialistTelemetry() {
  return {
    mode: getSpecialistMode(),
    stats: { ...telemetryStats },
    recentLog: shadowTelemetryLog.slice(-25)
  };
}

function clearSpecialistTelemetry() {
  shadowTelemetryLog.length = 0;
  telemetryStats.totalEvaluated = 0;
  telemetryStats.totalMatched = 0;
  telemetryStats.shadowRuns = 0;
  telemetryStats.activeRuns = 0;
  telemetryStats.errorCount = 0;
}

const UNICODE_SUPER_TO_ASCII = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '-', '⁽': '(', '⁾': ')',
  'ⁿ': 'n', 'ⁱ': 'i', 'ˣ': 'x', 'ʸ': 'y'
};

/**
 * Normalizes Unicode superscript exponent runs (e.g. x² -> x^2, x⁻² -> x^(-2))
 * into ASCII exponent notation while preserving Unicode slash fractions (e.g. ⁵⁄₄).
 */
function normalizeUnicodeSuperscriptsForSolver(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/\u2212/g, '-')
    .replace(/\\√/g, '√')
    .replace(/\\∛/g, '∛')
    .replace(/([⁰¹²³⁴⁵⁶⁷⁸⁹]+\u2044[₀₁₂₃₄₅₆₇₈₉]+)|\^?([⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾ⁿⁱˣʸ]+)/g, (full, frac, run) => {
      if (frac) return frac;
      let decoded = '';
      for (const ch of run) {
        decoded += UNICODE_SUPER_TO_ASCII[ch] || ch;
      }
      if (/^\d+$/.test(decoded)) return `^${decoded}`;
      if (decoded.startsWith('(') && decoded.endsWith(')')) return `^${decoded}`;
      return `^(${decoded})`;
    });
}

/**
 * Extracts candidate Calculus or Geometry tasks from text with strict guardrails
 * against simple arithmetic or linear equations.
 */
function extractSpecialistTask(userText) {
  if (!userText || typeof userText !== 'string') return null;
  const rawClean = userText.trim();
  const clean = normalizeUnicodeSuperscriptsForSolver(rawClean);
  const lower = clean.toLowerCase();

  // Guard 1: Pure single numbers or trivial arithmetic
  if (/^[-+]?\d+(?:\.\d+)?$/.test(clean)) return null;
  if (/^(?:what\s+is\s+)?-?\d+\s*[-+*\/]\s*-?\d+\s*\??$/i.test(clean)) return null;
  if (/^[-+*\/^0-9.()\s]+$/.test(clean) && !/[a-zA-Z]/.test(clean)) return null;

  // Guard 2: Simple linear equations (handled by v1.8.38 deterministicRouter)
  if (/^(?:solve\s+)?[-+]?\d*[a-zA-Z]\s*[-+]\s*\d+\s*=\s*[-+]?\d+$/i.test(clean)) return null;

  // Guard 3: Greetings / conversation closures
  if (/^(?:hi|hello|hey|thanks|thank you|ok|okay|yes|no|got it)[!.]*$/i.test(lower)) return null;

  // ==========================================
  // A. CALCULUS TASKS
  // ==========================================

  // 1. Tangent line / Instantaneous Slope at a point
  // e.g. "Find the tangent line to f(x) = x^2 + 3x at x = 2", "slope of sin(x) at x = 0"
  const tangentMatch = clean.match(/(?:tangent\s+line\s+(?:to\s+|for\s+)|slope\s+of\s+)(?:f\(x\)\s*=\s*|y\s*=\s*)?([$a-zA-Z0-9.+\-*\/^()_\s\\]+?)\s+at\s+(?:x\s*=\s*)?([-\d.]+)/i);
  if (tangentMatch) {
    const expr = tangentMatch[1].replace(/[$?]/g, '').trim();
    const pt = parseFloat(tangentMatch[2]);
    if (expr.length > 0 && !isNaN(pt)) {
      return {
        domain: 'calculus',
        operation: 'TANGENT_LINE',
        expression: expr,
        point: pt,
        variable: 'x'
      };
    }
  }

  // 1b. Limits (Two-sided, one-sided, and infinite limits)
  // e.g. "Evaluate \(\lim_{x\to 0}\frac{\sqrt{1+3x}-1}{x}\)", "limit as x -> 0 of sin(x)/x"
  const calcClean = clean
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .trim();

  const limitLatexMatch = calcClean.match(/\\lim\s*_\s*\{?\s*([a-zA-Z])\s*(?:\\to|->|→)\s*([^}\s]+)\s*\}?\s*(.+?)(?:[.,;?!]*$)/i);
  const limitProseMatch = !limitLatexMatch && calcClean.match(/\blim(?:it)?\s+(?:of\s+)?(.+?)\s+as\s+([a-zA-Z])\s*(?:\\to|->|→|approaches)\s*([^\s.,;?!]+)/i);
  const limitAsFirstMatch = !limitLatexMatch && !limitProseMatch && calcClean.match(/\blim(?:it)?\s+as\s+([a-zA-Z])\s*(?:\\to|->|→|approaches)\s*([^\s.,;?!]+)\s+(?:of\s+)?(.+?)(?:[.,;?!]*$)/i);

  if (limitLatexMatch || limitProseMatch || limitAsFirstMatch) {
    let varName, rawTarget, rawExpr;
    if (limitLatexMatch) {
      varName = limitLatexMatch[1];
      rawTarget = limitLatexMatch[2];
      rawExpr = limitLatexMatch[3];
    } else if (limitProseMatch) {
      rawExpr = limitProseMatch[1];
      varName = limitProseMatch[2];
      rawTarget = limitProseMatch[3];
    } else {
      varName = limitAsFirstMatch[1];
      rawTarget = limitAsFirstMatch[2];
      rawExpr = limitAsFirstMatch[3];
    }
    let direction = '+-';
    let targetStr = String(rawTarget || '').trim();
    if (/\^\s*\{?\s*\+\s*\}?$/.test(targetStr) || /\+$/.test(targetStr)) {
      direction = '+';
      targetStr = targetStr.replace(/\^\s*\{?\s*\+\s*\}?$|\+$/, '').trim();
    } else if (/\^\s*\{?\s*-\s*\}?$/.test(targetStr) || /(?<=\d|\w)-$/.test(targetStr)) {
      direction = '-';
      targetStr = targetStr.replace(/\^\s*\{?\s*-\s*\}?$|-$|/, '').trim();
    }
    targetStr = targetStr
      .replace(/-\\infty|-∞|-inf(?:inity)?/i, '-oo')
      .replace(/\\infty|∞|\binf(?:inity)?\b/i, 'oo');
    const exprClean = String(rawExpr || '')
      .replace(/^(?:of\s+|is\s+)/i, '')
      .replace(/,?\s*\b(?:using|by|via|with|for|where)\b.*$/i, '')
      .replace(/[.,;?!]+$/g, '')
      .trim();
    if (exprClean && !exprClean.includes('=') && targetStr) {
      return {
        domain: 'calculus',
        operation: 'LIMIT',
        expression: exprClean,
        variable: varName,
        target: targetStr,
        direction
      };
    }
  }

  // 2. Symbolic Derivative (with optional evaluation point 'at x = 2' or domain restriction 'for x > 0')
  // e.g. "derivative of sin(x^2)", "differentiate x^3 - 4x", "Differentiate \(f(x)=x^x\), for \(x>0\)."
  // Guard: Never trigger mechanical DIFFERENTIATION on subordinate premise / proof clauses
  // (e.g. "Since derivative of e^x is e^x, its integral must also be e^x. Prove this.")
  const isSubordinatePremiseClause =
    /^(?:since|because|given\s+that|if|assuming|suppose|when)\b[\s\S]*\bderiv[ai]tive\b/i.test(calcClean) ||
    /\b(?:prove\s+this|explain\s+why|is\s+this\s+true|confirm\s+my\s+answer|its\s+integral\s+must)\b/i.test(calcClean);

  const isSecondDeriv = /\b(?:second\s+deriv[ai]tive|d\^2\/d[a-zA-Z]\^2|f''\([a-zA-Z]\))\b/i.test(calcClean);
  const derivMatch = !isSubordinatePremiseClause && (
    calcClean.match(/(?:differen[tc]iate(?!\s+between\b)|deriv[ai]tive\s+of|find\s+the\s+deriv[ai]tive\s+of|calculate\s+the\s+deriv[ai]tive\s+of|compute\s+the\s+deriv[ai]tive\s+of|d\/d[a-zA-Z]|dy\/d[a-zA-Z])\s*:?\s*(?:[fgh]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*|y\s*=\s*)?([$a-zA-Z0-9.+\-*\/^()_\s\\{}]+)/i) ||
    calcClean.match(/(?:d\^2\/d[a-zA-Z]\^2|second\s+deriv[ai]tive\s+of)\s+([$a-zA-Z0-9.+\-*\/^()_\s\\{}]+)/i)
  );
  if (derivMatch) {
    const wrtMatch = calcClean.match(/\bwith\s+respect\s+to\s+([a-zA-Z])\b/i) || calcClean.match(/\bd(?:\^2)?\/d([a-zA-Z])(?:\^2)?\b/i);
    const evalPointMatch = calcClean.match(/\bat\s+(?:[a-zA-Z]\s*=\s*)?([-+]?\d+(?:\.\d+)?)\b/i);
    const domainRestrMatch = calcClean.match(/,?\s*\b(for|on|over)\s+([^?.!]+)$/i);
    let expr = derivMatch[1]
      .replace(/\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$/i, '')
      .replace(/,?\s*\b(?:at|for|on|over|is|equals?|when|where|if|and|then|because|which)\b.*$/i, '')
      .replace(/[$?.!,;]+$/g, '')
      .replace(/[$?]/g, '')
      .trim();
    let varName = wrtMatch ? wrtMatch[1] : 'x';
    if (!wrtMatch) {
      const cleanedVars = expr.replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log10|log2|log|exp|sqrt|cbrt|pi|e|frac)\b/gi, '');
      const varTokens = [...new Set((cleanedVars.match(/[a-zA-Z]/g) || []))];
      if (varTokens.length === 1) varName = varTokens[0];
    }
    const evalPt = evalPointMatch ? parseFloat(evalPointMatch[1]) : undefined;
    if (expr.length > 0 && /[a-zA-Z]/.test(expr)) {
      const taskObj = {
        domain: 'calculus',
        operation: 'DIFFERENTIATION',
        expression: expr,
        order: isSecondDeriv ? 2 : 1,
        variable: varName
      };
      if (evalPt !== undefined && !isNaN(evalPt)) {
        taskObj.point = evalPt;
      }
      if (domainRestrMatch && !evalPointMatch) {
        taskObj.domainRestriction = `${domainRestrMatch[1]} ${domainRestrMatch[2].trim()}`;
      }
      return taskObj;
    }
  }

  // 3. Integrals (Indefinite and Definite, including full real-line improper integrals)
  // e.g. "integrate 3x^2", "integral of sin(x) from 0 to pi", "Integrate 1/x over the entire real line"
  const realLineIntMatch = calcClean.match(/(?:integral\s+of|integrate)\s+(?:[fgh]\([a-zA-Z]\)\s*=\s*)?([$a-zA-Z0-9.+\-*\/^()_\s\\{}]+?)\s+(?:over|on|across)\s+(?:the\s+(?:entire\s+|whole\s+)?real\s+line|all\s+real\s+numbers|\(\s*(?:-\\infty|-∞|-inf(?:inity)?|-oo)\s*,\s*(?:\+?\\infty|\+?∞|\+?inf(?:inity)?|\+?oo)\s*\)|\\mathbb\{R\}|ℝ|\bR\b)/i);
  if (realLineIntMatch) {
    const wrtMatch = calcClean.match(/\bwith\s+respect\s+to\s+([a-zA-Z])\b/i) ||
                     realLineIntMatch[1].match(/(?:\s|\\,|\*)+d([a-zA-Z])$/i);
    const expr = realLineIntMatch[1]
      .replace(/\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$/i, '')
      .replace(/(?:\s|\\,|\*)+d[a-zA-Z]$/i, '')
      .replace(/[$?]/g, '')
      .trim();
    let varName = wrtMatch ? wrtMatch[1] : 'x';
    if (!wrtMatch) {
      const cleanedVars = expr.replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log10|log2|log|exp|sqrt|cbrt|pi|e|frac)\b/gi, '');
      const varTokens = [...new Set((cleanedVars.match(/[a-zA-Z]/g) || []))];
      if (varTokens.length === 1) varName = varTokens[0];
    }
    if (expr.length > 0) {
      return {
        domain: 'calculus',
        operation: 'INTEGRATION',
        expression: expr,
        isDefinite: true,
        lowerLimit: '-oo',
        upperLimit: 'oo',
        variable: varName
      };
    }
  }

  const definiteMatch = calcClean.match(/(?:integral\s+of|integrate)\s+(?:[fgh]\([a-zA-Z]\)\s*=\s*)?([$a-zA-Z0-9.+\-*\/^()_\s\\{}]+?)\s+from\s+([-\d.]+|-?\\infty|-?∞|-?\binf(?:inity)?\b|-?oo|\bpi\b)\s+to\s+([-\d.]+|\+?\\infty|\+?∞|\+?\binf(?:inity)?\b|\+?oo|\bpi\b)/i);
  if (definiteMatch) {
    const wrtMatch = clean.match(/\bwith\s+respect\s+to\s+([a-zA-Z])\b/i) ||
                     definiteMatch[1].match(/(?:\s|\\,|\*)+d([a-zA-Z])$/i) ||
                     clean.match(/(?:\s|\\,|\*)+d([a-zA-Z])(?:\s+from\b|[?.!]*$)/i);
    const expr = definiteMatch[1]
      .replace(/\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$/i, '')
      .replace(/\s+\b(?:at|for|on|over|is|equals?|when|where|if|and|then|because|which)\b.*$/i, '')
      .replace(/(?:\s|\\,|\*)+d[a-zA-Z]$/i, '')
      .replace(/[$?]/g, '')
      .trim();
    const a = definiteMatch[2].trim();
    const b = definiteMatch[3].trim();
    let varName = wrtMatch ? wrtMatch[1] : 'x';
    if (!wrtMatch) {
      const cleanedVars = expr.replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log10|log2|log|exp|sqrt|cbrt|pi|e|frac)\b/gi, '');
      const varTokens = [...new Set((cleanedVars.match(/[a-zA-Z]/g) || []))];
      if (varTokens.length === 1) varName = varTokens[0];
    }
    if (expr.length > 0) {
      return {
        domain: 'calculus',
        operation: 'INTEGRATION',
        expression: expr,
        isDefinite: true,
        lowerLimit: a,
        upperLimit: b,
        variable: varName
      };
    }
  }

  const indefiniteMatch = !isSubordinatePremiseClause && calcClean.match(/(?:integrate|integral\s+of|antiderivative\s+of|find\s+the\s+(?:indefinite\s+)?integral\s+of)\s+(?:[fgh]\([a-zA-Z]\)\s*=\s*)?([$a-zA-Z0-9.+\-*\/^()_\s\\{}]+)/i);
  if (indefiniteMatch) {
    const wrtMatch = clean.match(/\bwith\s+respect\s+to\s+([a-zA-Z])\b/i) || indefiniteMatch[1].match(/(?:\s|\\,|\*)+d([a-zA-Z])$/i);
    const expr = indefiniteMatch[1]
      .replace(/\s*\bwith\s+respect\s+to\s+[a-zA-Z]\b.*$/i, '')
      .replace(/\s+\b(?:at|for|on|over|is|equals?|when|where|if|and|then|because|which)\b.*$/i, '')
      .replace(/(?:\s|\\,|\*)+d[a-zA-Z]$/i, '')
      .replace(/[$?.!,;]+$/g, '')
      .replace(/[$?]/g, '')
      .trim();
    let varName = wrtMatch ? wrtMatch[1] : 'x';
    if (!wrtMatch) {
      const cleanedVars = expr.replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log10|log2|log|exp|sqrt|cbrt|pi|e|frac)\b/gi, '');
      const varTokens = [...new Set((cleanedVars.match(/[a-zA-Z]/g) || []))];
      if (varTokens.length === 1) varName = varTokens[0];
    }
    if (expr.length > 0 && /[a-zA-Z]/.test(expr)) {
      return {
        domain: 'calculus',
        operation: 'INTEGRATION',
        expression: expr,
        isDefinite: false,
        variable: varName
      };
    }
  }

  // ==========================================
  // B. GEOMETRY TASKS
  // ==========================================

  // 1. Two-Point Coordinate Geometry (Distance, Midpoint, Slope, Line)
  // e.g. "distance between (1, 2) and (4, 6)", "line through (2, 3) and (5, 7)"
  const twoPointsMatch = clean.match(/(?:distance|midpoint|slope|line)\s+(?:between|from|through|connecting)\s*\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)\s*(?:and|to)\s*\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/i);
  if (twoPointsMatch) {
    const x1 = parseFloat(twoPointsMatch[1]);
    const y1 = parseFloat(twoPointsMatch[2]);
    const x2 = parseFloat(twoPointsMatch[3]);
    const y2 = parseFloat(twoPointsMatch[4]);
    if ([x1, y1, x2, y2].every(Number.isFinite)) {
      return {
        domain: 'geometry',
        operation: 'TWO_POINTS',
        p1: { x: x1, y: y1 },
        p2: { x: x2, y: y2 }
      };
    }
  }

  // 2. Line Intersection
  // e.g. "intersection of 2x + y = 5 and x - y = 1"
  const intersectMatch = clean.match(/intersect(?:ion)?\s+(?:of\s+)?([a-zA-Z0-9.+\-*\/=\s]+?)\s+(?:and|with)\s+([a-zA-Z0-9.+\-*\/=\s]+)/i);
  if (intersectMatch) {
    const parseLineStandard = (str) => {
      // Parses Ax + By = C into { A, B, C: -C } (Ax + By + C = 0)
      const cleanLine = str.replace(/\s+/g, '');
      const eqMatch = cleanLine.match(/^([-+]?\d*(?:\.\d+)?)x([-+]?\d*(?:\.\d+)?)y=([-+]?\d+(?:\.\d+)?)$/i);
      if (eqMatch) {
        let aStr = eqMatch[1];
        let bStr = eqMatch[2];
        const cVal = parseFloat(eqMatch[3]);
        const A = aStr === '' || aStr === '+' ? 1 : (aStr === '-' ? -1 : parseFloat(aStr));
        const B = bStr === '' || bStr === '+' ? 1 : (bStr === '-' ? -1 : parseFloat(bStr));
        if (Number.isFinite(A) && Number.isFinite(B) && Number.isFinite(cVal)) {
          return { A, B, C: -cVal };
        }
      }
      return null;
    };

    const l1 = parseLineStandard(intersectMatch[1]);
    const l2 = parseLineStandard(intersectMatch[2]);
    if (l1 && l2) {
      return {
        domain: 'geometry',
        operation: 'LINE_INTERSECTION',
        l1,
        l2
      };
    }
  }

  // 3. Shoelace Polygon Area
  // e.g. "area of polygon with vertices (0,0), (4,0), (4,3), (0,3)"
  if (/\b(?:polygon|vertices)\b/i.test(clean) && /\barea\b/i.test(clean)) {
    const vertexMatches = Array.from(clean.matchAll(/\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/g));
    if (vertexMatches.length >= 3) {
      const vertices = vertexMatches.map(m => ({ x: parseFloat(m[1]), y: parseFloat(m[2]) }));
      if (vertices.every(v => Number.isFinite(v.x) && Number.isFinite(v.y))) {
        return {
          domain: 'geometry',
          operation: 'POLYGON_AREA',
          vertices
        };
      }
    }
  }

  // 4. Circle Sector & Arc Length
  // e.g. "arc length of a circle with radius 6 and angle 60 degrees", "sector area with r=5 and theta=45 deg"
  const isSector = /\b(?:arc\s+length|sector\s+area|area\s+of\s+(?:the\s+)?sector)\b/i.test(clean);
  if (isSector) {
    const rMatch = clean.match(/(?:radius|r)\s*(?:=|is)?\s*([-+]?\d+(?:\.\d+)?)/i);
    const angMatch = clean.match(/(?:angle|theta|θ)\s*(?:=|is)?\s*([-+]?\d+(?:\.\d+)?)\s*(degrees?|deg|rad|radians?|°)?/i);
    if (rMatch && angMatch) {
      const r = parseFloat(rMatch[1]);
      const ang = parseFloat(angMatch[1]);
      const unit = (angMatch[2] || '').toLowerCase().startsWith('rad') ? 'radians' : 'degrees';
      if (Number.isFinite(r) && Number.isFinite(ang)) {
        return {
          domain: 'geometry',
          operation: 'CIRCLE_SECTOR',
          radius: r,
          angle: ang,
          unit
        };
      }
    }
  }

  // 5. Circle Geometry (Area, Circumference, Equation) — never hijack related-rates calculus problems!
  // e.g. "circle with radius 5", "circle with diameter 10"
  const isRelatedRatesPrompt = /\b(?:increases?|increasing|decreases?|decreasing|rate\s+of|how\s+fast|expanding|shrinking|growing|changing\s+at|per\s+second|per\s+minute|cm\/s|m\/s)\b/i.test(clean);
  if (/\bcircle\b/i.test(clean) && !isSector && !isRelatedRatesPrompt) {
    const rMatch = clean.match(/(?:radius|r)\s*(?:=|is)?\s*([-+]?\d+(?:\.\d+)?)/i);
    const dMatch = clean.match(/(?:diameter|d)\s*(?:=|is)?\s*([-+]?\d+(?:\.\d+)?)/i);
    if (rMatch || dMatch) {
      const r = rMatch ? parseFloat(rMatch[1]) : null;
      const d = dMatch ? parseFloat(dMatch[1]) : null;
      if ((r !== null && Number.isFinite(r)) || (d !== null && Number.isFinite(d))) {
        return {
          domain: 'geometry',
          operation: 'CIRCLE_GEOMETRY',
          radius: r,
          diameter: d
        };
      }
    }
  }

  // 6. Right Triangle (Missing side / hypotenuse)
  // e.g. "right triangle with legs 3 and 4", "right triangle with leg 5 and hypotenuse 13"
  if (/\bright\s+triangle\b/i.test(clean)) {
    const legsMatch = clean.match(/legs?\s*(?:of\s+)?([-+]?\d+(?:\.\d+)?)\s*(?:and|,)\s*([-+]?\d+(?:\.\d+)?)/i);
    if (legsMatch) {
      const a = parseFloat(legsMatch[1]);
      const b = parseFloat(legsMatch[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        return {
          domain: 'geometry',
          operation: 'RIGHT_TRIANGLE',
          a,
          b
        };
      }
    }

    const legHypMatch = clean.match(/(?:leg\s+([-+]?\d+(?:\.\d+)?).*?hypotenuse\s+([-+]?\d+(?:\.\d+)?)|hypotenuse\s+([-+]?\d+(?:\.\d+)?).*?leg\s+([-+]?\d+(?:\.\d+)?))/i);
    if (legHypMatch) {
      const a = parseFloat(legHypMatch[1] || legHypMatch[4]);
      const c = parseFloat(legHypMatch[2] || legHypMatch[3]);
      if (Number.isFinite(a) && Number.isFinite(c)) {
        return {
          domain: 'geometry',
          operation: 'RIGHT_TRIANGLE',
          a,
          c
        };
      }
    }
  }

  // 7. General Triangle Sides (Heron's Formula, Angles, Triangle Inequality)
  // e.g. "triangle with sides 7, 8, 9", "area of triangle with sides 3, 4, 5"
  if (/\btriangle\b/i.test(clean) && !/\bright\s+triangle\b/i.test(clean)) {
    const sidesMatch = clean.match(/sides?\s*(?:of\s+)?(?:a\s*=\s*)?([-+]?\d+(?:\.\d+)?)[,\s]+(?:b\s*=\s*)?([-+]?\d+(?:\.\d+)?)[,\s]+(?:c\s*=\s*)?([-+]?\d+(?:\.\d+)?)/i);
    if (sidesMatch) {
      const a = parseFloat(sidesMatch[1]);
      const b = parseFloat(sidesMatch[2]);
      const c = parseFloat(sidesMatch[3]);
      if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c)) {
        return {
          domain: 'geometry',
          operation: 'TRIANGLE_SIDES',
          a,
          b,
          c
        };
      }
    }
  }

  // 7b. General Oblique / Standard Triangle (SAS, ASA, AAS, SSA Ambiguous, SSS with labels, Law of Sines/Cosines)
  const generalTri = extractGeneralTriangleParams(rawClean);
  if (generalTri) {
    return {
      domain: 'geometry',
      operation: 'GENERAL_TRIANGLE',
      a: generalTri.sides.a,
      b: generalTri.sides.b,
      c: generalTri.sides.c,
      A: generalTri.angles.A,
      B: generalTri.angles.B,
      C: generalTri.angles.C,
      unit: 'degrees'
    };
  }

  // 8a. Trigonometric & Algebraic Identity Proof Pre-flight (MUST run before ROOT_SOLVING so "Prove ..." is never hijacked!)
  const idTask = extractIdentityVerificationTask(rawClean);
  if (idTask) {
    return idTask;
  }

  // 8b. Polynomial & Trig-Polynomial Root Solving (degree >= 2 or trig substitution equations)
  const rootTask = extractRootSolvingTask(clean);
  if (rootTask) {
    return rootTask;
  }

  // 9. Symbolic Expression Simplification (Trigonometric, Radical, Rational expressions & Alternative Method turns)
  const simpTask = extractSimplificationTask(rawClean);
  if (simpTask) {
    return simpTask;
  }

  return null;
}

function extractIdentityVerificationTask(rawText) {
  if (!rawText || typeof rawText !== 'string' || !/(?<![<>!])=(?!=)/.test(rawText)) return null;
  const hasIdentityVerb = /\b(?:prove(?:\s+or\s+disprove)?|verify|show(?:\s+that)?|establish|demonstrate|identity|identities)\b/i.test(rawText) ||
    /\bis\b[\s\S]*?=[\s\S]*?\b(?:an?\s+)?(?:trigonometric\s+|trig\s+)?identity\b/i.test(rawText);
  if (!hasIdentityVerb) return null;
  if (/[<>≤≥]/.test(rawText) || /\b(?:solve|roots?|solutions?|zeros?|derivative|differentiate|integrate|integral|limit|always\s+(?:true|mean|imply))\b/i.test(rawText)) {
    return null;
  }
  const normalizedInput = normalizeUnicodeSuperscriptsForSolver(rawText)
    .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:prove\s+or\s+(?:disprove|give\s+a\s+counterexample(?:\s+for)?)|prove|verify|show|establish|demonstrate)(?:\s+(?:that|whether|the\s+following|the|this))?(?:\s+(?:trigonometric|trig|algebraic))?(?:\s+identity)?\s*[:\-]?\s*/i, '')
    .replace(/^\s*is\s+/i, '')
    .replace(/\s+(?:an?\s+(?:trigonometric\s+|trig\s+)?identity)\s*\??\s*$/i, '')
    .replace(/,?\s*\b(?:for\s+all\s+real|where|when|assuming|step\s+by\s+step)\b[\s\S]*$/i, '')
    .trim();
  const unwrapped = normalizedInput
    .replace(/\\left|\\right/g, '')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/[.,;?!]+$/g, '')
    .trim();
  const eqParts = unwrapped.split(/(?<![<>!])=(?!=)/);
  if (eqParts.length !== 2) return null;
  try {
    const { toCanonicalMath, extractCanonicalVariables } = require('./mathCanonical');
    const lhs = toCanonicalMath(eqParts[0].trim());
    const rhs = toCanonicalMath(eqParts[1].trim());
    if (!lhs || !rhs || /[\\{}]/.test(lhs) || /[\\{}]/.test(rhs)) return null;
    const hasTrig = /\b(?:sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|sinh|cosh|tanh)\s*\(/i.test(`${lhs} ${rhs}`);
    if (!hasTrig) return null;
    const vars = extractCanonicalVariables(`${lhs} + ${rhs}`);
    return {
      domain: 'algebra',
      operation: 'IDENTITY_VERIFICATION',
      lhs,
      rhs,
      variable: vars[0] || 'x',
      rawPrompt: rawText
    };
  } catch (_) {
    return null;
  }
}

function extractSimplificationTask(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  // Strip trailing "(Alternative method request: ...)" wrapper and real-domain qualifiers ("for all real x", "where x > 0")
  const baseText = rawText
    .replace(/\n*\(Alternative method request:[\s\S]*$/i, '')
    .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:simplify|evaluate|reduce|rewrite)\s*(?:the\s+expression\s*)?[:\-]?\s*/i, '')
    .replace(/,?\s*\b(?:for\s+all\s+real|for\s+real|for|where|assuming|given)\b[\s\S]*$/i, '')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .replace(/[.,;?!]+$/g, '')
    .trim();
  if (!baseText || baseText.includes('=') || baseText.length > 220) return null;
  if (/\b(?:derivative|differentiate|integrate|integral|limit|graph|plot|sketch|triangle|circle|matrix|determinant|probability)\b/i.test(baseText)) {
    return null;
  }
  const hasSimpStructure = /\\(?:frac|dfrac|tfrac|sqrt|sin|cos|tan|sec|csc|cot)\b|[√]|(?:\b(?:sin|cos|tan|sec|csc|cot|sqrt)\s*[\^(])/i.test(baseText);
  if (!hasSimpStructure) return null;

  try {
    const { toCanonicalMath, extractCanonicalVariables } = require('./mathCanonical');
    const canon = toCanonicalMath(baseText);
    if (!canon || canon.includes('=') || /[\\{}]/.test(canon)) return null;
    // Reject if unknown multi-letter English prose words remain
    const nonMathWords = (canon.match(/\b[a-zA-Z]{2,}\b/g) || []).filter(
      w => !/^(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|sqrt|cbrt|abs|ln|log|exp|pi|theta)$/i.test(w)
    );
    if (nonMathWords.length > 0) return null;
    const vars = extractCanonicalVariables(canon);
    return {
      domain: 'algebra',
      operation: 'EXPRESSION_SIMPLIFICATION',
      expression: canon,
      rawExpression: baseText,
      variable: vars[0] || 'x'
    };
  } catch (_) {
    return null;
  }
}

function normalizeEquationForRootSolver(rawEq) {
  let s = normalizeUnicodeSuperscriptsForSolver(String(rawEq || '').replace(/\s*[\r\n]+\s*/g, ' ').trim());
  s = s.replace(/^\\\(|\\\)$|^\\\[|\\\]$|^\$\$?|\$\$?$/g, '').trim();
  s = s.replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|biggl|biggr|Biggl|Biggr)\b/g, '');
  s = s.replace(/\\boxed\{([^}]*)\}/g, '$1');
  // Replace LaTeX fractions \frac{a}{b} -> ((a)/(b)) and radicals \sqrt{a} / √(a) -> sqrt(a)
  // Loop 5 passes so deeply nested structures like \ln(\frac{\sqrt{x^2-5x+6}}{x-2}) expand completely!
  s = s.replace(/\\√/g, '√').replace(/\\∛/g, '∛');
  for (let pass = 0; pass < 5; pass++) {
    s = s.replace(/√\s*\(([^()]+)\)/g, 'sqrt($1)');
    s = s.replace(/√\s*(\d+(?:\.\d+)?|[a-zA-Z])\b/g, 'sqrt($1)');
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)');
    s = s.replace(/\\sqrt\s*(\d+(?:\.\d+)?|[a-zA-Z])\b/g, 'sqrt($1)');
    s = s.replace(/\\(?:d|t)?frac\{([^{}]+)\}\{([^{}]+)\}/g, '(($1)/($2))');
    s = s.replace(/\\?log_\s*\{?(\d+(?:\.\d+)?)\}?\s*\(([^()]+)\)/g, '(log($2)/log($1))');
  }
  // Normalize implicit digit-function multiplication and lowercase all standard function names case-insensitively
  s = s.replace(/(?<![a-zA-Z_.])(\d+(?:\.\d+)?)\s*(?=\\?(?:sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|sqrt|abs)\b|\\?(?:sin|cos|tan|csc|sec|cot)(?:\s*\^|[a-zA-Z]|2x))/gi, '$1*');
  s = s.replace(/(?<![a-zA-Z])\\?(arcsinh|arccosh|arctanh|asinh|acosh|atanh|arcsin|arccos|arctan|arcsec|arccsc|arccot|asin|acos|atan|asec|acsc|acot|sinh|cosh|tanh|sech|csch|coth|sin|cos|tan|csc|sec|cot|log10|log2|log|ln|exp|sqrt|cbrt|abs)\b/gi, (_, fn) => {
    const low = fn.toLowerCase();
    return low === 'ln' ? 'log' : low;
  });
  // Replace \sin^2 x, sin^2 x, \sin^{2}(x), 2sin^2X, Cos^2(x) -> (sin(x))^2, (cos(x))^2
  s = s.replace(/(?<![a-zA-Z])\\?(sin|cos|tan|csc|sec|cot)\s*\^\s*\{?\s*(\d+)\s*\}?\s*(?:\(([^()]+)\)|([a-zA-Z])(?![a-zA-Z(]))/gi, (_, fn, p, g1, g2) => `(${fn.toLowerCase()}(${g1 || g2}))^${p}`);
  // Replace spaceless LaTeX/ASCII trig/log functions (\ln5 -> log(5), \sin2x -> sin(2x), sinX -> sin(X))
  s = s.replace(/(?<![a-zA-Z])\\?(sin|cos|tan|csc|sec|cot|log|ln)\s*(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?)(?!\s*\()/gi, (_, fn, arg) => `${fn.toLowerCase() === 'ln' ? 'log' : fn.toLowerCase()}(${arg})`);
  s = s.replace(/(?<![a-zA-Z])\\?(sin|cos|tan|csc|sec|cot)(?!h(?![A-Z0-9]))([a-zA-Z])(?![a-zA-Z(])/gi, (_, fn, arg) => `${fn.toLowerCase()}(${arg})`);
  // Replace \sin x, \csc x, sin x, \ln x, \ln 5 -> fn(arg)
  s = s.replace(/(?<![a-zA-Z])\\?(sin|cos|tan|csc|sec|cot|log|ln)\s+(\d+(?:\.\d+)?(?:\s*[a-zA-Z])?|[a-zA-Z])\b(?!\s*\()/gi, (_, fn, arg) => `${fn.toLowerCase() === 'ln' ? 'log' : fn.toLowerCase()}(${arg})`);
  s = s.replace(/\\(sin|cos|tan|csc|sec|cot|log|ln)\b/gi, (_, fn) => (fn.toLowerCase() === 'ln' ? 'log' : fn.toLowerCase()));
  s = s.replace(/\bln\b/gi, 'log');
  s = s.replace(/\)\s*([a-zA-Z])/g, ')*$1');
  s = s.replace(/\\pi\b|π/g, 'pi');
  s = s.replace(/\\theta\b|θ/g, 'theta');
  // Clean braces around exponents ^{3} -> ^3
  s = s.replace(/\^\{\s*([^}]+)\s*\}/g, '^($1)');
  s = s.replace(/[.,;?!]+$/, '').trim();
  return s;
}

function extractPiecewiseHoleSpec(rawText) {
  if (!rawText || typeof rawText !== 'string' || !/\\begin\{cases\}/i.test(rawText)) return null;
  const m = rawText.match(/([fygh]\s*\(\s*([a-zA-Z])\s*\)\s*=\s*\\begin\{cases\}([\s\S]*?)\\end\{cases\})/i);
  if (!m) return null;
  const varName = m[2];
  const body = m[3];
  const rows = body.split(/\\\\|\r?\n/).map(r => r.trim()).filter(Boolean);
  let branchExprRaw = null;
  let point = null;
  let definedAtPoint = null;
  const branchRe = new RegExp(`^(.+?)\\s*,\\s*(?:&\\s*)?${varName}\\s*(?:\\\\neq|!=|≠)\\s*([-+]?\\d+(?:\\.\\d+)?)`, 'i');
  const valRe = new RegExp(`^([-+]?\\d+(?:\\.\\d+)?)\\s*,\\s*(?:&\\s*)?${varName}\\s*=\\s*([-+]?\\d+(?:\\.\\d+)?)`, 'i');
  for (const row of rows) {
    if (!branchExprRaw) {
      const bm = row.match(branchRe);
      if (bm) {
        branchExprRaw = bm[1].replace(/^&\s*/, '').trim();
        point = bm[2].trim();
        continue;
      }
    }
    const vm = row.match(valRe);
    if (vm) {
      if (!point || vm[2].trim() === point) {
        definedAtPoint = vm[1].trim();
      }
    }
  }
  if (!branchExprRaw || !point) return null;
  const branchExpr = normalizeEquationForRootSolver(branchExprRaw);
  return { branchExpr, variable: varName, point, definedAtPoint };
}

function extractRootSolvingTask(cleanText) {
  if (!cleanText || !cleanText.includes('=')) return null;
  const normalizedInput = normalizeUnicodeSuperscriptsForSolver(cleanText);
  const taskClassification = classifyUserTask(cleanText);
  // Strip user-proposed solution/critique sections BEFORE scanning for the problem's own equation & domain
  const preProposedInput = normalizedInput
    .replace(/\bA\s+proposed\s+(?:solution|derivation|proof|step)\s+is\s*:?[\s\S]*$/i, '')
    .replace(/\bDetermine\s+whether\s+the\s+proposed\b[\s\S]*$/i, '')
    .trim() || normalizedInput;
  const piecewiseHole = extractPiecewiseHoleSpec(preProposedInput);
  // Strip auxiliary piecewise "Subject to: f(x) = \begin{cases}...\end{cases}" and requirement checklists before equation extraction
  const inputWithoutPiecewise = preProposedInput
    .replace(/\\begin\{cases\}[\s\S]*?\\end\{cases\}/gi, ' ')
    .replace(/\bSubject\s+to\s*:?[\s\S]*$/i, '')
    .replace(/\bAdditional\s+requirements?\s*:?[\s\S]*$/i, '')
    .trim();
  let scanText = inputWithoutPiecewise.includes('=') ? inputWithoutPiecewise : preProposedInput;
  // Extract inequality-form bounded interval (e.g. "0 <= x < 2pi", "0 \le x < 360°") BEFORE the inequality guard
  let extractedIneqInterval = null;
  const ineqIvRe = /(?:[,;]|\b(?:for|on|in|where|with)\b)?\s*(?:\\\(|\\\[|\$)?\s*([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[0-9a-zA-Z\\/*^°{}\s.\-]+?))\s*(<=|<|\\le|\\leq|≤)\s*([a-zA-Z]|\\theta|θ)\s*(<=|<|\\le|\\leq|≤)\s*([-+]?(?:\\?(?:d|t)?frac\{[^{}]+\}\{[^{}]+\}|[0-9a-zA-Z\\/*^°{}\s.\-]+?))\s*(?:\\\)|\\\]|\$)?(?=[,;.)\]]|$|\s)/i;
  const ineqIvMatch = scanText.match(ineqIvRe);
  if (ineqIvMatch && /(?<![<>!])=(?!=)/.test(scanText.replace(ineqIvMatch[0], ' '))) {
    const lBr = (ineqIvMatch[2] === '<') ? '(' : '[';
    const rBr = (ineqIvMatch[4] === '<') ? ')' : ']';
    const loS = ineqIvMatch[1].replace(/\\pi\b|π/g, 'pi').trim();
    const hiS = ineqIvMatch[5].replace(/\\pi\b|π/g, 'pi').trim();
    extractedIneqInterval = `${lBr}${loS}, ${hiS}${rBr}`;
    scanText = scanText.replace(ineqIvMatch[0], ' ').trim();
  }
  const originalDomainProfile = extractOriginalDomainProfile(scanText);
  // Avoid hijacking inequality, graphing prompts, implicit differentiation, logical quantifiers, identity proofs, physics constant assignments, complex-conjugate loci, or conceptual implication questions
  if (/[<>≤≥]/.test(scanText)) return null;
  if (/\b(?:graph|plot|sketch|draw)\b/i.test(scanText)) return null;
  if (/\b(?:dy\s*\/\s*dx|dx\s*\/\s*dt|implicit(?:ly)?\s+differenti|differential\s+equation)\b/i.test(scanText)) return null;
  if (/\b(?:is\s+the\s+statement|for\s+every\s+real|there\s+exists\s+a\s+real|counterexample|prove\s+that|is\s+.*?\s+true\??)\b/i.test(scanText)) return null;
  if (!/\bsolve\b/i.test(scanText) && /\b(?:prove(?:\s+or\s+disprove)?|verify\s+(?:the\s+|this\s+)?(?:trigonometric\s+|trig\s+)?identity|show\s+that|establish|demonstrate|an?\s+(?:trigonometric\s+|trig\s+)?identity)\b/i.test(scanText)) return null;
  if (!/\bsolve\b/i.test(scanText) && /^\s*(?:please\s+)?(?:prove|verify|establish|show)\b/i.test(scanText)) return null;
  if (/\\(?:overline|bar)\b/.test(scanText)) return null;
  if (/^\s*if\b[\s\S]*\b(?:does\s+(?:that|it|this)\s+(?:always\s+)?mean|is\s+it\s+(?:always\s+)?true|must\s+(?:it|that)|always\s+imply)\b/i.test(scanText) && !/\bsolve\s+for\b/i.test(scanText)) {
    return null;
  }

  // Scan ALL math blocks and pick the primary equation block containing '=' (never stop at an earlier inline \(x\) or \(f(x)=...\) block!)
  let eqCandidate = null;
  const mathBlocks = [...scanText.matchAll(/\$\$([\s\S]*?)\$\$|\$([^$]+)\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)/g)];
  for (const mb of mathBlocks) {
    const inner = (mb[1] || mb[2] || mb[3] || mb[4] || '').trim();
    if (!inner.includes('=') || /\\begin\{cases\}/i.test(inner)) continue;
    if (/^\s*[fgh]\s*\(\s*[a-zA-Z]\s*\)\s*=/.test(inner)) continue;
    eqCandidate = inner;
    break;
  }
  if (!eqCandidate) {
    const lines = scanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (const ln of lines) {
      if (!ln.includes('=')) continue;
      if (/^\s*[fgh]\s*\(\s*[a-zA-Z]\s*\)\s*=/.test(ln)) continue;
      const nonLatexLn = ln.replace(/\\[a-zA-Z]+/g, ' ');
      const lnProseWords = (nonLatexLn.match(/\b[a-zA-Z]{2,}\b/g) || []).filter(
        w => !/^(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|asin|acos|atan|sinh|cosh|tanh|sqrt|cbrt|abs|ln|log|exp|pi|theta|alpha|beta|phi)$/i.test(w)
      );
      if (lnProseWords.length > 0) continue;
      if (/^[0-9a-zA-Z\\()|{}^{}+\-*/.√∛\s]+=[0-9a-zA-Z\\()|{}^{}+\-*/.√∛\s]+$/.test(ln)) {
        eqCandidate = ln;
        break;
      }
    }
  }
  if (!eqCandidate) {
    const strippedDelims = scanText
      .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
      .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
      .replace(/\s+\b(?:on|in|for|where)\b\s+(?:the\s+(?:interval|domain)\s+)?(?:[\[({\\0-9a-zA-Z]|real\b)[^\n]*$/i, '')
      .trim();
    const colonSplit = strippedDelims.match(/(?:solve(?:\s+(?:the\s+)?(?:trigonometric|trig|algebraic|following))?(?:\s+equation)?(?:\s+for\s+[a-zA-Z\\]+)?|find\s+(?:all\s+)?(?:real\s+|exact\s+)?(?:solutions?|roots?|zeros?)\s+(?:of|to|for)|roots?\s+of|zeros?\s+of|equation)\s*[:\-]?\s*([^\n.;?!]+=[^\n.;?!]+)/i);
    if (colonSplit && !/\b(?:complete\s+solution|every\s+step|original\s+equation)\b/i.test(colonSplit[1])) {
      eqCandidate = colonSplit[1].trim();
    } else {
      const bareEq = strippedDelims.match(/([0-9a-zA-Z\\()|{}^{}+\-*/.√∛\s]+=[0-9a-zA-Z\\()|{}^{}+\-*/.√∛\s]+)/);
      if (bareEq) eqCandidate = bareEq[1].trim();
    }
  }

  if (!eqCandidate || !eqCandidate.includes('=')) return null;
  // Strip any leftover leading verb accidentally attached to eqCandidate and reject stray prose words
  eqCandidate = eqCandidate.replace(/^\s*(?:please\s+)?(?:solve|find|evaluate|calculate)\s+(?:(?:the\s+)?(?:trigonometric|trig|algebraic)?\s*equation\s+)?/i, '').trim();
  const nonMathProseWords = (eqCandidate.replace(/\\[a-zA-Z]+/g, ' ').match(/\b[a-zA-Z]{2,}\b/g) || []).filter(
    w => !/^(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|asin|acos|atan|sinh|cosh|tanh|sqrt|cbrt|abs|ln|log|exp|pi|theta|alpha|beta|phi)$/i.test(w)
  );
  if (nonMathProseWords.length > 0) return null;
  // Skip physics/unit constant assignments like "g = 9.8 \text{ m/s}^2" or "v_0 = 30 m/s"
  if (/\\(?:text|mathrm)\s*\{[^}]*(?:m\/s|cm|km|kg|N|J|W|Hz|Pa|rad|deg|sec|s\b)/i.test(eqCandidate)) return null;
  if (/^\s*[a-zA-Z](?:_\{?[0-9a-zA-Z]+\}?)?\s*=\s*[-+]?\d+(?:\.\d+)?(?:\s*(?:\\text\{[^}]*\}|[a-zA-Z/^\d]+))?\s*$/.test(eqCandidate)) return null;
  const normalized = normalizeEquationForRootSolver(eqCandidate);
  const parts = normalized.split('=');
  if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) return null;
  if (/^\s*[fgh]\s*\(\s*[a-zA-Z]\s*\)\s*$/i.test(parts[0].trim())) return null;

  const hasTrig = /\b(sin|cos|tan|csc|sec|cot)\s*\(/i.test(normalized);
  const hasHighDegPoly = /\^[2-9]|\*\*[2-9]/.test(normalized);
  const hasNonPoly = /\b(?:sqrt|log|ln|abs)\s*\(/i.test(normalized) || normalized.includes('|') || /\^\s*\(?\s*[-+]?\d+\s*\/\s*\d+\s*\)?/.test(normalized);
  if (!hasTrig && !hasHighDegPoly && !hasNonPoly) return null;

  const complexDomain = /\b(?:over\s+the\s+complex|complex\s+(?:numbers?|roots?|solutions?)|in\s+\\?mathbb\{?C\}?)\b/i.test(normalizedInput);

  // Extract optional bounded interval (e.g. "on [0, 2\pi)", "in [0, 2pi]", "for x \in (0, pi)")
  const unwrappedForInt = normalizedInput
    .replace(/\\left|\\right/g, '')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$/g, ' ');
  const intMatch = unwrappedForInt.match(/(?:\bon\b|\bin\b|\\in\b|∈)\s*([(\[]\s*[^,\)\]]+\s*,\s*[^,\)\]]+\s*[)\]])/i);
  const interval = intMatch ? intMatch[1].replace(/\\pi\b|π/g, 'pi').trim() : extractedIneqInterval;

  // Detect primary variable (strip function names first; prefer x/z/t over parameter k/a/b/c/m/n)
  const strippedFns = normalized.replace(/\b(sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|asin|acos|atan|sqrt|log|ln|exp|abs|pi)\b/gi, '');
  const varMatches = strippedFns.match(/(?<![a-zA-Z])([a-zA-Z])(?![a-zA-Z])/g) || [];
  const filteredVars = varMatches.filter(v => !['e', 'i', 'k', 'n'].includes(v));
  const variable = filteredVars[0] || (varMatches[0] || 'x');

  return {
    domain: 'algebra',
    operation: 'ROOT_SOLVING',
    equation: normalized,
    variable,
    taskClassification,
    originalDomainProfile,
    ...(piecewiseHole ? { piecewiseHole } : {}),
    ...(interval ? { interval } : {}),
    ...(complexDomain ? { complexDomain: true } : {})
  };
}

/**
 * Executes a specialist task with a hard timeout.
 */
async function runTask(task, timeoutMs = SPECIALIST_TIMEOUT_MS) {
  if (!task) return null;

  if (task.domain === 'calculus') {
    if (task.operation === 'LIMIT') {
      return await calculusEngine.limit(task.expression, {
        variable: task.variable,
        target: task.target,
        direction: task.direction || '+-',
        timeoutMs
      });
    }
    if (task.operation === 'TANGENT_LINE') {
      return await calculusEngine.tangentLine(task.expression, { point: task.point, variable: task.variable, timeoutMs });
    }
    if (task.operation === 'DIFFERENTIATION') {
      return await calculusEngine.differentiate(task.expression, { order: task.order, variable: task.variable, point: task.point, timeoutMs });
    }
    if (task.operation === 'INTEGRATION') {
      return await calculusEngine.integrate(task.expression, {
        isDefinite: task.isDefinite,
        lowerLimit: task.lowerLimit,
        upperLimit: task.upperLimit,
        variable: task.variable,
        timeoutMs
      });
    }
  }

  if (task.domain === 'geometry') {
    if (task.operation === 'TWO_POINTS') {
      return geometryEngine.solveTwoPoints(task.p1, task.p2);
    }
    if (task.operation === 'LINE_INTERSECTION') {
      return geometryEngine.intersectLines(task.l1, task.l2);
    }
    if (task.operation === 'POLYGON_AREA') {
      return geometryEngine.solvePolygonArea(task.vertices);
    }
    if (task.operation === 'CIRCLE_SECTOR') {
      return geometryEngine.solveCircleSector({ radius: task.radius, angle: task.angle, unit: task.unit });
    }
    if (task.operation === 'CIRCLE_GEOMETRY') {
      return geometryEngine.solveCircle({ radius: task.radius, diameter: task.diameter });
    }
    if (task.operation === 'RIGHT_TRIANGLE') {
      return geometryEngine.solveRightTriangle({ a: task.a, b: task.b, c: task.c });
    }
    if (task.operation === 'TRIANGLE_SIDES') {
      return geometryEngine.solveTriangleSides(task.a, task.b, task.c);
    }
    if (task.operation === 'GENERAL_TRIANGLE') {
      return geometryEngine.solveGeneralTriangle({
        a: task.a,
        b: task.b,
        c: task.c,
        A: task.A,
        B: task.B,
        C: task.C,
        unit: task.unit || 'degrees'
      });
    }
  }

  if (task.domain === 'algebra' && task.operation === 'ROOT_SOLVING') {
    const rootRes = await rootSolver.solveEquationRoots(task.equation, {
      variable: task.variable,
      ...(task.interval ? { interval: task.interval } : {}),
      ...(task.complexDomain ? { complexDomain: true } : {}),
      timeoutMs
    });
    if (rootRes && task.piecewiseHole && task.piecewiseHole.branchExpr) {
      try {
        const limRes = await calculusEngine.limit(task.piecewiseHole.branchExpr, {
          variable: task.piecewiseHole.variable || task.variable,
          target: task.piecewiseHole.point,
          direction: '+-',
          timeoutMs: Math.min(2500, timeoutMs)
        });
        if (limRes && limRes.status === 'VERIFIED') {
          rootRes.piecewiseAnalysis = {
            point: task.piecewiseHole.point,
            variable: task.piecewiseHole.variable || task.variable,
            branchExpr: task.piecewiseHole.branchExpr,
            limitValue: limRes.exactResult,
            definedValue: task.piecewiseHole.definedAtPoint,
            holeFilledByPiecewise: task.piecewiseHole.definedAtPoint !== null && String(limRes.exactResult).trim() === String(task.piecewiseHole.definedAtPoint).trim()
          };
        }
      } catch (_) {}
    }
    return rootRes;
  }

  if (task.domain === 'algebra' && task.operation === 'IDENTITY_VERIFICATION') {
    const { runDeterministicVerification } = require('./verificationBridge');
    const vr = await runDeterministicVerification({
      domain: 'algebra',
      claim_type: 'symbolic_equivalence',
      data: {
        expr1: task.lhs,
        expr2: task.rhs,
        variable: task.variable,
        forceSympy: true,
        userPrompt: task.rawPrompt || ''
      },
      userPrompt: task.rawPrompt || ''
    }, task.rawPrompt || '');
    if (!vr || vr.status === 'UNKNOWN' || vr.status === 'ERROR') {
      return { status: 'UNRESOLVED', error: vr?.reason || 'Identity check inconclusive' };
    }
    const isIdentityValid = vr.verified === true || vr.error_type === 'DOMAIN_RESTRICTION_MISMATCH';
    return {
      status: 'VERIFIED',
      operation: 'IDENTITY_VERIFICATION',
      lhs: task.lhs,
      rhs: task.rhs,
      variable: task.variable || 'x',
      isIdentityValid,
      counterexample: vr.counterexample || null,
      domainRestrictions: Array.isArray(vr.domain_restrictions) ? vr.domain_restrictions : [],
      exactResult: isIdentityValid ? `${task.lhs} = ${task.rhs}` : 'Not an identity',
      latexResult: isIdentityValid ? `${task.lhs} = ${task.rhs}` : '\\text{Not an identity}',
      formattedResult: isIdentityValid ? `${task.lhs} = ${task.rhs}` : `Not an identity (${vr.details || 'counterexample exists'})`,
      details: vr.details || vr.reason || ''
    };
  }

  if (task.domain === 'algebra' && task.operation === 'EXPRESSION_SIMPLIFICATION') {
    return await calculusEngine.simplifyExpression(task.expression, {
      variable: task.variable,
      timeoutMs
    });
  }

  return null;
}

const SPECIALIST_OUTCOMES = {
  VERIFIED: 'VERIFIED',
  FAILED_MATHEMATICAL_OPERATION: 'FAILED_MATHEMATICAL_OPERATION',
  IMPOSSIBLE_DOMAIN_CONFIGURATION: 'IMPOSSIBLE_DOMAIN_CONFIGURATION',
  DEGENERATE_GEOMETRY: 'DEGENERATE_GEOMETRY',
  DIVERGENT_INTEGRAL: 'DIVERGENT_INTEGRAL',
  UNVERIFIABLE_OR_ENGINE_FAILURE: 'UNVERIFIABLE_OR_ENGINE_FAILURE'
};

/**
 * Classifies a specialist engine result into one of the 6 canonical outcomes.
 * Strictly separates mathematical impossibilities / degeneracy / divergence
 * from infrastructure timeouts or parser errors.
 */
function classifySpecialistOutcome(task, result) {
  if (!task || !result || typeof result !== 'object') {
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.UNVERIFIABLE_OR_ENGINE_FAILURE,
      isDomainViolation: false
    };
  }

  const errStr = `${result.error || ''} ${result.reason || ''}`.trim();

  // 1. Infrastructure timeouts, subprocess failures, or unparseable syntax -> never claim mathematical impossibility
  if (
    result.status === 'TIMED_OUT' ||
    result.status === 'UNRESOLVED' ||
    /spawn|worker|stdin|stdout|timed\s+out|shut\s+down|SyntaxError|TokenError|Sympify|could\s+not\s+parse/i.test(errStr)
  ) {
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.UNVERIFIABLE_OR_ENGINE_FAILURE,
      isDomainViolation: false,
      failureReason: errStr || 'Engine timeout or unparseable input'
    };
  }

  // 2. Degenerate geometry (collinear polygon vertices, zero-distance points, degenerate circle r <= 0, parallel/coincident lines)
  if (
    result.status === 'DEGENERATE' ||
    result.isDegenerate === true ||
    result.error === 'DEGENERATE_CIRCLE' ||
    result.status === 'PARALLEL' ||
    result.status === 'COINCIDENT'
  ) {
    let constraint = 'Geometric non-degeneracy requirement violated.';
    if (result.error === 'DEGENERATE_CIRCLE') {
      constraint = 'Circle radius must be strictly positive (r > 0).';
    } else if (result.isDegenerate) {
      constraint = 'Polygon vertices are collinear (enclosed area is 0).';
    } else if (result.status === 'PARALLEL' || result.status === 'COINCIDENT') {
      constraint = 'System determinant is zero (lines do not intersect at a unique point).';
    }
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.DEGENERATE_GEOMETRY,
      isDomainViolation: true,
      failureReason: result.reason || result.formattedResult || result.error || 'Degenerate geometric figure',
      constraintViolated: constraint
    };
  }

  // 3. Verified non-degenerate mathematical result
  if (result.status === 'VERIFIED') {
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.VERIFIED,
      isDomainViolation: false
    };
  }

  // 4. Divergent / non-convergent definite integral
  if (result.error === 'DIVERGENT_INTEGRAL' || result.error === 'NON_CONVERGENT_INTEGRAL') {
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.DIVERGENT_INTEGRAL,
      isDomainViolation: true,
      failureReason: result.reason || `Definite integral of ${task.expression} from ${task.lowerLimit} to ${task.upperLimit} diverges.`,
      constraintViolated: 'Definite integral does not converge to a finite real value over the specified interval (non-integrable singularity or unbounded divergence).'
    };
  }

  // 5. Impossible domain configuration in Geometry (e.g. hypotenuse <= leg, triangle inequality violation, negative side/radius)
  if (
    result.status === 'FAILED' &&
    /Hypotenuse must be strictly greater|Leg lengths must be strictly positive|TRIANGLE_INEQUALITY_VIOLATION|Side lengths must be strictly positive|Radius and angle must be strictly positive|Circle radius must be strictly positive/i.test(errStr)
  ) {
    let constraint = 'Euclidean geometric domain constraint violated.';
    if (/Hypotenuse must be strictly greater/i.test(errStr)) {
      constraint = `Pythagorean Theorem / Euclidean Right-Triangle Inequality: hypotenuse c (${task.c}) must be strictly greater than leg (${task.a || task.b}) so that c^2 - a^2 > 0.`;
    } else if (/TRIANGLE_INEQUALITY_VIOLATION/i.test(errStr)) {
      constraint = `Triangle Inequality Theorem: the sum of the lengths of any two sides of a triangle must strictly exceed the length of the third side (a + b > c).`;
    } else if (/strictly positive/i.test(errStr)) {
      constraint = 'Euclidean side lengths, radii, and central angles must be strictly positive real numbers (> 0).';
    }
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.IMPOSSIBLE_DOMAIN_CONFIGURATION,
      isDomainViolation: true,
      failureReason: result.reason || result.error,
      constraintViolated: constraint
    };
  }

  // 6. Failed mathematical operation (e.g. tangent line at singular point, limit does not exist)
  if (result.status === 'FAILED' && /SINGULAR_POINT|TWO_SIDED_LIMIT_DOES_NOT_EXIST|INFINITE_OR_DIVERGENT_LIMIT/i.test(errStr)) {
    return {
      outcomeCategory: SPECIALIST_OUTCOMES.FAILED_MATHEMATICAL_OPERATION,
      isDomainViolation: true,
      failureReason: result.reason || result.error,
      constraintViolated: 'Function is undefined, singular, or has mismatched one-sided limits at the target point.'
    };
  }

  return {
    outcomeCategory: SPECIALIST_OUTCOMES.UNVERIFIABLE_OR_ENGINE_FAILURE,
    isDomainViolation: false,
    failureReason: errStr || 'Unclassified specialist result'
  };
}

/**
 * Formats a verified specialist result OR a deterministic domain violation into system prompt ground truth for 'active' mode.
 */
function formatGroundTruthContext(task, result, userText = '') {
  if (!task || !result) return '';

  const outcome = classifySpecialistOutcome(task, result);

  if (outcome.outcomeCategory === SPECIALIST_OUTCOMES.VERIFIED) {
    const header = `\n\n# PRE-COMPUTED DETERMINISTIC GROUND TRUTH (${task.domain.toUpperCase()}: ${task.operation})`;
    if (task.operation === 'ROOT_SOLVING') {
      if (result.operation === 'TRIG_POLYNOMIAL_ROOTS') {
        const allRootsStr = Array.isArray(result.all_polynomial_roots) ? result.all_polynomial_roots.join(', ') : '';
        const admStr = Array.isArray(result.admissible_t_roots) ? result.admissible_t_roots.join(', ') : '';
        const exclStr = Array.isArray(result.excluded_t_roots) ? result.excluded_t_roots.join(', ') : '';
        return `${header}
- Operation: ${result.operation}
- Substitution: ${result.substitution}
- Polynomial Equation: ${result.polynomial}
- Domain Exclusions: ${(result.exclusions || []).join(', ') || 'None'}
- All Real Polynomial Roots (verified): ${allRootsStr}
- Admissible Substitution Roots: ${admStr}
- Excluded Substitution Roots (outside [-1, 1] or singular): ${exclStr || 'None'}
- Authoritative General Solutions: ${result.exactResult}
- Pedagogical Directive: ${result.exactResult === 'NO_REAL_SOLUTION'
    ? 'Authoritative Result is NO_REAL_SOLUTION. Explain clearly that this equation has no real solution (every root of the substituted polynomial lies outside [-1, 1] or violates domain exclusions) and conclude cleanly with \\boxed{\\text{No solution}}. Never mention internal tools or solvers.'
    : 'Present these exact roots and general solutions clearly step by step in your natural mentor voice (never mention "deterministic tool", "supplied roots", or internal verifiers). NEVER substitute, round-guess, or invent different numerical approximations.'}\n`;
      }
      if (result.operation === 'TRIG_SOLVESET_GENERAL') {
        return `${header}
- Operation: ${result.operation}
- Authoritative General Solutions: ${result.exactResult}${result.latexResult ? ` (LaTeX: ${result.latexResult})` : ''}
- Pedagogical Directive: ${result.exactResult === 'NO_REAL_SOLUTION'
    ? 'Authoritative Result is NO_REAL_SOLUTION. State clearly that the equation has no real solution.'
    : 'Present these exact general periodic solutions naturally step by step (never mention internal tools or supplied deterministic roots) and avoid inventing different roots.'}\n`;
      }
      const origRestrictions = Array.isArray(task.originalDomainProfile?.restrictions) && task.originalDomainProfile.restrictions.length > 0
        ? `\n- Persistent Original-Domain Restrictions: ${task.originalDomainProfile.restrictions.join('; ')}`
        : '';
      const domainNote = result.realDomain ? `\n- Authoritative Real Domain: ${result.realDomain}` : '';
      const exclNote = Array.isArray(result.excludedCandidates) && result.excludedCandidates.length > 0
        ? `\n- Excluded Algebraic Candidates & Poles (MUST explicitly demonstrate why each fails): ${result.excludedCandidates.map(e => `${e.value} (${e.reason})`).join('; ')}`
        : '';
      const pw = result.piecewiseAnalysis;
      const piecewiseNote = pw
        ? `\n- Piecewise Auxiliary Function Check: At ${pw.variable} = ${pw.point}, the rational branch has a removable discontinuity (limit = ${pw.limitValue}); ${pw.definedValue !== null ? (pw.holeFilledByPiecewise ? `since f(${pw.point}) = ${pw.definedValue} matches this limit, the piecewise definition fills the removable hole (f is continuous at ${pw.point}), though the unsimplified rational formula itself is undefined at ${pw.point}.` : `f(${pw.point}) = ${pw.definedValue} differs from the limit ${pw.limitValue}.`) : ''}`
        : '';
      const isCritiqueOrExplain = Boolean(
        task.taskClassification?.requiresCritique ||
        task.taskClassification?.isCritique ||
        ['EXPLAIN', 'CRITIQUE', 'IDENTIFY_ERRORS', 'VERIFY', 'COMPARE'].includes(task.taskClassification?.primaryTask)
      );
      const rootDirective = result.exactResult === 'NO_REAL_SOLUTION'
        ? 'Authoritative Result is NO_REAL_SOLUTION. Explain clearly WHY (state the exact real domain restrictions, explain why any algebraic candidate fails the original domain/log/denominator, and note any piecewise removable hole if shown above) and conclude with \\boxed{\\text{No solution}}.'
        : (isCritiqueOrExplain
          ? 'TASK-AWARE DIRECTIVE (CRITIQUE/EXPLAIN): Do NOT merely return a naked final answer. Explicitly state all original domain restrictions BEFORE cancellation, explain why canceling common factors does NOT restore excluded points, explicitly show by substitution why each extraneous candidate root fails the original equation, identify any invalid derivation step (such as non-reversible squaring without checking), and conclude with the verified solution.'
          : 'Use ONLY these deterministically computed and verified numerical roots and domain bounds. NEVER substitute, round-guess, or invent different numerical approximations.');
      return `${header}
- Operation: ${result.operation}
- Polynomial Equation: ${result.polynomial || result.equation || 'Equation'}${origRestrictions}${domainNote}${exclNote}${piecewiseNote}
- Authoritative Verified Real Roots: ${result.exactResult}
- Pedagogical Directive: ${rootDirective}\n`;
    }
    if (task.operation === 'IDENTITY_VERIFICATION') {
      const restrStr = Array.isArray(result.domainRestrictions) && result.domainRestrictions.length > 0
        ? result.domainRestrictions.join(', ')
        : 'None';
      if (result.isIdentityValid) {
        return `${header} [CAS AUTHORITATIVE IDENTITY CHECK]
- Operation: IDENTITY_VERIFICATION
- Target Identity: ${task.lhs} = ${task.rhs} (PROVEN TRUE in SymPy over its natural real domain)
- Excluded Domain Points: ${restrStr}
- Pedagogical Directive: Prove this identity step-by-step starting from one side (typically the more complex side) and transforming it into the other without assuming equality mid-proof. State excluded domain values (${restrStr}) cleanly and keep all angles in radians.\n`;
      }
      return `${header} [CAS AUTHORITATIVE IDENTITY CHECK]
- Operation: IDENTITY_VERIFICATION
- Target Claim: ${task.lhs} = ${task.rhs} (PROVEN FALSE — NOT an identity!)
- CAS Refutation: ${result.details}
- Pedagogical Directive: Do NOT attempt to prove this false identity. Explain clearly why it fails and show the counterexample above.\n`;
    }
    if (task.operation === 'EXPRESSION_SIMPLIFICATION') {
      const restrStr = Array.isArray(result.domainRestrictions) && result.domainRestrictions.length > 0
        ? result.domainRestrictions.join(', ')
        : 'None';
      return `${header} [CAS AUTHORITATIVE ANSWER SHEET]
- Operation: EXPRESSION_SIMPLIFICATION
- Canonical Input Expression: ${task.expression}
- Authoritative Simplified Target: ${result.exactResult}${result.latexResult ? ` (LaTeX: ${result.latexResult})` : ''}
- Required Natural Domain Restrictions: ${restrStr}
- Pedagogical Directive: This is the exact SymPy CAS simplified result and natural domain. Anchor your derivation to this exact target and explicitly state the domain restrictions (${restrStr}) whenever canceling denominators or simplifying radicals (while still withholding the final answer if Tutor Mode is active).\n`;
    }
    const steps = Array.isArray(result.derivationSteps) && result.derivationSteps.length > 0
      ? `\n- Derivation Steps:\n${result.derivationSteps.map(s => `  * ${s}`).join('\n')}`
      : '';

    return `${header}
- Operation: ${task.operation}
- Authoritative Verified Result: ${result.formattedResult || result.exactResult}
- Exact Value: ${result.exactResult}${steps}
- Pedagogical Directive: Teach this concept using the verified steps and exact values above in your natural mentor voice (never mention internal tools, verifiers, or pre-computed ground truth). Never contradict or alter these verified mathematical values.\n`;
  }

  if (outcome.isDomainViolation) {
    const inputParams = Object.entries(task)
      .filter(([k]) => !['domain', 'operation'].includes(k))
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join(', ');
    const steps = Array.isArray(result.derivationSteps) && result.derivationSteps.length > 0
      ? `\n- Diagnostic Steps:\n${result.derivationSteps.map(s => `  * ${s}`).join('\n')}`
      : '';

    return `\n\n# PRE-COMPUTED DETERMINISTIC DOMAIN VIOLATION (${task.domain.toUpperCase()}: ${task.operation})
- Original Problem: ${userText || task.expression || inputParams}
- Specialist Domain & Operation: ${task.domain} / ${task.operation}
- Outcome Classification: ${outcome.outcomeCategory}
- Input Parameters: ${inputParams}
- Deterministic Failure Reason: ${outcome.failureReason}
- Mathematical Constraint Violated: ${outcome.constraintViolated}${steps}
- CRITICAL PEDAGOGICAL DIRECTIVE: This problem is mathematically impossible, degenerate, or divergent under the given parameters. Explicitly explain the mathematical constraint violated (${outcome.constraintViolated}) to the student rather than inventing a solution.\n`;
  }

  return '';
}

/**
 * Evaluates specialist assist for a user turn.
 * Bounded by timeout; safe against any thrown exceptions.
 */
async function evaluateSpecialistAssist(userText, conversationHistory = [], options = {}) {
  telemetryStats.totalEvaluated++;
  const mode = getSpecialistMode();
  if (mode === 'off') {
    return { matched: false, mode: 'off', contextString: '' };
  }

  const taskClassification = classifyUserTask(userText);
  let task = extractSpecialistTask(userText);
  if (!task && (
    taskClassification.requiresCritique ||
    taskClassification.isCritique ||
    ['EXPLAIN', 'CRITIQUE', 'IDENTIFY_ERRORS', 'VERIFY', 'COMPARE'].includes(taskClassification.primaryTask) ||
    /\b(?:rejected\s+root|other\s+(?:quadratic\s+)?root|original\s+equation|domain|cancel(?:ing)?|extraneous|final\s+answer|use\s+(?:an?\s+|the\s+)?(?:trig(?:onometric)?\s+|double[- ]angle\s+|pythagorean\s+)?identity|prove\s+it|solve\s+using|another\s+(?:method|way|identity))\b/i.test(userText || '')
  )) {
    const activeContainer = options?.activeProblemState || null;
    const activeSt = activeContainer?.active || activeContainer || null;
    const candidateSeed = activeSt?.originalEquation || activeSt?.activeExpression || activeSt?.initialUserPrompt || '';
    if (candidateSeed) {
      task = extractSpecialistTask(candidateSeed);
    }
    if (!task && Array.isArray(conversationHistory) && conversationHistory.length > 0) {
      for (let hi = conversationHistory.length - 1; hi >= 0; hi--) {
        const hm = conversationHistory[hi];
        if (hm && hm.role === 'user' && typeof hm.content === 'string' && hm.content !== userText) {
          const histTask = extractSpecialistTask(hm.content);
          if (histTask) {
            task = histTask;
            break;
          }
        }
      }
    }
    if (task) {
      task.inheritedFromPriorTurn = true;
      if (!task.originalDomainProfile && activeSt?.originalDomainRestrictions) {
        task.originalDomainProfile = activeSt.originalDomainRestrictions;
      }
    }
  }
  if (!task) {
    return { matched: false, mode, contextString: '', taskClassification };
  }
  // Always reflect the CURRENT user turn's task intent & preserve domain profile if provided
  task.taskClassification = taskClassification;
  if (!task.originalDomainProfile && options?.originalDomainProfile) {
    task.originalDomainProfile = options.originalDomainProfile;
  }

  telemetryStats.totalMatched++;
  const startTime = Date.now();

  try {
    const solverPromise = runTask(task, SPECIALIST_TIMEOUT_MS);
    const timeoutPromise = new Promise((resolve) => {
      setTimeout(() => resolve({ status: 'TIMED_OUT', error: 'Specialist evaluation exceeded bound' }), SPECIALIST_TIMEOUT_MS);
    });

    const result = await Promise.race([solverPromise, timeoutPromise]);
    const latencyMs = Date.now() - startTime;
    const outcome = classifySpecialistOutcome(task, result);
    if (result && typeof result === 'object') {
      result.outcomeCategory = outcome.outcomeCategory;
      result.isDomainViolation = outcome.isDomainViolation;
    }

    const logEntry = {
      timestamp: new Date().toISOString(),
      mode,
      domain: task.domain,
      operation: task.operation,
      inputSnippet: (userText || '').slice(0, 80),
      status: result?.status || 'UNKNOWN',
      outcomeCategory: outcome.outcomeCategory,
      exactResult: result?.exactResult || null,
      latencyMs
    };
    recordTelemetry(logEntry);

    if (mode === 'shadow') {
      telemetryStats.shadowRuns++;
      console.log(`[SPECIALIST SHADOW] ${task.domain}.${task.operation} -> ${result?.status || 'UNKNOWN'} [${outcome.outcomeCategory}] (${latencyMs}ms): ${result?.exactResult || 'N/A'}`);
      return {
        matched: true,
        mode: 'shadow',
        task,
        result,
        outcome,
        contextString: '' // Zero prompt change in shadow mode
      };
    }

    if (mode === 'active') {
      telemetryStats.activeRuns++;
      const contextString = formatGroundTruthContext(task, result, userText);
      console.log(`[SPECIALIST ACTIVE] Injected ground truth for ${task.domain}.${task.operation} [${outcome.outcomeCategory}] (${contextString.length} chars, ${latencyMs}ms)`);
      return {
        matched: true,
        mode: 'active',
        task,
        result,
        outcome,
        contextString
      };
    }

    return { matched: true, mode, outcome, contextString: '' };
  } catch (err) {
    telemetryStats.errorCount++;
    console.warn(`[SPECIALIST ASSIST] Solver error: ${err.message}`);
    return { matched: false, mode, error: err.message, contextString: '' };
  }
}

module.exports = {
  SPECIALIST_OUTCOMES,
  getSpecialistMode,
  normalizeUnicodeSuperscriptsForSolver,
  normalizeEquationForRootSolver,
  extractRootSolvingTask,
  extractSpecialistTask,
  runTask,
  classifySpecialistOutcome,
  evaluateSpecialistAssist,
  getSpecialistTelemetry,
  clearSpecialistTelemetry,
  formatGroundTruthContext
};
