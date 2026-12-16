const { isPracticeRequest, extractDifficultyPreference } = require('./practiceProblemGenerator');
const { isVisualRequested } = require('./vizEngine/visualFidelity');
const { interpretUserTurn, transpileSpokenMath } = require('./inputInterpreter');
const { extractMentionedMethods } = require('./methodPreconditionRegistry');
/*
    studentIntentClassifier.js

    Pythos Brain Architecture: Deterministic Student Conversational Intent Classifier.

    Principles:
    1. Deterministic Action Recognition: Classifies WHAT THE STUDENT IS DOING
       (proposing a step, proposing an answer, asking for validation, correcting, etc.),
       NOT whether the math is correct.
    2. Multi-Signal Grounding: Uses linguistic markers, math-expression detection,
       conversation state, validation tokens, and punctuation.
    3. Conservative Fail-Safe: Returns UNKNOWN when ambiguous rather than inventing an intent.
    4. Non-Authoritative: Feeds structured context into the prompt; never overrides mathematical truth.
*/

const INTENTS = Object.freeze({
  PROPOSED_ANSWER: 'PROPOSED_ANSWER',
  PROPOSED_STEP: 'PROPOSED_STEP',
  VALIDATION_REQUEST: 'VALIDATION_REQUEST',
  CORRECTION: 'CORRECTION',
  EXPLANATION_REQUEST: 'EXPLANATION_REQUEST',
  REFRAME_REQUEST: 'REFRAME_REQUEST',
  REFERENTIAL: 'REFERENTIAL',
  NEW_PROBLEM: 'NEW_PROBLEM',
  CONTINUATION: 'CONTINUATION',
  CONFUSION: 'CONFUSION',
  HYPOTHETICAL: 'HYPOTHETICAL',
  TENTATIVE_HYPOTHESIS: 'TENTATIVE_HYPOTHESIS',
  EUREKA_OR_GRATITUDE: 'EUREKA_OR_GRATITUDE',
  PRACTICE_REQUEST: 'PRACTICE_REQUEST',
  VISUAL_REQUEST: 'VISUAL_REQUEST',
  GRAPH_REQUEST: 'GRAPH_REQUEST',
  CALCULATION_REQUEST: 'CALCULATION_REQUEST',
  CAPABILITY_GAP_REQUEST: 'CAPABILITY_GAP_REQUEST',
  INDEPENDENT_WORK_REQUEST: 'INDEPENDENT_WORK_REQUEST',
  HINT_REQUEST: 'HINT_REQUEST',
  DIRECT_ANSWER_REQUEST: 'DIRECT_ANSWER_REQUEST',
  WALKTHROUGH_REQUEST: 'WALKTHROUGH_REQUEST',
  SHORTCUT_PROPOSAL: 'SHORTCUT_PROPOSAL',
  STANDARD_METHOD_REQUEST: 'STANDARD_METHOD_REQUEST',
  WHY_EXPLANATION_REQUEST: 'WHY_EXPLANATION_REQUEST',
  ALTERNATIVE_METHOD_REQUEST: 'ALTERNATIVE_METHOD_REQUEST',
  METHOD_COMPARISON_REQUEST: 'METHOD_COMPARISON_REQUEST',
  METHOD_OR_ERROR_CHALLENGE: 'METHOD_OR_ERROR_CHALLENGE',
  EMOTIONAL_CHECKIN: 'EMOTIONAL_CHECKIN',
  PACING_OR_STYLE_ADJUSTMENT: 'PACING_OR_STYLE_ADJUSTMENT',
  STEP_BACKPOINTER: 'STEP_BACKPOINTER',
  CASUAL_CHAT: 'CASUAL_CHAT',
  UNKNOWN: 'UNKNOWN'
});

/**
 * Strips conversational ASCII emoticons (e.g. =), :), :-), ;), :D, =D, :(, =()
 * so emoticon characters like '=' or ')' are never mistaken for math operators.
 */
function stripConversationalEmoticons(text) {
  if (!text || typeof text !== 'string') return '';
  return text.replace(/(?:^|(?<=[\s,;]))(?:[:=;8][-^']?[()DdpP\/\\|]|[()][-^']?[:=;]|<3|\^_\^)(?=\s|$|[.!?,;])/g, ' ');
}

/**
 * Checks if a string contains mathematical symbols or expressions
 */
function containsMathSymbols(text) {
  if (!text || typeof text !== 'string') return false;
  const cleaned = stripConversationalEmoticons(text);
  return /[=+\-*/^<>≤≥≠]|(?:\bpi\b)|\d+[a-zA-Z]|[a-zA-Z]\^|\b(?:sqrt|sin|cos|tan|cot|sec|csc)\b/i.test(cleaned);
}

/**
 * Strips formatting artifacts like LaTeX wrappers, quotes, emoticons, and punctuation.
 */
function sanitizeInput(text) {
  if (!text || typeof text !== 'string') return '';
  return stripConversationalEmoticons(text)
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .trim();
}

/**
 * Validates whether a short string represents a mathematical expression rather than arbitrary words.
 */
