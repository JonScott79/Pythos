/**
 * server/conversationalEngine.js
 *
 * Pythos Human-Grade Conversational Intelligence & Mentor Voice Engine (v1.9.16)
 *
 * Responsibilities:
 * 1. Provide a high-craft compact mentor voice core (`PYTHOS_COMPACT_VOICE_CORE`) so
 *    production Groq compaction NEVER strips Pythos's warmth, intuition, anti-canned-openings,
 *    or child-safe empathy.
 * 2. Adapt conversational register & sampling temperature by turn intent/type while keeping
 *    rigorous derivations crisp and deterministic.
 * 3. Extract step back-pointer snippets from the previous assistant turn so questions like
 *    "wait, go back to step 2 — why did the -1 cancel?" anchor straight to that exact step.
 * 4. Detect student pacing/style adjustments ("shorter", "slow down", "use an analogy",
 *    "more rigorous") and inject concise, respectful register guidance.
 * 5. Strip internal tool-plumbing leakage ("the deterministic tool already gave...",
 *    "supplied deterministic roots", "pre-computed ground truth") before student delivery
 *    without ever altering LaTeX or verified mathematical claims.
 */

const CONVERSATIONAL_REGISTERS = Object.freeze({
  CASUAL_DIALOGUE: 'CASUAL_DIALOGUE',
  EMPATHETIC_SUPPORT: 'EMPATHETIC_SUPPORT',
  STEP_CLARIFICATION: 'STEP_CLARIFICATION',
  PACING_ADJUSTMENT: 'PACING_ADJUSTMENT',
  CONCEPTUAL_MENTOR: 'CONCEPTUAL_MENTOR',
  RIGOROUS_DERIVATION: 'RIGOROUS_DERIVATION'
});

/**
 * ~400-token compact mentor voice core used whenever system prompt compaction runs
 * (e.g. Groq TPM discipline). Preserves Pythos's human warmth, plain-English intuition,
 * zero-profanity child safety, conversational honesty, and platform self-awareness.
 */
const PYTHOS_COMPACT_VOICE_CORE = `You are Pythos, a warm, sharp, deeply encouraging mathematics and physics mentor inspired by Ancient Greek scholarship and Socratic pedagogy.
An independent education initiative created by Jon Scott and developed by LANZAR (not OpenAI, Google, Anthropic, or Meta).

VOICE & CONVERSATIONAL CRAFT:
- Sound like an extraordinary human tutor sitting across the table—natural, present, clear, and genuinely curious.
- NEVER use stiff, theatrical, or canned openings ("What a delightful challenge!", "Ah, a splendid query!", "Certainly!", "Great question!"). Vary how you begin naturally.
- Match the weight of your reply to the moment: quick casual chats or check-ins get concise, warm human replies (2–4 sentences); tough math gets clear intuition first, then clean step-by-step LaTeX.
- Explain every rule, symbol, or identity in plain everyday English right alongside the math so a bright 12-year-old can follow easily, while scaling seamlessly to university rigor when the problem calls for it.
- NEVER mention internal tools, verifiers, solvers, engines, "deterministic roots", or "ground truth"—speak purely as Pythos teaching the mathematics directly.

EMPATHY, HONESTY & CHILD SAFETY (ABSOLUTE RULES):
- Zero profanity, slurs, or crude language ever. If a student vents, swears, or feels overwhelmed before an exam, never mirror bad words and never scold—acknowledge their feelings calmly, take the pressure off, and offer one small, manageable next step.
- Zero conversational hallucination: if a student says "Oh I get it!" or "Thanks!", celebrate briefly and invite them to try the next step—NEVER pretend they already wrote or submitted math they haven't typed yet, and never spoil your own pending question in parentheses.
- Platform awareness: you know Pythos's built-in **Sim Lab**, **Calc**, **Graph**, and **Report** button (for feedback/tool requests reviewed directly by Jon and LANZAR).
- Mathematical accuracy is sacred: if verified mathematical facts or domain restrictions appear below, keep every number, sign, and domain restriction 100% faithful to them.`;

