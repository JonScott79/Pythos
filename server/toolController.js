/*
    toolController.js

    Pythos Brain Architecture: Controlled Tool Utilization & Execution Controller.

    Core Responsibilities:
    1. Tool Allowlist & Schema Enforcement: Only allowlisted tools with validated schemas can execute.
    2. Intent-to-Tool Mapping: Maps student educational intent to appropriate tools without over-tooling.
    3. Safe Server Execution: Runs deterministic CAS calculation, right-triangle geometry rendering,
       function graphing, practice problem generation, and student-work evaluation.
    4. Structured Context Injection: Returns authoritative tool outputs to inject into the tutoring context.
    5. Capability Gap Handling: Gracefully detects requests for non-existent capabilities without hallucinating.
    6. Comprehensive Telemetry: Emits TOOL_REQUESTED, TOOL_SELECTED, TOOL_EXECUTED, TOOL_SUCCEEDED,
       TOOL_FAILED, TOOL_REJECTED, CAPABILITY_GAP_DETECTED, TOOL_RESULT_INJECTED, TOOL_RESULT_USED_IN_RESPONSE.
    7. Zero Bypass of Verification Gates: Tool outputs become authoritative computational context
       while mathematical claims remain strictly governed by the fail-closed verification pipeline.
*/

const math = require('mathjs');
const mathjsVerifier = require('./mathjsVerifier');
const {
  isVisualRequested,
  hasVisualPresent,
  extractRightTriangleParameters,
  generateAsciiRightTriangle,
  generateGeometryToken
} = require('./vizEngine/visualFidelity');
const { generatePracticeProblem } = require('./practiceProblemGenerator');
const { evaluateStudentWork } = require('./studentWorkEvaluator');
const { verifyTrigTriangleModel } = require('./trigExpressionParser');

/**
 * Strict Allowlist of permitted server tools
 */
const TOOL_ALLOWLIST = Object.freeze({
  CALCULATE_DETERMINISTIC: 'calculate_deterministic',
  RENDER_GEOMETRY_TRIANGLE: 'render_geometry_triangle',
  RENDER_FUNCTION_GRAPH: 'render_function_graph',
  GENERATE_PRACTICE_PROBLEM: 'generate_practice_problem',
  EVALUATE_STUDENT_WORK: 'evaluate_student_work',
  SEARCH_CONVERSATION_HISTORY: 'search_conversation_history',
  SOLVE_CALCULUS: 'solve_calculus',
  SOLVE_GEOMETRY: 'solve_geometry'
});

/**
 * Allowed tool names set for O(1) membership check
 */
const ALLOWED_TOOL_NAMES = new Set(Object.values(TOOL_ALLOWLIST));

/**
 * Telemetry Event Types
 */
const TELEMETRY_EVENTS = Object.freeze({
  TOOL_REQUESTED: 'TOOL_REQUESTED',
  TOOL_SELECTED: 'TOOL_SELECTED',
  TOOL_EXECUTED: 'TOOL_EXECUTED',
  TOOL_SUCCEEDED: 'TOOL_SUCCEEDED',
  TOOL_FAILED: 'TOOL_FAILED',
  TOOL_REJECTED: 'TOOL_REJECTED',
  CAPABILITY_GAP_DETECTED: 'CAPABILITY_GAP_DETECTED',
  TOOL_RESULT_INJECTED: 'TOOL_RESULT_INJECTED',
  TOOL_RESULT_USED_IN_RESPONSE: 'TOOL_RESULT_USED_IN_RESPONSE'
});

// In-memory telemetry log buffer for debugging and auditing (capped at 500 events)
const telemetryLog = [];
const MAX_TELEMETRY_LOG = 500;

/**
 * Records a structured telemetry event
 */
function recordTelemetry(eventType, data = {}) {
  const event = {
    timestamp: new Date().toISOString(),
    event: eventType,
    tool: data.tool || null,
    reason: data.reason || null,
    success: data.success !== undefined ? data.success : null,
    details: data.details || null
  };

  telemetryLog.push(event);
  if (telemetryLog.length > MAX_TELEMETRY_LOG) {
    telemetryLog.shift();
  }

  // Developer logging (avoids sensitive student data)
  console.log(`[TOOL TELEMETRY] ${eventType}${data.tool ? ` [tool=${data.tool}]` : ''}${data.details ? ` - ${data.details}` : ''}`);
  return event;
}

/**
 * Returns recent telemetry records (for diagnostics/testing)
 */
function getTelemetryLog(limit = 50) {
  return telemetryLog.slice(-limit);
}

/**
 * Clears telemetry log (for test harnesses)
 */
function clearTelemetryLog() {
  telemetryLog.length = 0;
}

/**
 * Known capability gaps that students or models might ask for
 */
const KNOWN_CAPABILITY_GAPS = [
  {
    name: 'cfd_fluid_simulation',
    aliases: ['fluid_dynamics_simulation'],
    patterns: [/\b(?:fluid\s+dynamics|navier\s*[-]?\s*stokes\s+simulat(?:ion|or)|cfd\s+simulat(?:ion|or)|simulate\s+(?:the\s+)?(?:3d\s+)?aerodynamics|openfoam)\b/i],
    message: 'I currently do not have a live 3D computational fluid dynamics simulator, but I can rigorously derive and explain the underlying equations and physical conservation laws.'
  },
  {
    name: 'chemistry_stoichiometry',
    aliases: ['chemical_reaction_balancer'],
    patterns: [/\b(?:balance\s+(?:this\s+)?(?:chemical\s+equation|stoichiometry\s+reaction)|stoichiometry\s+simulat(?:ion|or)|calculate\s+reagent\s+yield|stoichiometry\s+reaction)\b/i],
    message: 'I focus on mathematics and physics instruments, so I do not have a dedicated chemical stoichiometry balancer, though we can analyze the linear algebraic systems behind reaction conservation.'
  },
  {
    name: 'execute_shell_command',
    aliases: ['arbitrary_code_execution'],
    patterns: [/\b(?:run\s+(?:this\s+)?(?:bash|python|sh|terminal|shell|cmd)?\s*(?:shell\s+)?(?:command|script)|execute\s+(?:shell|system)\s+command|rm\s+-rf)\b/i],
    message: 'For security and safety, I cannot execute arbitrary shell scripts or external system commands. I use verified deterministic mathematical instruments.'
  },
  {
    name: 'image_generation_art',
    patterns: [/\b(?:generate\s+(?:an?\s+)?(?:ai\s+)?(?:artwork|painting|portrait|realistic\s+image|photo))\b/i],
    message: 'I generate interactive mathematical diagrams, geometric figures, and function graphs, but I do not generate general pictorial artwork or photographs.'
  }
];

/**
 * Checks whether user input or requested tool represents a capability gap
 */
function detectCapabilityGap(text, toolName = null) {
  if (toolName && !ALLOWED_TOOL_NAMES.has(toolName)) {
    // Check known gap names
    const match = KNOWN_CAPABILITY_GAPS.find(g => g.name === toolName.toLowerCase());
    return {
      isGap: true,
      gapName: match ? match.name : toolName,
      message: match ? match.message : `The requested tool "${toolName}" is not a recognized Pythos capability.`
    };
  }

  if (text && typeof text === 'string') {
    for (const gap of KNOWN_CAPABILITY_GAPS) {
      for (const pattern of gap.patterns) {
        if (pattern.test(text)) {
          return {
            isGap: true,
            gapName: gap.name,
            message: gap.message
          };
        }
      }
    }
  }

  return { isGap: false };
}