function isMathematicalExpression(str) {
  if (!str || typeof str !== 'string') return false;
  const s = str.trim();
  if (!/^[-+*/^0-9.()\s\\a-zA-Zθ_⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁽⁾√]+$/.test(s)) return false;

  const lower = s.toLowerCase();
  if (/\b(?:the|this|that|and|what|with|from|have|got|think|know|like|banana|pancake|hello|hi|please|maybe|because|about|apple|fruit)\b/i.test(lower)) {
    return false;
  }

  const hasDigitsOrPi = /\d|[⁰¹²³⁴⁵⁶⁷⁸⁹]|θ|\bpi\b/i.test(s);
  const hasOperators = /[-+*/^√∛]/.test(s);
  const hasMathFuncCall = /\b(?:sin|cos|tan|csc|sec|cot|arcsin|arccos|arctan|sinh|cosh|tanh|log|ln|exp|sqrt|cbrt|abs)\s*\(/i.test(s);
  const isSingleVarTerm = /^[+-]?\d*\s*\*?\s*[a-zA-Z]$/.test(s);

  return hasDigitsOrPi || hasOperators || hasMathFuncCall || isSingleVarTerm;
}

/**
 * Classifies the student's conversational intent.
 */
function classifyStudentIntent(text, conversationHistory = [], activeProblemState = null, preInterpreted = null) {
  if (!text || typeof text !== 'string') {
    return {
      intent: INTENTS.UNKNOWN,
      confidence: 'low',
      signals: ['empty_or_invalid_input'],
      rawText: text,
      interpretationConfidence: 0,
      interpretationStatus: 'UNRESOLVED',
      provenance: []
    };
  }

  if (!activeProblemState && Array.isArray(conversationHistory) && conversationHistory.length > 0) {
    try {
      const { extractActiveProblemState } = require('./contextManager');
      activeProblemState = extractActiveProblemState(conversationHistory, [], { excludeUnverifiedUserSteps: true });
    } catch (_) {}
  }

  const interpreted = preInterpreted || interpretUserTurn(text, conversationHistory, activeProblemState);
  const attachMeta = (res) => ({
    ...res,
    rawText: text,
    canonicalText: interpreted.canonicalText,
    interpretedTurn: interpreted,
    interpretationConfidence: interpreted.interpretationConfidence,
    interpretationStatus: interpreted.interpretationStatus,
    provenance: interpreted.provenance,
    hasAmbiguity: interpreted.normalizedMath.ambiguities.length > 0,
    ambiguities: interpreted.normalizedMath.ambiguities
  });
  return attachMeta(classifyStudentIntentCore(text, conversationHistory, activeProblemState, interpreted));
}

function classifyStudentIntentCore(text, conversationHistory, activeProblemState, interpreted) {
  const clean = sanitizeInput(interpreted.canonicalText || text);
  const transpiledClean = sanitizeInput(interpreted.transpiledText || clean);
  const lower = clean.toLowerCase();
  const signals = [];
  const hasActiveProblem = Boolean(activeProblemState?.active && !activeProblemState.active.isCompleted);

  // Fail-closed safeguard: Deliberate multi-word nonsense phrases or keyboard mash return UNKNOWN
  if (/(?:banana\s+pancake|spaghetti\s+rocket|random\s+waffle|asdfghjk|qwertyuiop|zxcvbnm)/i.test(lower)) {
    return {
      intent: INTENTS.UNKNOWN,
      confidence: 'low',
      signals: ['nonsense_or_corrupt_tokens']
    };
  }

  // -------------------------------------------------------------
  // 1. CORRECTION Intent (Includes Disambiguation & Premise Rejections)
  // -------------------------------------------------------------
  const counterMathMatch =
    clean.match(/\b([a-zA-Z]|theta)\s*(?:=|\bis(?:\s+(?:actually|definitely|really|clearly|obviously))?|\bequals?)\s*((?:±|\\pm|\+-)?\s*[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\b/i) ||
    clean.match(/\b(?:the\s+)?(?:answer|solution|root|result|value)\s+(?:is|should\s+be|must\s+be|=)\s+(?:actually\s+|definitely\s+|really\s+|clearly\s+|obviously\s+)?((?:(?:[a-zA-Z]|theta)\s*=\s*)?(?:±|\\pm|\+-)?\s*[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\b/i) ||
    clean.match(/\b(?:it'?s|it\s+is)\s+(?:actually\s+|definitely\s+|really\s+|clearly\s+|obviously\s+)?((?:(?:[a-zA-Z]|theta)\s*=\s*)?(?:±|\\pm|\+-)?\s*[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\b/i);

  const isConversationalDisambiguation = !counterMathMatch && (
                                         /^(?:nope|nah|no|not\s+quite)[,.\s]+(?:future|actually|i\s+mean|it'?s|i\s+meant|not\s+that|another|next)\b/i.test(lower) ||
                                         /^(?:nope|nah)[,.\s!]*$/i.test(lower) ||
                                         /^(?:(?:nope|nah|no)[,.\s]+)?(?:that'?s|that\s+is)\s+not\s+what\s+i\s+(?:meant|said|asked|was\s+saying)\b/i.test(lower) ||
                                         /^(?:(?:nope|nah|no)[,.\s]+)?you\s+misunderstood\b/i.test(lower) ||
                                         /^(?:i\s+don'?t\s+mean\s+that|not\s+what\s+i\s+mean|not\s+what\s+i\s+asked)\b/i.test(lower) ||
                                         /^(?:no[,.\s]+)?i\s+meant\s+(?:the\s+)?(?:other|all|rest|remaining|different)\b/i.test(lower)
                                         );

  const isPremiseOrCorrection = 
    /\b(?:i\s+think\s+)?(?:you\s+have|you\s+got|you'?re\s+using|you\s+used)\s+(?:the|teh|a)\s+(?:wrong|incorrect)\s+([a-zA-Z\s]+)/i.test(lower) ||
    /\b(?:the|teh)\s+([a-zA-Z\s]+)\s+(?:is|was|are|were|seems?)\s+(?:wrong|incorrect|off)\b/i.test(lower) ||
    /\b(?:the|teh)\s+([a-zA-Z\s]+)\s+(?:should|would|must)\s+be\s+([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i.test(lower) ||
    /\b(?:you\s+have|you\s+got)\s+(?:teh|the)\s+([a-zA-Z\s]+)\s+wrong\b/i.test(lower) ||
    /\b(?:i\s+think\s+)?(?:you|you've|there'?s)\s+(?:have\s+)?(?:made\s+a\s+mistake|got\s+the\s+wrong|have\s+the\s+wrong|used\s+the\s+wrong)\b/i.test(lower) ||
    /\b(?:the\s+angle|the\s+number|the\s+side|the\s+formula|the\s+value|the\s+discriminant|the\s+derivative|the\s+integral)\s+(?:is\s+actually|is\s+supposed\s+to\s+be|should\s+be|would\s+be)\s+([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i.test(lower) ||
    /\b(?:that|it)\s+(?:isn'?t|is\s+not)\s+([-+]?\d+(?:\.\d+)?)[;,.\s]+(?:it'?s|it\s+is)\s+([-+]?\d+(?:\.\d+)?)\b/i.test(lower) ||
    /\b(?:is|equals?)\s+([-+]?\d+(?:\.\d+)?)\s*,\s*not\s+([-+]?\d+(?:\.\d+)?)\b/i.test(lower);

  const isTutorChallengeOrRecheck =
    /\b(?:double\s*[- ]?check|re-?check|re-?calculate|check\s+your\s+(?:math|work|calculation|arithmetic))\b/i.test(lower) ||
    /\bare\s+you\s+sure\s+(?:that|the|this|it'?s|it\s+is)\b/i.test(lower);

  const isDirectPushback = /^(?:(?:no|nope|nah)[,.\s]+)?(?:you'?re|you\s+are|that'?s|that\s+is)\s+(?:wrong|incorrect|mistaken|off)\b/i.test(lower) ||
                           (Boolean(counterMathMatch) && /^(?:no|nope|nah|not\s+quite)[,.\s]+/i.test(lower));

  const isCorrection = isConversationalDisambiguation ||
                       isPremiseOrCorrection ||
                       isDirectPushback ||
                       (isTutorChallengeOrRecheck && /\b(?:isn'?t|is\s+not|not\s+[-+]?\d|instead\s+of|should\s+be)\b/i.test(lower)) ||
                       /\b(?:wait|sorry|actually|correction|oops|no\s*wait)\b.*?\b(?:i\s+meant|i\s+mean|i\s+said|instead\s+of)\b/i.test(lower) ||
                       /\b(?:i\s+meant|meant\s+to\s+say|my\s+bad,?\s+i\s+meant|typo,?\s+meant)\b/i.test(lower) ||
                       /^(?:no,?\s+)?(?:i\s+meant|actually\s+i\s+meant)\b/i.test(lower) ||
                       /^(?:no,?\s+)?(?:that'?s\s+not\s+what\s+i\s+got|i\s+got\s+something\s+else|that'?s\s+wrong|i\s+didn'?t\s+get\s+that)\b/i.test(lower);
  if (isCorrection) {
    signals.push(isConversationalDisambiguation ? 'conversational_disambiguation_marker' : 'correction_linguistic_marker');
    if (isTutorChallengeOrRecheck || isDirectPushback || /\b(?:isn'?t|is\s+not)\s+[-+]?\d|\bnot\s+[-+]?\d/i.test(lower)) {
      signals.push('tutor_calculation_challenge');
    }
    const correctionExprMatch = 
      clean.match(/(?:i\s+meant|meant\s+to\s+say|meant|said|instead\s+of)\s+([a-zA-Z0-9+\-*/^().\s=θ?-]+)$/i) ||
      clean.match(/:\s*([0-9+\-*/^().\s]+?)\s+is\s+([-+]?\d+(?:\.\d+)?)\s*,\s*not\s+[-+]?\d+/i) ||
      clean.match(/\b(?:that|it)\s+(?:isn'?t|is\s+not)\s+[-+]?\d+(?:\.\d+)?[;,.\s]+(?:it'?s|it\s+is)\s+([-+]?\d+(?:\.\d+)?)/i) ||
      counterMathMatch ||
      clean.match(/(?:(?:the|teh)\s+)?([a-zA-Z\s]+?)\s+(?:would|should|is|must)\s+be\s+([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i) ||
      clean.match(/(?:(?:the|teh)\s+)?([a-zA-Z\s]+?)\s*=\s*([0-9.]+|[a-zA-Z0-9+\-*/^()]+)/i);
    let extractedExpr = null;
    if (correctionExprMatch) {
      if (correctionExprMatch[2]) {
        const param = correctionExprMatch[1].trim().replace(/^(?:the|teh)\s+/i, '');
        extractedExpr = `${param} = ${correctionExprMatch[2].trim()}`;
      } else {
        extractedExpr = correctionExprMatch[1].trim();
      }
    }
    const isMathEqOrChain = (expr) => {
      if (!expr || !expr.includes('=')) return false;
      const parts = expr
        .split(/\b(?:so|then|therefore|thus|which\s+gives?)\b|==>|=>|,|;/i)
        .map(p => p.trim())
        .filter(Boolean);
      if (parts.length === 0) return false;
      return parts.every(part => {
        const sides = part.split('=').map(s => s.trim());
        return sides.length === 2 && isMathematicalExpression(sides[0]) && isMathematicalExpression(sides[1]);
      });
    };
    const isNamedParamCorrection = Boolean(
      correctionExprMatch && correctionExprMatch[2] &&
      (/^[-+]?\d+(?:\.\d+)?$/.test(correctionExprMatch[2].trim()) || isMathematicalExpression(correctionExprMatch[2].trim()))
    );
    if (extractedExpr &&
        !isConversationalDisambiguation &&
        !/\b(?:other|others|identit(?:y|ies)|theorems?|formulas?|rules?|ones|all\s+of\s+them|what\s+i\s+meant)\b/i.test(extractedExpr) &&
        (isNamedParamCorrection || isMathematicalExpression(extractedExpr) || isMathEqOrChain(extractedExpr) || /^[-+]?\d+(?:\.\d+)?$/.test(extractedExpr) || /^[a-zA-Z]\s*=\s*[-+]?\d+/.test(extractedExpr))) {
      signals.push('correction_with_math_expression');
      return {
        intent: INTENTS.CORRECTION,
        confidence: 'high',
        signals,
        isDisambiguation: Boolean(isConversationalDisambiguation),
        isTutorChallenge: Boolean(isTutorChallengeOrRecheck || signals.includes('tutor_calculation_challenge')),
        extractedExpression: extractedExpr
      };
    }
    return {
      intent: INTENTS.CORRECTION,
      confidence: 'high',
      signals,
      isDisambiguation: Boolean(isConversationalDisambiguation),
      isTutorChallenge: Boolean(isTutorChallengeOrRecheck || signals.includes('tutor_calculation_challenge'))
    };
  }

  // Student Challenge / Method Dispute / Prior-Turn Error Pushback:
  // e.g. "so shouldn't we use the law of cosines here?", "yes there were some problems in there lets work on them",
  // "wait, can't we use law of cosines?", "isn't angle A between b and c?", "don't we have two unknowns?"
  const mentionedMethods = extractMentionedMethods(clean);
  const isMethodOrErrorChallenge =
    (mentionedMethods.length > 0 && /\b(?:shouldn'?t\s+we|should\s+we|can'?t\s+we|why\s+(?:aren'?t|don'?t|not)\s+we|wouldn'?t\s+(?:we|it\s+be\s+better\s+to)|use\s+.+?\s+instead|need\s+(?:the\s+)?(?:law\s+of\s+(?:sines?|cosines?)|pythagorean|l['’`]?h[oô]pital|quadratic\s+formula))\b/i.test(lower)) ||
    /\b(?:there\s+(?:were|are)\s+(?:some\s+)?(?:problems?|errors?|mistakes?|issues?)\s+(?:in\s+(?:there|that|your)|with\s+(?:that|your))|something\s+(?:is|looks?|feels?|seems?)\s+(?:wrong|off)\s+(?:with\s+that|in\s+there|here)|that\s+(?:doesn'?t|does\s+not)\s+(?:look|seem|sound|make\s+sense)|isn'?t\s+(?:angle\s+)?[A-C]\s+(?:between|the\s+included\s+angle)|don'?t\s+we\s+have\s+two\s+unknowns|we\s+(?:don'?t|do\s+not)\s+know\s+(?:side\s+)?[a-c]\s+yet|you\s+can'?t\s+use\s+(?:the\s+)?law\s+of\s+(?:sines?|cosines?))\b/i.test(lower);

  if (isMethodOrErrorChallenge) {
    signals.push('student_method_or_error_challenge');
    return {
      intent: INTENTS.METHOD_OR_ERROR_CHALLENGE,
      confidence: 'high',
      signals,
      isTutorChallenge: true,
      proposedMethod: mentionedMethods[0] || null,
      mentionedMethods
    };
  }

  // Student Challenge / Re-Verification Request without explicit replacement number:
  // e.g. "Double check that calculation.", "Are you sure that derivative is correct?"
  if (isTutorChallengeOrRecheck) {
    signals.push('tutor_verification_challenge');
    return {
      intent: INTENTS.VALIDATION_REQUEST,
      confidence: 'high',
      signals,
      isTutorChallenge: true
    };
  }

  // -------------------------------------------------------------
  // 1b. STUDENT AGENCY INTENTS (Independent Work, Hints, Direct Answer, Walkthrough)
  // -------------------------------------------------------------
  // Independent Work: "Let me try", "I want to do it myself", "Don't tell me yet"
  const isIndependentWork = /^(?:(?:wait|hold\s+on|stop)[,\s]+)?(?:let\s+me\s+try|i('?ll|\s+will|\s+want\s+to)\s+(?:try|do\s+it|solve\s+it|work\s+(?:on|through)\s+it)|give\s+me\s+a\s+(?:sec|second|moment|minute)\s+to\s+(?:try|work|do)|don'?t\s+(?:tell|give|spoil)\s+me(?:\s+the\s+answer)?\s*(?:yet|please)?|hold\s+on\s+let\s+me|can\s+i\s+try(?:\s+it)?(?:\s+myself|\s+first)?|let\s+me\s+do\s+it|i\s+can\s+do\s+this\s+myself)[.?!]*$/i.test(clean) ||
                            /\b(?:let\s+me\s+try(?:\s+first|\s+myself|\s+to\s+solve\s+it)?|don'?t\s+give\s+me\s+the\s+answer\s+yet|want\s+to\s+try\s+myself|want\s+to\s+solve\s+it\s+myself)\b/i.test(lower);
  if (isIndependentWork) {
    signals.push('independent_work_agency_marker');
    return { intent: INTENTS.INDEPENDENT_WORK_REQUEST, confidence: 'high', signals };
  }

  // Hint Request: "Give me a hint", "Just a hint", "Can I get a hint"
  const isHint = /^(?:can\s+(?:you\s+give\s+me|i\s+get|i\s+have)\s+)?(?:just\s+)?a\s+hint[.?!]*$/i.test(clean) ||
                 /\b(?:(?:give|send|provide)\s+me\s+a\s+hint|just\s+a\s+hint|small\s+hint|little\s+hint|tiny\s+hint|nudge\s+me|give\s+me\s+a\s+clue|can\s+i\s+get\s+a\s+hint|only\s+a\s+hint|need\s+a\s+hint)\b/i.test(lower) ||
                 /\bdon'?t\s+(?:give|tell)\s+me\s+the\s+answer[,\s]+(?:just|only)\s+a\s+hint\b/i.test(lower);
  if (isHint) {
    signals.push('explicit_hint_request_marker');
    return { intent: INTENTS.HINT_REQUEST, confidence: 'high', signals };
  }

  // Direct Answer Request: "Just give me the answer", "What is the final answer?"
  const isDirectAnswer = /^(?:just\s+)?(?:give|tell|show)\s+me\s+the\s+(?:final\s+)?answer[.?!]*$/i.test(clean) ||
                         /^(?:what(?:'s|\s+is)\s+(?:the\s+)?(?:final\s+)?answer|just\s+the\s+answer(?:\s+please)?|tell\s+me\s+the\s+answer|solve\s+(?:this|it)\s+for\s+me)[.?!]*$/i.test(clean) ||
                         /\b(?:just\s+(?:give|tell)\s+me\s+the\s+(?:final\s+)?answer|just\s+give\s+me\s+the\s+solution|skip\s+to\s+the\s+answer)\b/i.test(lower);
  if (isDirectAnswer) {
    signals.push('direct_answer_agency_marker');
    return { intent: INTENTS.DIRECT_ANSWER_REQUEST, confidence: 'high', signals };
  }

  // Walkthrough Request: "Walk me through this", "Guide me step by step"
  const isWalkthrough = /^(?:can\s+you\s+)?(?:walk\s+me\s+through(?:\s+this|\s+it)?|guide\s+me\s+step\s+by\s+step|break\s+it\s+down\s+step\s+by\s+step|teach\s+me\s+step\s+by\s+step|show\s+me\s+all\s+(?:the\s+)?steps)[.?!]*$/i.test(clean) ||
                        /\b(?:walk\s+me\s+through|guide\s+me\s+step\s+by\s+step|step\s+by\s+step\s+walkthrough|break\s+it\s+down\s+step\s+by\s+step)\b/i.test(lower);
  if (isWalkthrough) {
    signals.push('walkthrough_agency_marker');
    return { intent: INTENTS.WALKTHROUGH_REQUEST, confidence: 'high', signals };
  }

  // Alternative Solution Method / Method Comparison follow-ups on the active problem
  const altMethod = require('./alternativeMethod');
  if (altMethod.isAlternativeMethodRequest(clean)) {
    signals.push('alternative_method_request_marker');
    if (altMethod.isMethodComparisonRequest(clean)) signals.push('method_comparison_marker');
    return { intent: INTENTS.ALTERNATIVE_METHOD_REQUEST, confidence: 'high', signals, requestedMethod: altMethod.detectRequestedMethod(clean) };
  }
  if (altMethod.isMethodComparisonRequest(clean)) {
    signals.push('method_comparison_marker');
    return { intent: INTENTS.METHOD_COMPARISON_REQUEST, confidence: 'high', signals };
  }

  // Standard Method Request: "Show me the standard method", "What's the textbook way?"
  const isStandardMethod = /\b(?:standard\s+method|standard\s+way|textbook\s+(?:method|way)|conventional\s+way|usual\s+way\s+to\s+solve|normal\s+way\s+to\s+solve)\b/i.test(lower) ||
                           /^(?:what(?:'s|\s+is)\s+the\s+standard\s+(?:method|way)|show\s+me\s+the\s+standard\s+method|how\s+is\s+this\s+usually\s+solved)[.?!]*$/i.test(clean);
  if (isStandardMethod) {
    signals.push('standard_method_agency_marker');
    return { intent: INTENTS.STANDARD_METHOD_REQUEST, confidence: 'high', signals };
  }

  // Shortcut / Alternative Method Proposal: "Can I just divide by x?", "Can I simplify sqrt(x^2 + 9) to x + 3?", "Can I expand (x + 3)^2 to x^2 + 9?"
  const isShortcutProposal = /\b(?:is\s+there\s+a\s+(?:shortcut|faster\s+way|quicker\s+way)|can\s+(?:i|we)\s+(?:take\s+a\s+shortcut|use\s+a\s+shortcut))\b/i.test(lower) ||
                             /\b(?:can\s+(?:i|we)(?:\s+just)?|what\s+if\s+(?:i|we)(?:\s+just)?|could\s+(?:i|we)(?:\s+just)?|would\s+it\s+work\s+if\s+(?:i|we))\s+(?:divide|multiply|factor|cancel|cross\s+multiply|square|combine|substitute|use|distribute|take\s+the\s+square\s+root)\b/i.test(lower) ||
                             /\b(?:can\s+(?:i|we)(?:\s+just)?|what\s+if\s+(?:i|we)(?:\s+just)?|could\s+(?:i|we)(?:\s+just)?|would\s+it\s+work\s+if\s+(?:i|we)|is\s+it\s+(?:valid|okay|allowed)\s+to(?:\s+just)?)\s+(?:simplify|expand|rewrite|reduce|convert|transform)\s+.+?\s+(?:to|into|as)\s+/i.test(lower) ||
                             /\b(?:can\s+(?:i|we)\s+do\s+(?:it|this)\s+(?:this\s+way\s+instead|faster|differently)|is\s+it\s+(?:valid|okay|allowed)\s+to\s+(?:just\s+)?(?:divide|cancel|factor|square|distribute|take\s+the\s+square\s+root))\b/i.test(lower) ||
                             /\b(?:use|using|apply|applying)\s+(?:the\s+)?(?:conservation\s+of\s+energy|energy\s+conservation)\b.*\binstead\b/i.test(lower);
  if (isShortcutProposal) {
    signals.push('shortcut_proposal_marker');
    return { intent: INTENTS.SHORTCUT_PROPOSAL, confidence: 'high', signals };
  }

  // Conceptual "Why" Request: "Why does this formula work?", "Why do we divide by 2a?"
  const isWhyFormulaOrConcept = /\bwhy\s+(?:does|do|is|can't|must|should|would)\b/i.test(lower) &&
                                /\b(?:formula|method|rule|step|work|theorem|identity|divide|multiply|cancel|square|factor|theorem|conserved|exist|negative|zero)\b/i.test(lower) &&
                                !/^(?:why\s+is\s+(?:that|this|it)\b|why\s+did\s+you\s+do\s+that\??$)/i.test(clean);
  if (isWhyFormulaOrConcept) {
    signals.push('why_conceptual_inquiry_marker');
    return { intent: INTENTS.WHY_EXPLANATION_REQUEST, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 2. REFRAME_REQUEST Intent
  // -------------------------------------------------------------
  const isReframe = (/\b(?:differently|another\s+way|other\s+way|different\s+way|rephrase|reframe|simpler\s+way|in\s+simpler\s+terms|like\s+i'?m\s+five)\b/i.test(lower) &&
                    /\b(?:explain|say|put|show|phrase|tell)\b/i.test(lower)) ||
                    /^(?:can\s+you\s+|could\s+you\s+)?show\s+me\s+(?:another|a\s+different)\s+way[.?!]*$/i.test(clean);
  if (isReframe) {
    signals.push('reframe_linguistic_marker');
    return { intent: INTENTS.REFRAME_REQUEST, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 2b. PACING_OR_STYLE_ADJUSTMENT Intent (v1.9.16)
  // -------------------------------------------------------------
  const isPacingOrStyle = !containsMathSymbols(clean) && (
    /\b(?:slow\s+down|too\s+fast|go\s+slower|smaller\s+steps|baby\s+steps|keep\s+it\s+(?:short|brief)|shorter\s+please|explain\s+(?:it\s+)?(?:shorter|briefly|concisely)|too\s+long|tl;?dr|cut\s+to\s+the\s+chase|use\s+an?\s+analogy|give\s+me\s+an?\s+analogy|real[- ]world\s+analogy|more\s+rigorous|formal\s+proof\s+style|less\s+text)\b/i.test(lower)
  );
  if (isPacingOrStyle) {
    signals.push('pacing_or_style_adjustment_marker');
    return { intent: INTENTS.PACING_OR_STYLE_ADJUSTMENT, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 3. CONFUSION Intent
  // -------------------------------------------------------------
  const isConfusion = /^(?:i\s+(?:don't|do\s+not)\s+(?:get\s+(?:it|this)|understand(?:\s+this|\s+what\s+happens\s+next)?|follow)|(?:i'?m|i\s+am)\s+(?:(?:completely|totally|so|really|still)\s+)?(?:lost|confused)|wait\s+what\??|huh\??|what\s+do\s+you\s+mean\??|this\s+makes\s+no\s+sense)[.?!]*$/i.test(lower) ||
                      /^(?:wait|hold\s+on|wait\s+a\s+sec(?:ond)?|wait\s+wait|wait\.{1,3})$/i.test(lower) ||
                      /\b(?:i\s+(?:don't|do\s+not)\s+(?:get\s+(?:it|this|any\s+of\s+this)|understand\s+what\s+(?:happens\s+next|to\s+do))|(?:i'?m|i\s+am)\s+(?:completely|totally|so|really|still)?\s*(?:lost|confused)|i\s+have\s+no\s+idea(?:\s+what\s+to\s+do|\s+how\s+to\b)?|you\s+lost\s+me|wtf|what\s+(?:the\s+)?(?:heck|hell|fuck|fck))\b/i.test(lower) ||
                      /\b(?:waffling|torn|stuck|debating|unsure|not\s+sure)\s+(?:between|about)\b/i.test(lower);
  if (isConfusion) {
    signals.push('confusion_marker');
    return { intent: INTENTS.CONFUSION, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 3b. EMOTIONAL_CHECKIN Intent (v1.9.16)
  // -------------------------------------------------------------
  const isEmotionalCheckin = !containsMathSymbols(clean) && (
    /\b(?:stressed(?:\s+out)?|anxious|nervous|freaking\s+out|overwhelmed|burnt\s+out|burned\s+out|exhausted|feel(?:ing)?\s+(?:dumb|stupid|hopeless|discouraged|defeated)|bad\s+at\s+math|hate\s+(?:math|algebra|calculus|trig|trigonometry|physics|geometry)|going\s+to\s+fail|bomb(?:ing)?\s+(?:this|my)\s+(?:test|exam|quiz)|(?:math|calculus|physics|trig|algebra)\s+(?:test|exam|quiz|midterm|final)\s+(?:tomorrow|today|soon))\b/i.test(lower)
  );
  if (isEmotionalCheckin) {
    signals.push('emotional_checkin_marker');
    return { intent: INTENTS.EMOTIONAL_CHECKIN, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 4. CONTINUATION Intent
  // -------------------------------------------------------------
  const isContinuation = /^(?:ok(?:ay)?,?\s+)?(?:what\s+(?:comes\s+next|is\s+next|next)|what(?:'?s|\s+is)\s+the\s+(?:first|next)\s+step|next\s+step|where\s+do\s+we\s+go\s+from\s+here|what\s+now|what\s+(?:do|should)\s+i\s+do(?:\s+now|\s+first)?|how\s+do\s+i\s+start|how\s+do\s+we\s+continue|continue|keep\s+going|go\s+on|next)[.?!]*$/i.test(lower) ||
                         (hasActiveProblem && /^(?:yes|yeah|yep|yup|that'?s\s+what\s+i\s+got|so\s+then\.{0,3}|and\s+then\.{0,3}|o+h+h*)[.?!]*$/i.test(lower));
  if (isContinuation) {
    signals.push('continuation_query');
    return { intent: INTENTS.CONTINUATION, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 5a. HYPOTHETICAL Intent
  // -------------------------------------------------------------
  const isHypothetical = /^(?:what\s+if|suppose|say\s+we|what\s+(?:would\s+happen|happens)\s+if)\b/i.test(lower);
  if (isHypothetical) {
    signals.push('hypothetical_query_marker');
    return { intent: INTENTS.HYPOTHETICAL, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 5b. TENTATIVE_HYPOTHESIS Intent
  // -------------------------------------------------------------
  const isTentativeHypothesis = /^(?:is\s+(?:this|it|theta)\s+(?:in\s+)?(?:quad(?:rant)?\s+[ivx1-4]+|positive|negative|undefined)|maybe\s+(?:it'?s|it\s+is|we\s+should)\b|could\s+(?:it|this)\s+be\b)/i.test(lower);
  if (isTentativeHypothesis) {
    signals.push('tentative_hypothesis_marker');
    const hypMatch = clean.match(/^(?:is\s+(?:this|it|theta)\s+(?:in\s+)?|maybe\s+|could\s+(?:it|this)\s+be\s+)?(.+)$/i);
    const extractedHyp = hypMatch ? hypMatch[1].replace(/[?!.,]+$/, '').trim() : clean;
    return {
      intent: INTENTS.TENTATIVE_HYPOTHESIS,
      confidence: 'high',
      signals,
      extractedExpression: extractedHyp
    };
  }

  // -------------------------------------------------------------
  // 5c. PRACTICE_REQUEST Intent
  // -------------------------------------------------------------
  if (isPracticeRequest(clean)) {
    signals.push('practice_problem_request');
    const diff = extractDifficultyPreference(clean);
    return {
      intent: INTENTS.PRACTICE_REQUEST,
      confidence: 'high',
      difficulty: diff,
      signals
    };
  }

  // -------------------------------------------------------------
  // 5d. GRAPH_REQUEST Intent
  // e.g. "Graph y = x^2", "plot f(x) = sin(x)", "Graph this function"
  // -------------------------------------------------------------
  if (/^(?:can\s+you\s+)?(?:graph|plot)\s+(?:y\s*=\s*|f\(x\)\s*=\s*)?[a-zA-Z0-9^*/+\-.\s()]+/i.test(clean) && !/\b(?:triangle|sketch\s+the\s+triangle)\b/i.test(lower)) {
    signals.push('graph_function_request');
    return {
      intent: INTENTS.GRAPH_REQUEST,
      confidence: 'high',
      signals
    };
  }

  // -------------------------------------------------------------
  // 5e. COMPOUND VALIDATION + VISUALIZATION & VALIDATION_REQUEST
  // Must precede pure VISUAL_REQUEST so "Is my work right? Can you visualize this?"
  // preserves the student's validation intent.
  // -------------------------------------------------------------
  const isCompoundValViz = /^(?:is\s+(?:my\s+work|this|that|it|my\s+answer)\s+(?:right|correct)|did\s+i\s+(?:do\s+this|get\s+this)\s+(?:right|correct))[?.,;!\s]+(?:can\s+you\s+)?(?:visualize|draw|plot|show|sketch)\s+(?:this|it|that)/i.test(clean);
  if (isCompoundValViz) {
    signals.push('pure_validation_query', 'compound_visualization_query', 'compound_intent');
    return { intent: INTENTS.VALIDATION_REQUEST, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 5f. VISUAL_REQUEST Intent
  // e.g. "Show me this visually", "draw the triangle", "can you sketch this", "using sketches find..."
  // -------------------------------------------------------------
  if (isVisualRequested(clean) && !/^is\s+(?:that|this|the)?\s*.+?\s*(?:right|correct)\??/i.test(clean)) {
    signals.push('visual_instruction_request');
    return {
      intent: INTENTS.VISUAL_REQUEST,
      confidence: 'high',
      signals
    };
  }

  // -------------------------------------------------------------
  // 5f. EUREKA_OR_GRATITUDE Intent
  // e.g. "OOOOOOH that makes it easier thanks pythos!", "that makes it so much easier", "aha!", "thanks pythos",
  // "Yes, I understand =)", "I understand." (when pure acknowledgment without a follow-up request)
  // -------------------------------------------------------------
  const hasFollowUpRequestVerb = /\b(?:show|tell|explain|list|give|what|how|why|other|others|all\s+of\s+them|them\s+all|another|wanted\s+you)\b/i.test(lower);
  const isEurekaOrGratitude = (
    /\b(?:o+h+|a+h+a+)\b/i.test(lower) && /\b(?:makes\s+(?:it\s+)?(?:so\s+much\s+|way\s+)?(?:easier|simpler|clearer|sense)|i\s+(?:get|see)\s+it|thanks|thank\s+you)\b/i.test(lower)
  ) || (
    /^(?:wait\s+i\s+get\s+it!?|o+h+h*!?|oh\s+i\s+see!?|that\s+makes\s+sense\s+now!?|so\s+that'?s\s+why!?|now\s+i\s+understand!?|a+h+a+!?)$/i.test(clean)
  ) || (
    /\b(?:that\s+makes\s+(?:it\s+)?(?:so\s+much\s+|way\s+)?(?:easier|simpler|clearer|more\s+sense)|makes\s+it\s+(?:much\s+|way\s+)?easier)\b/i.test(lower)
  ) || (
    /^(?:thanks|thank\s+you)(?:\s+pythos|\s+so\s+much)?\s*[,!.]*$/i.test(lower)
  ) || (
    !hasFollowUpRequestVerb &&
    /^(?:(?:yes|yeah|yep|ok|okay)[,.\s]+)?i\s+(?:understand|get\s+it|see\s+now|follow)(?:\s+(?:now|that|this|it|the\s+identit(?:y|ies)))?[,!.]*$/i.test(clean)
  );

  if (isEurekaOrGratitude && !containsMathSymbols(clean)) {
    signals.push('eureka_or_gratitude_marker');
    return {
      intent: INTENTS.EUREKA_OR_GRATITUDE,
      confidence: 'high',
      signals
    };
  }

  // 6. NEW_PROBLEM Intent
  // -------------------------------------------------------------
  const isWordProblem = /\b(?:how\s+(?:many|much|far|fast|long)|what\s+is\s+(?:the|its|her|his))\b/i.test(clean) &&
                        /\d+/.test(clean);
  const isImperativeMathCommand = /^(?:(?:now|can\s+you|please|let's)\s+)?(?:solve|evaluate|simplify|differentiate|integrate|factor|expand|calculate|compute|find|work\s+out|do|try)\s*:?\s+.+/i.test(clean) &&
                                  !/^(?:so|then|next)\b/i.test(lower) &&
                                  !/\b(?:that|this|it|above|previous|earlier|my\s+(?:work|step|answer))\b/i.test(lower) &&
                                  (containsMathSymbols(clean) || /[√∛π°|\\{}[\]]/.test(clean));
  const isNewProblem = isImperativeMathCommand ||
                       (/^(?:(?:now|can\s+you|please|let's)\s+)?(?:solve|do|try|calculate|work\s+out)\s+([a-zA-Z0-9+\-*/^()=.\s]+)$/i.test(clean) &&
                        containsMathSymbols(clean) && !/^(?:so|then|next)\b/i.test(lower));
  const isExplicitNewTopic = /^(?:new\s+problem|next\s+problem|different\s+problem|let's\s+switch\s+to)\b/i.test(lower);
  if (isExplicitNewTopic || isNewProblem || isWordProblem) {
    signals.push('new_problem_directive');
    return { intent: INTENTS.NEW_PROBLEM, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 7. VALIDATION_REQUEST
  // -------------------------------------------------------------
  const isMistakeCheck = /\b(?:did\s+i\s+make\s+a\s+mistake|is\s+there\s+a\s+mistake|where\s+did\s+i\s+go\s+wrong|did\s+i\s+mess\s+up|what\s+did\s+i\s+do\s+wrong|am\s+i\s+wrong)\b/i.test(lower);
  if (isMistakeCheck) {
    signals.push('mistake_verification_query');
    return { intent: INTENTS.VALIDATION_REQUEST, confidence: 'high', signals };
  }

  const valQuestionMatch = clean.match(/^is\s+(?:that|this|the)?\s*(.+?)\s*(?:step\s*)?(?:definitely|actually)?\s*(?:right|correct)\??(?:\s+(?:can\s+you\s+)?(?:visualize|draw|show|plot)\s+(?:this|it|that)[.?!]*)?$/i);
  if (valQuestionMatch) {
    const inner = valQuestionMatch[1].trim();
    if (inner === '' || /^(?:this|that|it|my\s+answer|my\s+work)$/i.test(inner)) {
      signals.push('pure_validation_query');
      return { intent: INTENTS.VALIDATION_REQUEST, confidence: 'high', signals };
    } else {
      signals.push('validation_query_with_expression');
      return {
        intent: INTENTS.VALIDATION_REQUEST,
        confidence: 'high',
        signals,
        extractedExpression: inner
      };
    }
  }

  const isPureValidation = /^(?:is\s+(?:this|that|it|my\s+answer|my\s+work)\s+(?:right|correct)\??|did\s+i\s+(?:do\s+this|get\s+this|get\s+it)\s+(?:right|correct|correctly)\??|am\s+i\s+(?:right|correct)\??|does\s+(?:this|that)\s+look\s+(?:right|correct)\??|check\s+(?:my\s+work|this)\??|what\s+about\s+this\??|how\s+about\s+this\??|how'?s\s+this\??)$/i.test(lower);
  if (isPureValidation) {
    signals.push('validation_query');
    return { intent: INTENTS.VALIDATION_REQUEST, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 7a. STEP_BACKPOINTER Intent (v1.9.16)
  // Explicit reference back to a numbered step, line, or specific term cancellation/origin
  // -------------------------------------------------------------
  const isStepBackpointer =
    /\b(?:go\s+back\s+to\s+(?:step|line|part)\s*#?\d+|(?:on|in|about|explain|re-?explain|clarify)\s+(?:step|line|part)\s*#?\d+|(?:step|line)\s*#?\d+\s+(?:didn'?t|doesn'?t|makes?\s+no\s+sense|confused\s+me)|(?:first|second|third|fourth|fifth)\s+(?:step|line)\b.*\b(?:why|how|explain|wait|confused|cancel|disappear|mean))\b/i.test(lower) ||
    /\b(?:why\s+did\s+(?:the\s+)?[-+]?\d+[^\n?]{0,28}\s+(?:cancel|disappear|vanish|drop|become|change|turn\s+into)|where\s+did\s+(?:the\s+)?(?:[-+]?\d+|\\?(?:sin|cos|tan|sec|csc|cot|ln|log|sqrt)|[a-zA-Z]\^\d+|\d+[a-zA-Z])[^\n?]{0,28}\s+come\s+from)\b/i.test(lower);
  if (isStepBackpointer) {
    signals.push('step_backpointer_marker');
    return { intent: INTENTS.STEP_BACKPOINTER, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 7b. EXPLANATION_REQUEST / CONCEPTUAL PIVOT (Must preempt step/answer when student pivots topic)
  // -------------------------------------------------------------
  const isIdentityOrConceptEnumeration =
    /\b(?:show|list|give|tell|see|display)\s+(?:me\s+)?(?:all\s+(?:of\s+)?(?:the\s+|them\b)|(?:all\s+)?(?:the\s+)?(?:other\s+)?(?:pythagorean\s+)?(?:trigonometric\s+|trig\s+)?(?:identit(?:y|ies)|theorems?|formulas?|rules?|others\b|other\s+ones\b|rest\b))/i.test(lower) ||
    /\b(?:wanted\s+you\s+to\s+show|just\s+wanted\s+(?:you\s+)?to\s+(?:show|see)|show\s+(?:them\s+all|me\s+all\s+of\s+them|me\s+the\s+others|the\s+others|the\s+other\s+ones)|show\s+all\s+of\s+them)\b/i.test(lower);
  const isConceptualSubtopicPivot =
    /^(?:and\s+)?what\s+about\s+(?:for\s+)?(?:the\s+)?(?:tangent|cotangent|secant|cosecant|sine|cosine|tan|cot|sec|csc|sin|cos|other\s+identit(?:y|ies)|other\s+ones\b|pythagorean(?:\s+identit(?:y|ies)|\s+theorem)?)\b[?!.]*$/i.test(lower);
  const isReferentialExplanationFollowUp =
    isIdentityOrConceptEnumeration ||
    isConceptualSubtopicPivot ||
    /\b(?:all\s+of\s+them|them\s+all|the\s+others|the\s+other\s+ones|the\s+identities)\b/i.test(lower);

  const isExplanation = isIdentityOrConceptEnumeration ||
                        isConceptualSubtopicPivot ||
                        /^(?:why(?:\s+is\s+that)?\??|why\s+did\s+you\s+do\s+that\??|how\s+did\s+you\s+get\s+that\??|can\s+you\s+explain(?:\s+that|\s+why|\s+how)?(?:\s+again)?\??|what\s+does\s+that\s+mean\??|where\s+did\s+(?:that|\d+|the)\s+come\s+from\??)$/i.test(lower) ||
                        /^(?:(?:actually|wait)[,\s]+)?(?:can\s+you\s+|could\s+you\s+|please\s+)?explain(?:\s+step[-\s]by[-\s]step)?(?:\s+(?:how|why|what|the|this|that|to\s+me))?\b/i.test(lower) ||
                        /^(?:(?:actually|wait)[,\s]+)?(?:what\s+is\s+(?:a|an|the)\b|what'?s\s+(?:a|an|the)\b|how\s+does\s+(?:a|an|the)\b)/i.test(lower) ||
                        /^(?:why|how)\s+(?:is|did|does|can|would|are|was|were|come|so|to)\b/i.test(lower) ||
                        /^(?:what(?:'s|\s+is)\s+(?:the\s+)?(?:answer|solution|result)|can\s+you\s+(?:give|tell)\s+me\s+the\s+answer|show\s+me\s+the\s+(?:answer|solution))\b/i.test(lower);
  if (isExplanation) {
    signals.push('explanation_query');
    if (isReferentialExplanationFollowUp) signals.push('referential_concept_followup');
    return {
      intent: INTENTS.EXPLANATION_REQUEST,
      confidence: 'high',
      signals,
      isReferentialFollowUp: Boolean(isReferentialExplanationFollowUp)
    };
  }

  // -------------------------------------------------------------
  // 8. PROPOSED_STEP Intent
  // -------------------------------------------------------------
  if (interpreted.normalizedMath.ambiguities.length > 0) {
    signals.push('ambiguous_math_notation');
    return {
      intent: clean.includes('=') ? INTENTS.PROPOSED_STEP : (hasActiveProblem ? INTENTS.PROPOSED_STEP : INTENTS.PROPOSED_ANSWER),
      confidence: 'low',
      signals,
      extractedExpression: sanitizeInput(text)
    };
  }

  const stepPrefixMatch = clean.match(/^(?:so\s+then\s+(?:it\s+becomes|we\s+get|it's|it\s+is)?|then\s+(?:it\s+becomes|we\s+get|it's|it\s+is)?|so\s+(?:now\s+)?(?:we\s+get|it\s+becomes)?|next\s+step\s*(?:is|:)?|which\s+(?:gives|becomes|means))\s*(.+)$/i);
  if (stepPrefixMatch && (containsMathSymbols(stepPrefixMatch[1]) || /\d/.test(stepPrefixMatch[1])) &&
      !/^(?:the\s+)?(?:(?:only|sole|unique|single|exact|final|correct|real)\s+)?(?:solution|root|answer|value)\b/i.test(stepPrefixMatch[1].trim()) &&
      !/^(?:(?:[a-zA-Z]|theta)\s*=\s*(?:±|\\pm|\+-)?\s*(?:[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|[-+]?(?:\\?sqrt|√))|only\s+(?:[a-zA-Z]|theta)\s*=)/i.test(stepPrefixMatch[1].trim())) {
    signals.push('step_transition_prefix', 'contains_math');
    return {
      intent: INTENTS.PROPOSED_STEP,
      confidence: 'high',
      signals,
      extractedExpression: transpileSpokenMath(stepPrefixMatch[1].trim())
    };
  }

  // 8b. Conversational Pragmatics: Elliptical Step RHS or Verbal Operation Reply
  if (interpreted.pragmatics && !interpreted.pragmatics.isStaleContext && !interpreted.pragmatics.contextConflict) {
    if (interpreted.pragmatics.isEllipticalStepRhs && interpreted.pragmatics.inferredFullStep) {
      signals.push('elliptical_step_rhs');
      return {
        intent: INTENTS.PROPOSED_STEP,
        confidence: 'high',
        signals,
        extractedExpression: interpreted.pragmatics.inferredFullStep,
        rawEllipticalInput: clean,
        pragmatics: interpreted.pragmatics
      };
    }
    if (interpreted.pragmatics.isOperationProposal) {
      signals.push('verbal_operation_step');
      return {
        intent: INTENTS.PROPOSED_STEP,
        confidence: 'high',
        signals,
        extractedExpression: interpreted.pragmatics.inferredFullStep || clean,
        isVerbalOperation: true,
        pragmatics: interpreted.pragmatics
      };
    }
  }

  // -------------------------------------------------------------
  // 9. PROPOSED_ANSWER Intent
  // -------------------------------------------------------------
  if (interpreted.multiRoot) {
    signals.push('multi_root_proposal');
    return {
      intent: INTENTS.PROPOSED_ANSWER,
      confidence: 'high',
      signals,
      extractedExpression: interpreted.multiRoot.canonicalExpression,
      multiRoot: interpreted.multiRoot
    };
  }

  const ansPrefixMatch = clean.match(/^(?:i\s+think\s+(?:the\s+answer\s+is|it\'s|it\s+is)?|the\s+answer\s+is|is\s+the\s+answer|is\s+it|it\'s|it\s+is|answer\s*[:=]|final\s+answer\s*[:=]|got|i\s+got|my\s+answer\s+is|(?:my\s+(?:teacher|calculator|friend|book|textbook)|someone)\s+(?:said|says|tells\s+me|told\s+me)\s+(?:that\s+)?(?:the\s+answer\s+is|it\'s|it\s+is)?)\s*(.+)$/i);
  if (ansPrefixMatch) {
    signals.push('answer_prefix_marker');
    const expr = transpileSpokenMath(ansPrefixMatch[1].replace(/[?.,!]$/, '').trim());
    return {
      intent: INTENTS.PROPOSED_ANSWER,
      confidence: 'high',
      signals,
      extractedExpression: expr
    };
  }

  const strippedFillerClean = transpiledClean
    .replace(/^(?:(?:actually|wait|sorry|no|well|ok|okay|um|uh|now|then|so|oh|ah|oops|my\s+mistake|my\s+bad|got\s+it|i\s+see)[,!:\s]+)+/i, '')
    .replace(/^(?:(?:it'?s|it\s+is|i\s+(?:still\s+)?(?:got|have|think\s+it'?s?|meant|mean))|(?:still\s+got))\s+/i, '')
    .trim();

  const claimsOnlySingleSolution = /\b(?:(?:the\s+)?(?:only|sole|unique|single)\s+(?:solution|root|answer|value)\b|only\s+(?:[a-zA-Z]|theta)\s*=)/i.test(strippedFillerClean);
  const strippedAnswerLead = strippedFillerClean
    .replace(/^(?:the\s+)?(?:(?:only|sole|unique|single|exact|final|correct|real)\s+)?(?:solution|root|answer|value)\s+(?:is|would\s+be|=)\s+/i, '')
    .replace(/^only\s+/i, '')
    .trim();

  const varAssignMatch = strippedAnswerLead.match(/^((?:[a-zA-Z]|theta)\s*=\s*(?:±|\\pm|\+-)?\s*(?:[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|[-+]?(?:\\?sqrt|√)\s*[\({]?\s*\d+(?:\.\d+)?\s*[\)}]?)(?:(?:\*?pi|\*?θ)?)?)(?:[.,;!\s]+.*)?$/i);
  if (varAssignMatch) {
    signals.push('variable_assignment');
    return {
      intent: INTENTS.PROPOSED_ANSWER,
      confidence: 'high',
      signals,
      extractedExpression: varAssignMatch[1].trim(),
      claimsOnlySingleSolution
    };
  }

  const stepEqMatch = strippedAnswerLead.match(/^(\d*[a-zA-Z](?:\^[0-9]+|[²³⁴])?(?:\s*[-+]\s*\d+(?:\.\d+)?)?\s*=\s*[-+]?\d+(?:\.\d+)?(?:(?:\s*\/\s*\d+)?(?:\*?pi|\*?θ)?)?)(?:[.,;!\s]+.*)?$/i);
  if (stepEqMatch) {
    signals.push('intermediate_equation_step');
    return {
      intent: INTENTS.PROPOSED_STEP,
      confidence: 'high',
      signals,
      extractedExpression: stepEqMatch[1].trim()
    };
  }

  if (hasActiveProblem && strippedFillerClean.includes('=') && strippedFillerClean.length <= 80) {
    const eqSides = strippedFillerClean.split('=');
    if (eqSides.length === 2 && isMathematicalExpression(eqSides[0].trim()) && isMathematicalExpression(eqSides[1].trim())) {
      const canonicalizeForEqCompare = (raw) => String(raw || '')
        .replace(/^(?:please\s+)?(?:solve|find|evaluate)\s*/i, '')
        .replace(/\\\(|\\\)|\\\[|\\\]|\$/g, '')
        .replace(/\\(ln|log|sin|cos|tan|sec|csc|cot)\s*(\d+(?:\.\d+)?)/g, '$1($2)')
        .replace(/\\(ln|log|sin|cos|tan|sec|csc|cot)\b/g, '$1')
        .replace(/[.,;?!]+$/g, '')
        .replace(/\s+/g, '')
        .toLowerCase();
      const candNorm = canonicalizeForEqCompare(strippedFillerClean);
      const activeExprNorm = canonicalizeForEqCompare(activeProblemState?.active?.activeExpression || '');
      const origPromptNorm = canonicalizeForEqCompare(activeProblemState?.active?.originalPrompt || '');
      const lastAssistantMsg = Array.isArray(conversationHistory)
        ? [...conversationHistory].reverse().find(m => m && m.role === 'assistant')?.content || ''
        : '';
      const lastTurnWasWithheld = /\b(?:couldn'?t\s+(?:independently\s+)?confirm\s+the\s+final\s+answer|caught\s+a\s+mathematical\s+snag|hit\s+a\s+snag|couldn'?t\s+(?:independently\s+)?verify|unable\s+to\s+verify|try\s+re-?entering|re-?enter(?:ing)?\s+the\s+equation|check\s+failed|withheld)\b/i.test(lastAssistantMsg);

      const isIdenticalResubmit =
        Boolean(candNorm) && (
          (activeExprNorm && candNorm === activeExprNorm) ||
          (origPromptNorm && (candNorm === origPromptNorm || origPromptNorm.includes(candNorm)))
        );

      // A standalone multi-function/new-problem equation (e.g. "sin(x)cos(x)=sqrt(2)/4", "x^2-5x+6=0")
      // that uses different trig/log/radical structure from the prior equation is a fresh problem, not a step.
      const extractFuncSig = (s) => (String(s || '').match(/\b(?:sin|cos|tan|csc|sec|cot|log|ln|sqrt)\b/gi) || []).map(x => x.toLowerCase()).sort().join(',');
      const isFreshUnrelatedEq =
        Boolean(candNorm) &&
        Boolean(activeExprNorm || origPromptNorm) &&
        candNorm !== activeExprNorm &&
        !/\^2.*\bcos\b|\bcos\b.*\^2/.test(candNorm) === false ? false : (
          (extractFuncSig(candNorm) && extractFuncSig(candNorm) !== extractFuncSig(activeExprNorm || origPromptNorm))
        );

      if (isIdenticalResubmit || lastTurnWasWithheld || isFreshUnrelatedEq) {
        signals.push(
          isIdenticalResubmit ? 'identical_active_equation_resubmit'
            : (lastTurnWasWithheld ? 'post_withheld_equation_resubmit' : 'distinct_new_equation')
        );
        return {
          intent: INTENTS.NEW_PROBLEM,
          confidence: 'high',
          signals,
          extractedExpression: strippedFillerClean
        };
      }

      signals.push('contextual_equation_step');
      return {
        intent: INTENTS.PROPOSED_STEP,
        confidence: 'high',
        signals,
        extractedExpression: strippedFillerClean
      };
    }
  }

  const isCandidateRootValue = /^(?:(?:±|\\pm|\+-)\s*)?(?:[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|[-+]?(?:\\?sqrt|√)\s*[\({]?\s*\d+(?:\.\d+)?\s*[\)}]?)$/i.test(transpiledClean);
  const isStandaloneNonFractionRoot = /^(?:(?:±|\\pm|\+-)\s*)?(?:[-+]?\d+(?:\.\d+)?|[-+]?(?:\\?sqrt|√)\s*[\({]?\s*\d+(?:\.\d+)?\s*[\)}]?)$/i.test(transpiledClean);

  if (hasActiveProblem) {
    const looksMath = isMathematicalExpression(transpiledClean) || isCandidateRootValue;
    if (looksMath && transpiledClean.length <= 40 && !transpiledClean.includes('=')) {
      const isSimpleNum = isCandidateRootValue;
      const isSingleVarEq = activeProblemState?.active?.activeExpression &&
        !activeProblemState.active.activeExpression.includes('pi') &&
        !activeProblemState.active.activeExpression.includes('θ');

      if (isSimpleNum && isSingleVarEq) {
        signals.push('candidate_root_answer');
        return {
          intent: INTENTS.PROPOSED_ANSWER,
          confidence: 'high',
          signals,
          extractedExpression: transpiledClean
        };
      }

      signals.push('contextual_active_problem_step');
      return {
        intent: INTENTS.PROPOSED_STEP,
        confidence: 'high',
        signals,
        extractedExpression: transpiledClean
      };
    }
  }

  if (isStandaloneNonFractionRoot) {
    signals.push('standalone_numeric_value');
    return {
      intent: INTENTS.PROPOSED_ANSWER,
      confidence: 'medium',
      signals,
      extractedExpression: transpiledClean
    };
  }

  // -------------------------------------------------------------
  // 11. REFERENTIAL Intent
  // -------------------------------------------------------------
  const isReferential = /^(?:what\s+about\s+(?:the\s+)?(?:other\s+(?:one|root|solution|answer)|first\s+one|second\s+one|last\s+one)|can\s+we\s+do\s+the\s+other\s+one|go\s+back\s+to\s+the\s+first\s+one|(?:no,?\s+)?(?:i\s+meant\s+)?the\s+other\s+(?:one|root|solution|answer))\b/i.test(lower);
  if (isReferential) {
    signals.push('referential_query');
    return { intent: INTENTS.REFERENTIAL, confidence: 'high', signals };
  }

  // -------------------------------------------------------------
  // 12. CASUAL_CHAT Intent (v1.9.16)
  // Warm greetings, check-ins, and lighthearted banter without math symbols
  // -------------------------------------------------------------
  const isCasualChat = !containsMathSymbols(clean) && (
    /^(?:hi|hello|hey|yo|sup|howdy|good\s+(?:morning|afternoon|evening|night)|greetings)(?:\s+(?:pythos|there|friend|tutor|bud|buddy))?[!.,?\s]*$/i.test(lower) ||
    /^(?:(?:hi|hello|hey|yo|sup|howdy|good\s+(?:morning|afternoon|evening))(?:\s+(?:pythos|there|friend|tutor|bud|buddy))?[,!\s]+)?(?:how\s+are\s+you(?:\s+doing)?|how'?s\s+it\s+going|what'?s\s+up|how\s+do\s+you\s+do|nice\s+to\s+meet\s+you|you'?re\s+(?:awesome|the\s+best|great|cool|so\s+helpful)|bye|goodbye|see\s+(?:ya|you(?:\s+later)?)|take\s+care)[!.,?\s]*$/i.test(lower) ||
    /\b(?:tell\s+me\s+a\s+(?:math|physics|science)?\s*joke|who\s+are\s+you|what\s+can\s+you\s+do)\b/i.test(lower)
  );
  if (isCasualChat) {
    signals.push('casual_chat_marker');
    return { intent: INTENTS.CASUAL_CHAT, confidence: 'high', signals };
  }

  // Default Fallback
  return {
    intent: INTENTS.UNKNOWN,
    confidence: 'low',
    signals: ['no_deterministic_intent_match']
  };
}

module.exports = {
  INTENTS,
  containsMathSymbols,
  sanitizeInput,
  isMathematicalExpression,
  classifyStudentIntent
};