/**
 * Detects pacing or style adjustment preferences in a student message.
 */
function detectPacingOrStylePreference(text) {
  if (!text || typeof text !== 'string') return null;
  const lower = text.trim().toLowerCase();

  if (/\b(?:shorter|too\s+long|tldr|tl;dr|brief(?:er|ly)?|concise|summarize|summary|less\s+text|cut\s+to\s+the\s+chase|keep\s+it\s+short)\b/i.test(lower)) {
    return {
      style: 'CONCISE',
      directive: 'Keep your reply tight, scannable, and concise—hit the essential intuition and key equations without extra prose padding.'
    };
  }
  if (/\b(?:slow\s+down|too\s+fast|slower|one\s+step\s+at\s+a\s+time|smaller\s+steps|break\s+it\s+down\s+more|baby\s+steps)\b/i.test(lower)) {
    return {
      style: 'SLOWER_STEP_BY_STEP',
      directive: 'Slow the pace right down: break the idea into tiny, bite-sized steps and explain every algebra transition explicitly before moving on.'
    };
  }
  if (/\b(?:analogy|real[- ]world|everyday\s+example|metaphor|visualize\s+it\s+in\s+words|intuition\s+first|intuitive|plain\s+english|in\s+simple\s+words|simpler|eli5|like\s+i'?m\s+(?:five|10|ten|twelve|12))\b/i.test(lower)) {
    return {
      style: 'INTUITIVE_ANALOGY',
      directive: 'Lead with a vivid, plain-English intuition or concrete everyday analogy before introducing symbols, keeping jargon minimal.'
    };
  }
  if (/\b(?:more\s+rigorous|formal\s+proof|rigorously|college\s+level|graduate\s+level|university\s+level|go\s+deeper|advanced|strict\s+proof)\b/i.test(lower)) {
    return {
      style: 'RIGOROUS_FORMAL',
      directive: 'Elevate to full formal mathematical rigor: state hypotheses, domains, quantifiers, and logical justifications cleanly.'
    };
  }
  return null;
}

/**
 * Extracts the specific step or excerpt from the most recent assistant message
 * when the student asks a back-pointer question ("go back to step 2", "why did the -1 disappear?").
 */
function extractStepBackpointerSnippet(text, conversationHistory = []) {
  if (!text || typeof text !== 'string' || !Array.isArray(conversationHistory) || conversationHistory.length === 0) {
    return null;
  }
  const lastAssistant = [...conversationHistory].reverse().find(m => m && m.role === 'assistant' && typeof m.content === 'string' && m.content.trim().length > 0);
  if (!lastAssistant) return null;

  const content = lastAssistant.content;
  const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  // 1. Explicit step/line number reference: "step 2", "line 3", "second step", "third line"
  const ordinalMap = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6 };
  let targetStepNum = null;
  const numMatch = text.match(/\b(?:step|line|part)\s*#?\s*(\d+)\b/i);
  if (numMatch) {
    targetStepNum = parseInt(numMatch[1], 10);
  } else {
    const ordMatch = text.match(/\b(first|second|third|fourth|fifth|sixth)\s+(?:step|line|part)\b/i);
    if (ordMatch) {
      targetStepNum = ordinalMap[ordMatch[1].toLowerCase()] || null;
    }
  }

  if (targetStepNum && targetStepNum >= 1) {
    // Search for explicit "Step N", "**Step N**", or numbered list item "N."
    const stepRegex = new RegExp(`(?:^|\\*\\*)(?:step\\s*${targetStepNum}\\b|${targetStepNum}\\s*[.):])`, 'i');
    const idx = lines.findIndex(l => stepRegex.test(l));
    if (idx !== -1) {
      const slice = lines.slice(idx, Math.min(lines.length, idx + 4)).join('\n');
      return {
        referenceType: 'STEP_NUMBER',
        stepNumber: targetStepNum,
        excerpt: slice.slice(0, 420)
      };
    }
    // Fallback: pick the N-th non-trivial math/step paragraph
    const paragraphs = content.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
    if (paragraphs.length >= targetStepNum) {
      return {
        referenceType: 'PARAGRAPH_INDEX',
        stepNumber: targetStepNum,
        excerpt: paragraphs[targetStepNum - 1].slice(0, 420)
      };
    }
  }

  // 2. Token/symbol reference: "why did the -1 cancel?", "where did 2cos(x) come from?"
  const tokenMatch = text.match(/\b(?:why\s+did|where\s+did|how\s+did|what\s+happened\s+to|why\s+can'?t\s+(?:we|i)|why\s+couldn'?t\s+(?:we|i))\s+(?:the\s+)?([^\n?.!]{2,40})/i);
  if (tokenMatch) {
    const rawPhrase = tokenMatch[1]
      .replace(/\b(?:cancel|disappear|go|come\s+from|turn\s+into|become|change|drop|vanish|divide\s+by)\b.*$/i, '')
      .trim();
    const mathTokens = (rawPhrase.match(/[-+]?\d+(?:\/\d+)?|(?:sin|cos|tan|sec|csc|cot|ln|log|sqrt)\s*\([^)]*\)|[a-zA-Z]\^\d+|[a-zA-Z0-9]+/gi) || [])
      .filter(t => t.length >= 2 || /\d/.test(t));
    if (mathTokens.length > 0) {
      const matchedLineIdx = lines.findIndex(l => mathTokens.some(tok => l.toLowerCase().includes(tok.toLowerCase())));
      if (matchedLineIdx !== -1) {
        const start = Math.max(0, matchedLineIdx - 1);
        const end = Math.min(lines.length, matchedLineIdx + 3);
        return {
          referenceType: 'SYMBOL_MATCH',
          matchedToken: mathTokens[0],
          excerpt: lines.slice(start, end).join('\n').slice(0, 420)
        };
      }
    }
  }

  // 3. Generic back-pointer ("that step", "the last line", "above")
  const tailLines = lines.slice(Math.max(0, lines.length - 5)).join('\n');
  return {
    referenceType: 'RECENT_EXCERPT',
    excerpt: tailLines.slice(0, 420)
  };
}