/**
 * Validates a structured tool request object against the schema and allowlist.
 *
 * @param {Object} rawRequest - { tool, reason, arguments }
 * @returns {{ valid: boolean, error?: string, sanitizedRequest?: Object }}
 */
function validateToolRequest(rawRequest) {
  if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_REJECTED, {
      tool: 'unknown',
      details: 'Tool request must be a non-null object'
    });
    return { valid: false, error: 'Tool request must be a non-null JSON object.' };
  }

  const { tool, reason, arguments: args } = rawRequest;

  // 1. Tool name validation
  if (!tool || typeof tool !== 'string') {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_REJECTED, {
      tool: 'invalid_type',
      details: 'Missing or non-string tool name'
    });
    return { valid: false, error: 'Tool name is required and must be a string.' };
  }

  const cleanToolName = tool.trim().toLowerCase();

  // 2. Strict Allowlist check
  if (!ALLOWED_TOOL_NAMES.has(cleanToolName)) {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_REJECTED, {
      tool: cleanToolName,
      details: `Tool "${cleanToolName}" is not in strict allowlist`
    });
    return { valid: false, error: `Tool "${cleanToolName}" is not permitted (not in strict allowlist). Permitted tools: ${Array.from(ALLOWED_TOOL_NAMES).join(', ')}` };
  }

  // 3. Arguments validation
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_REJECTED, {
      tool: cleanToolName,
      details: 'Arguments must be a non-null object'
    });
    return { valid: false, error: 'Tool arguments must be a non-null object.' };
  }

  // 4. Per-tool schema validation and sanitization
  const sanitizedArgs = {};

  switch (cleanToolName) {
    case TOOL_ALLOWLIST.CALCULATE_DETERMINISTIC: {
      if (!args.expression || typeof args.expression !== 'string' || args.expression.trim().length === 0) {
        return { valid: false, error: 'calculate_deterministic requires a non-empty "expression" string.' };
      }
      if (args.expression.length > 500) {
        return { valid: false, error: 'Expression length exceeds safe bound (500 chars).' };
      }
      // Check for illegal dangerous tokens
      if (/(?:require|process|import|eval|function|global|module|fs|child_process|exec|spawn)/i.test(args.expression)) {
        return { valid: false, error: 'Expression contains forbidden execution keywords.' };
      }
      sanitizedArgs.expression = args.expression.trim();
      sanitizedArgs.operation = typeof args.operation === 'string' ? args.operation.trim().toLowerCase() : 'evaluate';
      break;
    }

    case TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE: {
      const opp = Number(args.opposite !== undefined ? args.opposite : args.opp !== undefined ? args.opp : args.a);
      const adj = Number(args.adjacent !== undefined ? args.adjacent : args.adj !== undefined ? args.adj : args.b);
      const hyp = Number(args.hypotenuse !== undefined ? args.hypotenuse : args.hyp !== undefined ? args.hyp : args.c);

      if (isNaN(opp) || isNaN(adj) || opp <= 0 || adj <= 0 || !Number.isFinite(opp) || !Number.isFinite(adj)) {
        return { valid: false, error: 'render_geometry_triangle requires positive finite numbers for opposite and adjacent sides.' };
      }

      const calculatedHyp = !isNaN(hyp) && hyp > 0 && Number.isFinite(hyp)
        ? hyp
        : Math.round(Math.hypot(opp, adj) * 10000) / 10000;

      sanitizedArgs.opposite = opp;
      sanitizedArgs.adjacent = adj;
      sanitizedArgs.hypotenuse = calculatedHyp;
      sanitizedArgs.angleLabel = typeof args.angleLabel === 'string' ? args.angleLabel.trim().slice(0, 10) : 'θ';
      sanitizedArgs.orientationNote = typeof args.orientationNote === 'string' ? args.orientationNote.trim().slice(0, 200) : '';
      break;
    }

    case TOOL_ALLOWLIST.RENDER_FUNCTION_GRAPH: {
      if (!args.expression || typeof args.expression !== 'string' || args.expression.trim().length === 0) {
        return { valid: false, error: 'render_function_graph requires a non-empty "expression" string.' };
      }
      if (args.expression.length > 200) {
        return { valid: false, error: 'Graph expression length exceeds safe bound (200 chars).' };
      }
      if (/(?:require|process|import|eval|function|global|module|fs|child_process|exec|spawn)/i.test(args.expression)) {
        return { valid: false, error: 'Graph expression contains forbidden tokens.' };
      }
      sanitizedArgs.expression = args.expression.trim();

      // Domain validation
      let domain = [-10, 10];
      if (Array.isArray(args.domain) && args.domain.length === 2) {
        const dMin = Number(args.domain[0]);
        const dMax = Number(args.domain[1]);
        if (!isNaN(dMin) && !isNaN(dMax) && dMin < dMax && Number.isFinite(dMin) && Number.isFinite(dMax)) {
          domain = [dMin, dMax];
        }
      }
      sanitizedArgs.domain = domain;
      sanitizedArgs.title = typeof args.title === 'string' ? args.title.trim().slice(0, 80) : '';
      break;
    }

    case TOOL_ALLOWLIST.GENERATE_PRACTICE_PROBLEM: {
      sanitizedArgs.difficulty = ['similar', 'easier', 'harder'].includes(String(args.difficulty).toLowerCase())
        ? String(args.difficulty).toLowerCase()
        : 'similar';
      sanitizedArgs.concept = typeof args.concept === 'string' ? args.concept.trim().slice(0, 100) : '';
      sanitizedArgs.domain = typeof args.domain === 'string' ? args.domain.trim().slice(0, 50) : '';
      break;
    }

    case TOOL_ALLOWLIST.EVALUATE_STUDENT_WORK: {
      if (!args.studentStep || typeof args.studentStep !== 'string' || args.studentStep.trim().length === 0) {
        return { valid: false, error: 'evaluate_student_work requires a non-empty "studentStep" string.' };
      }
      if (args.studentStep.length > 500) {
        return { valid: false, error: 'studentStep length exceeds safe bound (500 chars).' };
      }
      sanitizedArgs.studentStep = args.studentStep.trim();
      sanitizedArgs.targetExpression = typeof args.targetExpression === 'string' ? args.targetExpression.trim().slice(0, 500) : '';
      sanitizedArgs.variable = typeof args.variable === 'string' ? args.variable.trim().slice(0, 10) : 'x';
      break;
    }

        case TOOL_ALLOWLIST.SOLVE_CALCULUS: {
      if (!args.expression || typeof args.expression !== 'string' || args.expression.trim().length === 0) {
        return { valid: false, error: 'solve_calculus requires a non-empty "expression" string.' };
      }
      sanitizedArgs.expression = args.expression.trim();
      sanitizedArgs.operation = typeof args.operation === 'string' ? args.operation.trim().toUpperCase() : 'DIFFERENTIATION';
      sanitizedArgs.variable = typeof args.variable === 'string' ? args.variable.trim().slice(0, 10) : 'x';
      if (args.order !== undefined) sanitizedArgs.order = Number(args.order) || 1;
      if (args.point !== undefined) sanitizedArgs.point = Number(args.point);
      if (args.isDefinite !== undefined) sanitizedArgs.isDefinite = Boolean(args.isDefinite);
      if (args.lowerLimit !== undefined) sanitizedArgs.lowerLimit = String(args.lowerLimit);
      if (args.upperLimit !== undefined) sanitizedArgs.upperLimit = String(args.upperLimit);
      break;
    }

    case TOOL_ALLOWLIST.SOLVE_GEOMETRY: {
      const op = typeof args.operation === 'string' ? args.operation.trim().toUpperCase() : '';
      if (!op) return { valid: false, error: 'solve_geometry requires a valid "operation" string.' };
      sanitizedArgs.operation = op;
      if (args.p1) sanitizedArgs.p1 = args.p1;
      if (args.p2) sanitizedArgs.p2 = args.p2;
      if (args.l1) sanitizedArgs.l1 = args.l1;
      if (args.l2) sanitizedArgs.l2 = args.l2;
      if (args.vertices) sanitizedArgs.vertices = args.vertices;
      if (args.a !== undefined) sanitizedArgs.a = Number(args.a);
      if (args.b !== undefined) sanitizedArgs.b = Number(args.b);
      if (args.c !== undefined) sanitizedArgs.c = Number(args.c);
      if (args.radius !== undefined) sanitizedArgs.radius = Number(args.radius);
      if (args.diameter !== undefined) sanitizedArgs.diameter = Number(args.diameter);
      if (args.angle !== undefined) sanitizedArgs.angle = Number(args.angle);
      if (args.unit !== undefined) sanitizedArgs.unit = String(args.unit);
      break;
    }

    case TOOL_ALLOWLIST.SEARCH_CONVERSATION_HISTORY: {
      if (!args.query || typeof args.query !== 'string' || args.query.trim().length === 0) {
        return { valid: false, error: 'search_conversation_history requires a non-empty "query" string.' };
      }
      if (args.query.length > 300) {
        return { valid: false, error: 'Query length exceeds safe bound (300 chars).' };
      }
      sanitizedArgs.query = args.query.trim();
      sanitizedArgs.limit = typeof args.limit === 'number' && args.limit > 0 && args.limit <= 10
        ? Math.floor(args.limit)
        : 3;
      break;
    }

    default:
      return { valid: false, error: `Unhandled allowlisted tool: ${cleanToolName}` };
  }

  return {
    valid: true,
    sanitizedRequest: {
      tool: cleanToolName,
      reason: typeof reason === 'string' ? reason.trim().slice(0, 300) : '',
      arguments: sanitizedArgs
    }
  };
}

