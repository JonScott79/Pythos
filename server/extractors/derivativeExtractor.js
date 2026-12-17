/**
 * server/extractors/derivativeExtractor.js
 *
 * Modular Calculus Derivative Claim Extractor (Phase D — v1.9.19)
 * Extracted cleanly from verificationBridge.js:
 *  - Leibniz d/dx, d^n/dx^n operator claims
 *  - Named function Leibniz & Lagrange prime notation (with y=y(x) guard & prefactor guard)
 *  - Aligned environment continuation normalization
 */

function extractDerivativeClaims({
  text,
  promptStr,
  claims,
  unwrapBoxedLatex,
  stripTrailingUnbalancedBraces,
  normalizeSymbolicSide,
  hasAbstractFunctionPlaceholder
}) {
  if (!text || typeof text !== "string" || !Array.isArray(claims)) return;
  // 2. Derivatives (e.g. \frac{d}{dx}[x^2] = 2x, \frac{d}{dr}\left[\frac{1}{r^2}\left(1 - \frac{r_s}{r}\right)\right] = -\frac{2}{r^3} + \frac{3r_s}{r^4}, \frac{d^2}{dr^2}[...] = ...)
  {
    const extractFirstDerivativeRhsSegment = (rawRhsStr) => {
      if (!rawRhsStr || typeof rawRhsStr !== 'string') return '';
      const cleanedRhs = rawRhsStr
        .replace(/\\(?:,|;|!|:)\s*/g, ' ')
        .replace(/,\s*\\q?quad\b[\s\S]*$/i, '')
        .replace(/\\q?quad\b[\s\S]*$/i, '')
        .replace(/,\s*(?:compute|find|determine|evaluate|verify|show|derive|calculate|where|with|and|to\s+prove)\b[\s\S]*$/i, '')
        .replace(/\s+\b(?:with\s+respect\s+to\s+[a-zA-Z]|step\s+by\s+step|where\s+[a-zA-Z]|and\s+(?:compute|find|determine|evaluate|verify|show|derive|calculate|simplify|box|state))\b[\s\S]*$/i, '')
        .replace(/\s*(?:\\\)|\\\]|\|)\s*.*$/, '')
        .trim();
      const segs = cleanedRhs.split('=').map(s => s.trim()).filter(Boolean);
      const nonOpSeg = segs.find(s => !/\\(?:d|t)?frac\{d(?:\^\s*\{?\d+\}?)?\s*[a-zA-Z_\\{}]*/.test(s) && s !== '0') || segs[0] || '';
      return nonOpSeg
        .replace(/\\(?:,|;|!|:)\s*/g, ' ')
        .replace(/\s*(?:<|>|\\lt|\\gt|\\le|\\ge|≤|≥)\s*[-+]?\d+(?:\.\d+)?\s*$/i, '')
        .replace(/\s*(?:\\\)|\\\]|\|)\s*$/g, '')
        .replace(/[.,;:\\]+$/, '')
        .trim();
    };

    const derivScanText = unwrapBoxedLatex(text)
      .replace(/\\underbrace\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}_\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '$1');
    const derivHeaderRe = /\\(?:d|t)?frac\{d(?:\^\s*\{?(\d+)\}?)?\}\{d([a-zA-Z])(?:\^\s*\{?\d+\}?)?\}/g;
    let dhm;
    while ((dhm = derivHeaderRe.exec(derivScanText)) !== null) {
      const order = dhm[1] ? parseInt(dhm[1], 10) : 1;
      const dVar = dhm[2].trim();
      // Check if \frac{d}{dVar} is preceded by a constant/parameter multiplicative prefactor on the same segment
      // (e.g. "= L^{2}\frac{d}{dr}\left[\frac{1}{r^2} - \frac{r_s}{r^3}\right] = L^{2}\left[...\right]")
      let segmentPreFactor = '';
      const beforeHeader = derivScanText.slice(Math.max(0, dhm.index - 80), dhm.index);
      // Skip embedded derivative operators inside an additive/product RHS expression (e.g.
      // "\frac{d}{dx}(xy) = \frac{d}{dx}(x)\cdot y + x\frac{d}{dx}(y) = 1\cdot y + x\frac{dy}{dx}")
      // where the subsequent "=" belongs to the entire sum/product, NOT just the final sub-term \frac{d}{dx}(y)!
      const lastSegmentBreak = Math.max(
        beforeHeader.lastIndexOf('='),
        beforeHeader.lastIndexOf('\n'),
        beforeHeader.lastIndexOf('\\\\'),
        beforeHeader.lastIndexOf('$'),
        beforeHeader.lastIndexOf('\\['),
        beforeHeader.lastIndexOf('\\('),
        beforeHeader.lastIndexOf('&')
      );
      const immediateSegmentPrefix = lastSegmentBreak >= 0
        ? beforeHeader.slice(lastSegmentBreak + 1)
        : beforeHeader;
      const cleanedSegPrefix = immediateSegmentPrefix
        .replace(/\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|quad|qquad|big|Big|bigg|Bigg|cdot|times)\b/g, ' ')
        .replace(/\\(?:!|,|;|:)\s*/g, ' ')
        .trim();
      // If an additive operator (+ or -) or a factor containing the differentiation variable itself
      // precedes \frac{d}{dVar} on the same segment (e.g. "+ x\frac{d}{dx}(y)"), it is an embedded RHS term.
      const isEmbeddedTermInSumOrProduct =
        /[+]/.test(cleanedSegPrefix) ||
        /\S\s*-/.test(cleanedSegPrefix) ||
        new RegExp(`(?<![a-zA-Z0-9_])${dVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-zA-Z0-9_])`).test(cleanedSegPrefix);
      if (isEmbeddedTermInSumOrProduct) continue;

      const segStartMatch = beforeHeader.match(/(?:^|[=$\n]|\\\[)\s*([a-zA-Z0-9_^{}\\]+(?:\s*\\!|\s*\\,|\s)*)$/);
      if (segStartMatch && segStartMatch[1]) {
        const candPre = segStartMatch[1]
          .replace(/\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|quad|qquad|big|Big|bigg|Bigg)\b/g, '')
          .replace(/\\(?:!|,|;|:)\s*/g, '')
          .trim();
        if (candPre && !new RegExp(`\\b${dVar}\\b`).test(candPre) && /^[a-zA-Z0-9_^{}()+\-*/\\]+$/.test(candPre)) {
          segmentPreFactor = candPre;
        }
      }
      let cursor = dhm.index + dhm[0].length;
      while (cursor < derivScanText.length && /(?:\s|\\,|\\;|\\!)/.test(derivScanText.slice(cursor, cursor + 2))) {
        if (derivScanText[cursor] === '\\') cursor += 2;
        else cursor++;
      }
      if (derivScanText.slice(cursor, cursor + 5) === '\\left') {
        cursor += 5;
        while (cursor < derivScanText.length && /\s/.test(derivScanText[cursor])) cursor++;
      }

      let rawExpr = '';
      let afterExprIdx = -1;
      const openCh = derivScanText[cursor];
      if (openCh === '[' || openCh === '(' || openCh === '{') {
        const closeCh = openCh === '[' ? ']' : (openCh === '(' ? ')' : '}');
        let depth = 0;
        for (let k = cursor; k < derivScanText.length; k++) {
          if (derivScanText[k] === openCh) depth++;
          else if (derivScanText[k] === closeCh) {
            depth--;
            if (depth === 0) {
              rawExpr = derivScanText.slice(cursor + 1, k).replace(/\\right\s*$/, '').trim();
              afterExprIdx = k + 1;
              break;
            }
          }
        }
      } else {
        const simpleArgMatch = derivScanText.slice(cursor).match(/^([a-zA-Z0-9_^+\-*/.(){}\s\\]+?)(?=\s*=)/);
        if (simpleArgMatch) {
          rawExpr = simpleArgMatch[1].trim();
          afterExprIdx = cursor + simpleArgMatch[0].length;
        }
      }

      rawExpr = stripTrailingUnbalancedBraces(rawExpr);
      if (!rawExpr || afterExprIdx === -1) continue;
      if (segmentPreFactor) {
        rawExpr = `(${segmentPreFactor})*(${rawExpr})`;
      }
      const tailAfterExpr = derivScanText.slice(afterExprIdx);
      const eqTailMatch = tailAfterExpr.match(/^\s*=\s*([^$\n]+?)(?=\s*(?:\\quad|\\qquad|\$|\\\)|\\\]|\||\\\\|\n|\\end|$))/);
      if (!eqTailMatch) continue;

      const rawPropVal = stripTrailingUnbalancedBraces(extractFirstDerivativeRhsSegment(eqTailMatch[1]));
      if (!rawPropVal || rawPropVal === '0') continue;
      if (hasAbstractFunctionPlaceholder(rawExpr) || hasAbstractFunctionPlaceholder(rawPropVal) || /\\lim\b/i.test(rawPropVal)) continue;
      // Skip unevaluated derivative operator equalities (e.g. d/dx(x) = d/dx(e^y)), while allowing evaluated implicit derivatives like e^y * (dy/dx) to go to calculus_verifier
      if (/(?:\\frac\s*\{\s*d(?:\^[0-9]+)?\s*\}\s*\{\s*d[a-zA-Z]|\bd\s*\/\s*d[a-zA-Z]\b)/.test(rawPropVal)) continue;

      const cleanExpr = normalizeSymbolicSide(rawExpr)
        .replace(/^(?:differentiate|find\s+the\s+deriv[ai]tive\s+of|calculate\s+the\s+deriv[ai]tive\s+of|what\s+is\s+the\s+deriv[ai]tive\s+of|compute\s+the\s+deriv[ai]tive\s+of)\s+/i, '')
        .trim();
      const propVal = normalizeSymbolicSide(rawPropVal) || rawPropVal;
      if (!cleanExpr || !propVal || propVal === '0') continue;
      // Guard prime-notation implicit derivatives (e.g. d/dx(e^y) = e^y * y') which use Lagrange prime instead of Leibniz dy/dx
      const rhsHasLeibnizDep = /(?:\\frac\s*\{\s*d[a-zA-Z]\s*\}\s*\{\s*d[a-zA-Z]\s*\}|\bd[a-zA-Z]\s*\/\s*d[a-zA-Z]\b)/.test(rawPropVal);
      const rhsHasPrimeDep = /(?:[a-zA-Z]\s*'|y_\{?'\}?)/.test(rawPropVal);
      const strippedFnClean = cleanExpr.replace(/\b(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|asinh|acosh|atanh|exp|log|ln|sqrt|abs|cbrt|real_root|pi|e|I)\b/gi, '');
      const hasDVarInClean = new RegExp(`(?<![a-zA-Z0-9_])${dVar.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-zA-Z0-9_])`).test(strippedFnClean);
      const hasOtherVarInClean = /[a-zA-Z]/.test(strippedFnClean);
      if (!hasDVarInClean && hasOtherVarInClean && !rhsHasLeibnizDep && rhsHasPrimeDep) continue;
      // Skip general symbolic power-rule template formulas (e.g. d/dx[c*x^n] = c*n*x^(n-1) with symbolic exponent n)
      if (/\^\s*\(?n\b/.test(cleanExpr) && /\bn\b/.test(propVal)) continue;

      const rawMatchFull = derivScanText.slice(dhm.index, afterExprIdx + eqTailMatch[0].length).trim();
      if (!claims.some(c => c.claim_type === 'derivative' && c.data?.expression === cleanExpr && (c.data?.order || 1) === order)) {
        claims.push({
          domain: 'calculus',
          claim_type: 'derivative',
          raw_match: rawMatchFull,
          data: {
            expression: cleanExpr,
            variable: dVar,
            ...(order > 1 ? { order } : {}),
            proposed_value: propVal,
            proposed_derivative: propVal
          }
        });
      }
    }

    // Named function derivative linking in multi-step derivations (Leibniz & Lagrange prime notation):
    // e.g. V_{\text{eff}}(r) = \frac{L^2}{r^2}\left(1 - \frac{r_s}{r}\right) or V_{\mathrm{eff}}(r) = b^2\frac{1-r_s/r}{r^2}
    // followed by \frac{dV_{\text{eff}}}{dr} = ..., \frac{d^2V_{\text{eff}}}{dr^2} = ..., V'_{\mathrm{eff}}(r) = ..., or V''_{\mathrm{eff}}(r) = ...
    const normalizeAlignedContinuations = (src) =>
      unwrapBoxedLatex(src)
        .replace(/\\underbrace\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}_\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '$1')
        .replace(/\\begin\{(aligned|align\*?|eqnarray\*?|gather\*?|split)\}([\s\S]*?)\\end\{\1\}/gi, (_, _env, body) => {
          return body
            .replace(/\\\\(?:\s*\[[^\]]*\])?/g, '\u0000ROW\u0000')
            .replace(/\r?\n/g, ' ')
            .replace(/\u0000ROW\u0000\s*&?\s*=\s*/g, ' = ')
            .replace(/\u0000ROW\u0000/g, '\n')
            .replace(/\s*&\s*=\s*/g, ' = ');
        })
        .replace(/\\\\(?:\s*\[[^\]]*\])?\s*\r?\n\s*&?\s*=\s*/g, ' = ')
        .replace(/\r?\n\s*&?\s*=\s*/g, ' = ')
        .replace(/\s*&\s*=\s*/g, ' = ');

    const namedFunctions = new Map();
    const namedFunctionDefs = new Map();
    const promptPrefix = promptStr ? `${normalizeAlignedContinuations(promptStr)}\n` : '';
    const textForNamedDeriv = normalizeAlignedContinuations(text);
    const combinedFnSource = `${promptPrefix}${textForNamedDeriv}`;
    const fnDefRe = /(?<![a-zA-Z\\'])([a-zA-Z](?:_\{?[a-zA-Z0-9\\{}\s]+\}?|_[a-zA-Z0-9]+)?)\s*(?:\(\s*([a-zA-Z])\s*\))?\s*=\s*([^$\n]+?)(?=\s*(?:,\s*\\q?quad\b|\\q?quad\b|\$|\\\)|\\\]|\\\\|\n|;\s|$))/g;
    let fnm;
    while ((fnm = fnDefRe.exec(combinedFnSource)) !== null) {
      if (/'|\\prime/.test(fnm[1])) continue;
      const rawFnName = normalizeSymbolicSide(fnm[1]).replace(/\s+/g, '');
      const explicitVar = fnm[2] ? fnm[2].trim() : null;
      const fnBodyRaw = extractFirstDerivativeRhsSegment(fnm[3]);
      if (!rawFnName || /^(?:sin|cos|tan|sec|csc|cot|log|ln|exp|sqrt|abs|ds|dt|dr|dx|dy)$/i.test(rawFnName)) continue;
      if (!fnBodyRaw || /\\dot|\\ddot|\\partial/.test(fnBodyRaw) || hasAbstractFunctionPlaceholder(fnBodyRaw)) continue;
      const normBody = normalizeSymbolicSide(fnBodyRaw);
      if (!normBody || /[\\{}]/.test(normBody)) continue;
      // Reject self-referential dependency declarations such as "y = y(x)" (which normalizes to "y*(x)"),
      // since these declare implicit functional dependence rather than an explicit closed-form formula.
      const escapedFnName = rawFnName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escapedFnName}\\b`).test(normBody)) continue;
      // Only record bare definitions (without '(var)') when they define a potential/function in r, x, or t
      const inferredVar = explicitVar || (/\br\b/.test(normBody) ? 'r' : (/\bx\b/.test(normBody) ? 'x' : (/\bt\b/.test(normBody) ? 't' : null)));
      if (!inferredVar || (!explicitVar && !/^(?:V|U|f|g|h|y)(?:_|$)/i.test(rawFnName))) continue;
      if (new RegExp(`\\b${inferredVar}\\b`).test(normBody)) {
        const defEntry = { index: fnm.index, variable: inferredVar, expr: normBody, hasExplicitVar: Boolean(explicitVar) };
        if (!namedFunctionDefs.has(rawFnName)) {
          namedFunctionDefs.set(rawFnName, []);
        }
        namedFunctionDefs.get(rawFnName).push(defEntry);
        if (!namedFunctions.has(rawFnName) || (explicitVar && !namedFunctions.get(rawFnName).hasExplicitVar)) {
          namedFunctions.set(rawFnName, defEntry);
        }
      }
    }
    const resolveNearestNamedFunction = (fnKey, textMatchIndex) => {
      const defs = namedFunctionDefs.get(fnKey);
      if (!defs || defs.length === 0) return namedFunctions.get(fnKey) || null;
      const absIdx = promptPrefix.length + textMatchIndex;
      let best = null;
      for (const d of defs) {
        if (d.index < absIdx) {
          // Prefer nearest preceding definition (supports piecewise branches like "For x>0, f(x)=x, f'(x)=1; For x<0, f(x)=-x, f'(x)=-1")
          if (!best || d.index >= best.index) {
            best = d;
          }
        }
      }
      return best || namedFunctions.get(fnKey) || defs[0];
    };
    if (namedFunctions.size > 0) {
      // Guard against slicing a derivative term out of a larger LHS product/sum
      // (e.g. "(x + 2y)\tfrac{dy}{dx} = -(2x + y)" or "2y\frac{dy}{dx} = -2x" or "2x + (x+2y)y' = 0").
      const hasMathPrefactorBefore = (src, idx) => {
        const before = src.slice(Math.max(0, idx - 60), idx)
          .replace(/(?:\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|quad|qquad|big|Big|bigg|Bigg|left|right)\b|\\[,;!: ])+\s*$/g, '')
          .trimEnd();
        if (!before) return false;
        if (/[+\-*/^)\]0-9]$/.test(before)) return true;
        if (/\\(?:cdot|times|div)\s*$/.test(before)) return true;
        if (before.endsWith('}') && !/\\(?:text|textbf|textit|mathrm|mathbf|boxed|begin|end)\{[^{}]*\}$/.test(before)) {
          return true;
        }
        const trailingWord = before.match(/(?:^|[^a-zA-Z\\])([a-zA-Z]+)$/);
        if (trailingWord && trailingWord[1].length === 1) return true;
        return false;
      };

      // 2a. Leibniz notation on named function: \frac{d V_eff}{dr} = ..., \frac{d^2 V_eff}{dr^2} = ...
      const namedDerivRe = /\\(?:d|t)?frac\{d(?:\^\s*\{?(\d+)\}?)?\s*([a-zA-Z](?:_\{?[a-zA-Z0-9\\{}\s]+\}?|_[a-zA-Z0-9]+)?)\s*(?:\(\s*([a-zA-Z])\s*\))?\}\{d([a-zA-Z])(?:\^\s*\{?\d+\}?)?\}\s*=\s*([^$\n]+?)(?=\s*(?:\\quad|\\qquad|\$|\\\)|\\\]|\\\\|\n|\\end|$))/g;
      let ndm;
      while ((ndm = namedDerivRe.exec(textForNamedDeriv)) !== null) {
        if (hasMathPrefactorBefore(textForNamedDeriv, ndm.index)) continue;
        const order = ndm[1] ? parseInt(ndm[1], 10) : 1;
        const fnKey = normalizeSymbolicSide(ndm[2]).replace(/\s+/g, '');
        const dVar = ndm[4].trim();
        const fnEntry = resolveNearestNamedFunction(fnKey, ndm.index);
        if (!fnEntry || (fnEntry.hasExplicitVar && fnEntry.variable !== dVar)) continue;
        if (!new RegExp(`\\b${dVar}\\b`).test(fnEntry.expr)) continue;
        const rawProp = stripTrailingUnbalancedBraces(extractFirstDerivativeRhsSegment(ndm[5]));
        if (!rawProp || rawProp === '0' || /\\(?:d|t)?frac\{d/.test(rawProp)) continue;
        const normProp = normalizeSymbolicSide(rawProp);
        if (!normProp || normProp === '0' || !new RegExp(`\\b${dVar}\\b`).test(normProp)) continue;
        if (!claims.some(c => c.claim_type === 'derivative' && c.data?.expression === fnEntry.expr && (c.data?.order || 1) === order)) {
          claims.push({
            domain: 'calculus',
            claim_type: 'derivative',
            raw_match: ndm[0].trim(),
            data: {
              expression: fnEntry.expr,
              variable: dVar,
              ...(order > 1 ? { order } : {}),
              proposed_value: normProp,
              proposed_derivative: normProp
            }
          });
        }
      }

      // 2b. Lagrange prime notation on named function:
      // Matches V'_{\mathrm{eff}}(r) = ..., V''_{\mathrm{eff}}(r) = ..., V_{\mathrm{eff}}'(r) = ..., V''_{\mathrm{eff}} = ..., f'(x) = ..., f''(x) = ...
      const primeGroup = `(?:'+|\\^\\s*\\{?\\s*(?:\\\\prime\\s*)+\\}?)`;
      const primeDerivRe = new RegExp(
        `(?<![a-zA-Z\\\\])([a-zA-Z])(${primeGroup})?(_\\{?[a-zA-Z0-9\\\\{}\\s]+\\}?|_[a-zA-Z0-9]+)?(${primeGroup})?(?:\\s*(?:\\\\left)?\\(\\s*([a-zA-Z])\\s*(?:\\\\right)?\\))?(?!\\s*(?:\\\\left)?\\()\\s*=\\s*([^$\\n]+?)(?=\\s*(?:\\\\quad|\\\\qquad|\\$|\\\\\\)|\\\\\\]|\\\\\\\\|\\n|\\\\end|$))`,
        'g'
      );
      let pdm;
      while ((pdm = primeDerivRe.exec(textForNamedDeriv)) !== null) {
        if (hasMathPrefactorBefore(textForNamedDeriv, pdm.index)) continue;
        const baseLetter = pdm[1];
        const primeBefore = pdm[2] || '';
        const subscriptPart = pdm[3] || '';
        const primeAfter = pdm[4] || '';
        const explicitArgVar = pdm[5] ? pdm[5].trim() : null;
        const rawRhs = pdm[6];
        const allPrimes = `${primeBefore}${primeAfter}`;
        if (!allPrimes) continue;
        const tickCount = (allPrimes.match(/'/g) || []).length;
        const latexPrimeCount = (allPrimes.match(/\\prime/g) || []).length;
        const order = tickCount + latexPrimeCount;
        if (order < 1 || order > 4) continue;

        const fnKey = normalizeSymbolicSide(`${baseLetter}${subscriptPart}`).replace(/\s+/g, '');
        const fnEntry = resolveNearestNamedFunction(fnKey, pdm.index);
        if (!fnEntry) continue;
        const dVar = explicitArgVar || fnEntry.variable;
        if (!dVar || (fnEntry.hasExplicitVar && explicitArgVar && fnEntry.variable !== explicitArgVar)) continue;

        const rawProp = stripTrailingUnbalancedBraces(extractFirstDerivativeRhsSegment(rawRhs));
        if (!rawProp || rawProp === '0' || /\\(?:d|t)?frac\{d/.test(rawProp)) continue;
        if (hasAbstractFunctionPlaceholder(rawProp)) continue;
        const normProp = normalizeSymbolicSide(rawProp);
        if (!normProp || normProp === '0') continue;

        if (!claims.some(c => c.claim_type === 'derivative' && c.data?.expression === fnEntry.expr && (c.data?.order || 1) === order && c.data?.proposed_derivative === normProp)) {
          claims.push({
            domain: 'calculus',
            claim_type: 'derivative',
            raw_match: pdm[0].trim(),
            data: {
              expression: fnEntry.expr,
              variable: dVar,
              ...(order > 1 ? { order } : {}),
              proposed_value: normProp,
              proposed_derivative: normProp
            }
          });
        }
      }
    }
  }

}

module.exports = {
  extractDerivativeClaims
};
