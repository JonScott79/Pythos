/**
 * server/safeResponseConstructor.js
 *
 * Authoritative Safe Response Constructor for Pythos.
 *
 * Core Mandate:
 * Never withhold verified mathematical truth merely because the conversational
 * explanation failed verification. If Pythos possesses a trusted, independently
 * verified solution, the delivery system must attempt to construct a safe response
 * from that solution rather than discarding it.
 *
 * The LLM may explain verified mathematics, but it must never be the only
 * mechanism capable of presenting verified mathematics to the student.
 */

const { parseTrigExpression } = require('./trigExpressionParser');
const { analyzeDeterministicIntent, buildDeterministicResponse } = require('./deterministicRouter');
const { toCleanMathDisplay, extractVerifiedGroundTruth, buildCertifiedResponseFromTruth } = require('./verifiedTruthSynthesizer');

/**
 * Attempts to construct a safe, certified mathematical response from trusted
 * deterministic components, tool executions, and verified models.
 *
 * @param {Object} context
 * @param {string} context.userPrompt - Current student prompt
 * @param {Object} [context.preflightToolResult] - Preflight tool execution result (if any)
 * @param {Object} [context.activeProblemState] - Active problem session tracking
 * @param {Array<Object>} [context.messages=[]] - Conversation history
 * @param {Array<Object>} [context.verificationResults=[]] - Verifier results from rejected candidate
 * @returns {Object|null} { content: string, source: string, title: string }
 */