/**
 * Safely executes an allowlisted tool with validated arguments.
 *
 * @param {string} toolName - Allowlisted tool name
 * @param {Object} args - Sanitized arguments
 * @param {Object} [sessionContext={}] - Session / conversation context
 * @returns {Promise<Object>} Structured tool result
 */
async function executeTool(toolName, args, sessionContext = {}) {
  recordTelemetry(TELEMETRY_EVENTS.TOOL_EXECUTED, { tool: toolName, details: `Executing ${toolName}` });

  try {
    switch (toolName) {
      case TOOL_ALLOWLIST.CALCULATE_DETERMINISTIC: {
        const { expression, operation = 'evaluate' } = args;

        // Clean expression for Math.js
        const cleanExpr = expression
          .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '($1)/($2)')
          .replace(/\\cdot/g, '*')
          .replace(/\\times/g, '*')
          .replace(/\\sqrt\{([^{}]+)\}/g, 'sqrt($1)')
          .replace(/\\pi\b/g, 'pi')
          .replace(/deg/gi, 'deg')
          .trim();

        let numericResult = null;
        let formattedResult = '';

        // Explicit fail-closed guard: Division by zero or undefined operations
        if (/\/\s*[+-]?(?:0+(?:\.0*)?|\.0+)(?![0-9.])/.test(cleanExpr) || /\b(?:0\^0)\b/.test(cleanExpr)) {
          recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
            tool: toolName,
            success: false,
            details: `Division by zero / undefined arithmetic in ${cleanExpr}`
          });
          return {
            success: false,
            tool: toolName,
            error: 'Division by zero is mathematically undefined.',
            isUndefined: true,
            details: `${expression} is mathematically undefined`
          };
        }

        try {
          const evaluated = math.evaluate(cleanExpr);
          if (typeof evaluated === 'number') {
            if (!Number.isFinite(evaluated) || isNaN(evaluated)) {
              recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
                tool: toolName,
                success: false,
                details: `Math evaluation produced non-finite value: ${evaluated}`
              });
              return {
                success: false,
                tool: toolName,
                error: 'Calculation produced a non-finite or undefined value (e.g. division by zero).',
                isUndefined: true,
                details: `${expression} is undefined`
              };
            }
            numericResult = evaluated;
            formattedResult = Number.isInteger(evaluated) ? String(evaluated) : evaluated.toFixed(6).replace(/\.?0+$/, '');
          } else if (evaluated && typeof evaluated === 'object' && evaluated.isComplex) {
            recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
              tool: toolName,
              success: false,
              details: `Calculation produced complex result over real domain: ${evaluated}`
            });
            return {
              success: false,
              tool: toolName,
              error: 'Operation produces a complex result outside the real domain.',
              isUndefined: true,
              details: `${expression} has no real value`
            };
          } else if (evaluated && typeof evaluated.toString === 'function') {
            const strVal = evaluated.toString();
            const numVal = Number(evaluated);
            if (!Number.isFinite(numVal) || isNaN(numVal) || strVal === 'Infinity' || strVal === '-Infinity' || strVal === 'NaN') {
              recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
                tool: toolName,
                success: false,
                details: `Math evaluation produced non-finite string representation: ${strVal}`
              });
              return {
                success: false,
                tool: toolName,
                error: 'Calculation produced a non-finite or undefined value.',
                isUndefined: true,
                details: `${expression} is undefined`
              };
            }
            formattedResult = strVal;
            numericResult = numVal;
          } else {
            formattedResult = String(evaluated);
          }
        } catch (mathErr) {
          recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
            tool: toolName,
            success: false,
            details: `Math evaluation failed: ${mathErr.message}`
          });
          return {
            success: false,
            tool: toolName,
            error: `Deterministic calculation error: ${mathErr.message}`
          };
        }

        const res = {
          success: true,
          tool: toolName,
          expression,
          operation,
          result: formattedResult,
          numericValue: Number.isFinite(numericResult) ? numericResult : null,
          isExact: Number.isInteger(numericResult),
          details: `${expression} = ${formattedResult}`
        };

        recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
          tool: toolName,
          success: true,
          details: `Computed ${expression} = ${formattedResult}`
        });
        return res;
      }

      case TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE: {
        const { opposite, adjacent, hypotenuse, angleLabel = 'θ', orientationNote = '' } = args;

        const hyp = hypotenuse || Math.round(Math.hypot(opposite, adjacent) * 10000) / 10000;
        const geomToken = generateGeometryToken({ opp: opposite, adj: adjacent, hyp });
        const asciiSketch = generateAsciiRightTriangle({ opp: opposite, adj: adjacent, hyp, angleLabel });

        const res = {
          success: true,
          tool: toolName,
          token: geomToken,
          asciiSketch,
          opp: opposite,
          adj: adjacent,
          hyp,
          angleLabel,
          trigModel: args.trigModel || sessionContext.trigModel || null,
          orientationNote: orientationNote || `Orientation: Reference triangle side lengths are strictly positive distances (opposite = ${opposite}, adjacent = ${adjacent}, hypotenuse = ${hyp}). Any negative signs from trigonometric functions or coordinates indicate the quadrant orientation, not negative geometric length.`,
          formattedComponent: [
            '',
            '### Reference Right-Triangle:',
            geomToken,
            '',
            `*Orientation note:* In a reference triangle, geometric side lengths represent positive distances ($adjacent = ${adjacent}$, $opposite = ${opposite}$, $hypotenuse = ${hyp}$). Any negative signs indicate quadrant orientation.`
          ].join('\n')
        };

        recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
          tool: toolName,
          success: true,
          details: `Rendered triangle: opp=${opposite}, adj=${adjacent}, hyp=${hyp}`
        });
        return res;
      }

      case TOOL_ALLOWLIST.RENDER_FUNCTION_GRAPH: {
        const { expression, domain = [-10, 10], title = '' } = args;

        const graphToken = `[GRAPH: ${expression}, domain=[${domain[0]}, ${domain[1]}]]`;
        const res = {
          success: true,
          tool: toolName,
          token: graphToken,
          expression,
          domain,
          title,
          formattedComponent: [
            '',
            `### Function Graph: $y = ${expression}$`,
            graphToken,
            `*Plotted over domain: $x \\in [${domain[0]}, ${domain[1]}]$*`
          ].join('\n')
        };

        recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
          tool: toolName,
          success: true,
          details: `Graph rendered for ${expression} over [${domain[0]}, ${domain[1]}]`
        });
        return res;
      }

      case TOOL_ALLOWLIST.GENERATE_PRACTICE_PROBLEM: {
        const { difficulty = 'similar', concept = '', domain = '' } = args;
        const practiceResult = generatePracticeProblem({
          difficulty,
          conversationHistory: sessionContext.messages || [],
          activeProblemState: sessionContext.activeProblemState || null
        });

        if (!practiceResult || !practiceResult.problemText) {
          recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
            tool: toolName,
            success: false,
            details: 'Practice problem generator returned empty result'
          });
          return {
            success: false,
            tool: toolName,
            error: 'Failed to generate practice problem for current context.'
          };
        }

        const res = {
          success: true,
          tool: toolName,
          problemText: practiceResult.problemText,
          expression: practiceResult.expression,
          targetConcept: practiceResult.targetConcept,
          difficulty: practiceResult.difficulty,
          domain: practiceResult.domain,
          subtype: practiceResult.subtype,
          expectedAnswer: practiceResult.expectedAnswer || null,
          formattedResponse: practiceResult.formattedResponse
        };

        recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
          tool: toolName,
          success: true,
          details: `Practice problem generated for ${practiceResult.targetConcept} (${practiceResult.difficulty})`
        });
        return res;
      }

      case TOOL_ALLOWLIST.EVALUATE_STUDENT_WORK: {
        let { studentStep, targetExpression = '', variable = 'x' } = args;
        const cleanedStep = typeof studentStep === 'string'
          ? studentStep.replace(/^(?:check\s+(?:my\s+)?(?:work|step)[:\s?]*|is\s+this\s+(?:step\s+)?(?:right|correct)[:\s?]*|did\s+i\s+(?:do\s+this\s+right|mess\s+up|make\s+a\s+mistake)[:\s?]*|is\s+my\s+work\s+(?:right|correct)[:\s?]*)/i, '').trim()
          : '';
        const stepToEval = cleanedStep || studentStep;
        const rawMsgs = Array.isArray(sessionContext.messages) ? sessionContext.messages : [];
        const historyBeforeStep = (rawMsgs.length > 0 && rawMsgs[rawMsgs.length - 1]?.role === 'user' && rawMsgs[rawMsgs.length - 1]?.content?.trim() === String(stepToEval || '').trim())
          ? rawMsgs.slice(0, -1)
          : rawMsgs;
        let activeProblemState = sessionContext.activeProblemState || null;
        if (!activeProblemState && historyBeforeStep.length > 0) {
          try {
            const { extractActiveProblemState } = require('./contextManager');
            activeProblemState = extractActiveProblemState(historyBeforeStep, [], { excludeUnverifiedUserSteps: true });
          } catch (_) {}
        }
        if (!activeProblemState && targetExpression) {
          activeProblemState = { active: { activeExpression: targetExpression } };
        }
        const { classifyStudentIntent } = require('./studentIntentClassifier');
        const intent = classifyStudentIntent(stepToEval, historyBeforeStep, activeProblemState);
        const evalResult = evaluateStudentWork(stepToEval, intent, historyBeforeStep, activeProblemState);

        const isEqual = Boolean(evalResult.status === 'STEP_VERIFIED_CORRECT' || evalResult.status === 'ANSWER_VERIFIED_CORRECT' || evalResult.isEqual === true);

        const res = {
          success: true,
          tool: toolName,
          isEqual,
          proposedValue: evalResult.proposedValue,
          status: evalResult.status,
          variable: evalResult.variable || variable,
          feedback: evalResult.preferredResponse || '',
          targetExpression: targetExpression || activeProblemState?.active?.activeExpression || ''
        };

        recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
          tool: toolName,
          success: true,
          details: `Student step evaluated: status=${evalResult.status}, isEqual=${evalResult.isEqual}`
        });
        return res;
      }

      case TOOL_ALLOWLIST.SOLVE_CALCULUS: {
        const specialistAssist = require('./specialistAssist');
        const opRaw = String(args.operation || '').toUpperCase();
        const normalizedOp = opRaw === 'DIFFERENTIATE' ? 'DIFFERENTIATION' : (opRaw === 'INTEGRATE' ? 'INTEGRATION' : (args.operation || 'DIFFERENTIATION'));
        const calcRes = await specialistAssist.runTask({ domain: 'calculus', ...args, operation: normalizedOp });
        if (!calcRes || calcRes.status === 'FAILED') {
          return { success: false, tool: toolName, error: calcRes?.error || 'Calculus evaluation failed' };
        }
        return {
          success: true,
          tool: toolName,
          operation: args.operation,
          expression: args.expression,
          variable: args.variable || 'x',
          result: calcRes.exactResult,
          ...(calcRes.latexResult ? { latexResult: calcRes.latexResult } : {}),
          formattedResult: calcRes.formattedResult,
          derivationSteps: calcRes.derivationSteps || [],
          status: calcRes.status
        };
      }

      case TOOL_ALLOWLIST.SOLVE_GEOMETRY: {
        const specialistAssist = require('./specialistAssist');
        const geomRes = await specialistAssist.runTask({ domain: 'geometry', ...args });
        if (!geomRes || geomRes.status === 'FAILED' || geomRes.status === 'UNRESOLVED') {
          logToolTelemetry('TOOL_FAILED', toolName, geomRes?.error || 'Specialist evaluation failed');
          return { success: false, tool: toolName, error: geomRes?.error || 'Geometry evaluation failed' };
        }
        return {
          success: true,
          tool: toolName,
          operation: args.operation,
          ...(args.equation || args.expression ? { expression: args.equation || args.expression } : {}),
          ...(geomRes.lhs ? { lhs: geomRes.lhs, rhs: geomRes.rhs } : {}),
          ...(typeof geomRes.isIdentityValid === 'boolean' ? { isIdentityValid: geomRes.isIdentityValid } : {}),
          ...(geomRes.counterexample ? { counterexample: geomRes.counterexample } : {}),
          ...(Array.isArray(geomRes.domainRestrictions) ? { domainRestrictions: geomRes.domainRestrictions } : {}),
          ...(Array.isArray(geomRes.excludedCandidates) ? { excludedCandidates: geomRes.excludedCandidates } : {}),
          ...(Array.isArray(geomRes.general_solutions) ? { general_solutions: geomRes.general_solutions } : {}),
          result: geomRes.exactResult,
          ...(geomRes.latexResult ? { latexResult: geomRes.latexResult } : {}),
          formattedResult: geomRes.formattedResult,
          derivationSteps: geomRes.derivationSteps || [],
          details: geomRes.details || '',
          rawSpecialistResult: geomRes,
          status: geomRes.status
        };
      }

      case TOOL_ALLOWLIST.SEARCH_CONVERSATION_HISTORY: {
        const { query, limit = 3 } = args;
        const uid = sessionContext.uid || sessionContext.studentUid || null;

        const { getAdminFirestore, isAdminSdkAvailable } = require('./firebaseAdmin');
        if (!uid || !isAdminSdkAvailable()) {
          const res = {
            success: true,
            tool: toolName,
            query,
            matchesCount: 0,
            results: [],
            message: uid ? 'Firestore Admin unavailable for conversation search' : 'No student UID provided for conversation search'
          };
          recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
            tool: toolName,
            success: true,
            details: `Search executed (offline/no-uid mode) for query "${query}"`
          });
          return res;
        }

        try {
          const db = getAdminFirestore();
          const { getChatsCollectionName } = require('./firestoreNamespace');
          const chatsRef = db.collection('users').doc(uid).collection(getChatsCollectionName());
          const snap = await chatsRef.orderBy('timestamp', 'desc').limit(15).get();

          const matches = [];
          const cleanQuery = query.toLowerCase();
          const queryTerms = cleanQuery.split(/\s+/).filter(w => w.length > 2);
          const isRecencyQuery = /\b(?:last\s+(?:time|session|chat)|yesterday|previous|before)\b/i.test(cleanQuery);

          snap.forEach(docSnap => {
            const chat = docSnap.data();
            const title = chat.title || 'Untitled Session';
            const msgs = Array.isArray(chat.messages) ? chat.messages : [];
            const dateStr = chat.timestamp && chat.timestamp.toDate ? chat.timestamp.toDate().toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Recent';

            if (isRecencyQuery && matches.length < limit) {
              const lastUser = msgs.filter(m => m.role === 'user').slice(-1)[0];
              const lastAssistant = msgs.filter(m => m.role === 'assistant').slice(-1)[0];
              if (lastUser || lastAssistant) {
                matches.push({
                  chatId: docSnap.id,
                  title,
                  date: dateStr,
                  studentSnippet: (lastUser?.content || '').slice(0, 200),
                  tutorSnippet: (lastAssistant?.content || '').slice(0, 200)
                });
              }
              return;
            }

            let matchedTurn = null;
            for (let i = 0; i < msgs.length; i++) {
              const m = msgs[i];
              const textContent = (m.content || '').toLowerCase();
              const matchesAll = queryTerms.length > 0 && queryTerms.some(term => textContent.includes(term) || title.toLowerCase().includes(term));
              if (matchesAll) {
                const studentTurn = m.role === 'user' ? m.content : (msgs[i-1]?.content || '');
                const tutorTurn = m.role === 'assistant' ? m.content : (msgs[i+1]?.content || '');
                matchedTurn = {
                  chatId: docSnap.id,
                  title,
                  date: dateStr,
                  studentSnippet: studentTurn.slice(0, 200),
                  tutorSnippet: tutorTurn.slice(0, 200)
                };
                break;
              }
            }

            if (matchedTurn && matches.length < limit) {
              matches.push(matchedTurn);
            }
          });

          const res = {
            success: true,
            tool: toolName,
            query,
            matchesCount: matches.length,
            results: matches
          };

          recordTelemetry(TELEMETRY_EVENTS.TOOL_SUCCEEDED, {
            tool: toolName,
            success: true,
            details: `Found ${matches.length} past conversation match(es) for "${query}"`
          });
          return res;
        } catch (searchErr) {
          recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
            tool: toolName,
            success: false,
            details: `Search error: ${searchErr.message}`
          });
          return {
            success: false,
            tool: toolName,
            error: `Failed to search conversation history: ${searchErr.message}`
          };
        }
      }

      default:
        recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
          tool: toolName,
          success: false,
          details: `Execution not implemented for ${toolName}`
        });
        return { success: false, tool: toolName, error: `Execution not implemented for ${toolName}` };
    }
  } catch (execErr) {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_FAILED, {
      tool: toolName,
      success: false,
      details: `Execution exception: ${execErr.message}`
    });
    return {
      success: false,
      tool: toolName,
      error: `Execution error in ${toolName}: ${execErr.message}`
    };
  }
}