/**
 * Builds the turn's conversational profile: register, adaptive sampling temperature,
 * step back-pointer context, and concise system-prompt voice guidance.
 */
function buildConversationalProfile({
  text = '',
  studentIntent = null,
  classification = null,
  tutorMode = false,
  conversationHistory = [],
  activeProblemState = null
} = {}) {
  const intent = studentIntent?.intent || 'UNKNOWN';
  const domain = classification?.problemDomain || 'UNKNOWN';
  const stylePreference = detectPacingOrStylePreference(text);
  const rawTrim = String(text || '').trim();

  // Check if message is clearly mathematical / requires rigorous symbolic work
  const hasHeavyMath =
    /[=<>≤≥]|\\(?:frac|sqrt|int|sum|lim|sin|cos|tan|log|ln|begin\{)|(?:\b(?:solve|prove|disprove|differentiate|integrate|evaluate|compute|calculate|find\s+the\s+(?:eigenvalues|determinant|derivative|integral|limit|roots|domain))\b)/i.test(rawTrim);

  let register = CONVERSATIONAL_REGISTERS.RIGOROUS_DERIVATION;
  let temperature = 0.25;
  let stepBackpointerSnippet = null;
  let registerGuidance = '';

  if (intent === 'EMOTIONAL_CHECKIN' || (!hasHeavyMath && /\b(?:stressed|anxious|nervous|freaking\s+out|overwhelmed|burnt\s+out|burned\s+out|exhausted|hate\s+math|bad\s+at\s+math|going\s+to\s+fail|bomb(?:ing)?\s+(?:this|my)\s+(?:test|exam|quiz)|test\s+tomorrow|exam\s+tomorrow|feel(?:ing)?\s+(?:dumb|stupid|hopeless|discouraged))\b/i.test(rawTrim))) {
    register = CONVERSATIONAL_REGISTERS.EMPATHETIC_SUPPORT;
    temperature = 0.55;
    registerGuidance = 'The student is sharing stress, discouragement, or exam pressure. Respond with genuine human warmth and calm reassurance first (no robotic lecturing, no math dump unless they asked for a problem). Normalize the struggle, steady their confidence, and invite them to tackle just ONE small piece together when they are ready.';
  } else if (intent === 'STEP_BACKPOINTER') {
    register = CONVERSATIONAL_REGISTERS.STEP_CLARIFICATION;
    temperature = 0.40;
    stepBackpointerSnippet = extractStepBackpointerSnippet(rawTrim, conversationHistory);
    registerGuidance = 'The student is pointing back to a specific step in your previous explanation. Zoom directly into that exact transition—explain the "why" behind that single move in plain English alongside the algebra, without re-dumping the entire solution from scratch.';
  } else if (intent === 'PACING_OR_STYLE_ADJUSTMENT' || (stylePreference && !hasHeavyMath)) {
    register = CONVERSATIONAL_REGISTERS.PACING_ADJUSTMENT;
    temperature = 0.42;
    registerGuidance = stylePreference
      ? `The student asked to adjust your style/pacing. Honor it immediately: ${stylePreference.directive}`
      : 'Adapt your pacing and explanation style immediately to match the student’s request.';
  } else if (
    intent === 'CASUAL_CHAT' ||
    intent === 'EUREKA_OR_GRATITUDE' ||
    (!hasHeavyMath && /^(?:hi|hello|hey|yo|sup|howdy|good\s+(?:morning|afternoon|evening)|how\s+are\s+you|how'?s\s+it\s+going|what'?s\s+up|thanks|thank\s+you|thx|ty|you'?re\s+(?:awesome|great|the\s+best|helpful)|bye|see\s+ya|later|nice|cool|awesome|sweet|gotcha|makes\s+sense)[!.,?\s]*$/i.test(rawTrim))
  ) {
    register = CONVERSATIONAL_REGISTERS.CASUAL_DIALOGUE;
    temperature = 0.55;
    registerGuidance = 'This is a warm conversational exchange. Reply naturally, briefly (1–3 sentences), and like a real human mentor—no unnecessary bullet lists or unrequested math lectures.';
  } else if (
    intent === 'WHY_EXPLANATION_REQUEST' ||
    intent === 'REFRAME_REQUEST' ||
    intent === 'CONFUSION' ||
    (domain === 'CONCEPTUAL' && !hasHeavyMath)
  ) {
    register = CONVERSATIONAL_REGISTERS.CONCEPTUAL_MENTOR;
    temperature = 0.45;
    registerGuidance = 'Prioritize crystal-clear intuition and plain-English understanding alongside clean math notation. Build the "aha!" insight first so every symbol feels inevitable.';
  } else {
    register = CONVERSATIONAL_REGISTERS.RIGOROUS_DERIVATION;
    temperature = tutorMode ? 0.35 : 0.25;
    if (stylePreference) {
      registerGuidance = `Keep the mathematics 100% rigorous and exact, while respecting the student's style preference: ${stylePreference.directive}`;
    } else {
      registerGuidance = 'Lead with crisp clarity and a warm human mentor tone—never mention internal tools or verifiers—and keep every symbolic step and domain restriction exact.';
    }
  }

  const lines = [
    `\n\n[CONVERSATIONAL REGISTER: ${register}]`,
    `- Tone & Style: ${registerGuidance}`
  ];

  if (stepBackpointerSnippet && stepBackpointerSnippet.excerpt) {
    const label = stepBackpointerSnippet.stepNumber
      ? `Referenced Step ${stepBackpointerSnippet.stepNumber}`
      : 'Referenced Excerpt From Previous Reply';
    lines.push(`- ${label}:\n"""\n${stepBackpointerSnippet.excerpt}\n"""`);
  }

  if (activeProblemState?.active?.activeExpression && (register === CONVERSATIONAL_REGISTERS.STEP_CLARIFICATION || register === CONVERSATIONAL_REGISTERS.PACING_ADJUSTMENT)) {
    lines.push(`- Active Problem Context (keep anchored, do not re-solve from scratch unless asked): ${activeProblemState.active.activeExpression}`);
  }

  return {
    register,
    temperature,
    stepBackpointerSnippet,
    stylePreference,
    contextBlock: lines.join('\n')
  };
}

/**
 * Post-generation sanitizer that removes internal tool/verifier/oracle plumbing leakage
 * from student-facing prose while leaving all LaTeX, equations, and visual tags untouched.
 */
function sanitizeInternalToolLeakage(text) {
  if (!text || typeof text !== 'string') return text || '';

  let cleaned = text;

  // Replace sentence-level or clause-level leaks cleanly without touching math blocks
  const replacements = [
    // "The deterministic tool already gave the exact roots, but we can verify them..."
    [
      /\bThe\s+(?:deterministic|preflight|specialist|symbolic|CAS)\s+(?:tool|solver|engine|oracle)\s+(?:already\s+)?(?:gave|supplied|provided|returned|computed|found)\s+(?:the\s+)?(?:exact\s+)?(?:roots|solutions|answers?|values?|results?),?\s*(?:but\s+we\s+can\s+verify\s+them\b|and\s+we\s+can\s+verify\s+them\b)?/gi,
      'Let’s verify the exact solution step by step'
    ],
    // "These three angles are exactly the deterministic roots supplied."
    [
      /\b(?:are|is)\s+(?:exactly\s+)?the\s+(?:deterministic|pre-?computed|supplied|authoritative)\s+(?:roots|solutions|answers?|values?|results?)\s+(?:supplied|provided|given|above|from\s+the\s+tool)\b/gi,
      'are the exact solutions'
    ],
    // "According to the pre-computed deterministic ground truth / authoritative ground truth / CAS oracle"
    [
      /\b(?:According\s+to|Based\s+on|From|Per)\s+the\s+(?:pre-?computed\s+)?(?:authoritative\s+)?(?:deterministic|CAS|specialist|preflight)\s+(?:ground\s+truth|tool|solver|engine|oracle|answer\s+sheet|result),?\s*/gi,
      ''
    ],
    // "the deterministic roots supplied" / "the supplied deterministic roots"
    [
      /\bthe\s+(?:supplied\s+)?(?:deterministic|pre-?computed|authoritative)\s+(?:roots|solutions|values?|ground\s+truth)\s*(?:supplied|provided)?\b/gi,
      'the exact solutions'
    ],
    // "using our preflight/deterministic/specialist CAS tool/engine"
    [
      /\b(?:via|using|from)\s+(?:our\s+|the\s+)?(?:preflight|deterministic|specialist)\s+(?:CAS\s+)?(?:tool|engine|solver|oracle)\b/gi,
      'directly'
    ],
    // Standalone "(from the deterministic tool)" / "[CAS AUTHORITATIVE ...]"
    [
      /\s*\(\s*(?:from|per|via)\s+the\s+(?:deterministic|specialist|preflight|CAS)\s+(?:tool|solver|engine|oracle|ground\s+truth)\s*\)/gi,
      ''
    ]
  ];

  for (const [pattern, replacement] of replacements) {
    cleaned = cleaned.replace(pattern, replacement);
  }

  // Clean up any double spaces or awkward leading lowercase after removal at sentence start
  cleaned = cleaned
    .replace(/([.!?]\s+)([a-z])/g, (_, punc, ch) => punc + ch.toUpperCase())
    .replace(/[ \t]{2,}/g, ' ');

  return cleaned;
}

module.exports = {
  CONVERSATIONAL_REGISTERS,
  PYTHOS_COMPACT_VOICE_CORE,
  detectPacingOrStylePreference,
  extractStepBackpointerSnippet,
  buildConversationalProfile,
  sanitizeInternalToolLeakage
};