function constructSafeVerifiedResponse({
  userPrompt = '',
  preflightToolResult = null,
  specialistEval = null,
  adversarialGuardEval = null,
  preflightFacts = [],
  activeProblemState = null,
  taskClassification = null,
  originalDomainProfile = null,
  activeAssumptionProfile = null,
  casScratchpadEval = null,
  messages = [],
  claims = [],
  verificationResults = [],
  invalidClaims = [],
  tutorMode = false
}) {
  if (!userPrompt || typeof userPrompt !== 'string') return null;

  // ADVERSARIAL GUARD ISOLATION:
  // Mechanical recovery (simplification, equation solving, deterministicRouter) must NEVER silently
  // override an active false-premise refutation, proof-validity critique, or anti-sycophancy rebuttal.
  if (
    adversarialGuardEval?.falsePremise?.triggered ||
    adversarialGuardEval?.proofValidity?.triggered ||
    adversarialGuardEval?.sycophancy?.triggered
  ) {
    return null;
  }

  // 0a. AUTHORITATIVE CAS SCRATCHPAD RECOVERY FOR PYTHAGOREAN PERIMETER DIOPHANTINE PROBLEMS
  const pythScratch = (casScratchpadEval?.results || []).find(
    r => r && r.ok && r.tool === 'number_theory_compute' && r.operation === 'pythagorean_perimeter'
  );
  if (pythScratch && !tutorMode) {
    const P = pythScratch.perimeter;
    const H = pythScratch.half_perimeter;
    if (!pythScratch.exists) {
      const proofLines = [
        `To determine whether a positive integer-sided right triangle can have perimeter $${P}$, let the legs be $a, b$ and hypotenuse $c$, subject to:`,
        '',
        `$$a^2 + b^2 = c^2 \\quad \\text{and} \\quad a + b + c = ${P}$$`,
        '',
        `Using Euclid's parameterization of all positive integer right triangles:`,
        `$$a = k(m^2 - n^2), \\quad b = 2kmn, \\quad c = k(m^2 + n^2)$$`,
        `where $k \\ge 1$ and $m > n \\ge 1$ are positive integers with $\\gcd(m, n) = 1$ and $m, n$ of opposite parity.`,
        '',
        `Substituting into the perimeter constraint:`,
        `$$a + b + c = k(m^2 - n^2) + 2kmn + k(m^2 + n^2) = 2km(m + n) = ${P}$$`
      ];
      if (H !== null && pythScratch.half_perimeter_is_prime) {
        proofLines.push(
          '',
          `Dividing both sides by $2$:`,
          `$$km(m + n) = ${H}$$`,
          '',
          `Since $${H}$ is prime, and $m > n \\ge 1$ requires both $m \\ge 2$ and $m + n \\ge 3$ (two integer factors strictly greater than $1$), the product $km(m + n)$ is composite and cannot equal $${H}$.`,
          '',
          `$$\\boxed{\\text{No positive integer-sided right triangle has perimeter } ${P}}$$`
        );
      } else {
        proofLines.push(
          '',
          pythScratch.impossibility_reason || `No positive integers $k, m, n$ satisfy the perimeter constraint for $${P}$.`,
          '',
          `$$\\boxed{\\text{No positive integer-sided right triangle has perimeter } ${P}}$$`
        );
      }
      return {
        content: proofLines.join('\n'),
        source: 'cas_scratchpad_pythagorean_perimeter',
        title: `Verified Pythagorean Perimeter Impossibility (P = ${P})`,
        activeAssumptions: activeAssumptionProfile?.assumptions || []
      };
    }
  }

  // 0. AUTHORITATIVE DETERMINISTIC PROBLEM MODEL FALLBACK (e.g., SAS/SSS/ASA/AAS/SSA Triangles & Premise Conflicts)
  // If the LLM failed Stage-2 structural verification (e.g. endorsed Law of Sines on SAS or claimed A is not between b and c),
  // construct a 100% mathematically certified response directly from the deterministic ProblemModel.
  const activeModel = activeProblemState?.active?.problemModel || null;
  if (activeModel && activeModel.domain === 'geometry' && activeModel.subtype === 'GENERAL_TRIANGLE') {
    const { configuration, topology, solvability, premiseAudit, verifiedSolution } = activeModel;
    const validFirst = (solvability?.validFirstSteps || [])[0] || null;
    const lines = [];

    if (premiseAudit && premiseAudit.hasPremiseConflict && Array.isArray(premiseAudit.conflicts) && premiseAudit.conflicts.length > 0) {
      const c = premiseAudit.conflicts[0];
      lines.push(`**Quick heads-up on the problem setup:** Although the problem mentions **${c.statedMethodLabel}**, the given measurements actually form a **${configuration}** triangle.`);
      lines.push('');
      lines.push(c.explanation);
      if (Array.isArray(c.likelyTypoHints) && c.likelyTypoHints.length > 0) {
        lines.push('');
        lines.push(`*Possible source typo:* ${c.likelyTypoHints[0]}`);
      }
      lines.push('');
    } else {
      lines.push(`In $\\triangle ABC$, the given measurements form a **${configuration}** configuration.`);
      lines.push('');
      if (solvability?.status === 'UNDERDETERMINED_SCALE' || configuration === 'AAA' || configuration === 'AAA_UNDERDETERMINED') {
        lines.push(solvability?.reason || 'Three angles (AAA) determine the triangle’s **shape** (similar triangles), but the **scale** is unknown—the side lengths cannot be uniquely determined without at least one given side length.');
        lines.push('');
      } else if (solvability?.status === 'IMPOSSIBLE_ANGLE_SUM' || configuration === 'IMPOSSIBLE' || verifiedSolution?.error === 'ANGLE_SUM_VIOLATION') {
        lines.push(verifiedSolution?.reason || solvability?.reason || 'The given angles violate the Euclidean triangle angle-sum theorem ($A + B + C = 180^\\circ$), so no such triangle exists.');
        lines.push('');
      }
    }

    if (validFirst) {
      lines.push(`### Verified First Step (${validFirst.method.replace(/_/g, ' ')})`);
      lines.push(validFirst.reason);
      if (validFirst.latex) {
        lines.push('');
        lines.push(`$$${validFirst.latex}$$`);
      }
    }

    if (!tutorMode && verifiedSolution && Array.isArray(verifiedSolution.derivationSteps) && verifiedSolution.derivationSteps.length > 0) {
      lines.push('');
      lines.push('### Verified Solution');
      for (const st of verifiedSolution.derivationSteps) {
        const colonIdx = typeof st === 'string' ? st.indexOf(':') : -1;
        if (colonIdx > 0 && !st.includes('$')) {
          const label = st.slice(0, colonIdx).trim();
          const rhsPart = st.slice(colonIdx + 1).trim();
          const hasMathOps = /\\(?:cos|sin|tan|frac|approx|Rightarrow|circ)|[=^]/.test(rhsPart);
          const strippedLatex = rhsPart.replace(/\\[a-zA-Z]+/g, '');
          const isProseSentence = /\b(?:sides?|angles?|meet|included|opposite|known|unknown|pair|triangle|unique|ambiguous|exists?|because|since|therefore|configuration)\b/i.test(strippedLatex) ||
            /[—–]/.test(rhsPart) ||
            /\b[a-zA-Z]{3,}\s+[a-zA-Z]{2,}\s+[a-zA-Z]{2,}\b/.test(strippedLatex);
          if (hasMathOps && !isProseSentence) {
            lines.push(`- **${label}:** $${rhsPart}$`);
          } else {
            lines.push(`- **${label}:** ${rhsPart}`);
          }
        } else {
          lines.push(`- ${st}`);
        }
      }
      if (verifiedSolution.exactResult) {
        lines.push('');
        lines.push(`**Result:** ${verifiedSolution.exactResult}`);
      }
    } else if (tutorMode && validFirst) {
      lines.push('');
      lines.push(`Try substituting the known values into $${validFirst.latex || validFirst.equation}$ to solve for $${validFirst.target}$ first, and let me know what you get!`);
    }

    return {
      content: lines.join('\n'),
      source: 'DETERMINISTIC_PROBLEM_MODEL',
      title: `Verified ${configuration} Triangle Guidance`
    };
  }

  // 1. NESTED / COMPOSITE TRIGONOMETRIC PROBLEMS
  const exprToParse = `${userPrompt} ${activeProblemState?.active?.activeExpression || ''}`;
  const isCompoundTrig = /[+\-*/^]/.test(exprToParse.replace(/\b(?:sin|cos|tan|csc|sec|cot)\s*\([^)]*\)/gi, '').replace(/\b(?:degrees|deg|rad|pi)\b/gi, '').trim());
  const trigModel = (preflightToolResult && preflightToolResult.trigModel) ||
                    (!isCompoundTrig ? parseTrigExpression(exprToParse) : null);
  if (trigModel && !trigModel.isMalformed) {
    if (trigModel.isNested) {
      const { innerFunction, outerFunction, argument, evaluatedInner, evaluatedOuter, referenceTriangle } = trigModel;
      const angleStr = argument ? `${argument.value}${argument.unit === 'degrees' ? '°' : ' rad'}` : '';

      const lines = [
        `Here's the step-by-step derivation I verified:`,
        '',
        `### 1. Inner Function Evaluation:`,
        `- Problem: Evaluate $${innerFunction}(${angleStr})$`,
        `- Result: $${innerFunction}(${angleStr}) \\approx ${evaluatedInner.numericValue}$`,
        referenceTriangle.orientation ? `- Orientation: ${referenceTriangle.orientation}` : '',
        '',
        `### 2. Reference Right-Triangle Model:`,
        `In the reference triangle for acute angle $\\theta = ${referenceTriangle.angleLabel}$:`,
        `- $\\text{Opposite} = ${referenceTriangle.opp}$`,
        `- $\\text{Adjacent} = ${referenceTriangle.adj}$`,
        `- $\\text{Hypotenuse} = \\sqrt{${referenceTriangle.opp}^2 + ${referenceTriangle.adj}^2} \\approx ${referenceTriangle.hyp}$`,
        '',
        `[GEOMETRY: triangle, a=${referenceTriangle.opp}, b=${referenceTriangle.adj}, c=${referenceTriangle.hyp}, right_angle=C, opp=${referenceTriangle.opp}, adj=${referenceTriangle.adj}, hyp=${referenceTriangle.hyp}, theta=true]`,
        '',
        `*Orientation note:* Reference triangle side lengths are strictly positive Euclidean distances ($adjacent = ${referenceTriangle.adj}$, $opposite = ${referenceTriangle.opp}$, $hypotenuse = ${referenceTriangle.hyp}$). Any negative signs indicate quadrant orientation.`,
        '',
        `### 3. Outer Function Evaluation:`,
        `- Problem: Evaluate $${outerFunction}(${evaluatedInner.numericValue})$`,
        `- Final Value: $\\boxed{${evaluatedOuter.numericValue}}$`
      ].filter(l => l !== '');

      return {
        content: lines.join('\n'),
        source: 'TRIG_AST_DECOMPOSITION',
        title: `Verified Derivation for ${outerFunction}(${innerFunction}(${angleStr}))`
      };
    }

    // Single trigonometric evaluation with reference triangle
    if (trigModel.referenceTriangle) {
      const { referenceTriangle, argument, innerFunction } = trigModel;
      const angleStr = argument ? `${argument.value}${argument.unit === 'degrees' ? '°' : ''}` : 'θ';

      const lines = [
        `Here is the reference right triangle and trigonometric derivation:`,
        '',
        `### Reference Right-Triangle:`,
        `- $\\text{Opposite} = ${referenceTriangle.opp}$`,
        `- $\\text{Adjacent} = ${referenceTriangle.adj}$`,
        `- $\\text{Hypotenuse} = ${referenceTriangle.hyp}$`,
        '',
        `[GEOMETRY: triangle, a=${referenceTriangle.opp}, b=${referenceTriangle.adj}, c=${referenceTriangle.hyp}, right_angle=C, opp=${referenceTriangle.opp}, adj=${referenceTriangle.adj}, hyp=${referenceTriangle.hyp}, theta=true]`,
        '',
        `*Orientation note:* Geometric side lengths represent positive Euclidean distances. Any negative trigonometric values indicate quadrant coordinates.`,
        '',
        `Final value: $\\boxed{${trigModel.evaluatedInner.numericValue}}$`
      ];

      return trigModel.evaluatedInner ? {
        content: lines.join('\n'),
        source: 'TRIG_REFERENCE_TRIANGLE',
        title: `Verified Right-Triangle Model for ${innerFunction}(${angleStr})`
      } : null;
    }
  }

  // 2. PREFLIGHT TOOL RESULT AVAILABLE
  if (preflightToolResult && preflightToolResult.success) {
    // 2a. Preflight Geometry Triangle
    // Guard: Never overwrite a trigonometric identity, theorem explanation, or conversational follow-up
    // with a canned right-triangle hypotenuse numerical block (\boxed{hyp}).
    const isIdentityOrConceptualQuery =
      /\b(?:identit(?:y|ies)|explain\s+the\s+pythagorean\s+theorem|show\s+me\s+(?:all|the\s+others|another\s+way)|what\s+about\s+(?:tangent|cotangent|secant|cosecant)|not\s+what\s+i\s+meant)\b/i.test(userPrompt);
    if (preflightToolResult.tool === 'render_geometry_triangle' && !isIdentityOrConceptualQuery) {
      const { opp, adj, hyp, token, angleLabel = 'θ', orientationNote } = preflightToolResult;

      const detIntent = analyzeDeterministicIntent(userPrompt, messages);
      if (detIntent) {
        if (detIntent.result === 'IMPOSSIBLE' || detIntent.result === 'AMBIGUOUS' || detIntent.result === 'UNDEFINED' || detIntent.result === 'DIV_BY_ZERO') {
          return null;
        }
        if (detIntent.isPerimeter || detIntent.isArea || detIntent.isHypotenuse) {
          const detResponse = buildDeterministicResponse(detIntent);
          if (detResponse && typeof detResponse === 'string' && detResponse.trim()) {
            return {
              content: detResponse.trim(),
              source: 'DETERMINISTIC_ROUTER',
              title: `Deterministic Solution (${detIntent.type || 'CALCULATION'})`
            };
          }
        }
      }
      const lines = [
        `Here is the verified right-triangle model:`,
        '',
        `### Reference Right-Triangle:`,
        `- $\\text{Opposite} = ${opp}$`,
        `- $\\text{Adjacent} = ${adj}$`,
        `- $\\text{Hypotenuse} = ${hyp}$`,
        '',
        token || `[GEOMETRY: triangle, a=${opp}, b=${adj}, c=${hyp}, right_angle=C, opp=${opp}, adj=${adj}, hyp=${hyp}, theta=true]`,
        '',
        orientationNote || `*Orientation note:* Geometric side lengths represent positive Euclidean distances ($adjacent = ${adj}$, $opposite = ${opp}$, $hypotenuse = ${hyp}$). Any negative signs indicate quadrant orientation.`,
        '',
        `$\\boxed{${hyp}}$$`
      ];

      return {
        content: lines.join('\n'),
        source: 'TOOL_RENDER_GEOMETRY_TRIANGLE',
        title: 'Verified Geometric Construction'
      };
    }

    // 2b. Preflight Deterministic Calculation
    if (preflightToolResult.tool === 'calculate_deterministic') {
      const { expression, result, numericValue, isExact } = preflightToolResult;
      
      // Strict mathematical validity check: Never deliver non-finite, NaN, or undefined values
      const resStr = String(result || '').trim();
      const numVal = numericValue !== undefined && numericValue !== null ? numericValue : Number(resStr);
      if (!Number.isFinite(numVal) || isNaN(numVal) || ['Infinity', '-Infinity', 'NaN', 'undefined'].includes(resStr)) {
        return null; // Fail-closed: Never deliver undefined or infinite values as certified truth
      }

      const lines = [
        `Here's the verified calculation:`,
        '',
        `$$\\begin{aligned}`,
        `  \\text{Expression:} &\\quad ${expression} \\[4pt]`,
        `  \\text{Evaluated Result:} &\\quad ${result}`,
        `\\end{aligned}$$`,
        '',
        `$$\\boxed{${result}}$$`
      ];

      return {
        content: lines.join('\n'),
        source: 'TOOL_CALCULATE_DETERMINISTIC',
        title: `Verified Calculation for ${expression}`
      };
    }

    // 2c. Preflight Function Graph
    if (preflightToolResult.tool === 'render_function_graph') {
      const { expression, domain = [-10, 10], token } = preflightToolResult;
      const lines = [
        `Here is the verified plot for $f(x) = ${expression}$ over the domain $[${domain[0]}, ${domain[1]}]$:`,
        '',
        token || `[GRAPH: ${expression}, domain=[${domain[0]}, ${domain[1]}]]`,
        '',
        `The curve illustrates the behavior and critical features of the function over this interval.`
      ];

      return {
        content: lines.join('\n'),
        source: 'TOOL_RENDER_FUNCTION_GRAPH',
        title: `Verified Function Graph for ${expression}`
      };
    }

    // 2d. Preflight Practice Problem Generation
    if (preflightToolResult.tool === 'generate_practice_problem') {
      const { problemText, targetConcept, difficulty } = preflightToolResult;
      const lines = [
        `Here is a similar practice problem on **${targetConcept || 'this concept'}** (${difficulty || 'standard'} difficulty):`,
        '',
        `> **Practice Problem:**`,
        `> ${problemText}`,
        '',
        `Give it a shot! Work through your first step and I will verify each step with you.`
      ];

      return {
        content: lines.join('\n'),
        source: 'TOOL_GENERATE_PRACTICE_PROBLEM',
        title: 'Verified Practice Problem'
      };
    }

    // 2f. Preflight Specialist Calculus / Geometry
    if (preflightToolResult.tool === 'solve_calculus' || preflightToolResult.tool === 'solve_geometry') {
      const { status, operation, expression, variable = 'x', result, latexResult, formattedResult, derivationSteps = [] } = preflightToolResult;
      if (status !== 'VERIFIED' && status !== 'SUCCESS') {
        return null;
      }
      const rawBox = result !== undefined && result !== null && String(result).trim() !== '' ? result : formattedResult;
      if (!rawBox) return null;
      const effectiveTaskCls = taskClassification || specialistEval?.task?.taskClassification || activeProblemState?.active?.taskClassification || null;
      const shouldDeferRootOrCritique = Boolean(
        specialistEval &&
        specialistEval.matched &&
        specialistEval.result?.status === 'VERIFIED' &&
        !specialistEval.result.isDomainViolation &&
        (
          specialistEval.task?.operation === 'ROOT_SOLVING' ||
          specialistEval.task?.operation === 'IDENTITY_VERIFICATION' ||
          specialistEval.task?.operation === 'EXPRESSION_SIMPLIFICATION' ||
          effectiveTaskCls?.requiresCritique ||
          effectiveTaskCls?.requiresExplanation
        )
      );
      if (/^NO_REAL_SOLUTION$/i.test(String(rawBox).trim())) {
        const hasRichSpecialist = Boolean(
          specialistEval &&
          specialistEval.matched &&
          specialistEval.result?.status === 'VERIFIED' &&
          !specialistEval.result.isDomainViolation &&
          /^NO_REAL_SOLUTION$/i.test(String(specialistEval.result.exactResult || ''))
        );
        if (!hasRichSpecialist) {
          const cleanEq = expression ? toCleanMathDisplay(expression) : '';
          return {
            content: [
              "Here's the verified result:",
              '',
              cleanEq
                ? `Checking the domain restrictions and original equation $${cleanEq}$ shows that no real value satisfies the equation (any algebraic candidate is excluded from the domain or extraneous).`
                : `Checking the domain restrictions and original equation shows that no real value satisfies the equation.`,
              '',
              'Therefore, there is **no solution**.',
              '',
              `$$\\boxed{\\text{No solution}}$$`
            ].join('\n'),
            source: `TOOL_${preflightToolResult.tool.toUpperCase()}`,
            title: 'Verified No Solution'
          };
        }
        // When rich specialist details (realDomain, excludedCandidates, piecewiseAnalysis) exist,
        // skip this minimal shortcut so section 3 (verifiedTruthSynthesizer) formats the full explanation.
      } else if (!shouldDeferRootOrCritique) {
        const cleanBox = latexResult ? String(latexResult).trim() : toCleanMathDisplay(rawBox);
        const cleanExpr = expression ? toCleanMathDisplay(expression) : '';
        const cleanStep = (s) => {
          if (typeof s !== 'string') return String(s);
          const colonIdx = s.indexOf(':');
          if (colonIdx > 0 && !s.includes('$')) {
            const label = s.slice(0, colonIdx).trim();
            const mathPart = toCleanMathDisplay(s.slice(colonIdx + 1).trim());
            return `**${label}:** $${mathPart}$`;
          }
          return toCleanMathDisplay(s);
        };
        if (tutorMode && preflightToolResult.tool === 'solve_calculus' && cleanExpr) {
          const isInt = String(operation || '').toUpperCase().startsWith('INT');
          return {
            content: [
              `Let's work through this step by step:`,
              '',
              isInt
                ? `We need to integrate $${cleanExpr}$ with respect to $${variable}$.`
                : `We need the derivative of $${cleanExpr}$ with respect to $${variable}$.`,
              `Apply the term-by-term calculus rules and share your first step!`
            ].join('\n'),
            source: `TOOL_${preflightToolResult.tool.toUpperCase()}_TUTOR`,
            title: `Verified Guided Setup (${operation})`
          };
        }
        const isDiffOp = preflightToolResult.tool === 'solve_calculus' && String(operation || '').toUpperCase().startsWith('DIFF') && cleanExpr;
        const isIntOp = preflightToolResult.tool === 'solve_calculus' && String(operation || '').toUpperCase().startsWith('INT') && cleanExpr;
        const explicitFormulaLine = isDiffOp
          ? `$$\\frac{d}{d${variable}}\\left[${cleanExpr}\\right] = ${cleanBox}$$`
          : (isIntOp ? `$$\\int ${cleanExpr}\\, d${variable} = ${cleanBox}$$` : null);
        const lines = [
          "Here's the verified step-by-step solution:",
          '',
          ...(explicitFormulaLine ? [explicitFormulaLine, ''] : []),
          ...(Array.isArray(derivationSteps) && derivationSteps.length > 0 ? derivationSteps.map(s => `- ${cleanStep(s)}`) : []),
          '',
          `$$\\boxed{${cleanBox}}$$`
        ];

        return {
          content: lines.join('\n'),
          source: `TOOL_${preflightToolResult.tool.toUpperCase()}`,
          title: `Verified ${preflightToolResult.tool === 'solve_calculus' ? 'Calculus' : 'Geometry'} Solution (${operation})`
        };
      }
    }

    // 2e. Preflight Student Work Evaluation
    if (preflightToolResult.tool === 'evaluate_student_work') {
      const { status, isEqual, feedback } = preflightToolResult;
      // Never wrap indeterminate / unknown / unparseable evaluations as a verified ❌ failure!
      if (
        status === 'STEP_INDETERMINATE' ||
        status === 'UNKNOWN' ||
        status === 'UNPARSEABLE' ||
        status === 'AMBIGUOUS'
      ) {
        return null;
      }
      const isCorrect = status === 'STEP_VERIFIED_CORRECT' || status === 'ANSWER_VERIFIED_CORRECT' || isEqual === true;
      const lines = [
        isCorrect ? `✅ **Your step is verified correct!**` : `❌ **Let's check this step carefully.**`,
        '',
        feedback || (isCorrect ? `Your mathematical deduction follows directly from the previous equation.` : `Review the operation applied to both sides.`),
        '',
        isCorrect ? `What is your next step?` : `Try re-evaluating this step and let me know what you get.`
      ];

      return {
        content: lines.join('\n'),
        source: 'TOOL_EVALUATE_STUDENT_WORK',
        title: 'Verified Step Evaluation'
      };
    }
  }

  // 3. SPECIALIST ASSIST CAS GROUND TRUTH (Derivatives, Integrals, Root Solving, Simplifications, Geometry, Divergent Improper Integrals)
  const isDivergentSpecialist = Boolean(
    specialistEval && specialistEval.matched && specialistEval.result && (
      specialistEval.outcomeCategory === 'DIVERGENT_INTEGRAL' ||
      specialistEval.result.outcomeCategory === 'DIVERGENT_INTEGRAL' ||
      specialistEval.result.error === 'DIVERGENT_INTEGRAL' ||
      specialistEval.result.error === 'NON_CONVERGENT_INTEGRAL'
    )
  );
  if (isDivergentSpecialist) {
    const task = specialistEval.task || {};
    const expr = toCleanMathDisplay(task.expression || specialistEval.result.integrand || '');
    const v = task.variable || specialistEval.result.variable || 'x';
    const lo = String(task.lowerLimit ?? specialistEval.result.lowerLimit ?? '-\\infty').replace(/-oo/g, '-\\infty').replace(/\boo\b/g, '\\infty');
    const hi = String(task.upperLimit ?? specialistEval.result.upperLimit ?? '\\infty').replace(/-oo/g, '-\\infty').replace(/\boo\b/g, '\\infty');
    const sing = specialistEval.result.singularity;
    const isOneOverX = /^1\s*\/\s*[a-zA-Z]$/.test(String(task.expression || '').replace(/\s+/g, ''));
    const lines = [
      `The improper definite integral`,
      '',
      `$$\\int_{${lo}}^{${hi}} ${expr}\\, d${v}$$`,
      '',
      `**diverges** (it does not converge to a finite real value).`,
      '',
      sing !== undefined && sing !== null
        ? `- **Excluded singularity:** The integrand is undefined at $${v} = ${sing}$, which lies inside the interval of integration and creates a non-integrable pole.`
        : `- **Reason:** ${specialistEval.result.reason || specialistEval.failureReason || 'The improper integral diverges over the specified interval.'}`,
      ...(isOneOverX
        ? [
            `- **Indefinite antiderivative away from zero:** On intervals that do **not** cross $${v} = 0$ (namely $(-\\infty, 0)$ or $(0, \\infty)$), the antiderivative is $\\ln|${v}| + C$ (with independent constants on each disconnected interval).`
          ]
        : []),
      '',
      `$$\\boxed{\\text{Diverges}}$$`
    ];
    return {
      content: lines.join('\n'),
      source: 'SPECIALIST_CAS_DIVERGENT_INTEGRAL',
      title: 'Verified Improper Integral Divergence'
    };
  }
  if (specialistEval && specialistEval.matched && specialistEval.result && specialistEval.result.status === 'VERIFIED' && !specialistEval.result.isDomainViolation) {
    const specTruth = extractVerifiedGroundTruth({
      userPrompt,
      specialistEval,
      activeProblemState,
      taskClassification,
      originalDomainProfile
    });
    const specRecovery = buildCertifiedResponseFromTruth(specTruth, { userPrompt, tutorMode });
    if (specRecovery && specRecovery.content) {
      return specRecovery;
    }
  }

  // 4. DETERMINISTIC ROUTER INTENT SOLVER (Solves the full user prompt directly; skips IMPOSSIBLE / UNDEFINED / DIV_BY_ZERO)
  const detIntent = analyzeDeterministicIntent(userPrompt, messages);
  if (detIntent && !['IMPOSSIBLE', 'AMBIGUOUS', 'UNDEFINED', 'DIV_BY_ZERO'].includes(detIntent.result)) {
    const detResponse = buildDeterministicResponse(detIntent);
    if (detResponse && typeof detResponse === 'string' && detResponse.trim()) {
      return {
        content: detResponse.trim(),
        source: 'DETERMINISTIC_ROUTER',
        title: `Deterministic Solution (${detIntent.type || 'CALCULATION'})`
      };
    }
  }

  // 5. PREFLIGHT DETERMINISTIC FACTS & VERIFIER-PROVEN GROUND TRUTH ("Prove Wrong -> Produce Right")
  // Harvests proven answers from preflightFacts (Bayes, coterminal angles, kinematics) AND from
  // verifier disproof payloads (actual_derivative, actual_integral, actual_limit, true_solutions,
  // exact_value, expected_value, true_posterior, exact_time, simplified_lhs).
  const normalizedInvalidClaims = Array.isArray(invalidClaims) && invalidClaims.length > 0
    ? invalidClaims
    : (Array.isArray(verificationResults) ? verificationResults.filter(x => x && x.claim && x.verification) : []);
  const synthesizedTruth = extractVerifiedGroundTruth({
    userPrompt,
    adversarialGuardEval,
    preflightFacts,
    invalidClaims: normalizedInvalidClaims,
    claims,
    verificationResults
  });
  if (synthesizedTruth.length > 0) {
    const synthRecovery = buildCertifiedResponseFromTruth(synthesizedTruth, { userPrompt, tutorMode });
    if (synthRecovery && synthRecovery.content) {
      return synthRecovery;
    }
  }

  // No trusted, independently verified solution exists
  return null;
}

module.exports = {
  constructSafeVerifiedResponse
};