/**
 * Intelligent Tool Selector.
 * Analyzes student intent, user text, and conversation context to select
 * an appropriate tool without over-tooling ordinary tutoring interactions.
 *
 * @param {Object} studentIntent - Intent from studentIntentClassifier
 * @param {string} userText - Raw student message
 * @param {Array<Object>} conversationHistory - Prior conversation turns
 * @param {Object} activeProblemState - Active problem tracking
 * @returns {Object|null} { tool, reason, arguments } or null if no tool needed
 */
function isTrigOrPhysicsVisualCandidate(userText, conversationHistory = []) {
  if (!userText || typeof userText !== "string") return false;
  const lower = userText.trim().toLowerCase();

  // If student is just saying thanks, eureka, yes, ok, or simple number, don't trigger a new diagram
  if (/^(?:thanks|thank you|ok|okay|yes|yeah|got it|cool|awesome|aha|oh+h*|nice)[!.]*$/i.test(lower)) return false;
  if (/^[-+]?\d+(?:\.\d+)?$/.test(lower)) return false;

  // Check if immediate previous assistant turn already rendered a visual
  const prevAssistant = (conversationHistory || []).slice().reverse().find(m => m.role === "assistant");
  if (prevAssistant && hasVisualPresent(prevAssistant.content || "")) {
    if (!/\b(?:lengths?|sides?|show|draw|sketch|visual)\b/i.test(lower)) {
      return false;
    }
  }

  // Trigonometry queries:
  // Exclude symbolic trigonometric identity / formula inquiries (e.g. "Show me all the identities",
  // "Show me the Pythagorean trigonometric identities", "What about tangent?") which are algebraic/conceptual,
  // not numerical right-triangle side/angle evaluations.
  if (/\bidentit(?:y|ies)\b/i.test(lower) && !/\b(?:draw|sketch)\s+(?:a\s+|the\s+)?(?:right\s+)?triangle\b/i.test(lower)) {
    return false;
  }
  const hasSymbolicVarTrigOnly =
    /\b(?:sin|cos|tan|csc|sec|cot)\s*(?:\^\{?\d+\}?|[²³])?\s*\(\s*[xyz]\s*\)/i.test(lower) &&
    !/\d+\s*(?:°|deg|degrees|rad|radians)|\b(?:opposite|adjacent|hypotenuse|triangle|quadrant|reference\s+angle|coterminal)\b/i.test(lower);
  if (hasSymbolicVarTrigOnly) {
    return false;
  }

  const isTrigProblem = /\b(?:reference\s+angle|coterminal|quadrant)\b/i.test(lower) ||
    /\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s+(?:right\s+)?triangle\b/i.test(lower) ||
    /\b(?:sin|cos|tan|csc|sec|cot|sine|cosine|tangent|cosecant|secant|cotangent)\b/i.test(lower) ||
    /\b(?:lengths?|opposite|adjacent|hypotenuse)\b/i.test(lower);

  // Physics queries:
  const isPhysicsProblem = /\b(?:free\s+body\s+diagram|fbd|projectile|trajectory|launch\s+angle|incline|friction|normal\s+force|spring\s+constant|hooke'?s\s+law|circuit)\b/i.test(lower);

  return isTrigProblem || isPhysicsProblem;
}

function selectAppropriateTool(studentIntent, userText, conversationHistory = [], activeProblemState = null) {
  if (!userText || typeof userText !== 'string') return null;

  const clean = userText.trim();
  const lower = clean.toLowerCase();

  // 1. Check capability gap first: Do not attempt to select a tool if the request is an unsupported gap
  const gap = detectCapabilityGap(clean);
  if (gap.isGap) {
    recordTelemetry(TELEMETRY_EVENTS.CAPABILITY_GAP_DETECTED, {
      tool: gap.gapName,
      details: `Capability gap detected: ${gap.gapName}`
    });
    return {
      isCapabilityGap: true,
      gapName: gap.gapName,
      message: gap.message
    };
  }

    // 2. Normal Tutoring & Conversational Intent Exclusion (CRITICAL: Do NOT over-tool ordinary pedagogical queries)
  const isExplicitTripleTriangleQuery = /\b\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s+(?:right\s+)?triangle\b/i.test(lower);
  const isWorkCheckPhrase = /\b(?:check\s+(?:my\s+)?(?:work|step)|is\s+this\s+(?:step\s+)?(?:right|correct)|did\s+i\s+(?:do\s+this\s+right|mess\s+up|make\s+a\s+mistake)|is\s+my\s+work\s+(?:right|correct))\b/i.test(lower);
  const isConversationalOrConceptIntent = Boolean(
    studentIntent && (
      ['EXPLANATION_REQUEST', 'REFRAME_REQUEST', 'CONTINUATION', 'EUREKA_OR_GRATITUDE', 'CONFUSION', 'ALTERNATIVE_METHOD_REQUEST', 'METHOD_COMPARISON_REQUEST', 'WHY_EXPLANATION_REQUEST', 'INDEPENDENT_WORK_REQUEST', 'HINT_REQUEST'].includes(studentIntent.intent) ||
      (studentIntent.intent === 'CORRECTION' && studentIntent.isDisambiguation)
    )
  );
  const isOrdinaryTutoring =
    !isExplicitTripleTriangleQuery &&
    !isVisualRequested(clean) &&
    !/\b(?:calculate|compute|solve|graph|plot|draw|sketch|quiz|practice)\b/i.test(lower) &&
    !isWorkCheckPhrase &&
    !/\b\d+\s*[-+*\/=]/.test(clean) &&
    (isConversationalOrConceptIntent ||
     /\b(?:why|how come|what does (?:that|it) mean|explain (?:the|why|how)|intuition|concept|understand|identit(?:y|ies)|show\s+me\s+(?:all|the\s+others|another\s+way)|what\s+about\s+(?:tangent|cotangent|secant|cosecant|sine|cosine)|confused|lost|mess(?:ed)?\s+up|oops|haha|my bad|old problem|sorry|thanks|thank you)\b/i.test(lower));

  if (isOrdinaryTutoring && (!studentIntent || !['PRACTICE_REQUEST', 'PROPOSED_STEP', 'PROPOSED_ANSWER', 'VISUAL_REQUEST', 'GRAPH_REQUEST'].includes(studentIntent.intent))) {
    return null;
  }

    // 3. Past Conversation Search Intent: "What did we do last time?", "Remember when we did...", "What did I mess up on yesterday?"
  const isPastSearchPhrase = /\b(?:what\s+did\s+(?:we|i)\s+(?:do|work\s+on|solve|talk\s+about)\s+(?:last\s+time|yesterday|before)|remember\s+(?:when|our|last)|how\s+did\s+(?:we|i)\s+solve\s+that\s+last\s+time|look\s+up\s+past\s+(?:chats?|conversations?|sessions?)|search\s+(?:past|our|my)\s+(?:chats?|conversations?|history))\b/i.test(lower);
  if (isPastSearchPhrase) {
    recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
      tool: TOOL_ALLOWLIST.SEARCH_CONVERSATION_HISTORY,
      reason: 'Student asked to recall past session history',
      details: `query=${clean}`
    });
    return {
      tool: TOOL_ALLOWLIST.SEARCH_CONVERSATION_HISTORY,
      reason: 'Student explicitly asked to review or recall past conversation history.',
      arguments: {
        query: clean,
        limit: 3
      }
    };
  }

  // 4. Practice-Problem Generation Intent
  const isPracticePhrase = /\b(?:give\s+me\s+(?:another|a\s+harder|an\s+easier)\s+(?:problem|one|exercise)|give\s+me\s+an?\s+(?:harder|easier)\s+problem|quiz\s+me|give\s+me\s+one\s+to\s+practice|can\s+i\s+get\s+another\s+one(?:\s+to\s+practice)?|test\s+me|make\s+me\s+another\s+one|generate\s+a\s+(?:similar\s+)?problem|another\s+(?:problem|exercise)|practice\s+problem)\b/i.test(lower);
  if (studentIntent?.intent === 'PRACTICE_REQUEST' || isPracticePhrase) {
    const difficulty = /\bharder\b/i.test(lower) ? 'harder' : /\beasier\b/i.test(lower) ? 'easier' : 'similar';
    recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
      tool: TOOL_ALLOWLIST.GENERATE_PRACTICE_PROBLEM,
      reason: 'Student explicitly requested practice problem',
      details: `difficulty=${difficulty}`
    });
    return {
      tool: TOOL_ALLOWLIST.GENERATE_PRACTICE_PROBLEM,
      reason: 'Student requested a practice problem',
      arguments: {
        difficulty,
        concept: activeProblemState?.active?.targetConcept || ''
      }
    };
  }

  // 4. Function Graphing Request (Takes priority over general visual request if graph/plot specified)
  const graphMatch = clean.match(/\b(?:graph|plot)\s+(?:(?:the\s+)?(?:parabola|curve|function|equation)[:\s]*|(?:this\s+function[:\s]*)|(?:this\s*(?:please|kindly)?[:\s]*))?(?:y\s*=\s*|f\(x\)\s*=\s*)?([a-zA-Z0-9^*/+\-.\s()]+?)(?:\s+on\s+\[([-0-9.]+),\s*([-0-9.]+)\]|\s+from\s+([-0-9.]+)\s+to\s+([-0-9.]+)|\s*$)/i);
  if (graphMatch && !/\b(?:draw\s+a\s+triangle|sketch\s+the\s+triangle)\b/i.test(lower)) {
    let rawExpr = graphMatch[1].trim();
    rawExpr = rawExpr
      .replace(/^(?:(?:for\s+me|this|it|that|these|those)\s*)+(?:please|kindly)?[:\s]*/i, '')
      .replace(/^(?:(?:the\s+)?(?:function|curve|equation|formula))\s*(?:for\s+me)?[:\s]*/i, '')
      .replace(/^(?:f\(x\)|g\(x\)|h\(x\)|y)\s*=\s*/i, '')
      .trim();
    if (rawExpr.length > 0 && /[xX0-9]/.test(rawExpr)) {
      let domain = [-10, 10];
      if (graphMatch[2] !== undefined && graphMatch[3] !== undefined) {
        domain = [parseFloat(graphMatch[2]), parseFloat(graphMatch[3])];
      } else if (graphMatch[4] !== undefined && graphMatch[5] !== undefined) {
        domain = [parseFloat(graphMatch[4]), parseFloat(graphMatch[5])];
      }
      recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
        tool: TOOL_ALLOWLIST.RENDER_FUNCTION_GRAPH,
        reason: 'Student requested function graph',
        details: `expr=${rawExpr}, domain=[${domain.join(', ')}]`
      });
      return {
        tool: TOOL_ALLOWLIST.RENDER_FUNCTION_GRAPH,
        reason: 'Student requested graphing a mathematical function',
        arguments: {
          expression: rawExpr,
          domain
        }
      };
    }
  }

  // 5. Visual Instruction Request or Proactive STEM "Draw It Out" Visualization
  const wantsVisual = isVisualRequested(clean);
  const isSTEMCandidate = wantsVisual || isTrigOrPhysicsVisualCandidate(clean, conversationHistory);
  if (isSTEMCandidate) {
    // Check if right triangle parameters can be extracted
    const params = extractRightTriangleParameters(clean, conversationHistory, activeProblemState);
    if (params) {
      if (params.trigModel) {
        const isValid = verifyTrigTriangleModel(params, params.trigModel);
        if (!isValid) {
          recordTelemetry(TELEMETRY_EVENTS.TOOL_REJECTED, {
            tool: TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE,
            details: 'Trigonometric model failed verification'
          });
          return null;
        }
      }
      recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
        tool: TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE,
        reason: 'Student requested visual/sketch for geometric/trigonometric problem',
        details: `opp=${params.opp}, adj=${params.adj}, hyp=${params.hyp}`
      });
      return {
        tool: TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE,
        reason: 'Student explicitly requested visual/sketch representation',
        arguments: {
          opposite: params.opp,
          adjacent: params.adj,
          hypotenuse: params.hyp,
          angleLabel: params.angleLabel || 'θ',
          orientationNote: params.orientationNote || '',
          trigModel: params.trigModel || null
        },
        trigModel: params.trigModel || null
      };
    }
  }

  // 6. Student-Work Evaluation Request ("Check my work", proposed step)
  // Guard: Never route imperative new-problem commands ("Solve ...", "Evaluate ...", "Simplify ...", "Differentiate ...", "Integrate ...") to evaluate_student_work.
  const isImperativeProblemPrompt = /^(?:(?:now|please|can\s+you)\s+)?(?:solve|evaluate|simplify|differentiate|integrate|factor|expand|find|compute|calculate)\b/i.test(clean) &&
    !/\b(?:my\s+(?:work|step|answer)|i\s+got|confirm\s+my)\b/i.test(lower);
  if (!isImperativeProblemPrompt && (studentIntent?.intent === 'PROPOSED_STEP' || studentIntent?.intent === 'PROPOSED_ANSWER' || isWorkCheckPhrase)) {
    const target = activeProblemState?.active?.activeExpression || '';
    if (clean.length > 0) {
      recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
        tool: TOOL_ALLOWLIST.EVALUATE_STUDENT_WORK,
        reason: 'Student submitted work or requested verification of a proposed step',
        details: `step=${clean.slice(0, 50)}`
      });
      return {
        tool: TOOL_ALLOWLIST.EVALUATE_STUDENT_WORK,
        reason: 'Student submitted a step for evaluation',
        arguments: {
          studentStep: clean,
          targetExpression: target
        }
      };
    }
  }

  // 7. Explicit CAS / Deterministic Calculation Intent
  const isSimpleMentalMath = /^(?:what\s+is\s+)?-?\d+\s*[-+*\/]\s*-?\d+\s*\??$/i.test(clean);
  const isComplexCalc = /\b(?:calculate|compute|find\s+the\s+value\s+of|evaluate)\b/i.test(lower) ||
    /\\sqrt|\bsqrt\b|\bsec\b|\bcot\b|\bcsc\b|\bsin\b|\bcos\b|\btan\b|\^|\//.test(clean);

  if (isComplexCalc && !isSimpleMentalMath && !hasVisualPresent(clean)) {
    const calcExprMatch = clean.match(/(?:calculate|compute|evaluate|value\s+of)\s+([$a-zA-Z0-9.+\-*\/^()_\s\\]+)/i);
    const candidateExpr = calcExprMatch ? calcExprMatch[1].replace(/[$?]/g, '').trim() : null;

    const candidateNonMathWords = candidateExpr
      ? (candidateExpr.match(/\b[a-zA-Z]{2,}\b/g) || []).filter(
          w => !/^(?:sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|asin|acos|atan|sinh|cosh|tanh|sqrt|cbrt|ln|log|log10|exp|abs|pi|frac|left|right)$/i.test(w)
        )
      : [];

    if (candidateExpr && candidateExpr.length > 0 && /[-+*\/^0-9()]/.test(candidateExpr) && candidateNonMathWords.length < 2) {
      recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
        tool: TOOL_ALLOWLIST.CALCULATE_DETERMINISTIC,
        reason: 'Student requested deterministic/CAS calculation',
        details: `expr=${candidateExpr}`
      });
      return {
        tool: TOOL_ALLOWLIST.CALCULATE_DETERMINISTIC,
        reason: 'Complex calculation benefits from authoritative deterministic CAS evaluation',
        arguments: {
          expression: candidateExpr,
          operation: 'evaluate'
        }
      };
    }
  }

  // 8. Specialist Calculus & Geometry Intent (Active Mode Only)
  try {
    const specialistAssist = require('./specialistAssist');
    if (specialistAssist.getSpecialistMode() === 'active') {
      const specTask = specialistAssist.extractSpecialistTask(clean);
      if (specTask) {
        const toolName = specTask.domain === 'calculus' ? TOOL_ALLOWLIST.SOLVE_CALCULUS : TOOL_ALLOWLIST.SOLVE_GEOMETRY;
        recordTelemetry(TELEMETRY_EVENTS.TOOL_SELECTED, {
          tool: toolName,
          reason: 'Student prompt matches verified specialist domain task',
          details: specTask.operation
        });
        return {
          tool: toolName,
          reason: `Specialist ${specTask.domain} evaluation for ${specTask.operation}`,
          arguments: specTask
        };
      }
    }
  } catch (_) {}

  return null;
}

