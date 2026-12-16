/*
    contextManager.js

    Pythos Conversation Context & State Manager (Phase B).

    Responsibilities:
    1. Enforces deterministic token-budgeting and windowing for the Ollama inference boundary.
    2. Maintains a small, verbatim recent conversation window (default: last 4-6 turns).
    3. Deterministically tracks the Active Problem & Topic state:
       - Subject, Domain, Subtype, Active Equation/Function, Variables, Parameters, Verified Facts.
    4. Handles lightweight, deterministic topic transitions:
       - Moves retired topics to an in-session archive without destroying full chat history.
       - Restores archived problem state when students ask to return (e.g. "Let's go back to that quadratic").
    5. Formats structured, non-authoritative active problem context for prompt injection.
    6. Preserves student correction authority over historical statements.
    7. Provides robust, graceful fallback behavior so context management failures never disrupt tutoring.
*/

const math = require('mathjs');
const { classifyProblem, extractAnswerFormattingRequirements, extractRightTriangleTarget } = require('./problemClassifier');
const { transpileSpokenMath } = require('./inputInterpreter');
const { resolveReferentialContext } = require('./deterministicRouter');
const { evaluateLinearEquationStep, evaluateEquationCandidate, checkAmbiguousNotation } = require('./studentWorkEvaluator');
const { extractNotationClarificationContext, applyConfirmedNotationClarification } = require('./mathFormatDetector');
const mathjsVerifier = require('./mathjsVerifier');
const { isMethodFollowUpRequest, extractProblemStructure } = require('./alternativeMethod');
const { toCanonicalMath, extractCanonicalVariables } = require('./mathCanonical');
const { extractLinearDenominatorRestrictions } = require('./toolHandoffBuilder');
const { buildProblemModel } = require('./problemModeler');
const { extractOriginalDomainProfile, classifyUserTask } = require('./mathIR');

/**
 * A problem statement is "multi-part" when it spans multiple lines or is long enough that
 * reducing it to a single extracted equation would discard equations, definitions, or objectives.
 */
function isMultiPartProblemText(text) {
  if (!text || typeof text !== 'string') return false;
  const t = text.trim();
  if (t.length > 160) return true;
  // A short display-math block (e.g. \[\n\boxed{\frac{1-\cos^2(x)}{\sin(x)} + ...}\n\]) is a single expression, not a multi-part problem.
  const withoutLatex = t.replace(/\\[a-zA-Z]+/g, '');
  const hasProseSentence = /\b[a-zA-Z]{4,}\s+[a-zA-Z]{3,}\s+[a-zA-Z]{3,}\b/.test(withoutLatex);
  return hasProseSentence && /\n/.test(t) && t.split(/\r?\n/).filter(l => l.trim()).length >= 3;
}

// Exact math instance with rational Fraction and BigNumber support
const exactMath = math.create(math.all, {
  number: 'Fraction',
  precision: 64
});

// ── Bounded Context Budget Constants (8,192 Total Context Window) ────────────
const TOTAL_CONTEXT_LIMIT = 8192;
const MAX_INPUT_TOKEN_TARGET = 5800; // Leaves ~2,392 tokens for generation headroom
const RECENT_VERBATIM_TURNS = 5;    // 5 turns = up to 10 user/assistant messages

/**
 * Deterministically verifies a pure numeric equality proposition (e.g. 10^2 + 24^2 = 26^2, 2 + 2 = 5).
 * Strictly separates proposition recognition (evaluable numeric equality) from mathematical truth (verification).
 * Enforces exact mathematical fraction and BigNumber equivalence, eliminating floating-point tolerance false-positives.
 */
function verifyDeterministicProposition(expr) {
  if (!expr || typeof expr !== 'string' || !expr.includes('=')) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: null, exactLhs: null, exactRhs: null };
  }
  const parts = expr.split('=');
  if (parts.length !== 2) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: null, exactLhs: null, exactRhs: null };
  }
  const lhs = parts[0].trim();
  const rhs = parts[1].trim();
  if (!lhs || !rhs) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: null, exactLhs: null, exactRhs: null };
  }

  // Pre-check for division by zero or indeterminate forms
  if (/\/\s*[+-]?(?:0+(?:\.0*)?|\.0+)(?![0-9.])/.test(lhs) || /\/\s*[+-]?(?:0+(?:\.0*)?|\.0+)(?![0-9.])/.test(rhs) ||
      /\b0\^0\b/.test(lhs) || /\b0\^0\b/.test(rhs)) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: 'Division by zero or indeterminate form' };
  }

  // Reject expressions with unknown variables (exclude constants pi/e and standard math functions)
  const cleanLhs = lhs.replace(/\b(?:pi|e|sqrt|sin|cos|tan|log|ln|abs)\b/gi, '').replace(/[π]/g, '');
  const cleanRhs = rhs.replace(/\b(?:pi|e|sqrt|sin|cos|tan|log|ln|abs)\b/gi, '').replace(/[π]/g, '');
  if (/[a-zA-Z]/.test(cleanLhs) || /[a-zA-Z]/.test(cleanRhs)) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: 'Variables not allowed in numeric proposition' };
  }

  // Identical symbolic match (reflexive property A = A)
  if (lhs === rhs) {
    return {
      isProposition: true,
      isVerified: true,
      isApproximate: false,
      details: `${lhs} = ${rhs} (identical expression match)`,
      exactLhs: lhs,
      exactRhs: rhs
    };
  }

  const hasTranscendental = /\b(?:pi|e)\b/i.test(lhs) || /\b(?:pi|e)\b/i.test(rhs) || /[π]/.test(lhs) || /[π]/.test(rhs) ||
                            /\b(?:sin|cos|tan|log|ln)\b/i.test(lhs) || /\b(?:sin|cos|tan|log|ln)\b/i.test(rhs);
  const hasRoot = /\bsqrt\b/i.test(lhs) || /\bsqrt\b/i.test(rhs);

  // 1. Exact rational fraction evaluation with exactMath
  if (!hasTranscendental && !hasRoot) {
    try {
      const exactLhs = exactMath.evaluate(lhs);
      const exactRhs = exactMath.evaluate(rhs);
      if (exactLhs && exactRhs && exactLhs.isFraction && exactRhs.isFraction) {
        const isExactlyEqual = Boolean(exactMath.equal(exactLhs, exactRhs));
        const lhsDisplay = exactMath.format(exactLhs);
        const rhsDisplay = exactMath.format(exactRhs);
        return {
          isProposition: true,
          isVerified: isExactlyEqual,
          isApproximate: false,
          details: isExactlyEqual
            ? `${lhs} = ${rhs} (exact match: ${lhsDisplay})`
            : `${lhs} evaluates to ${lhsDisplay}, which does not equal ${rhsDisplay}`,
          exactLhs: lhsDisplay,
          exactRhs: rhsDisplay
        };
      }
    } catch (_) {}
  }

  // 2. Roots and transcendental evaluation
  try {
    const numLhs = math.evaluate(lhs);
    const numRhs = math.evaluate(rhs);

    // Reject complex results over real domain (e.g. sqrt(-1))
    if ((numLhs && typeof numLhs === 'object' && numLhs.isComplex) ||
        (numRhs && typeof numRhs === 'object' && numRhs.isComplex)) {
      return { isProposition: false, isVerified: false, isApproximate: false, details: 'Complex number over real domain' };
    }

    if (typeof numLhs !== 'number' || !Number.isFinite(numLhs) || isNaN(numLhs)) {
      return { isProposition: false, isVerified: false, isApproximate: false, details: 'Non-finite LHS' };
    }
    if (typeof numRhs !== 'number' || !Number.isFinite(numRhs) || isNaN(numRhs)) {
      return { isProposition: false, isVerified: false, isApproximate: false, details: 'Non-finite RHS' };
    }

    // Check for exact integer root e.g. sqrt(4) = 2, sqrt(9) = 3
    if (hasRoot && !hasTranscendental && Number.isInteger(numLhs) && Number.isInteger(numRhs) && numLhs === numRhs) {
      return {
        isProposition: true,
        isVerified: true,
        isApproximate: false,
        details: `${lhs} = ${rhs} (exact integer match: ${numLhs})`,
        exactLhs: numLhs,
        exactRhs: numRhs
      };
    }

    // Transcendental or irrational expressions paired with decimal numbers:
    // In exact mathematics, an irrational/transcendental value NEVER equals a finite decimal.
    const diff = Math.abs(numLhs - numRhs);
    const isClose = diff < 1e-4;

    return {
      isProposition: true,
      isVerified: false, // Strict exact equality does NOT hold
      isApproximate: isClose,
      details: isClose
        ? `${lhs} is approximately ${numRhs} (diff ≈ ${diff.toExponential(2)}), but strict equality does not hold because the exact value is irrational/transcendental.`
        : `${lhs} evaluates to ${numLhs}, which does not equal ${numRhs}`,
      exactLhs: numLhs,
      exactRhs: numRhs
    };
  } catch (err) {
    return { isProposition: false, isVerified: false, isApproximate: false, details: err.message };
  }
}

function estimateTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  return Math.ceil(text.length / 3.6);
}

/**
 * Detects whether the latest user message indicates an explicit topic transition
 * or return to a previously archived problem.
 */