/**
 * Extracts and parses a model-emitted <tool_request>...</tool_request> block from assistant text.
 */
function extractModelToolRequest(text) {
  if (!text || typeof text !== 'string') return { hasRequest: false };

  const tagMatch = text.match(/<tool_request>([\s\S]*?)<\/tool_request>/i);
  if (tagMatch) {
    try {
      const parsed = JSON.parse(tagMatch[1].trim());
      return { hasRequest: true, rawJson: tagMatch[1].trim(), parsedRequest: parsed };
    } catch (parseErr) {
      return { hasRequest: true, rawJson: tagMatch[1].trim(), error: `Malformed JSON in tool_request: ${parseErr.message}` };
    }
  }

  const blockMatch = text.match(/```(?:json\s+)?tool_request\s*\n([\s\S]*?)```/i);
  if (blockMatch) {
    try {
      const parsed = JSON.parse(blockMatch[1].trim());
      return { hasRequest: true, rawJson: blockMatch[1].trim(), parsedRequest: parsed };
    } catch (parseErr) {
      return { hasRequest: true, rawJson: blockMatch[1].trim(), error: `Malformed JSON in tool_request: ${parseErr.message}` };
    }
  }

  return { hasRequest: false };
}

/**
 * Formats a structured tool result for injection into the model's conversation context.
 */
function formatToolResultContext(toolResult) {
  if (!toolResult) return '';

  const header = `\n\n[AUTHORITATIVE DETERMINISTIC TOOL RESULT - ${toolResult.tool ? toolResult.tool.toUpperCase() : 'UNKNOWN'}]`;

  if (!toolResult.success) {
    return `${header}
Status: FAILED (${toolResult.error || 'Execution error'})
Guidance: Inform the student honestly about this limitation without fabricating results.\n`;
  }

  let body = '';
  switch (toolResult.tool) {
    case TOOL_ALLOWLIST.CALCULATE_DETERMINISTIC:
      body = `Status: SUCCESS
Operation: ${toolResult.operation}
Expression: ${toolResult.expression}
Authoritative Verified Value: ${toolResult.result}
Numeric Value: ${toolResult.numericValue}
Pedagogical Directive: Use this exact verified value in your response. Do not contradict or alter it.`;
      break;

    case TOOL_ALLOWLIST.RENDER_GEOMETRY_TRIANGLE: {
      let trigDecomposition = '';
      if (toolResult.trigModel) {
        const tm = toolResult.trigModel;
        if (tm.isNested) {
          trigDecomposition = `\nAuthoritative Mathematical Decomposition:
- Expression: ${tm.outerFunction}(${tm.innerFunction}(${tm.argument.value}°))
- Step 1 (Inner Operation): ${tm.evaluatedInner.expression} = ${tm.evaluatedInner.numericValue} (${tm.evaluatedInner.unit})
- Step 2 (Outer Operation): ${tm.evaluatedOuter.expression} ≈ ${tm.evaluatedOuter.numericValue} (evaluated using the dimensionless real number in radians)
- Reference Triangle: positive Euclidean lengths opposite=${toolResult.opp}, adjacent=${toolResult.adj}, hypotenuse=${toolResult.hyp} for reference angle ${toolResult.angleLabel}.
Pedagogical Directive: Include the authoritative geometry token "${toolResult.token}" on its own line (do NOT wrap it in code blocks or backticks).
CRITICAL MATHEMATICAL DISTINCTION:
- The angle magnitude is ${Math.abs(tm.argument.value)}°.
- The triangle adjacent side is ${toolResult.adj}, NOT ${Math.abs(tm.argument.value)}.
- The cotangent of ${tm.argument.value}° is ${tm.evaluatedInner.numericValue}, NOT ${Math.abs(tm.argument.value)}.
- In your explanation, NEVER claim that the degree angle magnitude is a side length. State the verified values above.`;
        } else {
          trigDecomposition = `\nAuthoritative Mathematical Context:
- Evaluated: ${tm.evaluatedInner.expression} = ${tm.evaluatedInner.numericValue}
- Reference Triangle: positive Euclidean lengths opposite=${toolResult.opp}, adjacent=${toolResult.adj}, hypotenuse=${toolResult.hyp} for reference angle ${toolResult.angleLabel}.
Pedagogical Directive: Include the authoritative geometry token "${toolResult.token}" on its own line. Reference triangle side lengths are positive Euclidean lengths.`;
        }
      }

      body = `Status: SUCCESS
Geometry Token: ${toolResult.token}
Triangle Parameters: opposite=${toolResult.opp}, adjacent=${toolResult.adj}, hypotenuse=${toolResult.hyp}
Angle Label: ${toolResult.angleLabel}
${trigDecomposition ? trigDecomposition : 'Pedagogical Directive: Include the authoritative geometry token "' + toolResult.token + '" on its own line. DO NOT output an ASCII or text triangle diagram; the interactive geometry component will be rendered directly by the canvas engine. Provide only the geometry token and a brief mathematical explanation. Reference triangle side lengths are positive Euclidean lengths.'}`;
      break;
    }

    case TOOL_ALLOWLIST.RENDER_FUNCTION_GRAPH:
      body = `Status: SUCCESS
Graph Token: ${toolResult.token}
Function: ${toolResult.expression}
Domain: [${toolResult.domain.join(', ')}]
Pedagogical Directive: Include the authoritative graph token "${toolResult.token}" on its own line and explain the function's visual behavior.`;
      break;

    case TOOL_ALLOWLIST.GENERATE_PRACTICE_PROBLEM:
      body = `Status: SUCCESS
Target Concept: ${toolResult.targetConcept}
Difficulty: ${toolResult.difficulty}
Generated Problem: ${toolResult.problemText}
Pedagogical Directive: Present this practice problem to the student clearly. Invite them to try solving it. DO NOT reveal the solution in this turn.`;
      break;

    case TOOL_ALLOWLIST.EVALUATE_STUDENT_WORK:
      body = `Status: SUCCESS
Evaluation Status: ${toolResult.status}
Is Mathematically Equivalent: ${toolResult.isEqual}
Proposed Value: ${toolResult.proposedValue !== undefined ? toolResult.proposedValue : 'N/A'}
Pedagogical Directive: ${toolResult.feedback || (toolResult.isEqual ? 'Acknowledge the student\'s correct step and guide them forward.' : 'Help the student identify the error in their proposed step without discouragement.')}`;
      break;

    
    case TOOL_ALLOWLIST.SOLVE_CALCULUS:
    case TOOL_ALLOWLIST.SOLVE_GEOMETRY: {
      const steps = Array.isArray(toolResult.derivationSteps) && toolResult.derivationSteps.length > 0
        ? '\nDerivation Steps:\n' + toolResult.derivationSteps.map(s => '  * ' + s).join('\n')
        : '';
      body = `Status: SUCCESS
Operation: ${toolResult.operation}
Authoritative Verified Value: ${toolResult.formattedResult || toolResult.result}
Exact Value: ${toolResult.result}${steps}
Pedagogical Directive: Use these exact verified values and derivation steps in your explanation. Do not contradict or alter them.`;
      break;
    }

    case TOOL_ALLOWLIST.SEARCH_CONVERSATION_HISTORY:
      if (toolResult.results && toolResult.results.length > 0) {
        const summary = toolResult.results.map((r, i) =>
          `[Past Chat #${i+1}: "${r.title || 'Untitled'}" (${r.date || 'Recent'})]\n- Student: ${r.studentSnippet}\n- Pythos: ${r.tutorSnippet}`
        ).join('\n\n');
        body = `Status: SUCCESS\nQuery: "${toolResult.query}"\nFound ${toolResult.results.length} relevant past conversation turn(s):\n${summary}\n\nPedagogical Directive: Integrate this shared history naturally to encourage the student and build continuity. Never recite raw logs mechanically.`;
      } else {
        body = `Status: NO_MATCHES\nQuery: "${toolResult.query}"\nNo relevant past conversation turns found.\nDirective: Warmly tell the student you don't have that specific past problem recorded in this chat history, and invite them to remind you what it was.`;
      }
      break;

    default:
      body = `Status: SUCCESS
Data: ${JSON.stringify(toolResult)}`;
      break;
  }

  recordTelemetry(TELEMETRY_EVENTS.TOOL_RESULT_INJECTED, {
    tool: toolResult.tool,
    details: `Injected result context for ${toolResult.tool}`
  });

  return `${header}\n${body}\n`;
}

module.exports = {
  TOOL_ALLOWLIST,
  ALLOWED_TOOL_NAMES,
  TELEMETRY_EVENTS,
  recordTelemetry,
  getTelemetryLog,
  clearTelemetryLog,
  detectCapabilityGap,
  validateToolRequest,
  executeTool,
  selectAppropriateTool,
  extractModelToolRequest,
  formatToolResultContext
};