function detectTopicTransitionIntent(userText) {
  if (!userText || typeof userText !== 'string') return { type: 'NONE' };
  const text = userText.trim();
  const lower = text.toLowerCase();

  // 1. Explicit return to previous problem
  // e.g. "Let's go back to that quadratic", "Go back to the first problem", "Return to the river problem", "Can we go back to problem 1?"
  const returnMatch = lower.match(/(?:go\s+back\s+to|return\s+to|back\s+to|switch\s+back\s+to|can\s+we\s+go\s+back\s+to)\s+(?:the\s+)?(?:(first|previous|earlier)\s*(?:one|problem)?|(problem\s+\d+)|that\s+([a-zA-Z0-9\s]+?)|the\s+([a-zA-Z0-9\s]+?)|([a-zA-Z0-9\s]+?))(?:\s*problem|\s*equation|\s*question|\s*scenario|[.?!]|$)/i) ||
                      lower.match(/^(?:wait,?\s+)?(?:can\s+we\s+go\s+back|let'?s\s+go\s+back|go\s+back)(?:\s+to\s+(?:the\s+)?([a-zA-Z0-9\s]+))?[.?!]?$/i);
  if (returnMatch) {
    const targetDesc = (returnMatch[1] || returnMatch[2] || returnMatch[3] || returnMatch[4] || returnMatch[5] || '').trim();
    return {
      type: 'RETURN_TO_ARCHIVED',
      target: targetDesc
    };
  }

  // 2. Explicit switch to new topic / problem
  // e.g. "Let's switch topics", "New problem:", "Actually never mind, new problem: Solve 2y - 7 = 11", "Let us solve a new problem: 4m + 3 = 19"
  const switchMatch = lower.match(/^(?:let's\s+switch\s+topics?|switch\s+topics?|new\s+problem|next\s+problem|different\s+question|can\s+we\s+switch|let's\s+change\s+the\s+subject|moving\s+on\s+to)\b/i) ||
                      lower.match(/\b(?:new|next|different)\s+problem\s*:/i) ||
                      lower.match(/^(?:actually\s+)?never\s+mind\b/i) ||
                      lower.match(/(?:let's\s+do|can\s+we\s+do|how\s+about)\s+(?:physics|calculus|algebra|geometry|something\s+else)\s+(?:instead|now)/i);
  if (switchMatch) {
    return {
      type: 'NEW_TOPIC_EXPLICIT'
    };
  }

  // 3. Explicit correction / modification of previous problem or premise disambiguation
  const isPremiseOrCorrection =
    /\b(?:i\s+think\s+)?(?:you\s+have|you\s+got|you\'?re\s+using|you\s+used)\s+(?:the|teh|a)\s+(?:wrong|incorrect)\s+([a-zA-Z\s]+)/i.test(lower) ||
    /\b(?:the|teh)\s+([a-zA-Z\s]+)\s+(?:is|was|are|were|seems?)\s+(?:wrong|incorrect|off)\b/i.test(lower) ||
    /\b(?:the|teh)\s+([a-zA-Z\s]+)\s+(?:should|would|must)\s+be\s+([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i.test(lower) ||
    /\b(?:you\s+have|you\s+got)\s+(?:teh|the)\s+([a-zA-Z\s]+)\s+wrong\b/i.test(lower) ||
    /\b(?:i\s+think\s+)?(?:you|you\'ve|there\'?s)\s+(?:have\s+)?(?:made\s+a\s+mistake|got\s+the\s+wrong|have\s+the\s+wrong|used\s+the\s+wrong)\b/i.test(lower) ||
    /\b(?:the\s+angle|the\s+number|the\s+side|the\s+formula|the\s+value)\s+(?:is\s+actually|is\s+supposed\s+to\s+be|should\s+be|would\s+be)\s+([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i.test(lower);

  const isCorrection = isPremiseOrCorrection ||
                       /\b(?:wait|sorry|actually|correction|oops|no\s*wait|typo)\b.*?\b(?:is\s+actually|i\s+meant|i\s+mean|i\s+said|instead\s+of|actually\s+shows|actually\s+find|(?:the\s+)?equation\s+(?:was|is))\b/i.test(lower) ||
                       /\b(?:i\s+meant|meant\s+to\s+say|my\s+bad,?\s+i\s+meant|typo,?\s+meant|actually\s+the\s+third\s+side\s+is|actually\s+i\s+need|actually,?\s+solve\s+for|(?:the\s+)?equation\s+(?:was|is)\s+actually|actually[,\s]+(?:the\s+)?equation\s+(?:was|is))\b/i.test(lower) ||
                       /^(?:nope|nah|no|not\s+quite)[,.\s]+(?:future|actually|i\s+mean|it\'?s|i\s+meant|not\s+that|another|next)\b/i.test(lower) ||
                       /^(?:nope|nah)[,.\s!]*$/i.test(lower) ||
                       /^(?:(?:nope|nah|no)[,.\s]+)?(?:that\'?s|that\s+is)\s+not\s+what\s+i\s+(?:meant|said|asked|was\s+saying)\b/i.test(lower) ||
                       /^(?:(?:nope|nah|no)[,.\s]+)?you\s+misunderstood\b/i.test(lower) ||
                       /^(?:i\s+don\'?t\s+mean\s+that|not\s+what\s+i\s+mean|not\s+what\s+i\s+asked)\b/i.test(lower);
  if (isCorrection) {
    return {
      type: 'CORRECTION',
      text
    };
  }

  return { type: 'NONE' };
}

/**
 * Deterministically extracts the Active Problem State from conversation history.
 * Prefers Phase A referential resolver, problemClassifier, and verified facts.
 */
function extractActiveProblemState(messages = [], preflightFacts = [], options = {}) {
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    return null;
  }

  const excludeUnverifiedUserSteps = Boolean(options && options.excludeUnverifiedUserSteps);
  const isRejectionAssistantMsg = (asstMsg) => {
    if (!asstMsg || asstMsg.role !== 'assistant' || typeof asstMsg.content !== 'string') return false;
    return /(?:❌|\b(?:not\s+quite|incorrect|watch\s+the\s+sign|check\s+(?:the\s+sign|your\s+work|arithmetic)|wrong|mistake|careful|isn'?t\s+right|does\s+not\s+satisfy|doesn'?t\s+satisfy|extraneous|domain\s+violation)\b)/i.test(asstMsg.content);
  };

  const userMessages = messages.filter(m => m && m.role === 'user');
  if (userMessages.length === 0) return null;

  const latestUser = userMessages[userMessages.length - 1].content;
  const transition = detectTopicTransitionIntent(latestUser);

  // Discover all explicit problems across the session to build current & archive state
  const sessionProblems = [];
  let currentActive = null;
  let lastProblemResetIndex = 0;
  const lastUserMsgForClarify = [...messages].reverse().find(m => m && m.role === 'user' && typeof m.content === 'string');
  const historyBeforeClarify = lastUserMsgForClarify ? messages.slice(0, messages.lastIndexOf(lastUserMsgForClarify)) : messages;
  const activeClarificationCtx = lastUserMsgForClarify
    ? extractNotationClarificationContext(lastUserMsgForClarify.content, historyBeforeClarify)
    : { hasExplicitClarification: false };

  for (let i = 0; i < messages.length; i++) {
    const rawMsg = messages[i];
    if (!rawMsg || !rawMsg.content) continue;
    const msg = (activeClarificationCtx.hasExplicitClarification && rawMsg.role === 'user' && typeof rawMsg.content === 'string')
      ? { ...rawMsg, content: applyConfirmedNotationClarification(rawMsg.content, activeClarificationCtx) }
      : rawMsg;

    // We process user messages as primary problem statements, but when a user message
    // did not establish a problem (e.g. image-based upload or terse prompt), we inspect
    // the assistant message containing the transcribed/extracted problem!
    const isAssistant = msg.role === 'assistant';
    if (isAssistant) {
      const prevMsg = i > 0 ? messages[i - 1] : null;
      const prevHadImage = prevMsg && ((Array.isArray(prevMsg.images) && prevMsg.images.length > 0) ||
                                       (typeof prevMsg.content === 'string' && prevMsg.content.includes('[IMAGE_ATTACHED]')) ||
                                       prevMsg.hasHistoricalImage === true);
      const prevIsTerseOrGeneric = prevMsg && !prevHadImage &&
        /^(?:(?:can\s+you\s+)?(?:please\s+)?(?:help(?:\s+me)?|solve|check|work\s+out|look\s+at)\s+(?:this|my\s+work)|here\s+(?:is|'s)\s+(?:my\s+)?(?:problem|work|homework)|solve\s+this|what\s+is\s+this|check\s+this)[.?!]?$/i.test(prevMsg.content.trim());

      // Extract explicit geometric diagram or function graph if rendered by assistant
      const geomMatch = msg.content.match(/\[GEOMETRY:\s*([a-zA-Z]+),?\s*([^\]]+)\]/i);
      if (geomMatch) {
        const geomType = geomMatch[1].toLowerCase();
        const geomParamsStr = geomMatch[2];
        const geomVars = {};
        const pairs = geomParamsStr.split(/,\s*/);
        for (const p of pairs) {
          const [k, v] = p.split('=');
          if (k && v) geomVars[k.trim()] = isNaN(Number(v.trim())) ? v.trim() : Number(v.trim());
        }
        if (!currentActive) {
          currentActive = {
            domain: 'GEOMETRY',
            subtype: 'RIGHT_TRIANGLE_GEOMETRY',
            activeExpression: null,
            knownVariables: geomVars,
            unknownQuantities: [],
            assumptions: [`Geometric ${geomType} diagram rendered in conversation`],
            requiredMethod: 'Euclidean geometric relationships and trigonometry',
            initialUserPrompt: prevMsg ? prevMsg.content : msg.content,
            transcription: msg.content.slice(0, 300),
            status: 'ACTIVE',
            geometry: { type: geomType, parameters: geomVars },
            currentStepEquation: null,
            verifiedSolution: null,
            isCompleted: false,
            nextOperation: null
          };
        } else {
          currentActive.geometry = { type: geomType, parameters: geomVars };
          currentActive.knownVariables = { ...(currentActive.knownVariables || {}), ...geomVars };
        }
      }

      const graphMatch = msg.content.match(/\[GRAPH:\s*([^\]]+)\]/i);
      if (graphMatch) {
        const graphExpr = graphMatch[1].trim();
        if (!currentActive) {
          currentActive = {
            domain: 'ALGEBRA',
            subtype: 'FUNCTION_GRAPH',
            activeExpression: graphExpr,
            knownVariables: { function: graphExpr },
            unknownQuantities: [],
            assumptions: [`Function graph ${graphExpr} rendered in conversation`],
            requiredMethod: 'Function analysis and graphical interpretation',
            initialUserPrompt: prevMsg ? prevMsg.content : msg.content,
            transcription: msg.content.slice(0, 300),
            status: 'ACTIVE',
            currentStepEquation: null,
            verifiedSolution: null,
            isCompleted: false,
            nextOperation: null
          };
        } else {
          if (!currentActive.activeExpression) currentActive.activeExpression = graphExpr;
          currentActive.knownVariables = { ...(currentActive.knownVariables || {}), function: graphExpr };
        }
      }

      if (!currentActive || prevHadImage || prevIsTerseOrGeneric) {
        const assistantCls = classifyProblem(msg.content);
        if (assistantCls && assistantCls.problemDomain !== 'UNKNOWN' && assistantCls.problemDomain !== 'OFF_TOPIC') {
          let extractedMath = null;
          const displayMatch = msg.content.match(/\$\$\s*([^\$]+?)\s*\$\$/);
          if (displayMatch) {
            extractedMath = displayMatch[1].trim();
          } else {
            const inlineEqMatch = msg.content.match(/\$([a-zA-Z0-9+\-*/^().\s\\]+=[a-zA-Z0-9+\-*/^().\s\\]+)\$/);
            if (inlineEqMatch) {
              extractedMath = inlineEqMatch[1].trim();
            }
          }

          const asstFmtReqs = extractAnswerFormattingRequirements(msg.content);
          const asstTriTarget = extractRightTriangleTarget(msg.content);

          if (!currentActive) {
            currentActive = {
              domain: assistantCls.problemDomain,
              subtype: assistantCls.problemSubtype,
              activeExpression: extractedMath || null,
              knownVariables: assistantCls.knownQuantities || {},
              unknownQuantities: assistantCls.unknownQuantities || [],
              assumptions: assistantCls.assumptions || [],
              formattingRequirements: asstFmtReqs || null,
              targetValue: asstTriTarget ? asstTriTarget.targetValue : null,
              formula: asstTriTarget ? asstTriTarget.formula : null,
              requiredMethod: assistantCls.requiredMethod || null,
              initialUserPrompt: prevMsg ? prevMsg.content : msg.content,
              transcription: msg.content.slice(0, 300),
              imageDerived: Boolean(prevHadImage),
              status: 'ACTIVE',
              currentStepEquation: null,
              verifiedSolution: null,
              isCompleted: false,
              nextOperation: null
            };
          } else if (prevHadImage || prevIsTerseOrGeneric) {
            currentActive.domain = assistantCls.problemDomain;
            currentActive.subtype = assistantCls.problemSubtype;
            if (extractedMath && !currentActive.activeExpression) currentActive.activeExpression = extractedMath;
            if (assistantCls.knownQuantities && Object.keys(assistantCls.knownQuantities).length > 0) {
              currentActive.knownVariables = { ...currentActive.knownVariables, ...assistantCls.knownQuantities };
            }
            if (!currentActive.transcription) {
              currentActive.transcription = msg.content.slice(0, 300);
            }
          }
        }
      }
      const asstFmtReqs = extractAnswerFormattingRequirements(msg.content);
      const asstTriTarget = extractRightTriangleTarget(msg.content);
      if (currentActive) {
        if (!currentActive.formattingRequirements && asstFmtReqs) {
          currentActive.formattingRequirements = asstFmtReqs;
        }
        if (!currentActive.targetValue && asstTriTarget) {
          currentActive.targetValue = asstTriTarget.targetValue;
          currentActive.formula = asstTriTarget.formula;
        }
        if (/\bpythagorean\s+identit(?:y|ies)\b/i.test(msg.content) ||
            (/(?:\\?sin\s*(?:\^\{?2\}?|²)|1\s*-\s*\\?cos\s*(?:\^\{?2\}?|²))/i.test(msg.content) && /\bidentit(?:y|ies)\b/i.test(msg.content))) {
          currentActive.recentExplanationTopic = 'Pythagorean Trigonometric Identities (1. sin²(x) + cos²(x) = 1; 2. 1 + tan²(x) = sec²(x); 3. 1 + cot²(x) = csc²(x))';
        }
      }
      continue;
    }

    // Alternative-method / method-comparison follow-ups ("Try another method", "Can you solve that
    // using Hamilton-Jacobi?", "Compare the two derivations") always refer to the active problem.
    // They must never archive it, overwrite its expression, or be parsed as a new equation.
    if (currentActive && isMethodFollowUpRequest(msg.content)) {
      currentActive.lastMethodFollowUp = msg.content;
      continue;
    }

    const classification = classifyProblem(msg.content);
    const mathExpr = resolveReferentialContext(msg.content, messages.slice(0, i + 1));
    const trans = detectTopicTransitionIntent(msg.content);

    // Extract simulation state if present in prompt
    const simMatch = msg.content.match(/\[SIMULATION STATE - ([^\]]+)\]/i);
    if (simMatch) {
      const simTitle = simMatch[1].trim();
      const settingsMatch = msg.content.match(/• Live Settings:\s*([^\n]+)/i);
      const metricsMatch = msg.content.match(/• Calculated Values:\s*([^\n]+)/i);

      const liveSettingsStr = settingsMatch ? settingsMatch[1].trim() : '';
      const calculatedStr = metricsMatch ? metricsMatch[1].trim() : '';

      const simVars = {};
      if (liveSettingsStr) {
        const pairs = liveSettingsStr.split(/,\s*(?=[a-zA-Z(θ])/);
        for (const pair of pairs) {
          const eqParts = pair.split('=');
          if (eqParts.length === 2) {
            const rawK = eqParts[0].trim();
            const k = rawK.replace(/\s*\([^)]*\)/g, '').toLowerCase();
            const v = eqParts[1].trim();
            simVars[k] = v;
            simVars[rawK] = v;
          }
        }
      }
      if (calculatedStr) {
        const cPairs = calculatedStr.split(/,\s*(?=[a-zA-Z(θ])/);
        for (const pair of cPairs) {
          const colonParts = pair.split(/[:=]/);
          if (colonParts.length === 2) {
            const rawK = colonParts[0].trim();
            const k = rawK.replace(/\s*\([^)]*\)/g, '').toLowerCase();
            const v = colonParts[1].trim();
            simVars[k] = v;
            simVars[rawK] = v;
          }
        }
      }

      if (!currentActive) {
        const isTrig = /circle|triangle|trigonometry|tangent|angle/i.test(simTitle);
        const isCalc = /calculus|derivative|integral/i.test(simTitle);
        currentActive = {
          domain: isTrig ? 'TRIGONOMETRY' : (isCalc ? 'CALCULUS' : 'PHYSICS'),
          subtype: 'SIMULATION_EXPERIMENT',
          activeExpression: null,
          knownVariables: simVars,
          unknownQuantities: [],
          assumptions: [`Active classical instrument in Sim Lab: ${simTitle}`],
          requiredMethod: `Interactive simulation exploration of ${simTitle}`,
          initialUserPrompt: msg.content,
          transcription: msg.content.slice(0, 300),
          status: 'ACTIVE',
          simulation: {
            modelName: simTitle,
            settings: liveSettingsStr,
            metrics: calculatedStr
          },
          currentStepEquation: null,
          verifiedSolution: null,
          isCompleted: false,
          nextOperation: null
        };
      } else {
        currentActive.simulation = {
          modelName: simTitle,
          settings: liveSettingsStr,
          metrics: calculatedStr
        };
        currentActive.knownVariables = { ...(currentActive.knownVariables || {}), ...simVars };
      }
    }

    if (trans.type === 'RETURN_TO_ARCHIVED') {
      const target = (trans.target || '').toLowerCase();
      let foundIdx = -1;
      if (target.includes('first') || target === 'problem 1' || target === '1') {
        foundIdx = 0;
      } else if (target.includes('previous') || target.includes('earlier') || target.includes('last') || target === '') {
        foundIdx = sessionProblems.length - 1;
      } else {
        foundIdx = sessionProblems.findIndex(p =>
          (p.domain && (p.domain.toLowerCase().includes(target) || (target.includes('triangle') && (p.domain === 'TRIGONOMETRY' || p.domain === 'GEOMETRY')))) ||
          (p.subtype && p.subtype.toLowerCase().includes(target)) ||
          (p.activeExpression && p.activeExpression.toLowerCase().includes(target)) ||
          (p.initialUserPrompt && p.initialUserPrompt.toLowerCase().includes(target)) ||
          (p.transcription && p.transcription.toLowerCase().includes(target))
        );
      }
      if (foundIdx === -1 && sessionProblems.length > 0) {
        foundIdx = 0;
      }
      if (foundIdx !== -1 && sessionProblems[foundIdx]) {
        if (currentActive) {
          currentActive.status = 'ARCHIVED_IN_SESSION';
          sessionProblems.push(currentActive);
        }
        currentActive = sessionProblems.splice(foundIdx, 1)[0];
        currentActive.status = 'ACTIVE';
        lastProblemResetIndex = i;
      }
      continue;
    }

    // Extract parameter corrections from user turn
    const valCorrection = 
      msg.content.match(/(?:(?:the|teh)\s+)?([a-zA-Z]+(?:\s+for\s+[a-zA-Z\s]+)?)\s+(?:is\s+actually|is|should\s+be|would\s+be|must\s+be)\s+(\d+(?:\.\d+)?)/i) ||
      msg.content.match(/(?:actually|meant)\s+(?:(?:the|teh)\s+)?([a-zA-Z]+)\s*(?:as|is)?\s*(\d+(?:\.\d+)?)/i) ||
      msg.content.match(/\b([a-zA-Z]+)\s*=\s*(\d+(?:\.\d+)?)\b/i);
    if (valCorrection && currentActive) {
      const rawParam = (valCorrection[1] || valCorrection[3] || '').trim();
      const pVal = parseFloat(valCorrection[2] || valCorrection[4]);
      if (rawParam && Number.isFinite(pVal)) {
        if (!currentActive.knownVariables) currentActive.knownVariables = {};
        const pKey = rawParam.toLowerCase().replace(/^(?:the|teh)\s+/i, '').replace(/\s+/g, '_');
        currentActive.knownVariables[pKey] = pVal;
        if (pKey.includes('angle')) {
          currentActive.knownVariables['angle'] = pVal;
        }
        currentActive.verifiedSolution = null;
        currentActive.isCompleted = false;
        currentActive.currentStepEquation = null;
      }
    }

    const isHighConfidence = classification &&
      (classification.confidence === 'high' || classification.confidence === 'medium' || (typeof classification.confidence === 'number' && classification.confidence >= 0.70));

    // Extract algebraic equation or mathematical equality proposition (LHS = RHS)
    const superMap = {
      '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
      '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
      '⁺': '+', '⁻': '-', '⁽': '(', '⁾': ')'
    };
    let extractedEq = null;
    const preProposedMsg = String(msg.content || '').replace(/\bA\s+proposed\s+(?:solution|derivation|proof|step)\s+is\s*:?[\s\S]*$/i, '').trim() || msg.content;
    const cleanPrompt = transpileSpokenMath(preProposedMsg)
      .replace(/^(?:please\s+)?(?:solve(?:\s+for\s+[a-zA-Z])?|(?:check|verify|test|see)(?:\s+(?:if|whether|that))?|\bdoes\b|\bis\b|now\s+solve)[:\s]*/i, '')
      .replace(/[?!.]+$/, '')
      .trim();

    const isProse = (str) => {
      if (!str || typeof str !== 'string') return false;
      // Strip LaTeX control sequences (e.g. \right, \left, \frac, \sqrt) before prose word checks
      const nonLatex = str.replace(/\\[a-zA-Z]+/g, '');
      return /\b(?:the|this|that|and|what|with|from|have|got|think|know|like|please|maybe|because|about|step|definitely|actually|right|correct|wrong|why|how|where|when|can|could|would|should|if|whether|determine|find|calculate|amplitude|period|solve|so|then|it|becomes|gives|means|equals|gets|made|typo|next|therefore|thus)\b/i.test(nonLatex);
    };

    // Theoretical mechanics / relativity problems (metric line elements, geodesics, Lagrangians)
    // are multi-equation derivations, not single algebraic equations: preserve the complete
    // multi-line relation (all continuation lines) instead of truncating at the first newline.
    const isTheoreticalDerivation = classification && classification.problemSubtype === 'THEORETICAL_MECHANICS_AND_RELATIVITY';
    let theoreticalPrimaryRelation = null;
    if (isTheoreticalDerivation) {
      const struct = extractProblemStructure(msg.content);
      // Prefer genuine mathematical relations (short symbolic LHS such as "ds^2 =") over prose
      // sentences that merely contain "=" (e.g. "A photon travels along a null geodesic (ds^2 = 0)").
      const symbolicRelations = struct.equations.filter(eq => /^[\\$\s]*[^=\s][^=]{0,14}=/.test(eq) && !/^[^=]*\b[a-zA-Z]{4,}\s+[a-zA-Z]{3,}\b[^=]*=/.test(eq));
      const pool = symbolicRelations.length > 0 ? symbolicRelations : struct.equations;
      theoreticalPrimaryRelation = pool.length > 0
        ? pool.slice().sort((a, b) => b.length - a.length)[0].replace(/^\\\[|\\\]$/g, '').trim()
        : null;
    }

    if (cleanPrompt.includes('=') && !isTheoreticalDerivation) {
      // Unwrap inline/display LaTeX delimiters \(...\), \[...\], $$...$$, $...$ when isolating embedded equations
      const unwrappedPrompt = cleanPrompt
        .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
        .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
        .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
        .replace(/\$([^$]+)\$/g, '$1')
        .trim();
      let targetForEq = unwrappedPrompt;
      // If the prompt contains prose words around an equation, try to isolate the embedded equation (including multi-term LHS with spaces, LaTeX, absolute values, and trig)
      if (isProse(unwrappedPrompt)) {
        let isolatedLineEq = null;
        for (const ln of unwrappedPrompt.split(/\r?\n/)) {
          const tln = ln.trim();
          if (!tln || !tln.includes('=')) continue;
          const parts = tln.split('=');
          if (parts.length === 2 && !isProse(parts[0]) && !isProse(parts[1]) &&
              /^[-+*/^0-9.()|\s\\a-zA-Zπ_{}]+$/.test(parts[0].trim()) &&
              /^[-+*/^0-9.()|\s\\a-zA-Zπ_{}]+$/.test(parts[1].trim())) {
            isolatedLineEq = `${parts[0].trim()} = ${parts[1].trim()}`;
            break;
          }
        }
        if (isolatedLineEq) {
          targetForEq = isolatedLineEq;
        } else {
          const strippedTail = unwrappedPrompt
            .replace(/\s+(?:step[-\s]+by[-\s]+step|by\s+(?:hand|factoring|substitution|elimination|completing\s+the\s+square|quadratic\s+formula)|using\s+(?:the\s+)?[a-zA-Z\s]+|and\s+(?:show|check|explain|verify|state|simplify|graph|plot)\b).*$/i, '')
            .trim();
          const eqSearchText = strippedTail || unwrappedPrompt;
          const afterColonOrSolve = eqSearchText.match(/(?::\s*|\bsolve(?:\s+for\s+[a-zA-Z])?\s*:?\s+)([\\a-zA-Z0-9+\-*/^()|.\u03C0_{}\s]+?=\s*[\\a-zA-Z0-9+\-*/^()|.\u03C0_{}\s]+?)(?:[$,;\n\.?!]|\s+for\b|\s+where\b|\s+on\b|$)/i);
          const colonCandidate = afterColonOrSolve ? afterColonOrSolve[1].replace(/^(?:solve(?:\s+for\s+[a-zA-Z])?\s*:?\s+)/i, '').trim() : null;
          const funcOrEqMatch = (colonCandidate && !isProse(colonCandidate))
            ? [null, colonCandidate]
            : (eqSearchText.match(/(?:^|\s)((?:f\(x\)|g\(x\)|h\(x\)|[a-zA-Z])\s*=\s*[^,;\n]+?)(?:[$,;\n\.]|\s+for\b|\s+where\b|\s+on\b|$)/i) ||
               eqSearchText.match(/(?:^|\s)([\\a-zA-Z0-9+\-*/^()|.\u03C0_{}]+(?:\s*[+\-*/^]\s*[\\a-zA-Z0-9+\-*/^()|.\u03C0_{}]+)*\s*=\s*[\\a-zA-Z0-9+\-*/^()|.\u03C0_{}]+(?:\s*[+\-*/^]\s*[\\a-zA-Z0-9+\-*/^()|.\u03C0_{}]+)*)(?:[$,;\n\.]|$)/));
          if (funcOrEqMatch) targetForEq = funcOrEqMatch[1].trim();
        }
      }

      const eqParts = targetForEq.split('=');
      if (eqParts.length === 2 && eqParts[0].trim() && eqParts[1].trim()) {
        const lhs = eqParts[0].trim();
        const rhs = eqParts[1].trim();
        const validMath = /^[-+*/^0-9.()|\s\\a-zA-Zπ_{}]+$/;
        if (validMath.test(lhs) && validMath.test(rhs) && !isProse(lhs) && !isProse(rhs) &&
            (/\d/.test(lhs) || /[a-zA-Zπ]/.test(lhs)) && (/\d/.test(rhs) || /[a-zA-Zπ]/.test(rhs))) {
          extractedEq = `${lhs} = ${rhs}`;
        }
      }
    }
    let extractedExpr = null;
    const exprCandidate = cleanPrompt
      .replace(/^\\\[([\s\S]*)\\\]$/g, '$1')
      .replace(/^\$\$([\s\S]*)\$\$$/g, '$1')
      .replace(/^\\\(([\s\S]*)\\\)$/g, '$1')
      .replace(/^\$([^$]+)\$$/g, '$1')
      .trim()
      .replace(/^\\boxed\{([\s\S]*)\}$/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    if (!exprCandidate.includes('=') && !isProse(exprCandidate) && /^[-+*/^0-9.()|\s\\a-zA-Zπ_{}]+$/.test(exprCandidate) &&
        (/\d/.test(exprCandidate) || /[a-zA-Zπ]/.test(exprCandidate)) && exprCandidate.length <= 160 &&
        (/[-+*/^|]/.test(exprCandidate) || /\\?(?:pi|π|sqrt|sin|cos|tan|sec|csc|cot|ln|log|lim|frac|dfrac|tfrac)\b/i.test(exprCandidate))) {
      extractedExpr = exprCandidate;
    }

    // Distinguish genuine new problems from terse student work/follow-ups
    const msgHasBackRef = /\b(?:that|this|it|previous|earlier|instead|from\s+that|actually|meant|typo|sorry|wait|above|same)\b/i.test(msg.content);
    const isImperativeMathTask = !msgHasBackRef &&
      /^(?:(?:now|can\s+you|please|let's)\s+)?(?:solve|simplify|evaluate|differentiate|integrate|factor|expand|find|compute|calculate|prove|graph|plot|work\s+out)\s*:?\s+.+/i.test(msg.content.trim()) &&
      (/[=+\-*/^|]|\\(?:frac|dfrac|tfrac|sqrt|sin|cos|tan|sec|csc|cot|ln|log|lim|int|pi)\b|\\\(|\\\[|\$[^$]+\$|\bf\s*\([a-zA-Z]\)/i.test(msg.content));
    const isFreshGeometryStatement = !msgHasBackRef && (
      /^(?:(?:a|an|the)\s+)?(?:right\s+)?triangle\b/i.test(msg.content.trim()) ||
      /^(?:in\s+)?(?:a\s+)?triangle\s+[A-Z]{3}\b/i.test(msg.content.trim()) ||
      Boolean(buildProblemModel(msg.content))
    );
    const hasConcreteMathTokenInMsg = /[=+\-*/^0-9\\]|\\\(|\\\[|\$[^$]+\$/.test(msg.content);
    const isExplicitNewProblem = trans.type === 'NEW_TOPIC_EXPLICIT' ||
      (!isMethodFollowUpRequest(msg.content) && hasConcreteMathTokenInMsg &&
        /^(?:(?:now|can\s+you|please|let's)\s+)?(?:solve|do|try|calculate|work\s+out)\s+([a-zA-Z0-9+\-*/^()=.\s]+)$/i.test(msg.content)) ||
      isImperativeMathTask ||
      isFreshGeometryStatement ||
      /\b(?:new|next|different)\s+problem\b/i.test(msg.content);

    const activeMath = isTheoreticalDerivation
      ? theoreticalPrimaryRelation
      : ((isExplicitNewProblem && extractedEq)
        ? extractedEq
        : ((extractedExpr && (!mathExpr || extractedExpr.length > mathExpr.length))
          ? extractedExpr
          : (mathExpr || extractedEq || extractedExpr || null)));
    const isAlgebraicEquation = Boolean(extractedEq);
    const isMathematicalExpression = Boolean(extractedExpr);

    const isRecognizedProblem = (classification &&
      classification.problemDomain !== 'UNKNOWN' &&
      classification.problemDomain !== 'OFF_TOPIC' &&
      classification.problemDomain !== 'CONCEPTUAL' &&
      isHighConfidence) || isAlgebraicEquation || isMathematicalExpression;

    const detectedDomain = isRecognizedProblem
      ? (classification && classification.problemDomain !== 'UNKNOWN' ? classification.problemDomain : (isMathematicalExpression && (extractedExpr.includes('pi') || extractedExpr.includes('π')) ? 'TRIGONOMETRY' : 'MATHEMATICS'))
      : (activeMath ? 'ALGEBRA' : 'MATHEMATICS');
    const detectedSubtype = classification && classification.problemSubtype !== 'UNKNOWN'
      ? classification.problemSubtype
      : (isAlgebraicEquation ? (extractedEq.includes('pi') || extractedEq.includes('π') ? 'EQUALITY_VERIFICATION' : 'LINEAR_EQUATION') : (isMathematicalExpression ? (extractedExpr.includes('pi') || extractedExpr.includes('π') ? 'RADIAN_EXPRESSION' : 'EXPRESSION_SIMPLIFICATION') : (activeMath ? 'FUNCTION' : 'GENERAL')));

    const isQuestionOrValidation = /^(?:is\s+|why\s+|how\s+|what\s+|can\s+you|did\s+i|check\b)/i.test(msg.content.trim()) ||
      /\b(?:right|correct|wrong)\??$/i.test(msg.content.trim());

    const isTerseFollowUp = !cleanPrompt.includes('=') &&
      /^(?:[-+*/^0-9.()\s\\a-zA-Zπ_]{1,30}|yes|no|ok(?:ay)?|continue|go\s+on|is\s+that\s+right\??|am\s+i\s+right\??|that'?s\s+what\s+i\s+got)$/i.test(msg.content.trim());

    // Check whether the extracted equation or referential expression is an intermediate step or candidate answer of the active problem
    let isIntermediateStepOfActive = false;
    let isValidIntermediateStepOfActive = false;
    const stepCandidateEq = extractedEq || (activeMath && activeMath.includes('=') ? activeMath : null);
    if (stepCandidateEq && currentActive && currentActive.activeExpression && !isExplicitNewProblem) {
      try {
        const trustedRefForStep = currentActive.currentStepEquation || currentActive.activeExpression;
        const linStepRes = evaluateLinearEquationStep(stepCandidateEq, trustedRefForStep);
        if (linStepRes) {
          isIntermediateStepOfActive = true;
          isValidIntermediateStepOfActive = (linStepRes.status === 'STEP_VERIFIED_CORRECT');
        } else {
          const candStep = evaluateEquationCandidate(stepCandidateEq, trustedRefForStep, currentActive.activeExpression);
          if (candStep && (candStep.status === 'STEP_VERIFIED_CORRECT' || candStep.status === 'STEP_NUMERICALLY_SUPPORTED' || candStep.status === 'ANSWER_VERIFIED_CORRECT' || candStep.isOmittedOperation || candStep.verificationCategory === 'DOMAIN_VIOLATION')) {
            isIntermediateStepOfActive = true;
            isValidIntermediateStepOfActive = (candStep.status === 'STEP_VERIFIED_CORRECT' && candStep.isExactSymbolicProof !== false);
          }
        }
      } catch (_) {}
    }

    const turnTaskCls = classifyUserTask(msg.content);
    const isConversationalMetaTurn = Boolean(currentActive && !extractedEq && (
      /\b(?:go\s+back\s+to\s+(?:step|line|part)\s*#?\d+|(?:on|in|about)\s+(?:step|line)\s*#?\d+|why\s+did\s+(?:the\s+)?[-+]?\d+[^\n?]{0,28}\s+(?:cancel|disappear|vanish|drop|become|change)|slow\s+down|too\s+fast|shorter\s+please|explain\s+(?:it\s+)?(?:shorter|briefly|concisely)|use\s+an?\s+analogy|stressed|anxious|overwhelmed|test\s+tomorrow|exam\s+tomorrow)\b/i.test(msg.content)
    ));
    const isFollowUpCritiqueOrExplain = Boolean(currentActive && (
      isConversationalMetaTurn ||
      turnTaskCls.requiresExplanation || turnTaskCls.requiresCritique ||
      /\b(?:you\s+returned|explain\s+why|does\s+not\s+allow|rejected\s+root|other\s+(?:quadratic\s+)?root|original\s+equation|do\s+not\s+simply\s+repeat)\b/i.test(msg.content)
    ));
    const isStepOrValidation = /^(?:so|then|so\s+then|which\s+gives|which\s+means|next\s+step)\b/i.test(msg.content.trim()) ||
                               msg.content.trim().endsWith('?') ||
                               isQuestionOrValidation ||
                               isFollowUpCritiqueOrExplain;

    // Check if new equation is distinct from existing active equation
    const isDistinctNewEquation = extractedEq && currentActive && currentActive.activeExpression &&
      !isFollowUpCritiqueOrExplain &&
      extractedEq !== currentActive.activeExpression &&
      !extractedEq.includes(currentActive.activeExpression) &&
      !currentActive.activeExpression.includes(extractedEq) &&
      !isIntermediateStepOfActive &&
      !isStepOrValidation;

    const isTopicSwitch = (classification && (classification.problemDomain === 'PHYSICS' || classification.problemDomain === 'CONCEPTUAL') &&
      currentActive && (currentActive.domain === 'TRIGONOMETRY' || currentActive.domain === 'GEOMETRY' || currentActive.domain === 'ALGEBRA') &&
      !isTerseFollowUp && !activeMath && !isFollowUpCritiqueOrExplain);

    const isGeneralKnowledgeQuery = !activeMath && !isFollowUpCritiqueOrExplain &&
      /^(?:tell\s+me\s+about|who\s+(?:was|is)|what\s+is\s+(?:the\s+capital|photosynthesis|gravity|history|the\s+speed\s+of)|explain\s+(?:the\s+concept\s+of\s+)?(?:quantum|general\s+relativity))\b/i.test(cleanPrompt);

    // Check if previous problem is completed and this message is not referring to it
    const refersToCompleted = currentActive && currentActive.isCompleted && (currentActive.activeExpression || currentActive.originalEquation) && (
      isFollowUpCritiqueOrExplain ||
      isTerseFollowUp ||
      /^(?:why|how|what\s+about|explain|tell\s+me\s+more|can\s+you\s+explain|what\s+does\s+that\s+mean|you\s+returned|demonstrate\s+that|also\s+explain)\b/i.test(cleanPrompt) ||
      /\b(?:that|this|it|the\s+result|the\s+answer|the\s+equation|both\s+sides|triple|pythagorean|date|holds?|true|false|rejected\s+root|other\s+(?:quadratic\s+)?root|original\s+equation|domain|cancel(?:ing)?|extraneous|final\s+answer|invalid)\b/i.test(cleanPrompt) ||
      (currentActive.activeExpression && (currentActive.activeExpression.match(/\d+/g) || []).some(num => num.length >= 2 && cleanPrompt.includes(num)))
    );

    const isCompletedProblemRetired = currentActive && currentActive.isCompleted && !refersToCompleted;

    // Imperative calculus tasks ("Integrate 3x^2 + 2x dx", "Find the derivative of ...") in a
    // different domain from the active problem start a new problem even though they contain math.
    const isNewImperativeTaskInOtherDomain = Boolean(
      currentActive && isRecognizedProblem && currentActive.domain !== detectedDomain &&
      !isIntermediateStepOfActive && !isFollowUpCritiqueOrExplain &&
      /^(?:(?:now|please|can\s+you)\s+)?(?:integrate|differentiate|(?:find|compute|calculate|evaluate|what\s+is)\s+the\s+(?:derivative|integral|antiderivative|limit)\s+of)\b/i.test(msg.content.trim())
    );

    if (trans.type === 'NEW_TOPIC_EXPLICIT' || (!isFollowUpCritiqueOrExplain && (
        isExplicitNewProblem || isDistinctNewEquation || isTopicSwitch || isGeneralKnowledgeQuery || isCompletedProblemRetired || isNewImperativeTaskInOtherDomain ||
        (isRecognizedProblem && currentActive && currentActive.domain !== detectedDomain && !isTerseFollowUp && !activeMath && !isQuestionOrValidation)
    ))) {
      if (currentActive) {
        currentActive.status = 'ARCHIVED_IN_SESSION';
        sessionProblems.push(currentActive);
        currentActive = null;
        lastProblemResetIndex = i;
      }
    }

    const fmtReqs = extractAnswerFormattingRequirements(msg.content);
    const triTarget = extractRightTriangleTarget(msg.content);

    if (!currentActive && (isRecognizedProblem || activeMath || isTopicSwitch || fmtReqs || triTarget)) {
      lastProblemResetIndex = i;
      const propCheck = activeMath ? verifyDeterministicProposition(activeMath) : null;
      const isPureNumericProposition = Boolean(propCheck && propCheck.isProposition);
      const isVerifiedPropositionTrue = Boolean(propCheck && propCheck.isVerified);

      const canonicalExpr = activeMath ? toCanonicalMath(activeMath) : null;
      const canonicalVars = canonicalExpr ? extractCanonicalVariables(canonicalExpr) : [];
      const canonicalRestr = canonicalExpr
        ? extractLinearDenominatorRestrictions(canonicalExpr, canonicalVars[0] || 'x')
        : [];
      const origDomainProfile = extractOriginalDomainProfile(msg.content);
      const mergedRestrictions = Array.from(new Set([
        ...canonicalRestr,
        ...(origDomainProfile?.restrictions || [])
      ].filter(Boolean)));
      const taskCls = classifyUserTask(msg.content);

      currentActive = {
        domain: detectedDomain,
        subtype: detectedSubtype,
        activeExpression: activeMath || null,
        originalEquation: activeMath || extractedEq || null,
        canonicalExpression: canonicalExpr,
        canonicalRestrictions: mergedRestrictions,
        originalDomainRestrictions: origDomainProfile,
        taskClassification: taskCls,
        knownVariables: classification ? classification.knownQuantities : {},
        unknownQuantities: classification ? classification.unknownQuantities : [],
        assumptions: classification ? classification.assumptions : [],
        formattingRequirements: fmtReqs || null,
        targetValue: triTarget ? triTarget.targetValue : null,
        formula: triTarget ? triTarget.formula : null,
        requiredMethod: classification ? classification.requiredMethod : null,
        initialUserPrompt: msg.content,
        transcription: msg.content,
        fullProblemText: isMultiPartProblemText(msg.content) ? msg.content : null,
        isMultiPartProblem: isMultiPartProblemText(msg.content),
        status: isPureNumericProposition ? 'COMPLETED' : 'ACTIVE',
        currentStepEquation: null,
        verifiedSolution: isVerifiedPropositionTrue ? activeMath : null,
        isCompleted: isPureNumericProposition,
        isVerified: isVerifiedPropositionTrue,
        propositionVerification: propCheck ? {
          isProposition: propCheck.isProposition,
          isVerified: propCheck.isVerified,
          isApproximate: Boolean(propCheck.isApproximate),
          details: propCheck.details
        } : null,
        nextOperation: null
      };
    } else if (currentActive) {
      // Update active problem expression only on explicit correction of the problem itself (not an intermediate step) or if previously unset
      if (trans.type === 'CORRECTION' && activeMath && !isIntermediateStepOfActive) {
        currentActive.activeExpression = activeMath;
        currentActive.currentStepEquation = null;
        currentActive.verifiedSolution = null;
        currentActive.isCompleted = false;
        lastProblemResetIndex = i;
      } else if (trans.type === 'CORRECTION' && activeMath && isIntermediateStepOfActive) {
        if (isValidIntermediateStepOfActive && (!excludeUnverifiedUserSteps || i < messages.length - 1) && !isRejectionAssistantMsg(messages[i + 1])) {
          currentActive.currentStepEquation = stepCandidateEq;
        }
      } else if (!currentActive.activeExpression && activeMath && currentActive.domain !== 'PHYSICS' && !/^[a-zA-Z]\s*=\s*[-\d.]+$/.test(activeMath) && !isQuestionOrValidation && !isRejectionAssistantMsg(messages[i + 1])) {
        currentActive.activeExpression = activeMath;
      }
      if (classification && Object.keys(classification.knownQuantities).length > 0) {
        currentActive.knownVariables = { ...currentActive.knownVariables, ...classification.knownQuantities };
      }
      if (!currentActive.formattingRequirements && fmtReqs) {
        currentActive.formattingRequirements = fmtReqs;
      }
      if (!currentActive.targetValue && triTarget) {
        currentActive.targetValue = triTarget.targetValue;
        currentActive.formula = triTarget.formula;
      }
      // Always update the latest user turn's task intent while preserving originalEquation & originalDomainRestrictions
      currentActive.taskClassification = classifyUserTask(msg.content);
    }
  }

  // Track intermediate equation steps and problem completion across conversation dialogue
  if (currentActive) {
    let activeTurnStartIndex = lastProblemResetIndex;
    for (let idx = lastProblemResetIndex; idx < messages.length; idx++) {
      const m = messages[idx];
      if (m && m.role === 'user') {
        const trans = detectTopicTransitionIntent(m.content);
        if (trans.type === 'NEW_TOPIC_EXPLICIT') {
          activeTurnStartIndex = idx;
        }
      }
    }
    for (let j = activeTurnStartIndex; j < messages.length; j++) {
      const m = messages[j];
      if (!m || !m.content) continue;
      const text = m.content;

      // Check for variable root assignment / completion (e.g. "x = 5" or "x = 4" or "t = 3")
      
      // Detect if assistant delivered a practice problem to set active problem
      if (m && m.role === 'assistant' && (m.content.includes('practice problem') || m.content.includes('Using a sketch, find the exact value') || m.content.includes('Don\'t solve it yet'))) {
        const sketchMatch = m.content.match(/(?:Using\s+(?:a\s+)?sketch(?:es)?.*?find\s+the\s+exact\s+value\s+of\s+)?\$?(\\[a-zA-Z]+(?:\([^)]+\))+)\$?|Solve\s+for\s+\$?[a-zA-Z]\$?:?\s*\$\$?([^$\n]+)\$\$?|Find\s+the\s+derivative.*?for:\s*\$\$?([^$\n]+)\$\$?|find\s+the\s+exact\s+value\s+of\s+\$?([^$\n.]+)\$?|[Ss]olve\s+for\s+\$?[a-zA-Z]\$?.*?\$\$?([^$\n]+)\$\$?|find\s+its\s+acceleration/i);
        if (sketchMatch) {
          const pExpr = sketchMatch[1] || sketchMatch[2] || sketchMatch[3] || sketchMatch[4] || sketchMatch[5] || 'practice_problem';
          if (currentActive) {
            currentActive.status = 'ARCHIVED_IN_SESSION';
            sessionProblems.push(currentActive);
          }
          currentActive = {
            domain: sketchMatch[1] ? 'TRIGONOMETRY' : (sketchMatch[3] ? 'CALCULUS' : 'ALGEBRA'),
            subtype: sketchMatch[1] ? 'TRIG_COMPOSITE_SKETCH' : (sketchMatch[3] ? 'DERIVATIVE_POWER_RULE' : 'LINEAR_EQUATION'),
            activeExpression: pExpr.trim(),
            initialUserPrompt: m.content,
            transcription: m.content,
            problemType: 'PRACTICE_PROBLEM',
            isPracticeProblem: true,
            status: 'WAITING_FOR_STUDENT_ATTEMPT',
            isCompleted: false
          };
        }
      }

      const rootMatch = text.match(/\b([a-zA-Z])\s*=\s*([-\d.]+)\b/);
      if (rootMatch) {
        const vName = rootMatch[1];
        const vVal = parseFloat(rootMatch[2]);
        if (currentActive.activeExpression && currentActive.activeExpression.includes('=')) {
          try {
            const eqParts = currentActive.activeExpression.split('=');
            if (eqParts.length === 2) {
              const scope = { [vName]: vVal };
              const lhsVal = math.evaluate(eqParts[0].trim(), scope);
              const rhsVal = math.evaluate(eqParts[1].trim(), scope);
              if (Math.abs(lhsVal - rhsVal) < 1e-5) {
                const isConfirmed = messages.slice(j + 1).some(postM =>
                  postM && postM.role === 'assistant' &&
                  /(?:correct|verified|great\s+job|exact|complete\s+solution|nicely\s+done)/i.test(postM.content)
                );
                if (isConfirmed || m.role === 'assistant') {
                  currentActive.verifiedSolution = `${vName} = ${vVal}`;
                  currentActive.isCompleted = true;
                }
              }
            }
          } catch (_) {}
        } else if (currentActive.domain === 'PHYSICS' && (m.role === 'assistant' || j === 0)) {
          if (!currentActive.knownVariables) currentActive.knownVariables = {};
          currentActive.knownVariables[vName] = vVal;
        }
      }

      // Check for intermediate linear equation step e.g. "3x = 15" or "2x = 8"
      // Strictly never promote unverified trailing user steps, rejected user steps, ambiguous notation, or invalid transformations.
      if (currentActive.activeExpression && !currentActive.isCompleted) {
        const isTrailingUserMsg = (j === messages.length - 1 && m.role === 'user');
        const stepMatches = [...text.matchAll(/(?:^|[^\w.])([-+]?\d*[a-zA-Z])\s*=\s*([-\d.]+)\b/g)];
        for (const sm of stepMatches) {
          const stepLhs = sm[1];
          const stepRhs = sm[2];
          const varLetter = stepLhs.replace(/[^a-zA-Z]/g, '');
          if (!varLetter || !currentActive.activeExpression.includes(varLetter)) continue;
          const candidateStepEq = `${stepLhs} = ${stepRhs}`;

          if (m.role === 'user') {
            if (excludeUnverifiedUserSteps && isTrailingUserMsg) continue;
            if (isRejectionAssistantMsg(messages[j + 1])) continue;
            try {
              const ambig = checkAmbiguousNotation(m.content, { active: currentActive });
              if (ambig && ambig.ambiguous) continue;
            } catch (_) {}
          }

          const trustedRefEq = currentActive.currentStepEquation || currentActive.activeExpression;
          let isStepValid = false;
          try {
            const linCheck = evaluateLinearEquationStep(candidateStepEq, trustedRefEq);
            if (linCheck && linCheck.status === 'STEP_VERIFIED_CORRECT') {
              isStepValid = true;
            } else if (linCheck && linCheck.status === 'STEP_VERIFIED_INCORRECT') {
              isStepValid = false;
            } else if (trustedRefEq !== currentActive.activeExpression) {
              const origCheck = evaluateLinearEquationStep(candidateStepEq, currentActive.activeExpression);
              if (origCheck && origCheck.status === 'STEP_VERIFIED_CORRECT') {
                isStepValid = true;
              }
            }
          } catch (_) {}

          if (isStepValid) {
            currentActive.currentStepEquation = candidateStepEq;
            const coeff = parseInt(stepLhs, 10);
            if (!isNaN(coeff) && Math.abs(coeff) > 1) {
              currentActive.nextOperation = `divide both sides by ${coeff}`;
            }
          }
        }
      }
    }
  }



  // Attach deterministic verified preflight facts to active state
  if (currentActive && preflightFacts && preflightFacts.length > 0) {
    currentActive.verifiedFacts = preflightFacts;
  }

  // Attach persistent, immutable Deterministic ProblemModel to active state so ground truth
  // (knowns, unknowns, topology, method preconditions, premise conflicts, verified solution)
  // NEVER decays across multi-turn follow-ups or student challenge turns,
  // AND NEVER leaks across problem resets onto a brand-new unrelated problem!
  try {
    let activeModel = null;
    if (currentActive) {
      const primarySource = currentActive.fullProblemText || currentActive.initialUserPrompt || currentActive.activeExpression || '';
      activeModel = buildProblemModel(primarySource);
    }
    // Only scan within the CURRENT active problem's turn window (mi >= lastProblemResetIndex).
    // Never scan backward past a problem reset into archived turns!
    if (!activeModel && Array.isArray(messages) && messages.length > 0) {
      const scanStart = Math.max(0, lastProblemResetIndex);
      for (let mi = messages.length - 1; mi >= scanStart; mi--) {
        const m = messages[mi];
        if (m && m.role === 'user' && typeof m.content === 'string') {
          const cand = buildProblemModel(m.content);
          if (cand) {
            activeModel = cand;
            if (!currentActive) {
              currentActive = {
                domain: cand.domain === 'geometry' ? 'GEOMETRY' : cand.domain.toUpperCase(),
                subtype: cand.subtype,
                activeExpression: null,
                initialUserPrompt: m.content,
                fullProblemText: m.content,
                status: 'ACTIVE',
                isCompleted: false
              };
            }
            break;
          }
        }
      }
    }
    if (currentActive && activeModel) {
      currentActive.problemModel = activeModel;
    }
  } catch (_) {}

  return {
    active: currentActive,
    archived: sessionProblems
  };
}

/**
 * Formats the active problem and session archive into a structured, bounded prompt block.
 */
function formatActiveProblemContext(state) {
  if (!state || !state.active) return '';

  const act = state.active;
  let out = '\n# ACTIVE PROBLEM & CURRENT TOPIC STATE (STRUCTURED SESSION CONTEXT):\n';
  out += `- **Current Domain**: ${act.domain} (${act.subtype})\n`;
  if (act.isMultiPartProblem && act.fullProblemText) {
    out += `- **Complete Problem Statement** (multi-part; every equation, definition, assumption, and objective below belongs to the active problem — never reduce it to a single line):\n"""\n${String(act.fullProblemText).slice(0, 3500)}\n"""\n`;
    if (act.activeExpression) {
      out += `- **Primary Relation (one part of the problem, not an equation to solve in isolation)**: \`${act.activeExpression}\`\n`;
    }
  } else if (act.activeExpression) {
    out += `- **Active Mathematical Object / Equation**: \`${act.activeExpression}\`\n`;
    if (act.canonicalExpression && act.canonicalExpression !== act.activeExpression) {
      out += `- **Canonical Parsed Form (CAS Ground Truth)**: \`${act.canonicalExpression}\`\n`;
    }
  }
  const combinedDomainRestrictions = Array.from(new Set([
    ...(Array.isArray(act.canonicalRestrictions) ? act.canonicalRestrictions : []),
    ...(Array.isArray(act.originalDomainRestrictions?.restrictions) ? act.originalDomainRestrictions.restrictions : [])
  ].filter(Boolean)));
  if (act.originalEquation) {
    out += `- **Original Unsimplified Equation**: \`${act.originalEquation}\`\n`;
  }
  if (combinedDomainRestrictions.length > 0) {
    out += `- **Persistent Original-Domain Restrictions (MUST be preserved across cancellation, squaring, and follow-up turns)**: ${combinedDomainRestrictions.join('; ')}\n`;
  }
  out += `- **Problem Status**: ${act.isCompleted ? 'COMPLETED' : 'IN_PROGRESS'}\n`;
  if (act.isCompleted && act.verifiedSolution) {
    out += `- **Verified Solution**: \`${act.verifiedSolution}\` (Problem complete)\n`;
  }
  if (act.propositionVerification && act.propositionVerification.isProposition) {
    out += `- **Proposition Verification**: User submitted mathematical proposition \`${act.activeExpression}\`.\n`;
    if (act.propositionVerification.isVerified) {
      out += `- **Deterministic Evaluation**: EQUALITY HOLDS (TRUE). Ground truth: ${act.propositionVerification.details || 'verified'}. Confirm that the equality is true.\n`;
    } else if (act.propositionVerification.isApproximate) {
      out += `- **Deterministic Evaluation**: APPROXIMATION ONLY (STRICT EQUALITY DOES NOT HOLD). Ground truth: ${act.propositionVerification.details || 'approximate'}. Explain that while this is a close decimal approximation, the strict equality does not hold because the exact value is irrational/transcendental.\n`;
    } else {
      out += `- **Deterministic Evaluation**: EQUALITY DOES NOT HOLD (FALSE). Ground truth: ${act.propositionVerification.details || 'not equal'}. Explain clearly that the two sides are not equal.\n`;
    }
  } else if (act.currentStepEquation) {
    out += `- **Active Intermediate Step**: \`${act.currentStepEquation}\`\n`;
    if (act.nextOperation) {
      out += `- **Next Operation**: ${act.nextOperation}\n`;
    }
  }
  if (act.geometry) {
    const paramsStr = Object.entries(act.geometry.parameters).map(([k, v]) => `${k} = ${v}`).join(', ');
    out += `- **Active Visual Diagram**: ${act.geometry.type.toUpperCase()} (${paramsStr})\n`;
  }
  if (act.simulation) {
    out += `- **Active Simulation Experiment**: ${act.simulation.modelName}\n`;
    if (act.simulation.settings) {
      out += `- **Live Simulation Parameters**: ${act.simulation.settings}\n`;
    }
    if (act.simulation.metrics) {
      out += `- **Live Calculated Readouts**: ${act.simulation.metrics}\n`;
    }
  }
  if (act.knownVariables && Object.keys(act.knownVariables).length > 0) {
    out += `- **Known Quantities / Parameters**: ${JSON.stringify(act.knownVariables)}\n`;
  }
  if (act.unknownQuantities && act.unknownQuantities.length > 0) {
    out += `- **Target / Unknowns**: ${act.unknownQuantities.join(', ')}\n`;
  }
  if (act.requiredMethod) {
    out += `- **Governing Method**: ${act.requiredMethod}\n`;
  }
  if (act.recentExplanationTopic) {
    out += `- **Active Sub-Topic / Recent Assistant Explanation**: ${act.recentExplanationTopic}\n`;
    out += `  *(If the student asks to see "all of them", "the others", "all the identities", or "what about tangent?", directly present the three fundamental Pythagorean trigonometric identities: 1. $\\sin^2(x) + \\cos^2(x) = 1$, 2. $1 + \\tan^2(x) = \\sec^2(x)$, 3. $1 + \\cot^2(x) = \\csc^2(x)$ and briefly explain how the latter two are derived by dividing $\\sin^2(x) + \\cos^2(x) = 1$ by $\\cos^2(x)$ and $\\sin^2(x)$.)*\n`;
  }
  if (act.knownVariables && act.knownVariables.hasUnitMismatch && act.knownVariables.normalizedLengths) {
    const norms = act.knownVariables.normalizedLengths.map(n => `${n.original} = ${n.normalized}`).join(', ');
    out += `- **CRITICAL DIMENSIONAL UNIT NOTICE**: The problem contains mixed units of the same dimension (${norms}). Before computing ratios, products, or formulas (e.g., arc length $\\theta = s/r$), you MUST convert all quantities to consistent units. If the student divides incompatible raw numbers (e.g. 700 / 6), gently point out the unit discrepancy and show the converted calculation.\n`;
  }

  // If there are archived problems in this session, provide a brief 1-line note
  if (state.archived && state.archived.length > 0) {
    out += `- **Archived Prior Topics in this Session**: ${state.archived.map(a => `${a.domain} (\`${a.activeExpression || a.subtype}\`)`).join(', ')}\n`;
    out += `  *(Note: The student may ask to return to these earlier topics at any time)*\n`;
  }

  return out;
}

/**
 * Builds the bounded conversation context for Ollama.
 *
 * Guarantees:
 * 1. Current user message is always preserved with highest authority.
 * 2. Recent dialogue turns (last 4-6 turns) are preserved verbatim.
 * 3. Structured active problem state is injected.
 * 4. Total estimated tokens adhere strictly to the target budget (<= 5,800 input tokens).
 * 5. If history exceeds budget, older intermediate turns are pruned safely from model input.
 *    (Full verbatim history is NEVER deleted from the client UI or Firestore).
 */
function buildBoundedConversationContext(rawMessages = [], options = {}) {
  const maxInputTokens = options.maxInputTokens || MAX_INPUT_TOKEN_TARGET;
  const recentTurnsCount = options.recentTurnsCount || RECENT_VERBATIM_TURNS;

  if (!rawMessages || !Array.isArray(rawMessages) || rawMessages.length === 0) {
    return {
      messagesForModel: [],
      activeProblemState: null,
      activeProblemContext: '',
      contextStats: { totalTokens: 0, prunedTurns: 0, isPruned: false }
    };
  }

  // Filter out any system messages from client payload
  const dialogueMessages = rawMessages.filter(m => m && m.role !== 'system');

  if (dialogueMessages.length === 0) {
    return {
      messagesForModel: [],
      activeProblemState: null,
      contextStats: { totalTokens: 0, prunedTurns: 0 }
    };
  }

  // Deterministically extract active problem state
  const state = extractActiveProblemState(
    dialogueMessages,
    options.preflightFacts || [],
    { excludeUnverifiedUserSteps: Boolean(options && options.excludeUnverifiedUserSteps) }
  );
  const activeProblemContext = formatActiveProblemContext(state);

  // The recent verbatim window takes the last (recentTurnsCount * 2) messages
  const verbatimMsgCount = Math.min(dialogueMessages.length, recentTurnsCount * 2);
  const recentSlice = dialogueMessages.slice(-verbatimMsgCount);
  const olderSlice = dialogueMessages.slice(0, -verbatimMsgCount);

  // Assemble candidate messages for model
  let messagesForModel = [...recentSlice];
  let prunedTurns = Math.floor(olderSlice.length / 2);

  // If dialogue is short (no older turns), return directly
  if (olderSlice.length === 0) {
    return {
      messagesForModel,
      activeProblemState: state,
      activeProblemContext,
      contextStats: {
        totalTokens: estimateTokens(messagesForModel.map(m => m.content).join(' ')),
        prunedTurns: 0,
        isPruned: false
      }
    };
  }

  // Check budget adherence. If recentSlice itself exceeds budget, trim from oldest in recentSlice (except last 2 turns)
  let currentEstimatedTokens = estimateTokens(messagesForModel.map(m => m.content).join(' '));
  while (messagesForModel.length > 2 && currentEstimatedTokens > maxInputTokens) {
    messagesForModel.shift();
    prunedTurns++;
    currentEstimatedTokens = estimateTokens(messagesForModel.map(m => m.content).join(' '));
  }

  return {
    messagesForModel,
    activeProblemState: state,
    activeProblemContext,
    contextStats: {
      totalTokens: currentEstimatedTokens,
      prunedTurns,
      isPruned: prunedTurns > 0
    }
  };
}


/**
 * Synthesizes the Authoritative Effective Problem Context from a multi-turn conversation.
 * Replaces superseded values/equations while preserving unchanging problem context.
 */
function buildEffectivePrompt(messages = []) {
  if (!messages || !Array.isArray(messages) || messages.length === 0) return '';
  const userMsgs = messages.filter(m => m && m.role === 'user');
  if (userMsgs.length === 0) return '';
  if (userMsgs.length === 1) return userMsgs[0].content;

  const latestUser = userMsgs[userMsgs.length - 1].content.trim();
  const firstUser = userMsgs[0].content.trim();

  // Guard: If latest turn is an independent general inquiry, standalone domain concept question,
  // or pure standalone arithmetic, do not contaminate it with prior problem parameters
  const hasRootOrAnswerClaim = /[a-zA-Z]\s*=\s*[-+]?\d+(?:\.\d+)?|\b(?:the\s+)?(?:answer|solution|root)\s+is\b/i.test(latestUser);
  const isStandaloneQuery = /^(?:tell\s+me\s+about|who\s+(?:was|is)|what\s+is\s+(?:the\s+capital|photosynthesis|gravity|history)|what\s+does\s+[a-zA-Z\s]+\s+mean\b|explain\s+the\s+concept\s+of)\b/i.test(latestUser) ||
                            /^(?:what\s+is\s+(?:a|an)\s+\d+\s*[-,\s]\s*\d+\s*[-,\s]\s*\d+\s+(?:right\s+)?triangle|explain\s+the\s+pythagorean\s+theorem|show\s+me\s+the\s+pythagorean\s+(?:trigonometric|trig)\s+identit(?:y|ies))\b/i.test(latestUser) ||
                            /^(?:what\s+is\s+)?\d+[\s+\-*/^]+\d+(?:\s*[\s+\-*/^]\s*\d+)*\??$/i.test(latestUser) ||
                            (!hasRootOrAnswerClaim && /^(?:nope|nah|no|not\s+quite)[,.\s]+(?:future|actually|i\s+mean|it'?s|i\s+meant|not\s+that)\b/i.test(latestUser)) ||
                            /^(?:(?:nope|nah|no)[,.\s]+)?(?:that'?s|that\s+is)\s+not\s+what\s+i\s+(?:meant|said|asked|was\s+saying)\b/i.test(latestUser) ||
                            /^(?:nope|nah)[,.\s!]*$/i.test(latestUser);
  if (isStandaloneQuery && !/(?:from\s+that|to\s+that|previous\s+answer|earlier|that\s+result)/i.test(latestUser)) {
    return latestUser;
  }

  // 0b. Referential Conceptual / Topic Follow-Ups & Conversational Clarifications
  // When the student asks to see "all the identities", "all of them", "the others", "what about tangent?",
  // or clarifies "I meant the other identities" / "Yes, I understand =)", resolve the reference against
  // the active conversation history rather than discarding the follow-up and reverting to Turn 1's equation!
  const priorMessagesForTopic = messages.slice(0, -1);
  const priorHistoryText = priorMessagesForTopic.map(m => (m && typeof m.content === 'string') ? m.content : '').join('\n');
  const hasTrigIdentityTopicInHistory =
    /\b(?:pythagorean\s+identit(?:y|ies)|trigonometric\s+identit(?:y|ies)|trig\s+identit(?:y|ies))\b/i.test(priorHistoryText) ||
    /(?:\\?sin\s*(?:\^\{?2\}?|²)\s*\(?[a-zA-Zθ]+\)?\s*\+\s*\\?cos\s*(?:\^\{?2\}?|²)|1\s*-\s*\\?cos\s*(?:\^\{?2\}?|²)|1\s*-\s*\\?sin\s*(?:\^\{?2\}?|²))/i.test(priorHistoryText);

  const isIdentityEnumerationFollowUp =
    /\b(?:show|list|give|tell|see|display)\s+(?:me\s+)?(?:all\s+(?:of\s+)?(?:the\s+|them\b)|(?:all\s+)?(?:the\s+)?(?:other\s+)?(?:pythagorean\s+)?(?:trigonometric\s+|trig\s+)?(?:identit(?:y|ies)|others\b|other\s+ones\b|rest\b))/i.test(latestUser) ||
    /\b(?:wanted\s+you\s+to\s+show|just\s+wanted\s+(?:you\s+)?to\s+(?:show|see)|show\s+(?:them\s+all|me\s+all\s+of\s+them|me\s+the\s+others|the\s+others|the\s+other\s+ones)|show\s+all\s+of\s+them|i\s+meant\s+(?:the\s+)?other\s+identit(?:y|ies))\b/i.test(latestUser);

  if (isIdentityEnumerationFollowUp && (hasTrigIdentityTopicInHistory || /\b(?:sin|cos|tan|sec|csc|cot|trig)\b/i.test(priorHistoryText + ' ' + latestUser))) {
    return `${latestUser} (Topic context: Pythagorean trigonometric identities — 1. sin^2(x) + cos^2(x) = 1, 2. 1 + tan^2(x) = sec^2(x), 3. 1 + cot^2(x) = csc^2(x))`;
  }

  const trigSubtopicMatch = latestUser.match(/^(?:and\s+)?what\s+about\s+(?:for\s+)?(?:the\s+)?(tangent|cotangent|secant|cosecant|sine|cosine|tan|cot|sec|csc|sin|cos)\b[?!.]*$/i);
  if (trigSubtopicMatch && (hasTrigIdentityTopicInHistory || /\b(?:sin|cos|tan|sec|csc|cot|trig|identit)\b/i.test(priorHistoryText))) {
    const sub = trigSubtopicMatch[1].toLowerCase();
    return `${latestUser} (Topic context: Pythagorean trigonometric identity for ${sub} — 1 + tan^2(x) = sec^2(x) and 1 + cot^2(x) = csc^2(x), derived from sin^2(x) + cos^2(x) = 1)`;
  }

  // 1. Explicit new problem reset (must take precedence over prior problem or clarification state)
  const newProblemMatch = latestUser.match(/^(?:never\s+mind[.,]?\s*|(?:let'?s\s+do\s+a\s+)?new\s+problem[:\s]+|different\s+question[:\s]+)(.*)/i);
  if (newProblemMatch && newProblemMatch[1].trim()) {
    let np = newProblemMatch[1].trim();
    if (!/^(?:solve|calculate|what|find|integrate|differentiate|simplify|evaluate)\b/i.test(np)) np = 'Solve ' + np;
    return np;
  }

  // 1b. Practice problem request: prompt is practice generation, not prior math solution
  if (/\b(?:give|gimme)\s+(?:me\s+)?(?:another|a\s+similar|one\s+more|a\s+practice|a\s+harder|an\s+easier|a\s+different)\s+(?:problem|question|one|exercise)\b/i.test(latestUser) ||
      /\b(?:quiz|test)\s+me\b/i.test(latestUser)) {
    return 'Generate practice problem: ' + latestUser;
  }

  // 1c. Alternative-method / method-comparison follow-up: the effective problem is the COMPLETE
  // active problem (never a fragment, never the follow-up sentence parsed as a new equation).
  if (isMethodFollowUpRequest(latestUser)) {
    try {
      const priorState = extractActiveProblemState(messages.slice(0, -1));
      const act = priorState && priorState.active;
      const baseProblem = act ? (act.fullProblemText || act.initialUserPrompt || act.activeExpression) : null;
      if (baseProblem) {
        return `${String(baseProblem).trim()}\n\n(Alternative method request: ${latestUser})`;
      }
    } catch (_) {}
  }

  // 1d. Terse proof / verification follow-ups referring back to the active expression/equation (e.g. "Prove it", "Verify that")
  if (/^(?:please\s+|can\s+you\s+|now\s+)?(?:prove|verify|show|derive)\s+(?:it|that|this)(?:\s+(?:step\s+by\s+step|algebraically|using\s+(?:an?\s+|trig(?:onometric)?\s+)?identit(?:y|ies)))?[?!.]*$/i.test(latestUser.trim())) {
    try {
      const priorState = extractActiveProblemState(messages.slice(0, -1));
      const act = priorState && priorState.active;
      const baseProblem = act ? (act.fullProblemText || act.initialUserPrompt || act.activeExpression) : null;
      if (baseProblem) {
        return `Prove: ${String(baseProblem).trim()}\n\n(Follow-up: ${latestUser})`;
      }
    } catch (_) {}
  }

  // Guard: If latest turn is a fresh standalone equation or standalone math expression/task
  // (e.g. "tanx+cotx=1", "y=3x+2", "\[\boxed{\frac{\sin^2(x)}{1-\cos(x)} + ...}\]", "Solve: \(\ln(x-2)+\ln(x+2)=\ln 5\)", "Solve \(|2x-3|=x+1\)", "Differentiate \(f(x)=x^x\), for \(x>0\)"),
  // do not contaminate it with prior non-math greetings or unrelated problem parameters unless relative references exist.
  const latestUnwrapped = latestUser
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$]+)\$/g, '$1')
    .trim();
  const isStandaloneEquation = /^[a-zA-Z0-9().+\-*\/^|_\\{}\u03C0√∛²³⁴\s]+=[a-zA-Z0-9().+\-*\/^|_\\{}\u03C0√∛²³⁴\s]+$/i.test(latestUnwrapped) ||
                               /^(?:does|is|solve|evaluate|find|calculate|graph|plot|simplify|verify|prove|differentiate|integrate|factor|expand)\s*:?\s+[a-zA-Z0-9().+\-*\/^|_\\{}\[\],\u03C0√∛²³⁴\s<>]+=[a-zA-Z0-9().+\-*\/^|_\\{}\[\],\u03C0√∛²³⁴\s<>]+(?:\s+(?:for|where|on|in)\s+[\s\S]+)?\.?$/i.test(latestUnwrapped);
  const isStandaloneExpression =
    (/(?:\\(?:frac|dfrac|tfrac|sin|cos|tan|sec|csc|cot|sqrt|int|lim|ln|log|boxed)\b|\\\(|\\\[|(?:sin|cos|tan|sec|csc|cot)\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹])|\$\$[\s\S]+\$\$|^(?:simplify|solve|evaluate|integrate|differentiate|factor|expand|(?:what\s+is|find|compute|calculate)\s+the\s+(?:derivative|integral|antiderivative|limit)\s+of)\s*:?\s+.+)/i.test(latestUser)) &&
    /[=+\-*/^|√∛]|\\(?:frac|dfrac|tfrac|sqrt|sin|cos|tan|sec|csc|cot|ln|log|lim|int|pi)\b|\\\(|\\\[|\$[^$]+\$|\b(?:sin|cos|tan|sec|csc|cot|ln|log|sqrt|exp|f|g|h)\s*\(/i.test(latestUser) &&
    !/^\s*(?:yes|no|that|this|it)\b/i.test(latestUser);
  const hasBackReference = /\b(?:that|this|it|previous|earlier|instead|from\s+that|actually|meant|typo|sorry|wait|no|now)\b/i.test(latestUser);
  const priorMessages = messages.slice(0, -1);
  const clarificationCtx = extractNotationClarificationContext(latestUser, priorMessages);

  // Active clarification turn recovery: ONLY when the latest turn itself is clarifying notation
  if (clarificationCtx.isCurrentTurnClarification) {
    if (clarificationCtx.reinterpretedExpression) {
      return clarificationCtx.reinterpretedExpression;
    }
    const mathProblemTurn = clarificationCtx.disputedExpression ||
      [...userMsgs.slice(0, -1)].reverse().find(m =>
        m && typeof m.content === 'string' &&
        /[\\^=()+\-*/]|sin|cos|tan|sec|csc|cot|solve|simplify|evaluate|find|graph|plot/i.test(m.content) &&
        !/^(?:hi|hello|hey|yo|sup|hi\s+there|good\s+(?:morning|afternoon|evening)|how\s+are\s+you)[.!?\s]*$/i.test(m.content.trim())
      )?.content;
    if (mathProblemTurn) {
      return applyConfirmedNotationClarification(mathProblemTurn, clarificationCtx);
    }
    return applyConfirmedNotationClarification(latestUser, clarificationCtx);
  }

  // Post-formatting-warning equation repair:
  // When the immediately preceding assistant turn was a MALFORMED_SYNTAX warning and the student
  // resubmits a repaired or plain-text equation without repeating the multi-part instructions from
  // their withheld turn, preserve the mission/instructions alongside the repaired equation.
  if (priorMessages.length >= 2) {
    const lastPriorMsg = priorMessages[priorMessages.length - 1];
    const prevUserBeforeWarning = priorMessages[priorMessages.length - 2];
    const wasFormattingWarning =
      lastPriorMsg &&
      lastPriorMsg.role === 'assistant' &&
      (lastPriorMsg.withholdingReason === 'MALFORMED_SYNTAX' ||
       (typeof lastPriorMsg.content === 'string' && /(?:formatting\s+on\s+this\s+problem\s+looks\s+a\s+little\s+weird|got\s+stuck\s+inside\s+the\s+exponent|ended\s+up\s+inside\s+the\s+exponent)/i.test(lastPriorMsg.content)));
    if (wasFormattingWarning && prevUserBeforeWarning && prevUserBeforeWarning.role === 'user' && typeof prevUserBeforeWarning.content === 'string') {
      const prevText = prevUserBeforeWarning.content.trim();
      const missionIdx = prevText.search(/(?:^|\n)\s*(?:your\s+mission\b|mission\s*:|tasks?\s*:|questions?\s*:|1\.\s+)/i);
      const latestHasMission = /(?:^|\n)\s*(?:your\s+mission\b|mission\s*:|tasks?\s*:|1\.\s+)/i.test(latestUser);
      if (missionIdx !== -1 && !latestHasMission) {
        const preservedInstructions = prevText.slice(missionIdx).trim();
        return `${latestUser}\n\n${preservedInstructions}`;
      }
    }
  }

  if ((isStandaloneEquation || isStandaloneExpression) && !hasBackReference) {
    return latestUser;
  }

  // 2. Identify base problem (skip casual greeting openers when a subsequent user turn states the math problem)
  const isGreetingOnly = (txt) => /^(?:hi|hello|hey|yo|sup|hi\s+there|hello\s+there|good\s+(?:morning|afternoon|evening)|how\s+are\s+you(?:\s+doing)?|what'?s\s+up)[.!?\s]*$/i.test(String(txt || '').trim());
  let basePrompt = firstUser;
  if (isGreetingOnly(basePrompt)) {
    const firstMathTurn = userMsgs.find(m => m && !isGreetingOnly(m.content));
    if (firstMathTurn) basePrompt = firstMathTurn.content.trim();
  }
  if (clarificationCtx.hasHistoricalClarification) {
    basePrompt = applyConfirmedNotationClarification(basePrompt, clarificationCtx);
  }
  const isFreshStandaloneTurn = (txt) => {
    const raw = String(txt || '').trim();
    if (!raw || /^\s*(?:yes|no|that|this|it)\b/i.test(raw)) return false;
    if (/\b(?:that|this|it|previous|earlier|instead|from\s+that|actually|meant|typo|sorry|wait|above|same)\b/i.test(raw)) return false;
    const unwrapped = raw
      .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
      .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
      .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
      .replace(/\$([^$]+)\$/g, '$1')
      .trim();
    const standaloneEq = /^[a-zA-Z0-9().+\-*\/^|_\\{}\u03C0√\s]+=[a-zA-Z0-9().+\-*\/^|_\\{}\u03C0√\s]+$/i.test(unwrapped) ||
                         /^(?:does|is|solve|evaluate|find|calculate|graph|plot|simplify|verify|prove|differentiate|integrate|factor|expand)\s*:?\s+[a-zA-Z0-9().+\-*\/^|_\\{}\[\],\u03C0√\s<>]+=[a-zA-Z0-9().+\-*\/^|_\\{}\[\],\u03C0√\s<>]+(?:\s+(?:for|where|on|in)\s+[\s\S]+)?\.?$/i.test(unwrapped);
    const standaloneExpr =
      (/(?:\\(?:frac|dfrac|tfrac|sin|cos|tan|sec|csc|cot|sqrt|int|lim|ln|log|boxed)\b|\\\(|\\\[|(?:sin|cos|tan|sec|csc|cot)\s*(?:\^|[⁰¹²³⁴⁵⁶⁷⁸⁹])|\$\$[\s\S]+\$\$|^(?:simplify|solve|evaluate|integrate|differentiate|factor|expand|(?:what\s+is|find|compute|calculate)\s+the\s+(?:derivative|integral|antiderivative|limit)\s+of)\s*:?\s+.+)/i.test(raw)) &&
      (/[=+\-*/^|√]|\\(?:frac|dfrac|tfrac|sqrt|sin|cos|tan|sec|csc|cot|ln|log|lim|int|pi)\b|\\\(|\\\[|\$[^$]+\$|\b(?:sin|cos|tan|sec|csc|cot|ln|log|sqrt|exp|f|g|h)\s*\(/i.test(raw));
    const freshGeom = /^(?:(?:a|an|the)\s+)?(?:right\s+)?triangle\b|^(?:in\s+)?(?:a\s+)?triangle\s+[A-Z]{3}\b/i.test(raw);
    return standaloneEq || standaloneExpr || freshGeom;
  };
  let basePromptIndex = 0;
  for (let i = 0; i < userMsgs.length - 1; i++) {
    const um = userMsgs[i].content.trim();
    const npm = um.match(/^(?:never\s+mind[.,]?\s*|new\s+problem[:\s]+)(.*)/i);
    if (npm && npm[1].trim()) {
      let np = npm[1].trim();
      if (!/^(?:solve|calculate|what|find)\b/i.test(np)) np = 'Solve ' + np;
      basePrompt = np;
      basePromptIndex = i;
    } else if (i > 0 && isFreshStandaloneTurn(um)) {
      basePrompt = um;
      basePromptIndex = i;
    }
  }

  let effective = basePrompt;

  // If base prompt was a completed pure numeric proposition, check if latest turn refers to it:
  const basePropCheck = verifyDeterministicProposition(basePrompt);
  if (basePropCheck.isProposition) {
    const refersToBaseProp = (
      /\b(?:that|this|it|the\s+result|the\s+answer|the\s+equation|both\s+sides|triple|pythagorean|date|holds?|true|false)\b/i.test(latestUser) ||
      (basePrompt.match(/\d+/g) || []).some(n => n.length >= 2 && latestUser.includes(n))
    );
    if (!refersToBaseProp) {
      return latestUser;
    }
  }

  // 1c. If previous assistant response was a practice problem, base prompt is the practice problem
  for (let pi = messages.length - 2; pi >= 0; pi--) {
    const prevMsg = messages[pi];
    if (prevMsg && prevMsg.role === 'assistant' && (prevMsg.content.includes('practice problem') || prevMsg.content.includes('Using a sketch, find the exact value') || prevMsg.content.includes('Don\'t solve it yet'))) {
      const pMatch = prevMsg.content.match(/(?:Using\s+(?:a\s+)?sketch(?:es)?.*?find\s+the\s+exact\s+value\s+of\s+)?\$?(\\[a-zA-Z]+(?:\([^)]+\))+)\$?|Solve\s+for\s+\$?[a-zA-Z]\$?:?\s*\$\$?([^$\n]+)\$\$?|Find\s+the\s+derivative.*?for:\s*\$\$?([^$\n]+)\$\$?|find\s+the\s+exact\s+value\s+of\s+\$?([^$\n.]+)\$?|[Ss]olve\s+for\s+\$?[a-zA-Z]\$?.*?\$\$?([^$\n]+)\$\$?|find\s+its\s+acceleration/i);
      if (pMatch) {
        const extractedProblem = pMatch[0].trim();
        basePrompt = extractedProblem;
        effective = basePrompt;
        break;
      }
    }
  }

  for (let i = basePromptIndex + 1; i < userMsgs.length; i++) {
    const turnText = userMsgs[i].content.trim();

    // Equation correction (ignore simple single-variable numeric user claims like "Actually x = 7." or "No, actually the answer is x = 11." unless explicit equation rewrite)
    const eqMatch = turnText.match(/(?:i\s+meant|solve|typo,?\s+meant|(?:actually|wait|sorry|no)[,\s]*(?:the\s+)?equation\s+(?:is|was)|actually(?:\s+(?:the\s+)?(?:answer|solution|root)\s+is)?)\s+([a-zA-Z0-9+\-*/^().\s=]+=[a-zA-Z0-9+\-*/^().\s=]+)/i);
    const isSimpleUserRootClaim = eqMatch &&
      /^[a-zA-Z]\s*=\s*[-+]?\d+(?:\.\d+)?[.?!]*$/.test(eqMatch[1].trim()) &&
      !/\b(?:the\s+equation|solve)\b/i.test(turnText);
    if (eqMatch && !isSimpleUserRootClaim) {
      const newEq = eqMatch[1].trim();
      if (/[-+*/^0-9a-zA-Z().\s]+=[-+\-*/^0-9a-zA-Z().\s]+/.test(effective)) {
        effective = effective.replace(/[-+*/^0-9a-zA-Z().\s]+=[-+\-*/^0-9a-zA-Z().\s]+/g, newEq);
      } else {
        effective = 'Solve ' + newEq + '.';
      }
      continue;
    }

    // Parameter value update: width, height, radius
    const valMatch = turnText.match(/(?:(?:the\s+)?([a-zA-Z]+)\s+is\s+actually\s+(\d+(?:\.\d+)?)|(?:actually|meant)\s+(?:the\s+)?([a-zA-Z]+)\s*(?:as|is)?\s*(\d+(?:\.\d+)?))/i);
    if (valMatch) {
      const pName = (valMatch[1] || valMatch[3]).toLowerCase();
      const newVal = valMatch[2] || valMatch[4];
      const pRegex = new RegExp(pName + '\\s+(?:is\\s+)?\\d+(?:\\.\\d+)?', 'i');
      effective = effective.replace(pRegex, pName + ' ' + newVal);
      continue;
    }

    // Third side update: Actually, the third side is 10
    const thirdSideMatch = turnText.match(/(?:third\s+side\s+is\s+(\d+(?:\.\d+)?)|hypotenuse\s+is\s+(\d+(?:\.\d+)?))/i);
    if (thirdSideMatch) {
      const s3 = thirdSideMatch[1] || thirdSideMatch[2];
      effective = effective.replace(/(?:sides|legs)?\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:,\s*and|\s*,|\s*and)\s*(\d+(?:\.\d+)?)/i, 'sides $1, $2, and ' + s3);
      continue;
    }

    // Missing height added
    const heightMatch = turnText.match(/height\s+(?:as|is)\s+(\d+(?:\.\d+)?)/i);
    if (heightMatch && !effective.includes('height')) {
      effective = effective.replace(/base\s+(\d+(?:\.\d+)?)/i, 'base $1 and height ' + heightMatch[1]);
      continue;
    }

    // Target question update: area -> perimeter
    if (/\b(?:actually|need|want|find)\b.*?\bperimeter\b/i.test(turnText)) {
      effective = effective.replace(/\barea\b/ig, 'perimeter');
      continue;
    }

    // Target question update: perimeter -> area
    if (/\b(?:what\s+is\s+(?:its\s+)?area|find\s+(?:the\s+)?area|calculate\s+(?:the\s+)?area)\b/i.test(turnText)) {
      effective = effective.replace(/\bperimeter\b/ig, 'area');
      continue;
    }

    // Target variable update: solve for y
    if (/\b(?:actually,?\s+)?solve\s+for\s+([a-zA-Z])\b/i.test(turnText)) {
      const targetVar = turnText.match(/solve\s+for\s+([a-zA-Z])\b/i)[1];
      effective = effective.replace(/for\s+[a-zA-Z]\b/ig, 'for ' + targetVar);
      continue;
    }

    // Condition added: positive solution only
    if (/\bpositive\s+(?:root|solution|solutions)\b/i.test(turnText)) {
      effective += ' Find only the positive solution.';
      continue;
    }

    // Condition removed: find all real roots
    if (/\ball\s+real\s+roots\b/i.test(turnText)) {
      effective = effective.replace(/\bpositive\s+(?:root|solution)\b/ig, 'all real roots');
      continue;
    }

    // Domain changed to complex numbers
    if (/\bcomplex\s+numbers?\b/i.test(turnText)) {
      effective = effective.replace(/\breal\s+roots\b/ig, 'complex roots');
      if (!effective.includes('complex')) effective += ' in complex numbers.';
      continue;
    }

    // Ambiguous notation clarified: x2 means x^2
    if (/\b(?:x\s+squared|x\^2)\b/i.test(turnText)) {
      effective = effective.replace(/\bx2\b/g, 'x^2');
      continue;
    }

    // Unit update: meters -> centimeters
    const unitMatch = turnText.match(/(?:meant|is)\s+(\d+(?:\.\d+)?)\s*(centimeters?|cm|meters?|m|seconds?|s)\b/i);
    if (unitMatch) {
      const uNum = unitMatch[1];
      const uUnit = unitMatch[2];
      effective = effective.replace(/\d+(?:\.\d+)?\s*(?:meters?|m|centimeters?|cm)/i, uNum + ' ' + uUnit);
      continue;
    }

    // Clarify ambiguous phrase: rate -> average speed
    if (/\baverage\s+speed\b/i.test(turnText)) {
      effective = effective.replace(/\brate\b/ig, 'average speed');
      continue;
    }

    // Discount percentage update: 20% -> 30%
    const discMatch = turnText.match(/(?:discount\s+was\s+(?:actually\s+)?|actually\s+)(\d+)%\s*off/i);
    if (discMatch) {
      const newD = discMatch[1];
      effective = effective.replace(/\d+%\s*off/i, newD + '% off');
      continue;
    }
    if (/\bhow\s+much\s+(?:money\s+)?do\s+i\s+save\b/i.test(turnText)) {
      effective += ' How much money do you save?';
      continue;
    }

    // User assertion claim: Actually x = 7
    const userClaimMatch = turnText.match(/^(?:actually,?\s+)?([a-zA-Z]\s*=\s*[-+]?\d+(?:\.\d+)?)[.?!]?$/i);
    if (userClaimMatch) {
      effective += ' (User claims: ' + userClaimMatch[1] + ')';
      continue;
    }
    if (/\bi\s+got\s+(\d+(?:\.\d+)?)\b/i.test(turnText)) {
      const pAns = turnText.match(/\bi\s+got\s+(\d+(?:\.\d+)?)\b/i)[1];
      effective += ' (Student proposes answer: ' + pAns + ')';
      continue;
    }

    // Sequential arithmetic / operations follow-ups: e.g. "Subtract 7 from that", "Now add 12", "Multiply that by 3"
    const seqMatch = turnText.match(/^(?:now\s+|then\s+)?(subtract|add|multiply|divide|plus|minus|times)\s+([\d.]+)(?:\s+(?:from|to|by)\s+(?:that|it|the|this)?\s*(?:result|answer|value|previous\s+answer|number)?)?[.?!]?$/i) ||
                     turnText.match(/^(?:now\s+|then\s+)?(subtract|add|multiply|divide|plus|minus|times)\s+(?:that|it|the|this)?\s*(?:result|answer|value|previous\s+answer|number)?\s*(?:by|with)\s+([\d.]+)[.?!]?$/i);
    if (seqMatch) {
      effective = effective.replace(/[?.!]+$/, '') + '. Then ' + turnText + '.';
      continue;
    }

    // Conversational & simulation follow-ups (e.g. "what would my hypot. be?", "what if I double the angle?", "why did it hit the ground at 63 meters?", "Evaluate that at x = pi/3")
    if (/\b(?:what\s+was\s+the\s+answer|explain|evaluate|plug\s+in|substitute|what\s+about\s+at\s+x\s*=\s*\d+|what|why|how|can|is|does|where|if|hypot|angle|height|range|period|velocity|speed|radius)\b/i.test(turnText)) {
      if (!effective.includes(turnText)) {
        effective += ' (' + turnText + ')';
      }
      continue;
    }
  }

  // If base prompt has simulation state, ensure it is preserved with the latest follow-up question
  if (basePrompt && basePrompt.includes('[SIMULATION STATE -') && userMsgs.length > 1) {
    const simHeaderMatch = basePrompt.match(/(\[SIMULATION STATE - [^\]]+\][\s\S]*?)(?:\n\n[^\n]|$)/);
    const simHeader = simHeaderMatch ? simHeaderMatch[1].trim() : '';
    if (simHeader && !effective.startsWith(simHeader)) {
      effective = `${simHeader}\n\n${effective}`;
    }
  }

  return effective;
}

module.exports = {
  verifyDeterministicProposition,
  buildEffectivePrompt,
  TOTAL_CONTEXT_LIMIT,
  MAX_INPUT_TOKEN_TARGET,
  RECENT_VERBATIM_TURNS,
  estimateTokens,
  detectTopicTransitionIntent,
  extractActiveProblemState,
  formatActiveProblemContext,
  buildBoundedConversationContext
};
