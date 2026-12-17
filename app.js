/*
    app.js

    Core frontend client application for Pythos AI STEM & Physics Tutor.

    Responsibilities

    - UI state orchestration and chat messaging lifecycle
    - Firebase authentication and anonymous/authenticated session management
    - LaTeX math formatting and zero-flash synchronous rendering
    - Audio speech synthesizer and speech recognition
    - Interactive visualization mounting and modal inspectors
    - Client error handling, telemetry, and recovery boundaries
*/

// =========================
// FIREBASE CONFIGURATION (Deferred Non-Blocking Initialization)
// (Shared with LANZAR Auth Hub & Threadline: lanzar-95ae3)
// =========================
const firebaseConfig = {
  apiKey: "AIzaSyCm11MJPwYKk2ckDIrTOGLNHdyFkdCOM2k",
  authDomain: "lanzar-95ae3.firebaseapp.com",
  projectId: "lanzar-95ae3",
  storageBucket: "lanzar-95ae3.firebasestorage.app",
  messagingSenderId: "61309916889",
  appId: "1:61309916889:web:a6bce4cb213af2a52250c8"
};

let app = null;
let auth = null;
let db = null;
let initializeApp = null;
let getAuth = null;
let signInWithPopup = null;
let googleAuthProvider = null; // reserved
let GoogleAuthProvider = null;
let signInWithCustomToken = null;
let onAuthStateChanged = null;
let signOut = null;
let sendPasswordResetEmail = null;
let getFirestore = null;
let collection = null;
let addDoc = null;
let updateDoc = null;
let deleteDoc = null;
let doc = null;
let getDocs = null;
let query = null;
let orderBy = null;
let serverTimestamp = null;
let getDoc = null;
let firebaseInitPromise = null;

async function ensureFirebaseInitialized() {
  if (auth && db) return { app, auth, db };
  if (firebaseInitPromise) return firebaseInitPromise;
  firebaseInitPromise = (async () => {
    const [appMod, authMod, firestoreMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js")
    ]);
    initializeApp = appMod.initializeApp;
    getAuth = authMod.getAuth;
    signInWithPopup = authMod.signInWithPopup;
    signInWithCustomToken = authMod.signInWithCustomToken;
    GoogleAuthProvider = authMod.GoogleAuthProvider;
    onAuthStateChanged = authMod.onAuthStateChanged;
    signOut = authMod.signOut;
    sendPasswordResetEmail = authMod.sendPasswordResetEmail;
    getFirestore = firestoreMod.getFirestore;
    collection = firestoreMod.collection;
    addDoc = firestoreMod.addDoc;
    updateDoc = firestoreMod.updateDoc;
    deleteDoc = firestoreMod.deleteDoc;
    doc = firestoreMod.doc;
    getDocs = firestoreMod.getDocs;
    query = firestoreMod.query;
    orderBy = firestoreMod.orderBy;
    serverTimestamp = firestoreMod.serverTimestamp;
    getDoc = firestoreMod.getDoc;

    app = initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    if (typeof window !== "undefined") {
      window.ensureFirebaseInitialized = ensureFirebaseInitialized;
      window.firebaseAuth = auth;
      window.firebaseAuthSignInWithCustomToken = signInWithCustomToken;
      window.firebaseAuthSignOut = signOut;
    }
    bindFirebaseAuthListener();
    return { app, auth, db };
  })();
  return firebaseInitPromise;
}

// =====================================
// // PYTHOS ENGINE STATE
//
// =====================================
const output = document.getElementById("output");
const input = document.getElementById("userInput");
const button = document.getElementById("submitBtn");

let messages = [];
let pendingImages = []; // Array of { base64: string, name: string }
let pendingSimulationAttachment = null; // { type: string, title: string, details: string, contextText: string, defaultPrompt: string }
let currentUser = null;
let currentChatId = null;
let reportingEnabled = false;

// =====================================
// // API URL RESOLUTION
//
// =====================================
function getPythosApiBase() {
  if (window.location.protocol === "file:") {
    return "http://localhost:3006";
  } else if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    if (window.location.port && window.location.port !== "3006") {
      return `http://${window.location.hostname}:3006`;
    }
    return "";
  } else if (window.location.hostname.includes("lanzar.me") || window.location.hostname.includes("netlify.app")) {
    return "https://pythos-api.lanzar.me";
  }
  return "";
}

// =====================================
// // KATEX RENDERING & MATHEMATICAL EXTRACTION
//
// =====================================

/**
 * Converts a LaTeX mathematical expression to a clean, readable text representation,
 * preserving correct mathematical ordering (numerator/denominator, exponents, symbols).
 */
function latexToMathText(latex) {
  if (!latex || typeof latex !== "string") return "";
  let str = latex.trim();

  // Strip wrapping commands: \boxed, \fbox, \mathbf, \mathrm, \boldsymbol, \text
  const unwrapCmds = ["boxed", "fbox", "mathbf", "mathrm", "mathnormal", "boldsymbol", "text"];
  let changed = true;
  while (changed) {
    changed = false;
    for (const cmd of unwrapCmds) {
      const prefix = `\\${cmd}{`;
      if (str.startsWith(prefix) && str.endsWith("}")) {
        str = str.slice(prefix.length, -1).trim();
        changed = true;
      }
    }
    if (str.startsWith("$") && str.endsWith("$")) {
      str = str.slice(1, -1).trim();
      changed = true;
    } else if (str.startsWith("\\(") && str.endsWith("\\)")) {
      str = str.slice(2, -2).trim();
      changed = true;
    }
  }

  // Recursive fraction converter: \frac{A}{B} -> A/B (or (A)/(B))
  function convertFractions(s) {
    const fracPattern = /\\frac\s*\{/g;
    let match;
    while ((match = fracPattern.exec(s)) !== null) {
      const startIndex = match.index;
      let depth = 1;
      let numEnd = -1;
      for (let i = startIndex + match[0].length; i < s.length; i++) {
        if (s[i] === "{") depth++;
        else if (s[i] === "}") {
          depth--;
          if (depth === 0) {
            numEnd = i;
            break;
          }
        }
      }
      if (numEnd === -1) break;
      const numRaw = s.slice(startIndex + match[0].length, numEnd);

      let denStart = -1;
      for (let i = numEnd + 1; i < s.length; i++) {
        if (s[i] === "{") {
          denStart = i;
          break;
        } else if (!/\s/.test(s[i])) {
          break;
        }
      }
      if (denStart === -1) break;

      depth = 1;
      let denEnd = -1;
      for (let i = denStart + 1; i < s.length; i++) {
        if (s[i] === "{") depth++;
        else if (s[i] === "}") {
          depth--;
          if (depth === 0) {
            denEnd = i;
            break;
          }
        }
      }
      if (denEnd === -1) break;
      const denRaw = s.slice(denStart + 1, denEnd);

      const numParsed = convertFractions(numRaw);
      const denParsed = convertFractions(denRaw);

      const numStr = numParsed.includes("/") ? `(${numParsed})` : numParsed;
      const denStr = denParsed.includes("/") ? `(${denParsed})` : denParsed;

      const replacement = `${numStr}/${denStr}`;
      s = s.slice(0, startIndex) + replacement + s.slice(denEnd + 1);
      fracPattern.lastIndex = startIndex + replacement.length;
    }
    return s;
  }

  str = convertFractions(str);

  // Clean common LaTeX symbols and formatting
  str = str
    .replace(/\\pi\b/g, "π")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\gamma\b/g, "γ")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\pm\b/g, "±")
    .replace(/\\le(q)?\b/g, "≤")
    .replace(/\\ge(q)?\b/g, "≥")
    .replace(/\\neq\b/g, "≠")
    .replace(/\\sqrt\{([^{}]+)\}/g, "√($1)")
    .replace(/\\([,;! ])/g, " ")
    .replace(/\\left([()[\]{}|])/g, "$1")
    .replace(/\\right([()[\]{}|])/g, "$1")
    .replace(/[{}]/g, "")
    .replace(/−/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  return str;
}

/**
 * Traverses a KaTeX-rendered DOM element to recover the mathematical order
 * of components (specifically ensuring fractions output numerator/denominator,
 * rather than KaTeX's internal DOM order of denominator before numerator).
 */
function extractKaTeXDomText(el) {
  if (!el) return "";
  if (el.nodeType === 3) return el.nodeValue || "";
  if (el.nodeType !== 1) return "";

  // Skip hidden MathML if we are traversing katex DOM to avoid duplicated text
  if (el.classList && el.classList.contains("katex-mathml")) return "";
  // Skip layout struts
  if (el.classList && (el.classList.contains("strut") || el.classList.contains("pstrut"))) return "";

  // Handle KaTeX fractions (.mfrac)
  if (el.classList && el.classList.contains("mfrac")) {
    const fracLine = el.querySelector ? el.querySelector(".frac-line") : null;
    if (fracLine) {
      let lineSpan = fracLine;
      while (lineSpan && lineSpan.parentElement && (!lineSpan.parentElement.classList || !lineSpan.parentElement.classList.contains("vlist"))) {
        lineSpan = lineSpan.parentElement;
      }
      if (lineSpan && lineSpan.parentElement) {
        const vlist = lineSpan.parentElement;
        const spans = Array.from(vlist.children).filter(c => c.nodeType === 1 && (!c.classList || !c.classList.contains("vlist-s")));
        const lineIdx = spans.indexOf(lineSpan);
        if (lineIdx > 0 && lineIdx < spans.length) {
          const denEl = spans[lineIdx - 1];
          const numEl = spans[lineIdx + 1] || spans[spans.length - 1];
          const numText = extractKaTeXDomText(numEl).trim();
          const denText = extractKaTeXDomText(denEl).trim();
          const formattedNum = numText.includes("/") ? `(${numText})` : numText;
          const formattedDen = denText.includes("/") ? `(${denText})` : denText;
          return `${formattedNum}/${formattedDen}`;
        }
      }
    }
  }

  let text = "";
  for (let i = 0; i < el.childNodes.length; i++) {
    text += extractKaTeXDomText(el.childNodes[i]);
  }
  return text.replace(/−/g, "-");
}

/**
 * Recovers the mathematical source text from a KaTeX element or container,
 * using the original source expression before KaTeX compilation when available,
 * or extracting from MathML / DOM with preserved fraction ordering.
 */
function getKaTeXMathText(node) {
  if (!node) return "";

  // 1. Check data-math-source attribute on node or closest container
  const mathSource = (node.getAttribute && node.getAttribute("data-math-source")) ||
                     (node.closest && node.closest("[data-math-source]")?.getAttribute("data-math-source"));
  if (mathSource) {
    return latexToMathText(mathSource);
  }

  // 2. Check MathML annotation for original TeX source
  const annot = (node.querySelector ? node.querySelector('annotation[encoding="application/x-tex"], annotation') : null) ||
                (node.closest ? node.closest(".katex")?.querySelector('annotation[encoding="application/x-tex"], annotation') : null) ||
                (node.parentElement ? node.parentElement.querySelector('annotation[encoding="application/x-tex"], annotation') : null);
  if (annot && annot.textContent) {
    return latexToMathText(annot.textContent);
  }

  // 3. Fallback: DOM traversal preserving mathematical ordering
  return extractKaTeXDomText(node).trim();
}

function renderMath(element) {
  if (!element) return;
  
  let attempts = 0;
  const maxAttempts = 60; // Retry for up to 6 seconds if CDN script is loading

  const doRender = () => {
    if (window.renderMathInElement) {
      window.renderMathInElement(element, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "\\[", right: "\\]", display: true },
          { left: "\\begin{equation}", right: "\\end{equation}", display: true },
          { left: "\\begin{align}", right: "\\end{align}", display: true },
          { left: "\\begin{aligned}", right: "\\end{aligned}", display: true },
          { left: "\\begin{gather}", right: "\\end{gather}", display: true },
          { left: "\\begin{pmatrix}", right: "\\end{pmatrix}", display: true },
          { left: "\\begin{bmatrix}", right: "\\end{bmatrix}", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false }
        ],
        ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code", "option"],
        ignoredClasses: ["katex", "katex-html", "katex-mathml", "katex-display"],
        throwOnError: false,
        errorColor: "#ef4444"
      });

      // Semantic accessibility annotation for emphasized / boxed final answers
      try {
        element.querySelectorAll(".katex .fbox, .katex .boxed").forEach(box => {
          if (!box.getAttribute("aria-label")) {
            const target = (box.children && box.children.length > 0) ? box : (box.closest(".katex") || box.parentElement || box);
            const txt = (getKaTeXMathText(target) || (box.textContent || "")).trim();
            if (txt) {
              box.setAttribute("role", "group");
              box.setAttribute("aria-label", `Final answer: ${txt}`);
            }
          }
        });
      } catch (e) {}
    } else if (attempts < maxAttempts) {
      attempts++;
      setTimeout(doRender, 100);
    }
  };

  doRender();
}

// Track current rendered preview LaTeX string for copy button & reversible formatting fix state
let currentPreviewLatex = "";
let formattingUndoSnapshot = null;
let acknowledgedFormattingWarnings = [];

function isFormattingWarningAcknowledged(issue) {
  if (!issue || !issue.hasIssue) return false;
  return acknowledgedFormattingWarnings.some(a =>
    a.kind === issue.kind && a.snippet === issue.snippet
  );
}

function updateMathPreviewGuard(engine, raw) {
  const guardEl = document.getElementById("mathPreviewGuard");
  const msgEl = document.getElementById("mathPreviewGuardMsg");
  const fixBtn = document.getElementById("mathPreviewFixBtn");
  const ignoreBtn = document.getElementById("mathPreviewIgnoreBtn");
  const undoBtn = document.getElementById("mathPreviewUndoBtn");
  if (!guardEl || !msgEl) return { hasIssue: false };

  if (formattingUndoSnapshot && raw !== formattingUndoSnapshot.fixed) {
    formattingUndoSnapshot = null;
  }

  const issue = (engine && typeof engine.detectInputFormattingIssue === "function")
    ? engine.detectInputFormattingIssue(raw, { suppressedIssues: acknowledgedFormattingWarnings })
    : { hasIssue: false };

  if (issue && issue.hasIssue && !isFormattingWarningAcknowledged(issue)) {
    guardEl.classList.remove("is-fixed");
    guardEl.style.display = "flex";
    msgEl.textContent = `⚠ Formatting check: ${issue.message}`;
    if (fixBtn) {
      if (issue.suggestedFix && issue.suggestedFix !== raw.trim()) {
        fixBtn.style.display = "inline-block";
        fixBtn.dataset.suggestedFix = issue.suggestedFix;
      } else {
        fixBtn.style.display = "none";
        delete fixBtn.dataset.suggestedFix;
      }
    }
    if (ignoreBtn) {
      if (issue.kind === "TRIG_POWER_ARG_MISMATCH") {
        ignoreBtn.style.display = "inline-block";
        ignoreBtn.dataset.issueKind = issue.kind || "";
        ignoreBtn.dataset.issueSnippet = issue.snippet || "";
      } else {
        ignoreBtn.style.display = "none";
        delete ignoreBtn.dataset.issueKind;
        delete ignoreBtn.dataset.issueSnippet;
      }
    }
    if (undoBtn) {
      undoBtn.style.display = formattingUndoSnapshot ? "inline-block" : "none";
    }
    return issue;
  }

  if (formattingUndoSnapshot && raw === formattingUndoSnapshot.fixed) {
    guardEl.classList.add("is-fixed");
    guardEl.style.display = "flex";
    msgEl.textContent = "✓ Applied formatting suggestion (original preserved).";
    if (fixBtn) fixBtn.style.display = "none";
    if (ignoreBtn) ignoreBtn.style.display = "none";
    if (undoBtn) undoBtn.style.display = "inline-block";
    return { hasIssue: false, fixedApplied: true };
  }

  guardEl.classList.remove("is-fixed");
  guardEl.style.display = "none";
  msgEl.textContent = "";
  if (fixBtn) {
    fixBtn.style.display = "none";
    delete fixBtn.dataset.suggestedFix;
  }
  if (ignoreBtn) {
    ignoreBtn.style.display = "none";
    delete ignoreBtn.dataset.issueKind;
    delete ignoreBtn.dataset.issueSnippet;
  }
  if (undoBtn) undoBtn.style.display = "none";
  return { hasIssue: false };
}

// Render a real-time KaTeX preview of the user's input above the input box
function renderInputPreview() {
  const preview = document.getElementById("mathPreview");
  const rendered = document.getElementById("mathPreviewRendered") || preview;
  if (!input) return;
  const raw = input.value;

  const engine = (typeof window !== "undefined" && window.PythosMathInputEngine) ? window.PythosMathInputEngine : ((typeof global !== "undefined" && global.window && global.window.PythosMathInputEngine) ? global.window.PythosMathInputEngine : null);
  if (!engine || !raw.trim()) {
    formattingUndoSnapshot = null;
    updateMathPreviewGuard(null, "");
    if (preview) preview.style.display = "none";
    currentPreviewLatex = "";
    return;
  }

  const guardState = updateMathPreviewGuard(engine, raw);
  const segments = engine.MathIntentEngine.segmentInput(raw);
  const mathSegments = segments.filter(s => s.type === "math");

  if (!mathSegments.length && !guardState.hasIssue && !guardState.fixedApplied) {
    if (preview) preview.style.display = "none";
    currentPreviewLatex = "";
    return;
  }

  if (preview) {
    preview.style.display = "block";
  }

  // Case 1: Pure mathematical expression or single equation
  if (segments.length === 1 && segments[0].type === "math") {
    currentPreviewLatex = segments[0].latex || segments[0].raw;
    if (rendered) {
      if (window.katex) {
        try {
          window.katex.render(currentPreviewLatex, rendered, {
            displayMode: true,
            throwOnError: false,
            errorColor: "#ef4444"
          });
          return;
        } catch (err) {}
      }
      rendered.textContent = currentPreviewLatex;
      renderMath(rendered);
    }
    return;
  }

  // Case 2: Conversational question with mathematical expressions (or structural warning without math score)
  // Render English prose in normal Inter font with preserved spaces, and ONLY render math segments in KaTeX!
  currentPreviewLatex = mathSegments.map(s => s.latex || s.raw).join(" \\quad ");

  let previewHtml = "";
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.type === "text") {
      previewHtml += `<span style="font-family:'Inter',sans-serif; font-size:0.95rem; font-style:normal; color:var(--text-main); white-space:pre-wrap;">${engine.MathIntentEngine.escapeHtml(seg.raw)}</span>`;
    } else if (seg.type === "math") {
      let mathHtml = "";
      if (window.katex) {
        try {
          mathHtml = window.katex.renderToString(seg.latex || seg.raw, {
            displayMode: false,
            throwOnError: false,
            errorColor: "#ef4444"
          });
        } catch (e) {
          mathHtml = engine.MathIntentEngine.escapeHtml(seg.raw);
        }
      } else {
        mathHtml = engine.MathIntentEngine.escapeHtml(seg.raw);
      }
      previewHtml += `<span style="display:inline-block; padding:1px 6px; margin:0 3px; border-radius:4px; background:rgba(56,189,248,0.12); border:1px solid rgba(56,189,248,0.3); vertical-align:baseline; color:var(--primary-color);">${mathHtml}</span>`;
    }
  }

  if (rendered) {
    rendered.innerHTML = previewHtml;
  }
}

// Wire real-time preview LaTeX copy button + pre-send formatting guard actions
setTimeout(() => {
  const mathPreviewCopyBtn = document.getElementById("mathPreviewCopyBtn");
  if (mathPreviewCopyBtn) {
    mathPreviewCopyBtn.addEventListener("click", () => {
      if (!currentPreviewLatex) return;
      navigator.clipboard.writeText(currentPreviewLatex).then(() => {
        const orig = mathPreviewCopyBtn.textContent;
        mathPreviewCopyBtn.textContent = "✓ Copied!";
        setTimeout(() => { mathPreviewCopyBtn.textContent = orig; }, 1500);
      }).catch(() => {});
    });
  }

  const fixBtn = document.getElementById("mathPreviewFixBtn");
  if (fixBtn) {
    fixBtn.addEventListener("click", () => {
      const suggested = fixBtn.dataset.suggestedFix;
      if (!input || !suggested) return;
      formattingUndoSnapshot = { original: input.value, fixed: suggested };
      input.value = suggested;
      if (typeof autoResizeInput === "function") autoResizeInput();
      if (typeof syncInputOverlay === "function") syncInputOverlay();
      renderInputPreview();
      input.focus();
    });
  }

  const ignoreBtn = document.getElementById("mathPreviewIgnoreBtn");
  if (ignoreBtn) {
    ignoreBtn.addEventListener("click", () => {
      const kind = ignoreBtn.dataset.issueKind || "";
      const snippet = ignoreBtn.dataset.issueSnippet || "";
      if (kind) {
        acknowledgedFormattingWarnings.push({ kind, snippet });
      }
      renderInputPreview();
      if (input) input.focus();
    });
  }

  const undoBtn = document.getElementById("mathPreviewUndoBtn");
  if (undoBtn) {
    undoBtn.addEventListener("click", () => {
      if (!input || !formattingUndoSnapshot) return;
      const original = formattingUndoSnapshot.original;
      formattingUndoSnapshot = null;
      input.value = original;
      if (typeof autoResizeInput === "function") autoResizeInput();
      if (typeof syncInputOverlay === "function") syncInputOverlay();
      renderInputPreview();
      input.focus();
    });
  }
}, 50);

// =====================================
// // CHAT VIEWPORT & SCROLL POLICY MANAGER
//
// =====================================
// Desired behavior:
// 1. When a new assistant response begins (stream draft or finalized message):
//    Position viewport at the TOP of that assistant response.
// 2. User is following the response:
//    Allow smooth automatic scrolling during streaming if user is near bottom.
// 3. User scrolls away from response (upward):
//    Immediately stop auto-scrolling and NEVER yank user back down.
// 4. Rendering changes the DOM (KaTeX, tables, visualizations):
//    Preserve the assistant message's top position or user's current reading position.
// 5. Response completes:
//    Do not jump to bottom. Keep viewport at top of assistant response or user's reading position.

let isUserScrolledUp = false;
let isProgrammaticScroll = false;
let scrollResetTimeout = null;

function isNearBottom(container, threshold = 60) {
  if (!container) return true;
  return (container.scrollHeight - container.clientHeight - container.scrollTop) <= threshold;
}

if (output) {
  output.addEventListener('scroll', () => {
    if (isProgrammaticScroll) return;
    // If user has scrolled upward away from bottom by more than 60px, consider them reading older content
    isUserScrolledUp = !isNearBottom(output, 60);
  }, { passive: true });
}

function scrollToMessageTop(element, smooth = true) {
  if (!output || !element) return;
  isProgrammaticScroll = true;
  clearTimeout(scrollResetTimeout);
  
  // Align to top with modest breathing room
  // Align to top with modest breathing room, robust against arbitrary parent positioning
  const outputRect = output.getBoundingClientRect();
  const elRect = element.getBoundingClientRect();
  const targetScrollTop = Math.max(0, output.scrollTop + (elRect.top - outputRect.top) - 12);
  if (smooth && typeof output.scrollTo === 'function') {
    output.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
  } else {
    output.scrollTop = targetScrollTop;
  }

  scrollResetTimeout = setTimeout(() => {
    isProgrammaticScroll = false;
  }, 400);
}

function scrollToChatBottom(smooth = false) {
  if (!output) return;
  isProgrammaticScroll = true;
  clearTimeout(scrollResetTimeout);

  if (smooth && typeof output.scrollTo === 'function') {
    output.scrollTo({ top: output.scrollHeight, behavior: 'smooth' });
  } else {
    output.scrollTop = output.scrollHeight;
  }

  scrollResetTimeout = setTimeout(() => {
    isProgrammaticScroll = false;
  }, 400);
}

function showThinking() {
  const div = document.createElement("div");
  div.className = "message thinking";
  div.setAttribute("data-clarity-mask", "true");
  div.setAttribute("role", "status");
  div.setAttribute("aria-live", "polite");

  const statusText = "Connecting to Pythos verification pipeline...";

  div.innerHTML = `
    <div class="thinking-status-wrap">
      <span class="thinking-spinner" aria-hidden="true"></span>
      <span class="sr-only">Pythos is working on your solution.</span>
      <span class="thinking-text" aria-hidden="true">${statusText}</span>
      <button type="button" class="thinking-stop-btn" aria-label="Stop active request">Stop</button>
    </div>
  `;

  const stopInlineBtn = div.querySelector(".thinking-stop-btn");
  if (stopInlineBtn) {
    stopInlineBtn.addEventListener("click", () => {
      if (typeof stopGeneration === "function") stopGeneration();
    });
  }

  output.appendChild(div);
  output.scrollTop = output.scrollHeight;
  return div;
}

function removeThinking(el) {
  if (el && el.parentNode) {
    el.parentNode.removeChild(el);
  }
}

// Helper: Extract complete JSON object from [VIZ: ...] token using a robust balanced-brace routine.
// Handles nested objects, braces inside JSON strings, escaped quotes, and multiple [VIZ:] blocks cleanly.
function extractBalancedVizBlocks(text) {
  if (typeof window !== 'undefined' && window.PythosVizExtractor && typeof window.PythosVizExtractor.extractBalancedVizBlocks === 'function') {
    return window.PythosVizExtractor.extractBalancedVizBlocks(text);
  }
  const marker = '[VIZ:';
  const blocks = [];
  let remainingText = '';
  let searchIdx = 0;

  while (searchIdx < text.length) {
    const vizStart = text.indexOf(marker, searchIdx);
    if (vizStart === -1) {
      remainingText += text.slice(searchIdx);
      break;
    }

    // Append preceding text
    remainingText += text.slice(searchIdx, vizStart);

    // Find the opening brace '{'
    const openBraceIdx = text.indexOf('{', vizStart + marker.length);
    if (openBraceIdx === -1) {
      // No opening brace found for this [VIZ: token, skip past marker
      remainingText += text.slice(vizStart, vizStart + marker.length);
      searchIdx = vizStart + marker.length;
      continue;
    }

    let depth = 0;
    let inString = false;
    let stringQuote = null;
    let isEscaped = false;
    let endBraceIdx = -1;

    for (let i = openBraceIdx; i < text.length; i++) {
      const char = text[i];

      if (inString) {
        if (isEscaped) {
          isEscaped = false;
        } else if (char === '\\') {
          isEscaped = true;
        } else if (char === stringQuote) {
          inString = false;
          stringQuote = null;
        }
      } else {
        if (char === '"' || char === "'") {
          inString = true;
          stringQuote = char;
        } else if (char === '{') {
          depth++;
        } else if (char === '}') {
          depth--;
          if (depth === 0) {
            endBraceIdx = i;
            break;
          }
        }
      }
    }

    if (endBraceIdx !== -1) {
      const rawJson = text.slice(openBraceIdx, endBraceIdx + 1);
      blocks.push(rawJson);
      remainingText += '%%%INLINE_VIZ_INSTRUMENT_PLACEHOLDER%%%';

      // Advance searchIdx past the closing ']' if present
      const closingBracket = text.indexOf(']', endBraceIdx + 1);
      if (closingBracket !== -1 && closingBracket - endBraceIdx <= 5) {
        searchIdx = closingBracket + 1;
      } else {
        searchIdx = endBraceIdx + 1;
      }
    } else {
      // Unbalanced braces; preserve text as-is and advance
      remainingText += text.slice(vizStart, openBraceIdx + 1);
      searchIdx = openBraceIdx + 1;
    }
  }

  return {
    sanitized: remainingText,
    vizBlocks: blocks
  };
}

// Export for testing in Node / CommonJS and Browser environments
// Unified graph viewport calculator to ensure identical math, bounds & viewports across all renderers
function computeGraphViewport(compiled, exprString) {
  const cleanExpr = sanitizeGraphExpr(exprString);
  let xMin = -10, xMax = 10;
  let yMin = -10, yMax = 10;

  // Adaptive x-axis scaling for trigonometric functions with stretched or compressed period:
  // e.g. sin(x/4) has B = 1/4 -> period = 8*pi ≈ 25.13 -> window [-35, 35]
  const flattenedTrig = cleanExpr.replace(/[()\s]/g, '');
  const trigPeriodMatch = flattenedTrig.match(/\b(?:sin|cos|tan|csc|sec|cot)\*?(?:([0-9.]+)\*?x|x\*?\/([0-9.]+)|x)/i);
  let bFactor = 1;
  if (trigPeriodMatch) {
    if (trigPeriodMatch[1]) {
      bFactor = parseFloat(trigPeriodMatch[1]);
    } else if (trigPeriodMatch[2]) {
      bFactor = 1 / parseFloat(trigPeriodMatch[2]);
    } else {
      bFactor = 1;
    }
    if (bFactor > 0) {
      const period = (2 * Math.PI) / bFactor;
      if (period > 16) {
        const span = Math.ceil((period * 1.25) / 5) * 5;
        xMin = -span;
        xMax = span;
      }
    }
  }

  // Sample function across x-range for adaptive vertical bounds
  const samples = [];
  const numSamples = 100;
  const stepSample = (xMax - xMin) / numSamples;
  for (let i = 0; i <= numSamples; i++) {
    const x = xMin + i * stepSample;
    try {
      const y = compiled.evaluate({ x });
      if (typeof y === 'number' && isFinite(y) && !isNaN(y) && Math.abs(y) < 1e5) {
        samples.push(y);
      }
    } catch (_) {}
  }

  if (samples.length > 0) {
    samples.sort((a, b) => a - b);
    const p5 = samples[Math.floor(samples.length * 0.05)] || samples[0];
    const p95 = samples[Math.floor(samples.length * 0.95)] || samples[samples.length - 1];

    // If the function lies ENTIRELY outside standard [-10, 10] bounds (e.g. x^2 + 50 or -x^2 - 50),
    // adapt the y-bounds with padding so the curve remains visible.
    // Standard cubic, polynomial, and wave functions that cross/oscillate around y in [-10, 10]
    // preserve the default [-10, 10] frame so critical local features (maxima, minima, inflections)
    // are not squashed by extreme cubic tails at x = ±10.
    if (p5 > 10 || p95 < -10) {
      const pad = Math.max((p95 - p5) * 0.15, 2);
      yMin = p5 - pad;
      yMax = p95 + pad;
    }
  }

  return { xMin, xMax, yMin, yMax, bFactor, trigPeriodMatch: Boolean(trigPeriodMatch) };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    extractBalancedVizBlocks,
    sanitizeGraphExpr,
    computeGraphViewport
  };
}
if (typeof window !== 'undefined') {
  window.extractBalancedVizBlocks = extractBalancedVizBlocks;
  window.computeGraphViewport = computeGraphViewport;
}

/**
 * Parses circle equations for the 2D Cartesian function grapher:
 * - x^2 + y^2 = r^2 or x^2 + y^2 = C
 * - (x - h)^2 + (y - k)^2 = r^2 or (x - h)^2 + (y - k)^2 = C
 */
function parseCircleExpr(raw) {
  if (!raw || typeof raw !== "string") return null;
  let s = raw.trim();
  s = s.replace(/^(?:the\s+circle\s+|circle\s+|a\s+circle\s+)/i, "").trim();
  s = s.replace(/\s+(?:please|kindly|for\s+me|on\s+a\s+graph|in\s+a\s+graph|on\s+the\s+graph)$/i, "");
  s = s.replace(/[?.!]+$/, "").trim();
  s = s.replace(/\s+/g, "");

  // Form 1: x^2 + y^2 = r^2 or x^2 + y^2 = C
  const m1 = s.match(/^(?:x\^2|\(x\)\^2)\+(?:y\^2|\(y\)\^2)=(\d+(?:\.\d+)?|\d+\^2)$/i);
  if (m1) {
    let r2 = m1[1].includes("^2") ? Math.pow(parseFloat(m1[1].replace("^2", "")), 2) : parseFloat(m1[1]);
    if (r2 <= 0) return null;
    const r = Math.round(Math.sqrt(r2) * 10000) / 10000;
    return { h: 0, k: 0, r, rSquared: r2, label: `x^2 + y^2 = ${m1[1]}` };
  }

  // Form 2: (x - h)^2 + (y - k)^2 = C
  const m2 = s.match(/^\(x([+-]\d+(?:\.\d+)?)\)\^2\+\(y([+-]\d+(?:\.\d+)?)\)\^2=(\d+(?:\.\d+)?|\d+\^2)$/i);
  if (m2) {
    const h = -parseFloat(m2[1]);
    const k = -parseFloat(m2[2]);
    let r2 = m2[3].includes("^2") ? Math.pow(parseFloat(m2[3].replace("^2", "")), 2) : parseFloat(m2[3]);
    if (r2 <= 0) return null;
    const r = Math.round(Math.sqrt(r2) * 10000) / 10000;
    const hStr = h >= 0 ? `(x - ${h})` : `(x + ${Math.abs(h)})`;
    const kStr = k >= 0 ? `(y - ${k})` : `(y + ${Math.abs(k)})`;
    return { h, k, r, rSquared: r2, label: `${hStr}^2 + ${kStr}^2 = ${m2[3]}` };
  }

  return null;
}

if (typeof window !== "undefined") {
  window.parseCircleExpr = parseCircleExpr;
}

// Helper: robust expression compiler supporting LaTeX and implicit multiplication
function sanitizeGraphExpr(raw) {
  if (!raw || typeof raw !== "string") return "";
  const engine = (typeof window !== "undefined" && window.PythosMathInputEngine) ? window.PythosMathInputEngine : ((typeof global !== "undefined" && global.window && global.window.PythosMathInputEngine) ? global.window.PythosMathInputEngine : null);
  let expr = engine ? engine.normalizeMathInputForParser(raw.trim()) : raw.trim();

  // Strip conversational wrappers & referential prefixes:
  // e.g. "this please: y=7*sin(x/4)", "this: y = 3*cos(2*x)", "it please: y=2x+1", "for me: y=..."
  expr = expr
    .replace(/^(?:(?:for\s+me|this|it|that|these|those)\s*)+(?:please|kindly)?[:\s]*/i, "")
    .replace(/^(?:(?:the\s+)?(?:function|curve|equation|formula))\s*(?:for\s+me)?[:\s]*/i, "")
    .replace(/^(?:the\s+function\s+|the\s+curve\s+|the\s+graph\s+|equation\s+|plot\s+|graph\s+)+/i, "")
    .trim();

  // Convert Unicode superscripts: e.g. (x + 3)² -> (x + 3)^2
  const SUPERSCRIPT_MAP = {
    '⁰': '^0', '¹': '^1', '²': '^2', '³': '^3', '⁴': '^4',
    '⁵': '^5', '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9',
    '⁺': '+', '⁻': '-'
  };
  expr = expr.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, ch => SUPERSCRIPT_MAP[ch] || ch);

  // Strip prefixes & LaTeX delimiters
  expr = expr
    .replace(/^f\(x\)\s*=\s*/i, "")
    .replace(/^y\s*=\s*/i, "")
    .replace(/=\s*0$/i, "");

  // Support plotting general equations lhs = rhs as zero-finding curve (lhs) - (rhs)
  if (expr.includes("=")) {
    const eqParts = expr.split("=");
    if (eqParts.length === 2 && eqParts[0].trim() && eqParts[1].trim()) {
      expr = `(${eqParts[0].trim()}) - (${eqParts[1].trim()})`;
    }
  }

  expr = expr
    .replace(/\\left\s*\(/g, "(")
    .replace(/\\right\s*\)/g, ")")
    .replace(/\\left\b/g, "")
    .replace(/\\right\b/g, "")
    .replace(/\\\)/g, ")")
    .replace(/\\\(/g, "(")
    .replace(/\\cdot/g, "*")
    .replace(/\\times/g, "*");

  // Fractions: \frac{a}{b} -> ((a)/(b))
  while (/\\frac\{([^}]+)\}\{([^}]+)\}/.test(expr)) {
    expr = expr.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "(($1)/($2))");
  }

  // Roots & Trig
  expr = expr
    .replace(/\\sqrt\{([^}]+)\}/g, "sqrt($1)")
    .replace(/\\(sin|cos|tan|csc|sec|cot|sinh|cosh|tanh)\b/g, "$1")
    .replace(/\\ln/g, "log")
    .replace(/\\log/g, "log10")
    .replace(/\\exp/g, "exp")
    .replace(/\\pi/g, "pi");

  // Clean any remaining stray LaTeX backslashes before mathjs parse
  expr = expr.replace(/\\/g, "");

  // Convert trig power notation (sin^2(x), cos^{2}(x), csc^2 x) -> (sin(x))^(2)
  expr = expr
    .replace(/(?<![a-zA-Z])(sin|cos|tan|csc|sec|cot|sinh|cosh|tanh)\s*\^\s*(?:\{([^{}]+)\}|\(([^()]+)\)|(-?\d+(?:\.\d+)?))\s*\(([^()]+)\)/g, "($1($5))^($2$3$4)")
    .replace(/(?<![a-zA-Z])(sin|cos|tan|csc|sec|cot|sinh|cosh|tanh)\s*\^\s*(?:\{([^{}]+)\}|\(([^()]+)\)|(-?\d+(?:\.\d+)?))\s+([a-zA-Z])\b/g, "($1($5))^($2$3$4)")
    .replace(/(?<![a-zA-Z])(sin|cos|tan|csc|sec|cot|ln|log|exp|sqrt|abs)\s+([a-zA-Z])\b/g, "$1($2)");

  // Implicit multiplication
  expr = expr
    .replace(/(\d+)\s*([a-zA-Z(])/g, "$1*$2")
    .replace(/(\))\s*([a-zA-Z0-9(])/g, "$1*$2")
    .replace(/([x])\s*([a-zA-Z(])/g, "$1*$2");

  return expr;
}

function getCompiledGraphExpr(exprString) {
  if (!exprString || typeof exprString !== "string") return null;
  const cleanExpr = sanitizeGraphExpr(exprString);
  if (!cleanExpr) return null;

  if (window.math && typeof window.math.compile === "function") {
    try {
      const compiled = window.math.compile(cleanExpr);
      return { compiled, cleanExpr };
    } catch (err) {
      console.warn("[GRAPH] Math.js compile error, falling back:", err.message);
    }
  }

  // Safe fallback evaluator for single-variable Cartesian functions in x
  try {
    const csc = (v) => 1 / Math.sin(v);
    const sec = (v) => 1 / Math.cos(v);
    const cot = (v) => 1 / Math.tan(v);
    let s = cleanExpr
      .replace(/\bpi\b/gi, "Math.PI")
      .replace(/\be\b/gi, "Math.E")
      .replace(/\bsin\b/gi, "Math.sin")
      .replace(/\bcos\b/gi, "Math.cos")
      .replace(/\btan\b/gi, "Math.tan")
      .replace(/\bsqrt\b/gi, "Math.sqrt")
      .replace(/\bcbrt\b/gi, "Math.cbrt")
      .replace(/\babs\b/gi, "Math.abs")
      .replace(/\bln\b/gi, "Math.log")
      .replace(/\blog10\b/gi, "Math.log10")
      .replace(/\blog\b/gi, "Math.log10")
      .replace(/\bexp\b/gi, "Math.exp");

    for (let i = 0; i < 5; i++) {
      s = s.replace(/([a-zA-Z0-9.]+|\([^()]+\))\s*\^\s*([-+]?[a-zA-Z0-9.]+|\([^()]+\))/g, "Math.pow($1, $2)");
    }
    s = s.replace(/\^/g, "**");

    const checkIdent = s
      .replace(/Math\.(?:PI|E|sin|cos|tan|sqrt|cbrt|abs|log|log10|exp|pow)/g, "")
      .replace(/\b(?:csc|sec|cot)\b/g, "")
      .replace(/\bx\b/g, "");
    if (/[a-zA-Z_$]/.test(checkIdent)) {
      return null;
    }

    const fn = new Function("x", "csc", "sec", "cot", '"use strict"; return (' + s + ');');
    const testVal = fn(1, csc, sec, cot);
    if (typeof testVal !== "number") return null;

    return {
      compiled: {
        evaluate: (scope) => fn(scope && typeof scope.x === "number" ? scope.x : 0, csc, sec, cot)
      },
      cleanExpr
    };
  } catch (err) {
    console.warn("[GRAPH] Fallback compile error:", err.message);
    return null;
  }
}

function extractGraphFreeParams(exprString) {
  if (!exprString || typeof exprString !== "string") return [];
  const cleaned = exprString
    .replace(/^[a-zA-Z]\s*\(\s*x\s*\)\s*=\s*/i, "")
    .replace(/^y\s*=\s*/i, "")
    .replace(/\\(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|sqrt|cbrt|abs|pi|frac|dfrac|tfrac|cdot|times|left|right)\b/gi, " ")
    .replace(/\b(?:sin|cos|tan|sec|csc|cot|asin|acos|atan|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|log10|log2|exp|sqrt|cbrt|abs|pi|mod|floor|ceil|round|sign|max|min)\b/gi, " ");
  const found = [];
  for (const m of cleaned.matchAll(/\b([a-zA-Z])\b/g)) {
    const ch = m[1];
    if (ch === "x" || ch === "X" || ch === "y" || ch === "Y" || ch === "e" || ch === "E" || ch === "i") continue;
    if (!found.includes(ch)) found.push(ch);
  }
  return found.slice(0, 4);
}

function renderSynchronizedUnitCircle(ucCanvas, thetaRad, exprString, paramScope = {}) {
  if (!ucCanvas) return;
  const ctx = ucCanvas.getContext("2d");
  const w = ucCanvas.width;
  const h = ucCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const bgCol = isDark ? "#0b1120" : "#ffffff";
  const axisCol = isDark ? "#475569" : "#cbd5e1";
  const circleCol = isDark ? "#38bdf8" : "#2a728f";
  const labelCol = isDark ? "#cbd5e1" : "#334155";

  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.36;

  // Axes
  ctx.strokeStyle = axisCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(8, cy);
  ctx.lineTo(w - 8, cy);
  ctx.moveTo(cx, 8);
  ctx.lineTo(cx, h - 8);
  ctx.stroke();

  // Unit circle
  ctx.strokeStyle = circleCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.stroke();

  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);
  const px = cx + r * cosT;
  const py = cy - r * sinT;

  // Angle arc
  ctx.strokeStyle = isDark ? "#a78bfa" : "#7c3aed";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.28, 0, -thetaRad, true);
  ctx.stroke();

  // Cosine projection (horizontal) & Sine projection (vertical)
  ctx.strokeStyle = isDark ? "#22c55e" : "#16a34a";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(px, cy);
  ctx.stroke();

  ctx.strokeStyle = isDark ? "#f59e0b" : "#d97706";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px, cy);
  ctx.lineTo(px, py);
  ctx.stroke();

  // Radius vector
  ctx.strokeStyle = isDark ? "#e2e8f0" : "#0f172a";
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(px, py);
  ctx.stroke();

  // Point on unit circle
  ctx.beginPath();
  ctx.arc(px, py, 4.5, 0, 2 * Math.PI);
  ctx.fillStyle = isDark ? "#f59e0b" : "#d97706";
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = isDark ? "#ffffff" : "#0f172a";
  ctx.stroke();

  ctx.fillStyle = labelCol;
  ctx.font = "bold 9px Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(`(${cosT.toFixed(2)}, ${sinT.toFixed(2)})`, 6, 13);
}

function renderInlineGraph(canvas, exprString, options = {}) {
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  if (!exprString || !exprString.trim()) return false;
  const paramScope = (options && options.paramScope && typeof options.paramScope === "object") ? options.paramScope : {};
  const highlightTheta = (options && typeof options.highlightTheta === "number" && isFinite(options.highlightTheta)) ? options.highlightTheta : null;

  const circle = parseCircleExpr(exprString);
  if (circle) {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const gridCol = isDark ? "#1e293b" : "#f1f5f9";
    const axisCol = isDark ? "#475569" : "#cbd5e1";
    const labelCol = isDark ? "#94a3b8" : "#64748b";
    const curveCol = isDark ? "#38bdf8" : "#2a728f";

    // Maintain 1:1 Euclidean aspect ratio across canvas dimensions
    const rSpan = circle.r * 2.8;
    const yMin = circle.k - rSpan / 2;
    const yMax = circle.k + rSpan / 2;
    const scale = height / (yMax - yMin);
    const xSpan = width / scale;
    const xMin = circle.h - xSpan / 2;
    const xMax = circle.h + xSpan / 2;

    const toCanvasX = x => ((x - xMin) / (xMax - xMin)) * width;
    const toCanvasY = y => height - ((y - yMin) / (yMax - yMin)) * height;

    // Background
    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    const gridStep = Math.max(1, Math.round(circle.r / 3));
    for (let x = Math.floor(xMin); x <= Math.ceil(xMax); x += gridStep) {
      ctx.beginPath();
      ctx.moveTo(toCanvasX(x), 0);
      ctx.lineTo(toCanvasX(x), height);
      ctx.stroke();
    }
    for (let y = Math.floor(yMin); y <= Math.ceil(yMax); y += gridStep) {
      ctx.beginPath();
      ctx.moveTo(0, toCanvasY(y));
      ctx.lineTo(width, toCanvasY(y));
      ctx.stroke();
    }

    // Axes
    ctx.strokeStyle = axisCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const clampedY0 = Math.max(0, Math.min(height, toCanvasY(0)));
    const clampedX0 = Math.max(0, Math.min(width, toCanvasX(0)));
    ctx.moveTo(0, clampedY0);
    ctx.lineTo(width, clampedY0);
    ctx.moveTo(clampedX0, 0);
    ctx.lineTo(clampedX0, height);
    ctx.stroke();

    // Axis Labels
    ctx.fillStyle = labelCol;
    ctx.font = "10px Inter, sans-serif";
    ctx.fillText("x", width - 12, clampedY0 > height - 15 ? clampedY0 - 15 : clampedY0 - 4);
    ctx.fillText("y", clampedX0 < 15 ? clampedX0 + 15 : clampedX0 + 4, 12);

    // Draw Circle Curve
    ctx.strokeStyle = curveCol;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    const steps = 180;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * 2 * Math.PI;
      const px = circle.h + circle.r * Math.cos(theta);
      const py = circle.k + circle.r * Math.sin(theta);
      const cx = toCanvasX(px);
      const cy = toCanvasY(py);
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.closePath();
    ctx.stroke();

    // Key Reference Points: Center + 4 Cardinal Points
    const keyPoints = [
      { x: circle.h, y: circle.k, label: `(${circle.h}, ${circle.k})` },
      { x: circle.h + circle.r, y: circle.k, label: `(${circle.h + circle.r}, ${circle.k})` },
      { x: circle.h - circle.r, y: circle.k, label: `(${circle.h - circle.r}, ${circle.k})` },
      { x: circle.h, y: circle.k + circle.r, label: `(${circle.h}, ${circle.k + circle.r})` },
      { x: circle.h, y: circle.k - circle.r, label: `(${circle.h}, ${circle.k - circle.r})` }
    ];

    ctx.font = "bold 9px Inter, sans-serif";
    ctx.textAlign = "center";
    for (const pt of keyPoints) {
      const canX = toCanvasX(pt.x);
      const canY = toCanvasY(pt.y);
      if (canX >= 0 && canX <= width && canY >= 0 && canY <= height) {
        ctx.beginPath();
        ctx.arc(canX, canY, 4, 0, 2 * Math.PI);
        ctx.fillStyle = isDark ? "#f59e0b" : "#d97706";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = isDark ? "#ffffff" : "#0f172a";
        ctx.stroke();

        ctx.fillStyle = isDark ? "#fbbf24" : "#b45309";
        const offset = pt.y >= circle.k ? -8 : 13;
        ctx.fillText(pt.label, canX, Math.max(10, Math.min(height - 4, canY + offset)));
      }
    }

    return true;
  }

    const parsed = getCompiledGraphExpr(exprString);
  if (!parsed) return false;

  try {
    const { compiled, cleanExpr } = parsed;
    const evalAt = (xVal) => compiled.evaluate({ ...paramScope, x: xVal });

    // Unified adaptive viewport & scaling across renderers
    const viewport = computeGraphViewport({ evaluate: (scope) => compiled.evaluate({ ...paramScope, ...scope }) }, cleanExpr);
    const { xMin, xMax, yMin, yMax, bFactor, trigPeriodMatch } = viewport;

    const toCanvasX = x => ((x - xMin) / (xMax - xMin)) * width;
    const toCanvasY = y => height - ((y - yMin) / (yMax - yMin)) * height;

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const gridCol = isDark ? "#1e293b" : "#f1f5f9";
    const axisCol = isDark ? "#475569" : "#cbd5e1";
    const labelCol = isDark ? "#94a3b8" : "#64748b";
    const curveCol = isDark ? "#38bdf8" : "#2a728f";

    // Background
    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, width, height);

    // Grid
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    const xGridStep = Math.max(2, Math.round((xMax - xMin) / 10));
    for (let x = Math.floor(xMin); x <= Math.ceil(xMax); x += xGridStep) {
      ctx.beginPath();
      ctx.moveTo(toCanvasX(x), 0);
      ctx.lineTo(toCanvasX(x), height);
      ctx.stroke();
    }
    const yGridStep = Math.max(2, Math.round((yMax - yMin) / 10));
    for (let y = Math.floor(yMin); y <= Math.ceil(yMax); y += yGridStep) {
      ctx.beginPath();
      ctx.moveTo(0, toCanvasY(y));
      ctx.lineTo(width, toCanvasY(y));
      ctx.stroke();
    }

    // Axes
    ctx.strokeStyle = axisCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const clampedY0 = Math.max(0, Math.min(height, toCanvasY(0)));
    const clampedX0 = Math.max(0, Math.min(width, toCanvasX(0)));
    ctx.moveTo(0, clampedY0);
    ctx.lineTo(width, clampedY0);
    ctx.moveTo(clampedX0, 0);
    ctx.lineTo(clampedX0, height);
    ctx.stroke();

    // Axis Labels
    ctx.fillStyle = labelCol;
    ctx.font = "10px Inter, sans-serif";
    ctx.fillText("x", width - 12, clampedY0 > height - 15 ? clampedY0 - 15 : clampedY0 - 4);
    ctx.fillText("y", clampedX0 < 15 ? clampedX0 + 15 : clampedX0 + 4, 12);

    // Plot Curve with Discontinuity & Asymptote Detection
    ctx.strokeStyle = curveCol;
    ctx.lineWidth = 2.5;
    ctx.beginPath();

    let started = false;
    let prevY = null;
    const step = (xMax - xMin) / width;
    const ySpan = yMax - yMin;
    const detectedAsymptotes = [];
    const detectedHoles = [];

    for (let cx = 0; cx <= width; cx++) {
      const xVal = xMin + cx * step;
      try {
        const yVal = evalAt(xVal);
        if (typeof yVal === "number" && isFinite(yVal) && !isNaN(yVal)) {
          // Check for vertical asymptote jump (e.g. 1/x, tan(x))
          const isJump = prevY !== null && Math.abs(yVal - prevY) > ySpan * 0.7 && (yVal * prevY < 0 || Math.abs(yVal) > ySpan || Math.abs(prevY) > ySpan);
          if (isJump) {
            if (detectedAsymptotes.length < 8 && (!detectedAsymptotes.length || Math.abs(xVal - detectedAsymptotes[detectedAsymptotes.length - 1]) > step * 8)) {
              detectedAsymptotes.push(xVal - step * 0.5);
            }
            ctx.stroke();
            ctx.beginPath();
            started = false;
          }

          const cy = toCanvasY(yVal);
          if (!started) {
            ctx.moveTo(cx, cy);
            started = true;
          } else {
            ctx.lineTo(cx, cy);
          }
          prevY = yVal;
        } else {
          // Check for removable discontinuity (hole) when left & right limits agree cleanly
          const yL = evalAt(xVal - step * 0.5);
          const yR = evalAt(xVal + step * 0.5);
          if (typeof yL === "number" && typeof yR === "number" && isFinite(yL) && isFinite(yR) && Math.abs(yL - yR) < Math.max(0.25, ySpan * 0.04)) {
            const holeY = (yL + yR) / 2;
            if (detectedHoles.length < 6 && !detectedHoles.some(h => Math.abs(h.x - xVal) < step * 6)) {
              detectedHoles.push({ x: xVal, y: holeY });
            }
          }
          if (started) {
            ctx.stroke();
            ctx.beginPath();
            started = false;
          }
          prevY = null;
        }
      } catch (e) {
        if (started) {
          ctx.stroke();
          ctx.beginPath();
          started = false;
        }
        prevY = null;
      }
    }
    ctx.stroke();

    // Also inspect integer/half-integer rational denominator zeros for exact removable holes (e.g. (x^2-1)/(x-1) at x=1)
    if (cleanExpr.includes("/")) {
      for (let probeX = Math.ceil(xMin * 2) / 2; probeX <= Math.floor(xMax * 2) / 2; probeX += 0.5) {
        try {
          const yExact = evalAt(probeX);
          if (typeof yExact !== "number" || !isFinite(yExact) || isNaN(yExact)) {
            const eps = 1e-4;
            const yL = evalAt(probeX - eps);
            const yR = evalAt(probeX + eps);
            if (typeof yL === "number" && typeof yR === "number" && isFinite(yL) && isFinite(yR) && Math.abs(yL - yR) < 0.05) {
              const holeY = (yL + yR) / 2;
              if (holeY >= yMin && holeY <= yMax && !detectedHoles.some(h => Math.abs(h.x - probeX) < 0.15)) {
                detectedHoles.push({ x: probeX, y: holeY });
              }
            } else if (!detectedAsymptotes.some(a => Math.abs(a - probeX) < 0.25) && detectedAsymptotes.length < 8) {
              detectedAsymptotes.push(probeX);
            }
          }
        } catch (_) {}
      }
    }

    // Draw dashed vertical asymptotes
    if (detectedAsymptotes.length > 0) {
      ctx.save();
      ctx.strokeStyle = isDark ? "rgba(248, 113, 113, 0.55)" : "rgba(220, 38, 38, 0.45)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([4, 4]);
      for (const ax of detectedAsymptotes) {
        const canAx = toCanvasX(ax);
        if (canAx >= 2 && canAx <= width - 2) {
          ctx.beginPath();
          ctx.moveTo(canAx, 0);
          ctx.lineTo(canAx, height);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // Draw hollow open circles for removable domain holes
    if (detectedHoles.length > 0) {
      ctx.save();
      ctx.font = "bold 9px Inter, sans-serif";
      ctx.textAlign = "center";
      for (const hole of detectedHoles) {
        const hx = toCanvasX(hole.x);
        const hy = toCanvasY(hole.y);
        if (hx >= 4 && hx <= width - 4 && hy >= 4 && hy <= height - 4) {
          ctx.beginPath();
          ctx.arc(hx, hy, 5, 0, 2 * Math.PI);
          ctx.fillStyle = bgCol;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = isDark ? "#fbbf24" : "#dc2626";
          ctx.stroke();

          ctx.fillStyle = isDark ? "#fbbf24" : "#b91c1c";
          const lbl = `hole (${Number(hole.x.toFixed(2))}, ${Number(hole.y.toFixed(2))})`;
          ctx.fillText(lbl, hx, Math.max(11, hy - 9));
        }
      }
      ctx.restore();
    }

    // Draw synchronized Unit Circle highlight point on Cartesian wave
    if (highlightTheta !== null) {
      try {
        const hy = evalAt(highlightTheta);
        if (typeof hy === "number" && isFinite(hy)) {
          const hx = toCanvasX(highlightTheta);
          const cy = toCanvasY(hy);
          if (hx >= 0 && hx <= width && cy >= 0 && cy <= height) {
            ctx.save();
            ctx.strokeStyle = isDark ? "rgba(251, 191, 36, 0.5)" : "rgba(217, 119, 6, 0.45)";
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(hx, clampedY0);
            ctx.lineTo(hx, cy);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(hx, cy, 5.5, 0, 2 * Math.PI);
            ctx.fillStyle = isDark ? "#f59e0b" : "#d97706";
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = "#ffffff";
            ctx.stroke();
            ctx.restore();
          }
        }
      } catch (_) {}
    }

    // Render 5 Reference Key Points for Trigonometric Waves
    if (trigPeriodMatch && bFactor > 0) {
      const pLen = (2 * Math.PI) / bFactor;
      const hLen = pLen / 4;
      const fmtPiLabel = (fac) => {
        if (Math.abs(fac) < 1e-6) return "0";
        if (Math.abs(fac - 1) < 1e-6) return "π";
        if (Math.abs(fac + 1) < 1e-6) return "-π";
        if (Number.isInteger(fac)) return `${fac}π`;
        const n = Math.round(fac * 4);
        if (n % 4 === 0) return `${n / 4}π`;
        if (n % 2 === 0) return `${n / 2}π/2`;
        return `${n}π/4`;
      };

      ctx.font = "bold 9px Inter, sans-serif";
      ctx.textAlign = "center";

      for (let k = 0; k <= 4; k++) {
        const px = k * hLen;
        try {
          const py = evalAt(px);
          if (typeof py === "number" && isFinite(py)) {
            const canX = toCanvasX(px);
            const canY = toCanvasY(py);

            if (canX >= 0 && canX <= width && canY >= 0 && canY <= height) {
              // Draw point dot
              ctx.beginPath();
              ctx.arc(canX, canY, 4, 0, 2 * Math.PI);
              ctx.fillStyle = isDark ? "#f59e0b" : "#d97706";
              ctx.fill();
              ctx.lineWidth = 1.5;
              ctx.strokeStyle = isDark ? "#ffffff" : "#0f172a";
              ctx.stroke();

              // Draw point coordinate label
              const xLabel = fmtPiLabel(k * (hLen / Math.PI));
              const yLabel = Number.isInteger(py) ? py : py.toFixed(1);
              const labelText = `(${xLabel}, ${yLabel})`;

              ctx.fillStyle = isDark ? "#fbbf24" : "#b45309";
              const labelOffset = py >= 0 ? -9 : 14;
              ctx.fillText(labelText, canX, Math.max(10, Math.min(height - 4, canY + labelOffset)));
            }
          }
        } catch (_) {}
      }
    }

    return true;
  } catch (err) {
    console.warn("[GRAPH RENDERING ERROR]:", err.message);
    return false;
  }
}

/**
 * Renders a deterministic mathematical Number Line onto a 2D canvas (Priority 4).
 * Config format: { min: -5, max: 5, interval: '[-2, 3)', points: [-2, 0, 3] }
 */
function renderInlineNumberLine(canvas, config) {
  try {
    const ctx = canvas.getContext("2d");
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const lineCol = isDark ? "#cbd5e1" : "#1e293b";
    const highlightCol = isDark ? "#38bdf8" : "#0284c7";
    const textCol = isDark ? "#94a3b8" : "#475569";

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, width, height);

    const min = typeof config.min === "number" ? config.min : -5;
    const max = typeof config.max === "number" ? config.max : 5;
    const paddingX = 40;
    const axisY = height / 2;
    const scaleX = (val) => paddingX + ((val - min) / (max - min)) * (width - 2 * paddingX);

    // Main axis line with arrows
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(paddingX - 15, axisY);
    ctx.lineTo(width - paddingX + 15, axisY);
    ctx.stroke();

    // Arrows on both ends
    const arrowSize = 6;
    ctx.fillStyle = lineCol;
    ctx.beginPath();
    ctx.moveTo(paddingX - 15, axisY);
    ctx.lineTo(paddingX - 15 + arrowSize, axisY - arrowSize);
    ctx.lineTo(paddingX - 15 + arrowSize, axisY + arrowSize);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(width - paddingX + 15, axisY);
    ctx.lineTo(width - paddingX + 15 - arrowSize, axisY - arrowSize);
    ctx.lineTo(width - paddingX + 15 - arrowSize, axisY + arrowSize);
    ctx.closePath();
    ctx.fill();

    // Tick marks and integer labels
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillStyle = textCol;

    const span = max - min;
    const step = span <= 12 ? 1 : Math.ceil(span / 10);
    for (let v = Math.ceil(min); v <= Math.floor(max); v += step) {
      const cx = scaleX(v);
      ctx.strokeStyle = lineCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, axisY - 5);
      ctx.lineTo(cx, axisY + 5);
      ctx.stroke();
      ctx.fillText(String(v), cx, axisY + 8);
    }

    // Interval Shading (e.g. [-2, 3), (1, 5], [0, 4])
    if (config.interval && typeof config.interval === "string") {
      const intMatch = config.interval.match(/([\[\(])\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*([\]\)])/);
      if (intMatch) {
        const leftOpen = intMatch[1] === "(";
        const leftVal = parseFloat(intMatch[2]);
        const rightVal = parseFloat(intMatch[3]);
        const rightOpen = intMatch[4] === ")";

        const leftX = scaleX(Math.max(min, Math.min(max, leftVal)));
        const rightX = scaleX(Math.max(min, Math.min(max, rightVal)));

        // Draw shaded line
        ctx.strokeStyle = highlightCol;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(leftX, axisY);
        ctx.lineTo(rightX, axisY);
        ctx.stroke();

        // Left endpoint circle
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = highlightCol;
        ctx.beginPath();
        ctx.arc(leftX, axisY, 5, 0, 2 * Math.PI);
        if (!leftOpen) {
          ctx.fillStyle = highlightCol;
          ctx.fill();
        } else {
          ctx.fillStyle = bgCol;
          ctx.fill();
          ctx.stroke();
        }

        // Right endpoint circle
        ctx.beginPath();
        ctx.arc(rightX, axisY, 5, 0, 2 * Math.PI);
        if (!rightOpen) {
          ctx.fillStyle = highlightCol;
          ctx.fill();
        } else {
          ctx.fillStyle = bgCol;
          ctx.fill();
          ctx.stroke();
        }
      }
    }

    // Individual Points (e.g. points=[-2, 0, 3])
    if (Array.isArray(config.points)) {
      config.points.forEach((ptVal) => {
        const num = parseFloat(ptVal);
        if (!isNaN(num) && num >= min && num <= max) {
          const ptX = scaleX(num);
          ctx.fillStyle = "#ef4444";
          ctx.beginPath();
          ctx.arc(ptX, axisY, 5, 0, 2 * Math.PI);
          ctx.fill();
        }
      });
    }

    return true;
  } catch (err) {
    console.warn("[NUMBER LINE RENDERING ERROR]:", err.message);
    return false;
  }
}

/**
 * Renders a deterministic 2D Geometric Figure (Triangle / Polygon) onto a canvas (Priority 4).
 * Config format: { type: 'triangle', a: 3, b: 4, c: 5, right_angle: 'C', labels: ['A', 'B', 'C'] }
 */
function renderInlineGeometry(canvas, config) {
  try {
    const ctx = canvas.getContext("2d");
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const strokeCol = isDark ? "#38bdf8" : "#0284c7";
    const textCol = isDark ? "#e2e8f0" : "#1e293b";
    const fillCol = isDark ? "rgba(56, 189, 248, 0.12)" : "rgba(2, 132, 199, 0.08)";

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, width, height);

    // Default right-angled or general triangle rendering
    // If a or b are non-numeric strings (like 'x' or '6'), use numeric value if parseable or default 3, 4, 5 for clean layout
    const aNum = parseFloat(config.a) || parseFloat(config.opp) || 3;
    const bNum = parseFloat(config.b) || parseFloat(config.adj) || 4;
    const a = (!isNaN(aNum) && aNum > 0) ? aNum : 3;
    const b = (!isNaN(bNum) && bNum > 0) ? bNum : 4;
    const cNum = parseFloat(config.c) || parseFloat(config.hyp);
    const c = (!isNaN(cNum) && cNum > 0) ? cNum : Math.hypot(a, b);

    // Compute coordinate vertices centered on canvas
    const pad = 35;
    const availW = width - 2 * pad;
    const availH = height - 2 * pad;
    const scale = Math.min(availW / b, availH / a);

    // Right angle at bottom left (C)
    const C = { x: pad + 15, y: height - pad };
    const B = { x: C.x + b * scale, y: C.y };
    const A = { x: C.x, y: C.y - a * scale };

    // Fill triangle
    ctx.fillStyle = fillCol;
    ctx.beginPath();
    ctx.moveTo(A.x, A.y);
    ctx.lineTo(B.x, B.y);
    ctx.lineTo(C.x, C.y);
    ctx.closePath();
    ctx.fill();

    // Outline triangle
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(A.x, A.y);
    ctx.lineTo(B.x, B.y);
    ctx.lineTo(C.x, C.y);
    ctx.closePath();
    ctx.stroke();

    // Right angle indicator at C if applicable
    if (config.right_angle || Math.abs(a * a + b * b - c * c) < 0.1) {
      const sq = 12;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(C.x, C.y - sq);
      ctx.lineTo(C.x + sq, C.y - sq);
      ctx.lineTo(C.x + sq, C.y);
      ctx.stroke();
    }

    const isTrigMode = !!(config.opp || config.adj || config.hyp || config.theta || config.isTrigExplanation);

    // Acute angle theta arc and label at vertex B
    if (isTrigMode) {
      const arcRadius = 22;
      const angleAtB = Math.atan2(a * scale, b * scale);
      ctx.strokeStyle = isDark ? '#fb923c' : '#ea580c';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(B.x, B.y, arcRadius, Math.PI, Math.PI + angleAtB, false);
      ctx.stroke();

      ctx.font = "bold 13px system-ui, sans-serif";
      ctx.fillStyle = isDark ? '#fb923c' : '#ea580c';
      ctx.textAlign = "right";
      ctx.fillText("θ", B.x - arcRadius - 4, B.y - 6);
    }

    // Side length and vertex labels
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.fillStyle = textCol;

    // Vertices
    ctx.textAlign = "right";
    ctx.fillText("A", A.x - 6, A.y);
    ctx.textAlign = "center";
    ctx.fillText("B", B.x + 8, B.y + 4);
    ctx.textAlign = "right";
    ctx.fillText("C", C.x - 6, C.y + 4);

    // Helper to format symbolic labels cleanly for 2D canvas text: e.g. \sqrt{x^2+36} -> ?(x? + 36)
    function formatSideLabel(val) {
      if (val === undefined || val === null) return '';
      let s = String(val).trim();
      s = s.replace(/\\sqrt\{([^}]+)\}/g, '\u221A($1)');
      s = s.replace(/sqrt\(([^)]+)\)/g, '\u221A($1)');
      s = s.replace(/\^2/g, '\u00B2');
      s = s.replace(/\+/g, ' + ');
      s = s.replace(/-/g, ' - ');
      s = s.replace(/\s+/g, ' ').trim();
      return s;
    }

    const oppDisplay = formatSideLabel(config.opp !== undefined ? config.opp : a);
    const adjDisplay = formatSideLabel(config.adj !== undefined ? config.adj : b);
    const hypDisplay = formatSideLabel(config.hyp !== undefined ? config.hyp : c);

    // Side measurements with trigonometric annotations if applicable
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillStyle = textCol;
    ctx.textAlign = "right";
    const oppLabel = isTrigMode ? `opposite = ${oppDisplay}` : `a = ${oppDisplay}`;
    ctx.fillText(oppLabel, C.x - 8, (A.y + C.y) / 2);

    ctx.textAlign = "center";
    const adjLabel = isTrigMode ? `adjacent = ${adjDisplay}` : `b = ${adjDisplay}`;
    ctx.fillText(adjLabel, (C.x + B.x) / 2, C.y + 16);

    ctx.textAlign = "left";
    const hypLabel = isTrigMode ? `hypotenuse = ${hypDisplay}` : `c = ${hypDisplay}`;
    ctx.fillText(hypLabel, (A.x + B.x) / 2 + 10, (A.y + B.y) / 2 - 4);

    return true;
  } catch (err) {
    console.warn("[GEOMETRY RENDERING ERROR]:", err.message);
    return false;
  }
}

/**
 * Renders a deterministic Bar Chart onto a canvas (Priority 4).
 * Config format: { type: 'bar', title: 'Distribution', labels: ['H', 'T'], values: [0.5, 0.5] }
 */
function renderInlineChart(canvas, config) {
  try {
    const ctx = canvas.getContext("2d");
    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const barCol = isDark ? "#38bdf8" : "#0284c7";
    const textCol = isDark ? "#94a3b8" : "#475569";
    const titleCol = isDark ? "#e2e8f0" : "#1e293b";
    const gridCol = isDark ? "#1e293b" : "#f1f5f9";

    ctx.fillStyle = bgCol;
    ctx.fillRect(0, 0, width, height);

    const labels = Array.isArray(config.labels) ? config.labels : ["A", "B"];
    const values = Array.isArray(config.values) ? config.values.map(v => parseFloat(v) || 0) : [0.5, 0.5];
    const maxVal = Math.max(...values, 1);

    const padLeft = 40;
    const padBottom = 35;
    const padTop = 30;
    const padRight = 20;

    // Title
    if (config.title) {
      ctx.font = "bold 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = titleCol;
      ctx.fillText(String(config.title), width / 2, 18);
    }

    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;
    const n = labels.length;
    const barSpacing = chartW / n;
    const barWidth = Math.min(48, barSpacing * 0.6);

    // Baseline axis
    ctx.strokeStyle = isDark ? "#475569" : "#cbd5e1";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padLeft, height - padBottom);
    ctx.lineTo(width - padRight, height - padBottom);
    ctx.stroke();

    // Bars & labels
    ctx.font = "11px system-ui, sans-serif";
    for (let i = 0; i < n; i++) {
      const val = values[i] || 0;
      const h = (val / maxVal) * chartH;
      const cx = padLeft + i * barSpacing + barSpacing / 2;
      const x = cx - barWidth / 2;
      const y = height - padBottom - h;

      // Bar
      ctx.fillStyle = barCol;
      ctx.fillRect(x, y, barWidth, h);

      // Value label on top
      ctx.textAlign = "center";
      ctx.fillStyle = textCol;
      ctx.fillText(String(val), cx, y - 5);

      // Category label below axis
      ctx.fillText(String(labels[i]), cx, height - padBottom + 16);
    }

    return true;
  } catch (err) {
    console.warn("[CHART RENDERING ERROR]:", err.message);
    return false;
  }
}

// =====================================
// // HTML & DOM SANITIZATION UTILITIES
//
// =====================================
function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function sanitizeImageSrc(imgData) {
  if (typeof imgData !== 'string') return '';
  const trimmed = imgData.trim();
  if (trimmed.startsWith('data:')) {
    if (/^data:image\/(?:jpeg|png|webp|gif|bmp|heic|heif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    return '';
  }
  if (/^[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return `data:image/jpeg;base64,${trimmed}`;
  }
  return '';
}

// Student-safe withholding explanations for the secondary "Why do I need more information?" control
const CLIENT_WITHHOLDING_EXPLANATIONS = {
  MISSING_INFORMATION: {
    headline: "I'm missing a specific piece of information needed to finish this problem.",
    explanation: "To solve this reliably, I need the missing value, bound, measurement, or variable from the problem.",
    cause: "The problem statement is missing an essential value, boundary condition, or target variable needed for a unique solution.",
    help: "Supply the specific missing number, interval bound, diagram measurement, or variable to solve for.",
    nextStep: "Add the missing detail to your message and send it again."
  },
  AMBIGUOUS_PROBLEM: {
    headline: "This problem can be read in more than one mathematical way.",
    explanation: "Two different interpretations lead to different answers, so I held back rather than guessing which one you meant.",
    cause: "Part of the expression or question has multiple valid mathematical readings (such as unparenthesized division order or unspecified angle units).",
    help: "Add parentheses to group fractions/products clearly, specify degrees vs. radians, or clarify which quantity you want.",
    nextStep: "Clarify the intended grouping or quantity and submit the problem again."
  },
  IMAGE_UNVERIFIABLE: {
    headline: "I can see the image, but a label or measurement isn't clear enough to verify.",
    explanation: "I couldn't confirm all of the numbers, symbols, or diagram markings in the image well enough to certify the solution.",
    cause: "One or more measurements, exponents, angle markers, or equation terms in the image could not be read reliably.",
    help: "Upload a sharper/closer crop of the problem, or type the given numbers and equation directly into chat.",
    nextStep: "Confirm the labels or type the equation text into your message so I can solve it cleanly."
  },
  CLAIM_NOT_VERIFIED: {
    headline: "I checked part of this problem, but I couldn't confirm the final answer.",
    explanation: "Some intermediate steps checked out, or the main result couldn't be verified independently, so I held back rather than guessing.",
    cause: "Pythos could not independently confirm every mathematical step needed to verify the final answer.",
    help: "Checking each step independently prevents wrong numbers or unverified jumps from slipping through.",
    nextStep: "Try sending just the equation on its own, or ask me to walk through it one step at a time."
  },
  UNDEFINED_EXPRESSION: {
    headline: "This expression hits an undefined mathematical value.",
    explanation: "Under the real numbers, part of this expression evaluates to an undefined operation (such as dividing by zero or taking an even root of a negative value).",
    cause: "The expression triggers division by zero, an undefined trig point, or a real-domain violation.",
    help: "Check denominators, reciprocal trig functions (csc, sec, cot), logarithms, and square-root domains for excluded values.",
    nextStep: "Exclude any undefined values (or tell me if you want complex solutions) and try again."
  },
  PROMPT_CLAIM_MISMATCH: {
    headline: "My draft solution didn't match what you asked for.",
    explanation: "The solution I checked answered a slightly different equation, variable, or constraint than the one in your question.",
    cause: "The checked solution solved for a different quantity or missed a constraint from your question.",
    help: "Keep constraints like positive roots or angle units (degrees vs. radians) clear, or name the variable you want solved.",
    nextStep: "Try sending the problem again (or specify the exact variable or condition you want)."
  },
  INFRASTRUCTURE_FAILURE: {
    headline: "Verification was interrupted by a temporary service hiccup.",
    explanation: "My verification check timed out or hit a brief delay before finishing — nothing is wrong with your question.",
    cause: "A temporary processing delay interrupted verification before the answer could be confirmed.",
    help: "Waiting a few seconds and resending usually clears temporary busyness.",
    nextStep: "Please send your question again in a moment."
  },
  DUAL_PROVIDER_FAILURE: {
    headline: "I'm temporarily unable to reach my solving services right now.",
    explanation: "I couldn't connect to a live solver to finish this problem safely at the moment.",
    cause: "Solving capacity was temporarily unavailable or busy during this request.",
    help: "Wait a few moments for service capacity to clear before resending.",
    nextStep: "Please resend your question in a few moments."
  },
  UNSUPPORTED_PROBLEM: {
    headline: "I can't independently verify this type of problem yet.",
    explanation: "I don't currently have an independent checker for this topic, and I'd rather be upfront than guess.",
    cause: "This topic falls outside what Pythos can verify automatically right now.",
    help: "Pythos checks arithmetic, algebra, polynomial and trig equations, calculus, geometry, physics kinematics/units, and basic probability.",
    nextStep: "Try breaking the question into algebraic, calculus, trig, geometry, or physics steps I can check."
  },
  MALFORMED_SYNTAX: {
    headline: "The formatting on this problem looks a little weird.",
    explanation: "A symbol, exponent, delimiter, or operator appears misplaced or incomplete, so I can't parse it reliably without guessing.",
    cause: "The submitted mathematical expression has a structural formatting issue (such as a dangling operator, misplaced exponent argument, or unmatched delimiter).",
    help: "Check for stray operators inside exponents, missing closing parentheses or braces, or incomplete fractions.",
    nextStep: "Fix the formatting and send the problem again."
  }
};


// =====================================
// PROBLEM & SOLUTION STUDY SHEET EXPORT
// =====================================
function cleanQuestionStatement(q) {
  if (!q) return '';
  let cleaned = q
    .replace(/^(?:thanks!*|thank you!*|ok!*|okay!*|great!*|awesome!*|cool!*)\s*,?\s*/i, '')
    .replace(/^(?:hey|hi|hello)?\s*(?:pythos)?\s*[,:]?\s*/i, '')
    .replace(/^(?:can you(?: please)?|could you(?: please)?|please|help me(?: to)?)\s+/i, '')
    .trim();
  if (cleaned.length > 0) {
    cleaned = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }
  return cleaned || q;
}

function extractBoxedAnswers(text) {
  if (!text) return [];
  const answers = [];
  const boxedRegex = /\\boxed\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g;
  let match;
  while ((match = boxedRegex.exec(text)) !== null) {
    answers.push(match[1].trim());
  }
  return answers;
}

function cleanAssistantSolution(text) {
  if (!text) return '';
  return text
    .replace(/\[IMAGE_ATTACHED\]/g, '')
    .replace(/\[(?:GRAPH|GEOMETRY|NUMBER_LINE):[^\]]*\]/gi, '')
    .replace(/%%%[A-Z0-9_]+%%%/g, '')
    .replace(/^(?:certainly!?|sure!?|hello!?|greetings!?|great question!?|i would be happy to help!?|let's solve this together:?|let's work through this step[- ]by[- ]step:?)\s*/i, '')
    .replace(/(?:let me know if you (?:have any other questions|need more help|would like to explore further)!?|hope this helps!?|feel free to ask more!?)\s*$/i, '')
    .trim();
}

function exportLessonNotes() {
  if (!messages || messages.length === 0) {
    alert('No lesson conversation to export yet. Solve a math problem with Pythos first!');
    return;
  }

  const problemPairs = [];
  let currentUserMsg = null;

  for (const msg of messages) {
    if (!msg || !msg.content) continue;
    if (msg.role === 'user') {
      currentUserMsg = msg.content.trim();
    } else if (msg.role === 'assistant' && currentUserMsg) {
      problemPairs.push({
        question: currentUserMsg,
        answer: msg.content.trim()
      });
      currentUserMsg = null;
    }
  }

  const mathIndicatorRegex = /(\$|\\[a-zA-Z]+|\b(solve|calculate|derivative|integral|equation|formula|matrix|graph|velocity|acceleration|force|energy|momentum|limit|factor|simplify|expand|probability|vector|sin|cos|tan)\b|\d+\s*[\+\-\*/\^=]\s*\d+|\\boxed)/i;
  const chitChatRegex = /^(hi|hello|hey|thanks|thank you|ok|okay|cool|bye|good morning|who made you|what are you)\b/i;

  const validProblems = problemPairs.filter(pair => {
    const hasMath = mathIndicatorRegex.test(pair.question) || mathIndicatorRegex.test(pair.answer);
    const isSubstantive = pair.answer.length > 50 || /\\boxed|\\frac|\$/.test(pair.answer);
    const isChitChatOnly = chitChatRegex.test(pair.question.trim()) && !hasMath;
    return hasMath && isSubstantive && !isChitChatOnly;
  });

  if (validProblems.length === 0) {
    alert('No mathematical or physics problem solutions found in this session yet. Work through a problem with Pythos first!');
    return;
  }

  const activeTitle = currentChatId ? (document.querySelector(`.chat-item[data-id="${currentChatId}"] .chat-title`)?.textContent || 'Pythos Problem Sheet') : 'Pythos Problem Sheet';
  const now = new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  const studentName = (typeof currentUser !== 'undefined' && currentUser && currentUser.displayName) ? currentUser.displayName : null;

  let notesMarkdown = `# 🏛️ Pythos Verified Problem & Solution Sheet\n`;
  notesMarkdown += `**Topic:** ${activeTitle}  \n`;
  notesMarkdown += `**Date:** ${now}  \n`;
  if (studentName) notesMarkdown += `**Student:** ${studentName}  \n`;
  notesMarkdown += `**Problems Solved:** ${validProblems.length}  \n\n`;
  notesMarkdown += `---\n\n`;

  if (validProblems.length > 1) {
    notesMarkdown += `## 📋 Quick Solutions Summary\n\n`;
    notesMarkdown += `| # | Problem Statement | Verified Final Answer |\n`;
    notesMarkdown += `|---|:---|:---|\n`;

    validProblems.forEach((p, idx) => {
      const qClean = cleanQuestionStatement(p.question);
      const qSummary = qClean.replace(/\n+/g, ' ').slice(0, 80).trim() + (qClean.length > 80 ? '...' : '');
      const boxed = extractBoxedAnswers(p.answer);
      const ansSummary = boxed.length > 0 ? ('$' + boxed[boxed.length - 1] + '$') : '*(See derivation)*';
      notesMarkdown += `| **${idx + 1}** | ${qSummary} | ${ansSummary} |\n`;
    });
    notesMarkdown += `\n---\n\n`;
  }

  notesMarkdown += `## 📝 Worked Problems & Derivations\n\n`;

  validProblems.forEach((p, idx) => {
    const num = idx + 1;
    const qClean = cleanQuestionStatement(p.question);
    const boxed = extractBoxedAnswers(p.answer);
    const cleanedSolution = cleanAssistantSolution(p.answer);

    notesMarkdown += `### 📌 Problem ${num}\n\n`;
    notesMarkdown += `> **Problem Statement:**  \n> ${qClean.replace(/\n/g, '\n> ')}\n\n`;

    if (boxed.length > 0) {
      notesMarkdown += `**Verified Final Answer:**  \n`;
      boxed.forEach(ans => {
        notesMarkdown += `$$\\boxed{${ans}}$$\n\n`;
      });
    }

    notesMarkdown += `**Step-by-Step Derivation & Solution:**\n\n`;
    notesMarkdown += `${cleanedSolution}\n\n`;
    notesMarkdown += `---\n\n`;
  });

  notesMarkdown += `*Generated deterministically by [Pythos Oracle](https://pythos.lanzar.me) — High-Fidelity Mathematics & Physics Tutor*\n`;

  const blob = new Blob([notesMarkdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeFilename = `Pythos_Problem_Solutions_${new Date().toISOString().slice(0, 10)}.md`;
  a.download = safeFilename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
window.exportLessonNotes = exportLessonNotes;

function appendMessage(role, text, images = null, metadata = {}) {
  const welcomeCard = document.getElementById("welcomeOracleCard");
  if (welcomeCard) {
    welcomeCard.remove();
  }

  const div = document.createElement("div");
  div.className = `message ${role}`;
  div.dataset.role = role;
  div.setAttribute("data-clarity-mask", "true");
  
  // If there are attached image payloads, display them at the top of the bubble
  if (images && Array.isArray(images) && images.length > 0) {
    const imgContainer = document.createElement("div");
    imgContainer.className = "msg-image-attachment-wrap";
    imgContainer.setAttribute("data-clarity-mask", "true");
    imgContainer.style.cssText = "margin-bottom:8px; display:flex; flex-wrap:wrap; gap:8px;";
    images.forEach(imgData => {
      const safeSrc = sanitizeImageSrc(imgData);
      if (!safeSrc) return;
      const imgEl = document.createElement("img");
      imgEl.src = safeSrc;
      imgEl.style.cssText = "max-width:240px; max-height:180px; border-radius:6px; border:1px solid var(--border-color); object-fit:contain; background:#000;";
      imgContainer.appendChild(imgEl);
    });
    div.appendChild(imgContainer);
  }

  const contentDiv = document.createElement("div");
  contentDiv.className = "message-content";

  // If there is an attached simulation badge, display it at top of message
  if (metadata && metadata.simAttachment) {
    const badge = document.createElement("div");
    badge.className = "user-sim-context-badge";
    const iconSpan = document.createElement("span");
    iconSpan.textContent = "🔬 ";
    const strongTitle = document.createElement("strong");
    strongTitle.textContent = metadata.simAttachment.title || "Simulation";
    badge.appendChild(iconSpan);
    badge.appendChild(strongTitle);
    if (metadata.simAttachment.details) {
      const textSpan = document.createElement("span");
      textSpan.textContent = `: ${metadata.simAttachment.details}`;
      badge.appendChild(textSpan);
    }
    contentDiv.appendChild(badge);
  }

  // Filter out any raw TikZ or raw SVG blocks if LLM accidentally emits them
  let sanitized = text
    .replace(/([A-Za-z])\uFFFD+(s|t|re|ve|ll|d|m)\b/g, "$1'$2")
    .replace(/\s+\uFFFD+\s+/g, " — ")
    .replace(/\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "") // Enforce controlled visualizer by removing unauthorized raw SVG injections
    .replace(/!\[([^\]]*)\]\((?:https?:\/\/|www\.)[^\s)]+\)/gi, (match, altText) => {
      const fnMatch = altText.match(/(?:(?:f\(x\)|y)\s*=\s*)([a-zA-Z0-9+\-*/^().\sπ_{}⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/i) ||
                      altText.match(/([xX]\s*[\^+\-*/][a-zA-Z0-9+\-*/^().\sπ_{}⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/i);
      if (fnMatch && !text.includes('[GRAPH:')) {
        return '\n\n[GRAPH: ' + (fnMatch[1] || fnMatch[0]).trim() + ']\n\n';
      }
      return "";
    })
    .replace(/\[([^\]]*)\]\(https?:\/\/(?:i\.)?imgur\.com\/[^\s)]+\)/gi, (match, linkText) => {
      const fnMatch = linkText.match(/(?:(?:f\(x\)|y)\s*=\s*)([a-zA-Z0-9+\-*/^().\sπ_{}⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)/i);
      if (fnMatch && !text.includes('[GRAPH:')) {
        return '\n\n[GRAPH: ' + fnMatch[1].trim() + ']\n\n';
      }
      return "";
    })
    .replace(/\\\\([()])/g, "\\$1")
    .replace(/\\\\\[(?!\s*-?\d+(?:\.\d+)?(?:pt|em|ex|cm|mm|in|px)\])/g, "\\[")
    .replace(/\\\\\]/g, "\\]"); // normalize double-escaped LaTeX delimiters while preserving row break spacing \\[4pt]

  // Detect [GRAPH: expr] tokens
  const graphTokenRegex = /\[GRAPH:\s*([^\]]+)\]/i;
  const graphMatch = sanitized.match(graphTokenRegex);
  if (graphMatch) {
    sanitized = sanitized.replace(graphTokenRegex, "%%%INLINE_GRAPH_PLACEHOLDER%%%");
  }

  // Detect [NUMBER_LINE: ...] tokens
  const numberLineTokenRegex = /\[NUMBER_LINE:\s*([^\]]+)\]/i;
  const numberLineMatch = sanitized.match(numberLineTokenRegex);
  if (numberLineMatch) {
    sanitized = sanitized.replace(numberLineTokenRegex, "%%%INLINE_NUMBERLINE_PLACEHOLDER%%%");
  }

  // Detect [GEOMETRY: ...] tokens
  const geometryTokenRegex = /\[GEOMETRY:\s*([^\]]+)\]/i;
  const geometryMatch = sanitized.match(geometryTokenRegex);
  if (geometryMatch) {
    sanitized = sanitized.replace(geometryTokenRegex, "%%%INLINE_GEOMETRY_PLACEHOLDER%%%");
  } else if (sanitized.includes("%%%INLINE_GEOMETRY_PLACEHOLDER%%%")) {
    sanitized = sanitized.replaceAll("%%%INLINE_GEOMETRY_PLACEHOLDER%%%", "");
  }

  // Detect [CHART: ...] tokens
  const chartTokenRegex = /\[CHART:\s*([^\]]+)\]/i;
  const chartMatch = sanitized.match(chartTokenRegex);
  if (chartMatch) {
    sanitized = sanitized.replace(chartTokenRegex, "%%%INLINE_CHART_PLACEHOLDER%%%");
  }

  // Detect [VIZ: ...] Classical Visualization Engine structured tokens using balanced-brace extraction
  const { sanitized: vizSanitized, vizBlocks } = extractBalancedVizBlocks(sanitized);
  sanitized = vizSanitized;

  // Helper to safely format markdown and pre-compile LaTeX blocks to eliminate any flash of raw math text
  function formatResponseText(raw) {
    // 1. Protect and extract fenced multi-line and inline code blocks so math inside code is NEVER rendered
    const codeBlocks = [];
    let protectedText = raw.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
      const idx = codeBlocks.length;
      const safeCode = code
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      const langAttr = lang ? ` class="language-${lang}"` : "";
      codeBlocks.push(`<pre><code${langAttr}>${safeCode}</code></pre>`);
      return `%%%CODE_BLOCK_${idx}%%%`;
    });

    protectedText = protectedText.replace(/`([^`\n]+)`/g, (match, code) => {
      const idx = codeBlocks.length;
      const safeCode = code
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      codeBlocks.push(`<code>${safeCode}</code>`);
      return `%%%CODE_BLOCK_${idx}%%%`;
    });

    // 2. Protect and extract display and inline math blocks
    const mathBlocks = [];
    const mathRegex = /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\begin\{[A-Za-z0-9_*]+\}[\s\S]*?\\end\{[A-Za-z0-9_*]+\}|\\\([\s\S]*?\\\)|\$(?!\s)[^$\n]+(?<!\s)\$|\$(?!\d)(?:(?=[^$]*\\(?:frac|sqrt|ln|log|sin|cos|tan|sec|csc|cot|text|boxed|left|right|cdot|times)\b)(?:(?!\n\n)[^$]){1,420}?)\$)/g;
    
    protectedText = protectedText.replace(mathRegex, (match) => {
      const idx = mathBlocks.length;
      mathBlocks.push(match);
      return `%%%MATH_BLOCK_${idx}%%%`;
    });

    // 2b. Auto-delimit unwrapped mathematical expressions (fractions, quadratic formulas/equations, boxed, trig)
    // Only applied outside code blocks and outside already-delimited math
    const unwrappedMathPatterns = [
      // Standalone or chained equations with \frac (including nested radicals/text inside braces): e.g. \theta = \frac{15}{12} = \frac{5}{4} or \frac{x}{\sqrt{x^2+36}}
      /(?:^|[ \t])((?:(?:[-+]|\\[a-zA-Z]+|[a-zA-Z\u0370-\u03ff])\s*=\s*)?[-+]?\\frac\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}(?:\s*[-+*\/=]\s*(?:[-+]?\\frac\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|(?:\\[a-zA-Z]+|[a-zA-Z0-9.\u0370-\u03ff()])+))*)/g,
      // Standalone linear division steps: e.g. 2x/2 = 8/2 or 3x/3 = 15/3
      /(?:^|[ \t])([a-zA-Z0-9.\u0370-\u03ff]+\s*[÷/]\s*[-+]?\d+(?:\.\d+)?\s*=\s*[-+]?[a-zA-Z0-9.\u0370-\u03ff]+(?:\s*[÷/]\s*[-+]?\d+(?:\.\d+)?)?)/g,
      // Standalone quadratic equations: y^2 - 10y + 41 = 0 or x^2 + 5x + 6 = 0
      /(?:^|[ \t])([a-zA-Z]\^2\s*[-+]\s*(?:\d*[a-zA-Z])\s*[-+]\s*\d+\s*=\s*0)/g,
      // Standalone \boxed{...} expressions
      /(?:^|[ \t])(\\boxed\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})/g,
      // Standalone or composite trig / inverse-trig expressions: e.g. \sec\left(\sin^{-1}\left(\frac{x}{\sqrt{x^2+36}}\right)\right)
      /(?:^|[ \t])(\\(?:sec|csc|sin|cos|tan|cot)(?:_\{[^{}]+\})?(?:\^\{[-0-9]+\}|\^[-?]1)?(?:\\left)?\((?:[^()]+|\([^()]*\))*\\right\))/g,
      // Standalone radical expressions: e.g. \sqrt{x^2 + 36} or c = \sqrt{a^2 + b^2}
      /(?:^|[ \t])((?:(?:[a-zA-Z\u0370-\u03ff]|\\[a-zA-Z]+)\s*=\s*)?\\sqrt\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}(?:\s*[-+*\/=]\s*(?:\\sqrt\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|[a-zA-Z0-9.\u0370-\u03ff()]+))*)/g
    ];

    unwrappedMathPatterns.forEach((pattern) => {
      protectedText = protectedText.replace(pattern, (match, expr) => {
        const idx = mathBlocks.length;
        mathBlocks.push(`$${expr.trim()}$`);
        return match.replace(expr, `%%%MATH_BLOCK_${idx}%%%`);
      });
    });

    // 3. Escape HTML special characters in the remaining non-code, non-math prose
    protectedText = protectedText
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

    // 4. Convert markdown headers
    protectedText = protectedText.replace(/^###\s+([^\n<]+)/gm, '<h3 class="msg-h3">$1</h3>');
    protectedText = protectedText.replace(/^##\s+([^\n<]+)/gm, '<h2 class="msg-h2">$1</h2>');
    protectedText = protectedText.replace(/^#\s+([^\n<]+)/gm, '<h1 class="msg-h1">$1</h1>');

    // 5. Convert **bold** and *italic*
    protectedText = protectedText.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    protectedText = protectedText.replace(/\*([^*]+)\*/g, "<em>$1</em>");

    // 5b. Convert Markdown Tables into accessible HTML tables (before converting \n to <br>)
    // Matches contiguous lines starting and ending with '|'
    protectedText = protectedText.replace(/(?:^[ \t]*\|[^\n]+\|[ \t]*(?:\r?\n|$))+/gm, (tableBlock) => {
      const lines = tableBlock.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (lines.length < 2) return tableBlock;

      // Extract rows
      const rows = lines.map(line => {
        // Strip leading and trailing pipe
        const content = line.replace(/^\|/, '').replace(/\|$/, '');
        return content.split('|').map(cell => cell.trim());
      });

      // Check if second row is a markdown delimiter row (e.g. | :---: | :---: | or | --- | --- |)
      const delimiterIndex = rows.findIndex(row => row.every(cell => /^:?-+:?$/.test(cell)));
      if (delimiterIndex === -1) {
        return tableBlock;
      }

      const alignments = rows[delimiterIndex].map(cell => {
        const left = cell.startsWith(':');
        const right = cell.endsWith(':');
        if (left && right) return 'center';
        if (right) return 'right';
        if (left) return 'left';
        return 'left';
      });

      const headerRows = rows.slice(0, delimiterIndex);
      const bodyRows = rows.slice(delimiterIndex + 1);

      let tableHtml = '<div class="pythos-table-wrap"><table class="pythos-table">';

      if (headerRows.length > 0) {
        tableHtml += '<thead>';
        headerRows.forEach(row => {
          tableHtml += '<tr>';
          row.forEach((cell, i) => {
            const align = alignments[i] || 'left';
            const cleanCell = cell.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
            tableHtml += `<th style="text-align: ${align};">${cleanCell}</th>`;
          });
          tableHtml += '</tr>';
        });
        tableHtml += '</thead>';
      }

      if (bodyRows.length > 0) {
        tableHtml += '<tbody>';
        bodyRows.forEach(row => {
          tableHtml += '<tr>';
          row.forEach((cell, i) => {
            const align = alignments[i] || 'left';
            const cleanCell = cell.replace(/&lt;br\s*\/?&gt;/gi, "<br>");
            tableHtml += `<td style="text-align: ${align};">${cleanCell}</td>`;
          });
          tableHtml += '</tr>';
        });
        tableHtml += '</tbody>';
      }

      tableHtml += '</table></div>';
      return tableHtml;
    });

    // 6. Convert newlines to <br> for regular text (ignoring inside tags)
    protectedText = protectedText.replace(/\n/g, "<br>");

    // Remove redundant <br> immediately after heading tags or table blocks
    protectedText = protectedText
      .replace(/<\/h[1-6]><br>/g, (m) => m.slice(0, -4))
      .replace(/<\/div><br>/g, (m) => m.slice(0, -4));

    // Insert legitimate graph & visualization placeholder containers into HTML after escaping is complete
    protectedText = protectedText
      .replaceAll("%%%INLINE_GRAPH_PLACEHOLDER%%%", '<div class="msg-inline-graph-card"></div>')
      .replaceAll("%%%INLINE_NUMBERLINE_PLACEHOLDER%%%", '<div class="msg-inline-viz-card" data-viz-type="numberline"></div>')
      .replaceAll("%%%INLINE_GEOMETRY_PLACEHOLDER%%%", '<div class="msg-inline-viz-card" data-viz-type="geometry"></div>')
      .replaceAll("%%%INLINE_CHART_PLACEHOLDER%%%", '<div class="msg-inline-viz-card" data-viz-type="chart"></div>')
      .replaceAll("%%%INLINE_VIZ_INSTRUMENT_PLACEHOLDER%%%", '<div class="pythos-viz-instrument-container"></div>');

    // Scrub any orphan internal placeholders so placeholders NEVER leak to the student
    protectedText = protectedText.replace(/%%%INLINE_[A-Z_]+_PLACEHOLDER%%%/g, '');

    // 7. Restore code blocks
    protectedText = protectedText.replace(/%%%CODE_BLOCK_(\d+)%%%/g, (_, idx) => {
      return codeBlocks[parseInt(idx, 10)] || "";
    });

    // 8. Pre-compile math blocks synchronously into final KaTeX HTML (Zero Flash)
    protectedText = protectedText.replace(/%%%MATH_BLOCK_(\d+)%%%/g, (_, idx) => {
      const rawMath = mathBlocks[parseInt(idx, 10)] || "";
      if (!rawMath) return "";

      let isDisplay = false;
      let expr = rawMath;

      if (rawMath.startsWith("$$") && rawMath.endsWith("$$")) {
        isDisplay = true;
        expr = rawMath.slice(2, -2).trim();
      } else if (rawMath.startsWith("\\[") && rawMath.endsWith("\\]")) {
        isDisplay = true;
        expr = rawMath.slice(2, -2).trim();
      } else if (rawMath.startsWith("\\(") && rawMath.endsWith("\\)")) {
        isDisplay = false;
        expr = rawMath.slice(2, -2).trim();
      } else if (rawMath.startsWith("$") && rawMath.endsWith("$")) {
        isDisplay = false;
        expr = rawMath.slice(1, -1).replace(/\s*[\r\n]+\s*/g, ' ').trim();
      } else if (rawMath.startsWith("\\begin{")) {
        isDisplay = true;
        expr = rawMath.trim();
      }

      if (window.katex && typeof window.katex.renderToString === "function") {
        try {
          return window.katex.renderToString(expr, {
            displayMode: isDisplay,
            throwOnError: false,
            errorColor: "#ef4444",
            output: "htmlAndMathml"
          });
        } catch (err) {
          console.warn("[KATEX] renderToString error:", err);
          return `<span class="katex-error">${expr.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span>`;
        }
      }

      // Fallback for deferred KaTeX auto-render
      return rawMath;
    });

    return protectedText;
  }

  const formattedText = formatResponseText(sanitized);
  contentDiv.innerHTML = formattedText;
  if (contentDiv.querySelector(".pythos-table-wrap")) {
    div.classList.add("has-table");
  }

  // If a graph was detected, instantiate the live canvas
  if (graphMatch) {
    const graphCard = contentDiv.querySelector(".msg-inline-graph-card");
    if (graphCard) {
      const exprToGraph = graphMatch[1].trim();
      graphCard.dataset.formula = exprToGraph;
      const canvas = document.createElement("canvas");
      canvas.className = "msg-graph-canvas";
      canvas.width = 360;
      canvas.height = 200;
      
      const freeParams = extractGraphFreeParams(exprToGraph);
      const paramScope = {};
      freeParams.forEach(p => { paramScope[p] = 1; });
      const hasTrig = /\b(?:sin|cos|tan)\b/i.test(exprToGraph);
      let currentTheta = hasTrig ? Math.PI / 4 : null;
      let ucOpen = false;

      const redrawCardGraph = () => renderInlineGraph(canvas, exprToGraph, {
        paramScope,
        highlightTheta: ucOpen ? currentTheta : null
      });

      const success = redrawCardGraph();
      if (success) {
        const infoRow = document.createElement("div");
        infoRow.className = "msg-graph-footer";

        const caption = document.createElement("div");
        caption.className = "msg-graph-caption";
        const labelPrefix = /=/.test(exprToGraph) ? "" : "f(x) = ";
        caption.innerHTML = `<strong>📈 Rendered Graph:</strong> <code>${labelPrefix}${escapeHtml(exprToGraph)}</code>`;

        const actionsWrap = document.createElement("div");
        actionsWrap.className = "msg-graph-actions";

        let ucWrap = null;
        if (hasTrig) {
          const ucToggleBtn = document.createElement("button");
          ucToggleBtn.type = "button";
          ucToggleBtn.className = "msg-graph-toggle-btn";
          ucToggleBtn.textContent = "Unit Circle";
          ucToggleBtn.title = "Toggle synchronized unit circle view";
          ucToggleBtn.setAttribute("aria-expanded", "false");

          ucWrap = document.createElement("div");
          ucWrap.className = "msg-graph-unit-circle-wrap";

          const ucCanvas = document.createElement("canvas");
          ucCanvas.width = 132;
          ucCanvas.height = 132;
          ucCanvas.style.borderRadius = "6px";
          ucCanvas.style.border = "1px solid var(--border-color)";

          const ucControls = document.createElement("div");
          ucControls.className = "msg-graph-uc-controls";
          const ucReadout = document.createElement("div");
          const ucSlider = document.createElement("input");
          ucSlider.type = "range";
          ucSlider.min = "0";
          ucSlider.max = String((2 * Math.PI).toFixed(4));
          ucSlider.step = "0.02";
          ucSlider.value = String(currentTheta.toFixed(4));

          const syncUc = () => {
            const deg = Math.round((currentTheta * 180) / Math.PI);
            ucReadout.innerHTML = `<strong>θ = ${currentTheta.toFixed(2)} rad (${deg}°)</strong><br>cos(θ) = ${Math.cos(currentTheta).toFixed(2)} · sin(θ) = ${Math.sin(currentTheta).toFixed(2)}`;
            renderSynchronizedUnitCircle(ucCanvas, currentTheta, exprToGraph, paramScope);
            redrawCardGraph();
          };
          ucSlider.addEventListener("input", () => {
            currentTheta = parseFloat(ucSlider.value);
            syncUc();
          });

          ucControls.appendChild(ucReadout);
          ucControls.appendChild(ucSlider);
          ucWrap.appendChild(ucCanvas);
          ucWrap.appendChild(ucControls);

          ucToggleBtn.addEventListener("click", () => {
            ucOpen = !ucOpen;
            ucWrap.classList.toggle("open", ucOpen);
            ucToggleBtn.classList.toggle("active", ucOpen);
            ucToggleBtn.setAttribute("aria-expanded", ucOpen ? "true" : "false");
            syncUc();
          });
          actionsWrap.appendChild(ucToggleBtn);
        }

        const openBtn = document.createElement("button");
        openBtn.className = "msg-graph-open-btn";
        openBtn.title = "Open and explore in the full Graph workspace";
        openBtn.innerHTML = `Open in Graph ↗`;
        openBtn.addEventListener("click", () => {
          const graphWin = document.getElementById("floatGraphWindow");
          const graphInput = document.getElementById("graphFuncInput");
          
          if (graphWin && graphInput) {
            openFloatingWindowById("floatGraphWindow", "toolGraphBtn");
            graphInput.value = exprToGraph;
            const plotBtn = document.getElementById("graphPlotBtn");
            if (plotBtn) setTimeout(() => plotBtn.click(), 30);
          }
        });
        actionsWrap.appendChild(openBtn);

        infoRow.appendChild(caption);
        infoRow.appendChild(actionsWrap);

        graphCard.appendChild(canvas);

        // Live Parameter Sliders (auto-detected free parameters like k, a, b, c)
        if (freeParams.length > 0) {
          const slidersBox = document.createElement("div");
          slidersBox.className = "msg-graph-sliders";
          freeParams.forEach((pName) => {
            const row = document.createElement("div");
            row.className = "msg-graph-slider-row";
            const lbl = document.createElement("label");
            lbl.textContent = `${pName} = 1.0`;
            const slider = document.createElement("input");
            slider.type = "range";
            slider.min = "-5";
            slider.max = "5";
            slider.step = "0.1";
            slider.value = "1";
            slider.setAttribute("aria-label", `Adjust parameter ${pName}`);
            slider.addEventListener("input", () => {
              const v = parseFloat(slider.value);
              paramScope[pName] = v;
              lbl.textContent = `${pName} = ${v.toFixed(1)}`;
              redrawCardGraph();
            });
            row.appendChild(lbl);
            row.appendChild(slider);
            slidersBox.appendChild(row);
          });
          graphCard.appendChild(slidersBox);
        }

        if (ucWrap) graphCard.appendChild(ucWrap);
        graphCard.appendChild(infoRow);
      } else {
        // If the expression was not a valid 2D scalar function, report failure explicitly
        const errorCard = document.createElement("div");
        errorCard.className = "msg-graph-error-card";
        errorCard.innerHTML = `<div style="padding: 10px 14px; background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 8px; color: #ef4444; font-size: 0.85rem; font-family: Inter, sans-serif;">
          <strong>⚠️ Unable to Render Graph:</strong> Could not plot mathematical expression <code>${escapeHtml(exprToGraph || "undefined")}</code>. Functions must be scalar single-variable expressions in <code>x</code>.
        </div>`;
        graphCard.replaceWith(errorCard);
      }
    }
  }

  // Parse helper for key-value viz token arguments (e.g. min=-5, max=5, interval=[-2, 3), points=[-2, 0, 3])
  function parseVizArgs(raw) {
    const config = {};
    if (!raw) return config;
    // Match keys followed by either [bracketed list/range] or unquoted values
    const parts = raw.split(/,\s*(?=[a-zA-Z0-9_]+[:=])/);
    for (const part of parts) {
      const idx = part.indexOf("=");
      const colIdx = part.indexOf(":");
      const splitIdx = idx !== -1 ? idx : colIdx;
      if (splitIdx !== -1) {
        const key = part.slice(0, splitIdx).trim().toLowerCase();
        let val = part.slice(splitIdx + 1).trim();
        // Array or interval format
        if (val.startsWith("[") && val.endsWith("]") && key !== "interval") {
          const inner = val.slice(1, -1).trim();
          config[key] = inner ? inner.split(",").map(s => s.trim()) : [];
        } else if (!isNaN(Number(val)) && val !== "") {
          config[key] = Number(val);
        } else {
          config[key] = val;
        }
      } else {
        // Positional type flag (e.g. "triangle", "bar")
        const trimmed = part.trim();
        if (trimmed && !config.type) config.type = trimmed;
      }
    }
    return config;
  }

  // If a Number Line was detected, instantiate the live canvas
  if (numberLineMatch) {
    const vizCard = contentDiv.querySelector('.msg-inline-viz-card[data-viz-type="numberline"]');
    if (vizCard) {
      const config = parseVizArgs(numberLineMatch[1]);
      const canvas = document.createElement("canvas");
      canvas.className = "msg-viz-canvas";
      canvas.width = 440;
      canvas.height = 100;

      const success = renderInlineNumberLine(canvas, config);
      if (success) {
        const infoRow = document.createElement("div");
        infoRow.className = "msg-viz-footer";
        const caption = document.createElement("div");
        caption.className = "msg-viz-caption";
        caption.innerHTML = `<strong>📏 Number Line:</strong> ${config.interval ? `<code>${escapeHtml(String(config.interval))}</code>` : `<code>[${escapeHtml(String(config.min !== undefined ? config.min : -5))}, ${escapeHtml(String(config.max !== undefined ? config.max : 5))}]</code>`}`;
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "msg-viz-badge msg-viz-interactive-btn";
        badge.title = "Explore interactive Number Line & Interval Model";
        badge.setAttribute("aria-label", "Open interactive Number Line inspector");
        badge.innerHTML = "📏 Number Line ↗";
        badge.addEventListener("click", () => {
          openNumberLineInspectorModal(config);
        });
        infoRow.appendChild(caption);
        infoRow.appendChild(badge);
        vizCard.appendChild(canvas);
        vizCard.appendChild(infoRow);
      } else {
        vizCard.remove();
      }
    }
  }

  // If Geometry was detected, instantiate the live canvas
  if (geometryMatch) {
    const vizCard = contentDiv.querySelector('.msg-inline-viz-card[data-viz-type="geometry"]');
    if (vizCard) {
      const config = parseVizArgs(geometryMatch[1]);
      const canvas = document.createElement("canvas");
      canvas.className = "msg-viz-canvas";
      canvas.width = 360;
      canvas.height = 200;

      const success = renderInlineGeometry(canvas, config);
      if (success) {
        const infoRow = document.createElement("div");
        infoRow.className = "msg-viz-footer";
        const caption = document.createElement("div");
        caption.className = "msg-viz-caption";
        const isTrigMode = !!(config.opp || config.adj || config.hyp || config.theta);
        caption.innerHTML = isTrigMode
          ? `<strong>📐 Right Triangle:</strong> <code>opposite=${escapeHtml(String(config.opp || config.a || 3))}, adjacent=${escapeHtml(String(config.adj || config.b || 4))}, hypotenuse=${escapeHtml(String(config.hyp || config.c || 5))} (angle θ at B)</code>`
          : `<strong>📐 Geometry:</strong> <code>${escapeHtml(String(config.type || "Triangle"))} (a=${escapeHtml(String(config.a !== undefined ? config.a : 3))}, b=${escapeHtml(String(config.b !== undefined ? config.b : 4))}, c=${escapeHtml(String(config.c !== undefined ? config.c : 5))})</code>`;
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "msg-viz-badge msg-viz-interactive-btn";
        badge.title = "Explore interactive Right Triangle & Trigonometry Model";
        badge.setAttribute("aria-label", "Open interactive Right Triangle & Trigonometry inspector");
        badge.innerHTML = "📐 Geometric Model ↗";
        badge.addEventListener("click", () => {
          openTrigInspectorModal(config);
        });
        infoRow.appendChild(caption);
        infoRow.appendChild(badge);
        vizCard.appendChild(canvas);
        vizCard.appendChild(infoRow);
      } else {
        vizCard.remove();
      }
    }
  }

  // If Chart was detected, instantiate the live canvas
  if (chartMatch) {
    const vizCard = contentDiv.querySelector('.msg-inline-viz-card[data-viz-type="chart"]');
    if (vizCard) {
      const config = parseVizArgs(chartMatch[1]);
      const canvas = document.createElement("canvas");
      canvas.className = "msg-viz-canvas";
      canvas.width = 380;
      canvas.height = 180;

      const success = renderInlineChart(canvas, config);
      if (success) {
        const infoRow = document.createElement("div");
        infoRow.className = "msg-viz-footer";
        const caption = document.createElement("div");
        caption.className = "msg-viz-caption";
        caption.innerHTML = `<strong>📊 Distribution:</strong> <code>${escapeHtml(String(config.title || "Data Chart"))}</code>`;
        const badge = document.createElement("button");
        badge.type = "button";
        badge.className = "msg-viz-badge msg-viz-interactive-btn";
        badge.title = "Explore interactive Distribution & Statistics Model";
        badge.setAttribute("aria-label", "Open interactive Chart and Statistics inspector");
        badge.innerHTML = "📊 Distribution ↗";
        badge.addEventListener("click", () => {
          openChartInspectorModal(config);
        });
        infoRow.appendChild(caption);
        infoRow.appendChild(badge);
        vizCard.appendChild(canvas);
        vizCard.appendChild(infoRow);
      } else {
        vizCard.remove();
      }
    }
  }

  // If Pythos Classical Visualization Engine Instruments were detected, validate and instantiate each one
  if (vizBlocks && vizBlocks.length > 0) {
    const vizContainers = contentDiv.querySelectorAll(".pythos-viz-instrument-container");
    vizBlocks.forEach((rawJson, idx) => {
      const vizContainer = vizContainers[idx];
      if (!vizContainer) return;

      const renderTruthfulFailure = (reason) => {
        let isTriangle = false;
        try {
          const parsed = JSON.parse(rawJson);
          if (parsed && (parsed.model === 'triangle' || parsed.model === 'trigonometry')) {
            isTriangle = true;
          }
        } catch (e) {}
        if (!isTriangle && rawJson) {
          isTriangle = /(?:\btriangle\b|\btrigonometr|\btheta\b|\bsin\b|\bcos\b|\btan\b)/i.test(rawJson);
        }
        const titleMsg = isTriangle ? '📐 Interactive Triangle Unavailable' : '⚠️ Interactive Visualization Unavailable';
        const bodyMsg = isTriangle
          ? "The interactive triangle isn't available right now, but I can still walk you through the triangle step by step. The verified mathematical solution below remains valid and accurate."
          : "The interactive visualization isn't available right now, but I can still walk you through the problem step by step. The verified mathematical solution below remains valid and accurate.";

        vizContainer.innerHTML = `
          <div class="viz-render-fail" role="alert" data-reason="${escapeHtml(String(reason))}">
            <div style="font-weight: 600; margin-bottom: 4px;">${titleMsg}</div>
            <div style="font-size: 0.85em; opacity: 0.95;">${bodyMsg}</div>
          </div>
        `;
      };

      try {
        const repaired = (window.PythosVizExtractor && typeof window.PythosVizExtractor.repairJsonEscapes === 'function')
          ? window.PythosVizExtractor.repairJsonEscapes(rawJson)
          : rawJson;
        const parsedSpec = JSON.parse(repaired);
        const protocol = window.PythosVizProtocol;
        const renderer = window.PythosVizRenderer;

        if (protocol && renderer) {
          const validation = protocol.validateVisualizationSpec(parsedSpec);
          if (validation.valid) {
            const spec = validation.spec;
            const isWideInstrument = (spec.type === "PHYSICS" || spec.type === "INTERACTIVE" || (spec.variables && Object.keys(spec.variables).length >= 2));
            if (isWideInstrument) {
              div.classList.add("has-wide-viz");
              vizContainer.classList.add("pythos-viz-wide");
            }
            const renderedSuccessfully = renderer.renderInstrument(vizContainer, spec);
            if (!renderedSuccessfully) {
              renderTruthfulFailure(`Render initialization failed for model "${spec.model}"`);
            }
          } else {
            renderTruthfulFailure(`Schema Validation Error: ${validation.error}`);
          }
        } else {
          // Fallback if engine scripts are still loading
          setTimeout(() => {
            const proto = window.PythosVizProtocol;
            const rend = window.PythosVizRenderer;
            if (proto && rend) {
              const val = proto.validateVisualizationSpec(parsedSpec);
              if (val.valid) {
                const spec = val.spec;
                const isWide = (spec.type === "PHYSICS" || spec.type === "INTERACTIVE" || (spec.variables && Object.keys(spec.variables).length >= 2));
                if (isWide) {
                  div.classList.add("has-wide-viz");
                  vizContainer.classList.add("pythos-viz-wide");
                }
                const success = rend.renderInstrument(vizContainer, spec);
                if (!success) {
                  renderTruthfulFailure(`Render initialization failed for model "${spec.model}"`);
                }
              } else {
                renderTruthfulFailure(`Schema Validation Error: ${val.error}`);
              }
            } else {
              renderTruthfulFailure("Visualization runtime components are unavailable");
            }
          }, 200);
        }
      } catch (err) {
        console.warn("[VIZ INSTRUMENT PARSE ERROR]:", err.message);
        renderTruthfulFailure(`Malformed JSON specification: ${err.message}`);
      }
    });
  }

  // Safe Withholding Secondary Control: "Why do I need more information?"
  const isWithheld = Boolean(metadata.withheld) || metadata.verificationState === "WITHHELD" || (role === "assistant" && typeof text === "string" && text.includes("I need a little more information to solve this problem"));

  // 4-State Trust System: calm trust spec for bottom-right pill & expandable audit panel (no top emergency banner)
  const trustBannerSpec = (metadata.verificationSummary && metadata.verificationSummary.trustBanner) || null;

  if (role === "assistant" && isWithheld) {
    const detailsEl = document.createElement("details");
    detailsEl.className = "pythos-withholding-details";

    const reasonKey = metadata.withholdingReason || "CLAIM_NOT_VERIFIED";
    const fallbackConfig = (typeof CLIENT_WITHHOLDING_EXPLANATIONS !== "undefined" && CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey])
      ? CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey]
      : CLIENT_WITHHOLDING_EXPLANATIONS.CLAIM_NOT_VERIFIED;

    const rawDetails = (metadata.withholdingDetails && typeof metadata.withholdingDetails === "object" && !Array.isArray(metadata.withholdingDetails))
      ? metadata.withholdingDetails
      : {};
    const details = {
      cause: (typeof rawDetails.cause === "string" && rawDetails.cause.trim()) ? rawDetails.cause : fallbackConfig.cause,
      help: (typeof rawDetails.help === "string" && rawDetails.help.trim()) ? rawDetails.help : fallbackConfig.help,
      nextStep: (typeof rawDetails.nextStep === "string" && rawDetails.nextStep.trim()) ? rawDetails.nextStep : fallbackConfig.nextStep
    };

    // Context-appropriate summary and section titles
    let summaryTitle = "Why couldn't this be verified?";
    let secondSectionLabel = "Why couldn't this be verified?";

    if (reasonKey === "MISSING_INFORMATION") {
      summaryTitle = "Why do I need more information?";
      secondSectionLabel = "What information would help";
    } else if (reasonKey === "AMBIGUOUS_PROBLEM") {
      summaryTitle = "Why does this need clarification?";
      secondSectionLabel = "What clarification would help";
    } else if (reasonKey === "IMAGE_UNVERIFIABLE") {
      summaryTitle = "Why couldn't the diagram be verified?";
      secondSectionLabel = "What would help";
    } else if (reasonKey === "UNDEFINED_EXPRESSION") {
      summaryTitle = "Why is this expression undefined?";
      secondSectionLabel = "Mathematical explanation";
    } else if (reasonKey === "PROMPT_CLAIM_MISMATCH") {
      summaryTitle = "Why couldn't this be verified?";
      secondSectionLabel = "Equation alignment check";
    } else if (reasonKey === "INFRASTRUCTURE_FAILURE" || reasonKey === "DUAL_PROVIDER_FAILURE") {
      summaryTitle = "Why was verification interrupted?";
      secondSectionLabel = "Service status";
    } else if (reasonKey === "MALFORMED_SYNTAX") {
      summaryTitle = "Why did the formatting look weird?";
      secondSectionLabel = "How to fix the notation";
    } else if (reasonKey === "UNSUPPORTED_PROBLEM") {
      summaryTitle = "Why isn't this topic verified yet?";
      secondSectionLabel = "What Pythos can verify";
    }

    detailsEl.setAttribute("aria-label", summaryTitle);

    const summaryEl = document.createElement("summary");
    summaryEl.className = "pythos-withholding-summary";
    summaryEl.innerHTML = `<span style="font-size: 0.95em;">🔍</span> <span>${escapeHtml(summaryTitle)}</span>`;

    const bodyEl = document.createElement("div");
    bodyEl.className = "pythos-withholding-body";

    bodyEl.innerHTML = `
      <div class="pythos-withholding-section">
        <span class="pythos-withholding-label">What prevented a verified answer</span>
        <span class="pythos-withholding-text">${escapeHtml(details.cause || fallbackConfig.cause)}</span>
      </div>
      <div class="pythos-withholding-section">
        <span class="pythos-withholding-label">${escapeHtml(secondSectionLabel)}</span>
        <span class="pythos-withholding-text">${escapeHtml(details.help || fallbackConfig.help)}</span>
      </div>
      <div class="pythos-withholding-section">
        <span class="pythos-withholding-label">What you can do next</span>
        <span class="pythos-withholding-text">${escapeHtml(details.nextStep || fallbackConfig.nextStep)}</span>
      </div>
    `;

    detailsEl.appendChild(summaryEl);
    detailsEl.appendChild(bodyEl);
    contentDiv.appendChild(detailsEl);

    // Feature 1: One-Click Suggested Equation Actions when server provides safe suggestedFix
    const rawSuggestedFix = typeof rawDetails.suggestedFix === "string" ? rawDetails.suggestedFix.trim() : "";
    const isSafeSuggestedFix = Boolean(rawSuggestedFix && rawSuggestedFix.length <= 500 && !/[<>]/.test(rawSuggestedFix));
    if (isSafeSuggestedFix) {
      const fixActionsRow = document.createElement("div");
      fixActionsRow.className = "pythos-suggested-fix-actions";

      const solveBtn = document.createElement("button");
      solveBtn.type = "button";
      solveBtn.className = "pythos-suggested-fix-btn pythos-suggested-fix-solve";
      solveBtn.textContent = "Solve Suggested Equation";
      solveBtn.setAttribute("aria-label", `Solve suggested equation: ${rawSuggestedFix}`);
      solveBtn.addEventListener("click", () => {
        if (!input || isProcessing) return;
        formattingUndoSnapshot = null;
        input.value = rawSuggestedFix;
        if (typeof autoResizeInput === "function") autoResizeInput();
        if (typeof syncInputOverlay === "function") syncInputOverlay();
        renderInputPreview();
        if (typeof addToPromptHistory === "function") addToPromptHistory(rawSuggestedFix);
        askPythos(rawSuggestedFix);
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "pythos-suggested-fix-btn pythos-suggested-fix-edit";
      editBtn.textContent = "Edit in Input";
      editBtn.setAttribute("aria-label", `Load suggested equation into editor: ${rawSuggestedFix}`);
      editBtn.addEventListener("click", () => {
        if (!input) return;
        formattingUndoSnapshot = null;
        input.value = rawSuggestedFix;
        if (typeof autoResizeInput === "function") autoResizeInput();
        if (typeof syncInputOverlay === "function") syncInputOverlay();
        renderInputPreview();
        input.focus();
        if (typeof input.scrollIntoView === "function") {
          input.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }
      });

      fixActionsRow.appendChild(solveBtn);
      fixActionsRow.appendChild(editBtn);
      contentDiv.appendChild(fixActionsRow);
    }
  }

  // Feature 4: Authoritative Verification Trust metadata (rendered via upgraded bottom Trust badge)
  const trustReport = metadata.verificationSummary && metadata.verificationSummary.trustReport;
  const hasTrustReport =
    role === "assistant" &&
    !isWithheld &&
    metadata.verificationState !== "WITHHELD" &&
    metadata.verificationState !== "UNVERIFIED_CONCEPTUAL" &&
    trustReport &&
    (trustReport.badgeLevel === "VERIFIED" || trustReport.badgeLevel === "PARTIAL") &&
    Array.isArray(trustReport.checks) &&
    trustReport.checks.length > 0;
  const isFullVerifiedTrust =
    Boolean(hasTrustReport) &&
    trustReport.badgeLevel === "VERIFIED" &&
    trustReport.showFullVerifiedBadge === true;

  // Feature 3: Structured Contextual Tool Handoff Row
  if (role === "assistant" && metadata.handoffContract && Array.isArray(metadata.handoffContract.tools) && metadata.handoffContract.tools.length > 0) {
    renderContextualHandoffRow(contentDiv, metadata.handoffContract);
  }

  // Feature 7: Progressive Tutor Mode Follow-up Controls (Next Hint / Show Full Solution)
  if (role === "assistant" && metadata.isTutorHint && !isWithheld) {
    const tutorRow = document.createElement("div");
    tutorRow.className = "pythos-tutor-actions";

    const nextHintBtn = document.createElement("button");
    nextHintBtn.type = "button";
    nextHintBtn.className = "pythos-tutor-btn";
    nextHintBtn.textContent = "💡 Next Hint";
    nextHintBtn.addEventListener("click", () => {
      if (isProcessing) return;
      const hintPrompt = "Give me the next verified hint or single step without revealing the final answer yet.";
      if (typeof addToPromptHistory === "function") addToPromptHistory(hintPrompt);
      askPythos(hintPrompt);
    });

    const revealBtn = document.createElement("button");
    revealBtn.type = "button";
    revealBtn.className = "pythos-tutor-btn";
    revealBtn.textContent = "🔓 Show Full Solution";
    revealBtn.addEventListener("click", () => {
      if (isProcessing) return;
      const revealPrompt = "Reveal the complete verified solution and final answer.";
      if (typeof addToPromptHistory === "function") addToPromptHistory(revealPrompt);
      askPythos(revealPrompt);
    });

    tutorRow.appendChild(nextHintBtn);
    tutorRow.appendChild(revealBtn);
    contentDiv.appendChild(tutorRow);
  }

  div.appendChild(contentDiv);


  // Action buttons container (Copy + optional Report a Problem)
  const actionRow = document.createElement("div");
  actionRow.className = "msg-actions";

  const resolveReportQuestion = () => {
    if (metadata.question) return metadata.question;
    let prev = div.previousElementSibling;
    while (prev) {
      if (prev.classList && prev.classList.contains("user")) {
        const bodyEl = prev.querySelector(".msg-content");
        if (bodyEl && bodyEl.textContent.trim()) return bodyEl.textContent.trim();
      }
      prev = prev.previousElementSibling;
    }
    const lastUser = [...messages].reverse().find(m => m && m.role === "user");
    return lastUser?.content || "";
  };

  // Report button (Priority 1 & 6) — only for assistant responses and when feature flag is active
  if (role === "assistant" && reportingEnabled) {
    const reportBtn = document.createElement("button");
    reportBtn.className = "msg-report-btn";
    reportBtn.title = "Report a Problem with this response";
    reportBtn.setAttribute("aria-label", "Report a Problem with this response");
    reportBtn.innerHTML = `🐞 <span>Report</span>`;
    reportBtn.addEventListener("click", () => {
      openReportModal({
        response: text,
        question: resolveReportQuestion(),
        claims: metadata.claims || [],
        verification: metadata.verification || [],
        model: metadata.model || "pythos:latest"
      });
    });
    actionRow.appendChild(reportBtn);
  }

  // Copy button for easy clipboard copying
  const copyBtn = document.createElement("button");
  copyBtn.className = "msg-copy-btn";
  copyBtn.title = "Copy message";
  copyBtn.setAttribute("aria-label", "Copy message text to clipboard");
  copyBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
  copyBtn.addEventListener("click", () => {
    navigator.clipboard.writeText(text);
    copyBtn.innerHTML = `<span style="font-size:10px; color:#166534;">✓</span>`;
    setTimeout(() => {
      copyBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`;
    }, 1500);
  });
  actionRow.appendChild(copyBtn);

  if (role === "assistant") {
    // Thumbs Feedback Buttons
    const thumbsUpBtn = document.createElement("button");
    thumbsUpBtn.className = "msg-feedback-btn msg-thumbs-up";
    thumbsUpBtn.title = "Helpful / Understood";
    thumbsUpBtn.setAttribute("aria-label", "Mark explanation helpful");
    thumbsUpBtn.innerHTML = "👍";

    const thumbsDownBtn = document.createElement("button");
    thumbsDownBtn.className = "msg-feedback-btn msg-thumbs-down";
    thumbsDownBtn.title = "Confusing or needs more explanation";
    thumbsDownBtn.setAttribute("aria-label", "Report confusion or problem");
    thumbsDownBtn.innerHTML = "👎";

    thumbsUpBtn.addEventListener("click", () => {
      thumbsUpBtn.classList.toggle("active");
      thumbsDownBtn.classList.remove("active");
    });

    thumbsDownBtn.addEventListener("click", () => {
      thumbsDownBtn.classList.toggle("active");
      thumbsUpBtn.classList.remove("active");
      if (typeof openReportModal === "function") {
        openReportModal({
          response: text,
          question: resolveReportQuestion(),
          claims: metadata.claims || [],
          verification: metadata.verification || [],
          model: metadata.model || "pythos:latest"
        });
      }
    });

    actionRow.appendChild(thumbsUpBtn);
    actionRow.appendChild(thumbsDownBtn);
  }

  // Unified Verification Trust & Audit Badge (Bottom-Right Pill across Verified / Partially Verified / Unverified)
  const auditSteps = Array.isArray(metadata.verificationAudit) ? metadata.verificationAudit : [];
  const isUnverifiedMathState =
    role === "assistant" &&
    !isWithheld &&
    metadata.verificationState === "UNVERIFIED";
  const isPartialMathState =
    role === "assistant" &&
    !isWithheld &&
    metadata.verificationState === "PARTIALLY_VERIFIED";
  if (role === "assistant" && !isWithheld && (hasTrustReport || auditSteps.length > 0 || isUnverifiedMathState || isPartialMathState)) {
    const verifiedCount = auditSteps.filter(s => s.verdict === "VERIFIED").length;
    const unknownCount = auditSteps.filter(s => s.verdict === "UNKNOWN").length;
    const rejectedCount = auditSteps.filter(s => s.verdict !== "VERIFIED" && s.verdict !== "UNKNOWN").length;
    const totalCount = auditSteps.length;

    const isFullyVerified = totalCount > 0 && verifiedCount === totalCount && unknownCount === 0 && rejectedCount === 0 && !isPartialMathState && !isUnverifiedMathState;
    const isPartiallyVerified = isPartialMathState || (!isFullyVerified && !isUnverifiedMathState && verifiedCount > 0 && unknownCount > 0 && rejectedCount === 0);
    const isPureUnverified = !isFullyVerified && !isPartiallyVerified && (isUnverifiedMathState || (totalCount > 0 && verifiedCount === 0 && unknownCount > 0 && rejectedCount === 0));

    const auditBtn = document.createElement("button");
    auditBtn.type = "button";
    auditBtn.className = "msg-audit-btn";
    auditBtn.setAttribute("aria-expanded", "false");

    const badgeSummaryCount = (metadata.verificationSummary && typeof metadata.verificationSummary.verifiedCount === "number")
      ? metadata.verificationSummary.verifiedCount
      : verifiedCount;
    const badgeSummaryTotal = (metadata.verificationSummary && typeof metadata.verificationSummary.totalCount === "number" && metadata.verificationSummary.totalCount > 0)
      ? metadata.verificationSummary.totalCount
      : totalCount;

    if (hasTrustReport && isFullVerifiedTrust) {
      const summaryLabel = trustReport.badgeLabel || "Verified";
      auditBtn.classList.add("is-verified");
      auditBtn.title = "Click to inspect Proof Audit certificate and verified steps";
      auditBtn.setAttribute("aria-label", `Inspect ${summaryLabel}`);
      auditBtn.innerHTML = `✓ <span>${escapeHtml(summaryLabel)}</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    } else if (isFullyVerified) {
      auditBtn.classList.add("is-verified");
      auditBtn.title = "Click to inspect Proof Audit certificate and verified steps";
      auditBtn.setAttribute("aria-label", "Inspect derivation verification audit steps");
      const stepLabel = totalCount === 1 ? "1 step" : `${totalCount} steps`;
      auditBtn.innerHTML = `✓ <span>Verified (${stepLabel})</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    } else if (hasTrustReport && isPartiallyVerified) {
      const summaryLabel = trustReport.badgeLabel || `Partially Verified (${badgeSummaryCount}/${badgeSummaryTotal} checks)`;
      auditBtn.classList.add("is-partial");
      auditBtn.title = "Some steps verified; inspect checks and double-check the final result";
      auditBtn.setAttribute("aria-label", `Inspect ${summaryLabel}`);
      auditBtn.innerHTML = `○ <span>${escapeHtml(summaryLabel)}</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    } else if (isPartiallyVerified) {
      auditBtn.classList.add("is-partial");
      auditBtn.title = "Some steps verified; inspect derivation and double-check the final result";
      auditBtn.setAttribute("aria-label", "Inspect partial verification details");
      const partialText = badgeSummaryTotal > 0
        ? `Partially Verified (${badgeSummaryCount}/${badgeSummaryTotal} checks)`
        : "Partially Verified";
      auditBtn.innerHTML = `○ <span>${partialText}</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    } else if (isPureUnverified) {
      auditBtn.classList.add("is-unverified");
      auditBtn.title = "No errors detected, though not independently verified — double-check before using";
      auditBtn.setAttribute("aria-label", "Inspect unverified notice and double-check details");
      const unverifiedLabel = (trustBannerSpec && trustBannerSpec.badgeLabel) || "Unverified · Double-check";
      auditBtn.innerHTML = `○ <span>${escapeHtml(unverifiedLabel)}</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    } else {
      auditBtn.classList.add("is-partial");
      auditBtn.title = "Inspect derivation verification audit steps";
      auditBtn.setAttribute("aria-label", "Inspect derivation verification audit steps");
      auditBtn.innerHTML = `○ <span>Verification Audit (${verifiedCount} verified, ${unknownCount} unknown, ${rejectedCount} rejected)</span><span class="msg-audit-chevron" aria-hidden="true">▾</span>`;
    }

    // Expandable Verification Panel (rendered below actionRow, toggled on click)
    const panelStateClass = (isFullVerifiedTrust || isFullyVerified)
      ? "is-verified"
      : (isPureUnverified ? "is-unverified" : "is-partial");
    const auditPanel = document.createElement("div");
    auditPanel.className = `pythos-audit-panel ${panelStateClass}`;
    auditPanel.style.display = "none";

    const isPositiveStatus = Boolean(isFullVerifiedTrust || isFullyVerified);
    const headerColor = isPositiveStatus ? "#15803d" : "#b45309";
    const headerTitle = (hasTrustReport && isFullVerifiedTrust)
      ? `✓ ${escapeHtml(trustReport.badgeLabel || "Verified")}`
      : (isFullyVerified
          ? "✓ Verified Derivation Audit"
          : (isPartiallyVerified
              ? `○ ${escapeHtml((hasTrustReport && trustReport.badgeLabel) || (trustBannerSpec && trustBannerSpec.title) || "Partially Verified — Double-Check Final Result")}`
              : (isPureUnverified
                  ? `○ ${escapeHtml((trustBannerSpec && trustBannerSpec.title) || "Unverified — Double-Check Before Using")}`
                  : "○ Derivation Verification Audit")));

    const countSummaryText = totalCount > 0
      ? `(${verifiedCount} verified, ${unknownCount} unknown, ${rejectedCount} rejected of ${totalCount})`
      : "";

    let panelHtml = `<div style="font-size:0.76rem; font-weight:600; color:${headerColor}; margin-bottom:6px; display:flex; flex-wrap:wrap; align-items:center; gap:4px 6px;"><span>${headerTitle}</span>`
      + (countSummaryText ? `<span style="font-size:0.7rem; color:var(--text-muted); font-weight:normal;">${countSummaryText}</span>` : "")
      + `</div>`;

    // Phase C Proof Audit Engine, CAS Scratchpad, Adversarial Guard & Preserved Domain Chips
    const pa = metadata.proofAudit || {};
    const paEngines = Array.isArray(pa.engines) && pa.engines.length > 0
      ? pa.engines
      : [...new Set(auditSteps.map(s => s && s.engine).filter(Boolean))];
    const paTools = Array.isArray(pa.casScratchpadTools) && pa.casScratchpadTools.length > 0
      ? pa.casScratchpadTools
      : (Array.isArray(metadata.casScratchpadTools) ? metadata.casScratchpadTools : []);
    const paGuards = Array.isArray(pa.adversarialGuards) && pa.adversarialGuards.length > 0
      ? pa.adversarialGuards
      : (Array.isArray(metadata.adversarialGuards) ? metadata.adversarialGuards : []);
    const paDomains = Array.isArray(pa.domainRestrictions) && pa.domainRestrictions.length > 0
      ? pa.domainRestrictions
      : (Array.isArray(metadata.handoffContract?.domainRestrictions) ? metadata.handoffContract.domainRestrictions : []);

    const enginePretty = {
      sympy: "SymPy CAS",
      mathjs: "Math.js Exact",
      deterministic_ratio: "Ratio/Parametric Verifier",
      deterministic: "Deterministic Verifier"
    };
    const guardPretty = {
      ANTI_SYCOPHANCY: "Anti-Sycophancy Guard",
      UNDERDETERMINED_PROBLEM: "Underdetermined Guard",
      FALSE_PREMISE: "False-Premise Refuted",
      PROOF_VALIDITY_AUDIT: "Proof-Validity Audit"
    };
    const chipItems = [];
    paEngines.forEach(eng => chipItems.push(`<span class="pythos-audit-chip is-engine">⚙ ${escapeHtml(enginePretty[eng] || eng)}</span>`));
    if (paTools.length > 0) {
      chipItems.push(`<span class="pythos-audit-chip is-scratchpad">🧮 CAS Scratchpad: ${escapeHtml(paTools.map(t => t.replace(/_/g, " ")).join(", "))}</span>`);
    }
    paGuards.forEach(g => chipItems.push(`<span class="pythos-audit-chip is-guard">🛡 ${escapeHtml(guardPretty[g] || g)}</span>`));
    if (paDomains.length > 0) {
      chipItems.push(`<span class="pythos-audit-chip is-domain">⚠ Domain: ${escapeHtml(paDomains.slice(0, 4).join(", "))}</span>`);
    }
    if (chipItems.length > 0) {
      panelHtml += `<div class="pythos-audit-chips">${chipItems.join("")}</div>`;
    }

    if (hasTrustReport) {
      if (trustReport.isNumericalOnly) {
        panelHtml += `<div class="pythos-trust-item-detail" style="margin-bottom:6px;">Verification level: Numerical confirmation within solver precision tolerance (not a symbolic proof).</div>`;
      } else if (!isFullVerifiedTrust && (metadata.verificationSummary?.disclosure || trustBannerSpec?.body)) {
        panelHtml += `<div class="pythos-trust-item-detail" style="margin-bottom:6px;">${escapeHtml(metadata.verificationSummary?.disclosure || trustBannerSpec?.body)}</div>`;
      }
      let checksHtml = "";
      trustReport.checks.forEach((chk) => {
        if (!chk || !chk.label) return;
        checksHtml += `<div class="pythos-trust-item"><span class="pythos-trust-item-label">• ${escapeHtml(chk.label)}</span>`
          + (chk.detail ? `<span class="pythos-trust-item-detail">${escapeHtml(chk.detail)}</span>` : "")
          + `</div>`;
      });
      if (checksHtml) {
        panelHtml += `<div class="pythos-trust-checks">${checksHtml}</div>`;
      }
    } else if (isPartiallyVerified || isPureUnverified) {
      const calmNote =
        metadata.verificationSummary?.disclosure ||
        (trustBannerSpec && trustBannerSpec.body) ||
        (isPartiallyVerified
          ? `Confirmed ${badgeSummaryCount || "some"} intermediate step(s), while remaining step(s) could not be independently checked by CAS—please double-check the final result.`
          : "No errors were detected, though our automated checker couldn't independently confirm the result—please double-check before using.");
      panelHtml += `<div class="pythos-trust-item-detail" style="margin-bottom:6px;">${escapeHtml(calmNote)}</div>`;
    }

    if (auditSteps.length > 0) {
      let stepsHtml = "";
      auditSteps.forEach(step => {
        const isStepOk = step.verdict === "VERIFIED";
        const isStepUnknown = step.verdict === "UNKNOWN";
        const icon = isStepOk ? "✅" : (isStepUnknown ? "⚠️" : "❌");
        const engineLabel = escapeHtml(step.verificationMethod || step.engine || "verified");
        const expr = escapeHtml(step.expressionEvaluated || step.rawClaim || "");
        const expected = step.checkedState && step.checkedState.expected !== null && step.checkedState.expected !== undefined ? escapeHtml(String(step.checkedState.expected)) : "";
        const proposed = step.checkedState && step.checkedState.proposed !== null && step.checkedState.proposed !== undefined ? escapeHtml(String(step.checkedState.proposed)) : "";
        const domain = step.assumptions && step.assumptions.domain ? escapeHtml(String(step.assumptions.domain)) : "real";
        const discrepancy = step.checkedState && step.checkedState.discrepancy !== null && step.checkedState.discrepancy !== undefined ? escapeHtml(String(step.checkedState.discrepancy)) : "";

        let metaHtml = `<span><strong>Assumptions:</strong> ${domain} domain</span>`;
        if (expected) metaHtml += `<span><strong>Expected:</strong> ${expected}</span>`;
        if (proposed && proposed !== expected) metaHtml += `<span><strong>Proposed:</strong> ${proposed}</span>`;
        if (discrepancy && discrepancy !== "0") metaHtml += `<span style="color:#dc2626;"><strong>Diff:</strong> ${discrepancy}</span>`;

        let stepInner = `<div class="pythos-audit-step-header">`
          + `<span>${icon} Step ${step.stepIndex + 1} (${escapeHtml(step.verdict)})</span>`
          + `<span style="font-size:0.72rem; color:var(--text-muted); font-family:monospace;">${engineLabel}</span>`
          + `</div>`
          + `<div class="pythos-audit-step-expr">${expr}</div>`
          + `<div class="pythos-audit-step-meta">${metaHtml}</div>`;

        if (step.rejectionRationale) {
          const rationaleColor = isStepUnknown ? "#b45309" : "#dc2626";
          stepInner += `<div style="font-size:0.75rem; color:${rationaleColor}; margin-top:2px;">${escapeHtml(step.rejectionRationale)}</div>`;
        }
        stepsHtml += `<div class="pythos-audit-step">${stepInner}</div>`;
      });

      if (hasTrustReport) {
        const stepLabel = totalCount === 1 ? "1 step" : `${totalCount} steps`;
        panelHtml += `<details class="pythos-audit-steps-details"><summary>Inspect step-by-step derivation (${stepLabel})</summary><div class="pythos-audit-body">${stepsHtml}</div></details>`;
      } else {
        panelHtml += `<div class="pythos-audit-body">${stepsHtml}</div>`;
      }
    }

    panelHtml += `<div class="pythos-audit-footer"><button type="button" class="pythos-audit-copy-btn">📋 Copy Proof Certificate</button></div>`;

    auditPanel.innerHTML = panelHtml;

    const copyCertBtn = auditPanel.querySelector(".pythos-audit-copy-btn");
    if (copyCertBtn) {
      copyCertBtn.addEventListener("click", async () => {
        const certLines = [
          `Pythos Proof Audit Certificate (${metadata.verificationState || "VERIFIED"})`,
          `Checks: ${verifiedCount} verified, ${unknownCount} unknown, ${rejectedCount} rejected (${totalCount} total)`,
          paEngines.length ? `Engines: ${paEngines.join(", ")}` : null,
          paTools.length ? `CAS Scratchpad: ${paTools.join(", ")}` : null,
          paGuards.length ? `Safeguards: ${paGuards.join(", ")}` : null,
          paDomains.length ? `Domain Restrictions: ${paDomains.join(", ")}` : null,
          ...auditSteps.map(s => `  [${s.verdict}] Step ${s.stepIndex + 1} (${s.claimType || s.engine || "check"}): ${s.expressionEvaluated || s.rawClaim || ""}`)
        ].filter(Boolean).join("\n");
        try {
          await navigator.clipboard.writeText(certLines);
          copyCertBtn.textContent = "✓ Certificate Copied";
          setTimeout(() => { copyCertBtn.textContent = "📋 Copy Proof Certificate"; }, 1800);
        } catch (_) {}
      });
    }

    auditBtn.addEventListener("click", () => {
      const isVisible = auditPanel.style.display !== "none";
      auditPanel.style.display = isVisible ? "none" : "block";
      auditBtn.classList.toggle("active", !isVisible);
      auditBtn.setAttribute("aria-expanded", isVisible ? "false" : "true");
    });

    // Place upgraded Trust badge cleanly in right-aligned actionRow
    actionRow.insertBefore(auditBtn, actionRow.firstChild);
    div.appendChild(auditPanel);
  }

  div.appendChild(actionRow);

  // Pre-render math and attach accessibility attributes in memory before mounting to visible DOM
  renderMath(contentDiv);
  output.appendChild(div);

  // Viewport Scroll Policy:
  // - For user messages: scroll to bottom so the student sees their submitted question.
  // - For assistant messages: align viewport to the TOP of the assistant response,
  //   allowing the student to read from the beginning rather than jumping to the bottom.
  if (role === "user") {
    isUserScrolledUp = false;
    scrollToChatBottom(false);
  } else if (role === "assistant") {
    // If user has manually scrolled up to read older context, preserve their position.
    // Otherwise, position viewport at the top of this new assistant response.
    if (!isUserScrolledUp) {
      scrollToMessageTop(div, false);
    }
  }
}

function bindWelcomeCardChips(card) {
  if (!card) return;
  card.querySelectorAll(".starter-chip").forEach(chip => {
    if (chip.dataset.bound === "true") return;
    chip.dataset.bound = "true";
    chip.addEventListener("click", () => {
      const promptText = chip.getAttribute("data-prompt");
      if (promptText && input) {
        input.value = promptText;
        autoResizeInput();
        input.focus();
        if (typeof askPythos === "function" && !isProcessing) {
          addToPromptHistory(promptText);
          askPythos(promptText);
        }
      }
    });
  });
}

function renderWelcomeCard() {
  const existing = document.getElementById("welcomeOracleCard");
  if (existing && output && !output.querySelector(".message")) {
    bindWelcomeCardChips(existing);
    return;
  }
  if (existing) existing.remove();

  const card = document.createElement("div");
  card.id = "welcomeOracleCard";
  card.className = "welcome-oracle-card";
  card.setAttribute("role", "region");
  card.setAttribute("aria-label", "Welcome to Pythos Oracle");
  card.innerHTML = `
    <img src="assets/pythos_avatar.jpg" alt="Pythos Oracle" class="welcome-oracle-avatar" width="56" height="56" fetchpriority="high" />
    <h2 class="welcome-oracle-title">Welcome to Pythos</h2>
    <p class="welcome-oracle-desc">
      Free AI mathematics &amp; physics education backed by multiple checks for accuracy.
      Work through derivations, check your homework, or explore concepts step-by-step.
      <br><a href="validation/" style="color:var(--primary-color); text-decoration:underline; font-size:0.85rem;">View our public mathematical validation record &rarr;</a>
    </p>
    <div class="starter-prompts-title">Try a starter problem:</div>
    <div class="starter-chips-wrap">
      <button type="button" class="starter-chip" data-prompt="Help me solve: x^2 - 5x + 6 = 0">
        <span>📐 Help me solve: x² - 5x + 6 = 0</span>
      </button>
      <button type="button" class="starter-chip" data-prompt="Why is d/dx ln(x) = 1/x?">
        <span>∫ Why is d/dx ln(x) = 1/x?</span>
      </button>
      <button type="button" class="starter-chip" data-prompt="Explain how to find projectile range.">
        <span>🚀 Explain how to find projectile range.</span>
      </button>
      <button type="button" class="starter-chip" data-prompt="Graph f(x) = x^3 - 3x">
        <span>📈 Graph f(x) = x³ - 3x</span>
      </button>
    </div>
  `;

  bindWelcomeCardChips(card);
  output.appendChild(card);
}

function clearChatUI() {
  const existingWelcome = document.getElementById("welcomeOracleCard");
  const hasMessagesInDom = output && output.querySelector(".message");
  if (existingWelcome && !hasMessagesInDom && messages.length === 0) {
    bindWelcomeCardChips(existingWelcome);
  } else {
    output.innerHTML = "";
    renderWelcomeCard();
  }
  messages = [];
  acknowledgedFormattingWarnings = [];
  formattingUndoSnapshot = null;
  // Clear the preview
  const preview = document.getElementById("mathPreview");
  if (preview) preview.style.display = "none";
  // Reset transient image attachments
  pendingImages = [];
  if (typeof imageFileInput !== "undefined" && imageFileInput) {
    imageFileInput.value = "";
  }
  if (typeof updatePendingImagesUI === "function") {
    updatePendingImagesUI();
  }
}

// =====================================
// // FIREBASE AUTHENTICATION
//
// =====================================
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");
const userInfo = document.getElementById("userInfo");
const userName = document.getElementById("userName");
const userAvatar = document.getElementById("userAvatar");

loginBtn.addEventListener("click", async () => {
  try {
    await ensureFirebaseInitialized();
    const provider = new GoogleAuthProvider();
    await signInWithPopup(auth, provider);
  } catch (error) {
    if (error && (error.code === "auth/popup-closed-by-user" || error.code === "auth/cancelled-popup-request")) return;
    console.error("Login failed", error);
    alert("Authentication failed.");
  }
});

export function clearPythosClientStorage({ preserveTheme = false, storage = (typeof localStorage !== "undefined" ? localStorage : null) } = {}) {
  if (!storage) return [];
  const removedKeys = [];
  try {
    const keysToRemove = [];
    const len = typeof storage.length === "number" ? storage.length : 0;
    const allKeys = new Set();
    for (let i = 0; i < len; i++) {
      const k = storage.key(i);
      if (k) allKeys.add(k);
    }
    Object.keys(storage).forEach(k => allKeys.add(k));

    for (const key of allKeys) {
      if (/^(pythos[_-]|lanzar[_-])/i.test(key)) {
        if (preserveTheme && /^(pythos[_-]theme)$/i.test(key)) {
          continue;
        }
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      storage.removeItem(key);
      removedKeys.push(key);
    }
  } catch (_) {}
  return removedKeys;
}
if (typeof window !== "undefined") {
  window.clearPythosClientStorage = clearPythosClientStorage;
}

logoutBtn.addEventListener("click", async () => {
  try {
    const provider = await getLanzarIdProvider().catch(() => window.lanzarIdAuthProvider || null);
    if (provider && typeof provider.signOut === "function") {
      await provider.signOut({ preserveTheme: true });
    } else {
      clearPythosClientStorage({ preserveTheme: true });
    }
    if (currentUser && currentUser.isLanzarId && !auth?.currentUser) {
      currentUser = null;
      loginBtn.style.display = "block";
      const lanzarBtn = document.getElementById("lanzarIdLoginBtn");
      if (lanzarBtn) lanzarBtn.style.display = "flex";
      const anonNotice = document.getElementById("anonSyncNotice");
      if (anonNotice) anonNotice.style.display = "block";
      userInfo.style.display = "none";
      logoutBtn.style.display = "none";
      document.getElementById("chatHistoryList").innerHTML = "";
      currentChatId = null;
      clearChatUI();
      return;
    }
    await ensureFirebaseInitialized();
    await signOut(auth);
  } catch (_) {}
});

function bindFirebaseAuthListener() {
  if (!onAuthStateChanged || !auth) return;
  onAuthStateChanged(auth, async (user) => {
    if (user) {
      currentUser = user;
      loginBtn.style.display = "none";
      const lanzarBtn = document.getElementById("lanzarIdLoginBtn");
      if (lanzarBtn) lanzarBtn.style.display = "none";
      const anonNotice = document.getElementById("anonSyncNotice");
      if (anonNotice) anonNotice.style.display = "none";
      userInfo.style.display = "flex";
      logoutBtn.style.display = "block";
      const fallbackName = user.displayName || (user.email ? user.email.split("@")[0] : "Scholar");
      userName.textContent = fallbackName;
      userAvatar.src = user.photoURL || ("https://ui-avatars.com/api/?name=" + encodeURIComponent(fallbackName) + "&background=0ea5e9&color=fff");
      if (messages.length === 0) {
        currentChatId = null;
        clearChatUI();
      }
      loadSidebarChats();
    } else if (!currentUser || !currentUser.isLanzarId) {
      try {
        const hasSearchCode = typeof window !== "undefined" && /[?&](code|token)=/.test(window.location.search || "");
        if (!hasSearchCode) {
          const provider = await getLanzarIdProvider();
          const silentResult = await provider.attemptSilentCookieSession();
          if (silentResult && silentResult.user) return;
        }
      } catch (_) {}
      const wasLoggedIn = Boolean(currentUser);
      currentUser = null;
      loginBtn.style.display = "block";
      const lanzarBtn = document.getElementById("lanzarIdLoginBtn");
      if (lanzarBtn) lanzarBtn.style.display = "flex";
      const anonNotice = document.getElementById("anonSyncNotice");
      if (anonNotice) anonNotice.style.display = "block";
      userInfo.style.display = "none";
      logoutBtn.style.display = "none";
      document.getElementById("chatHistoryList").innerHTML = "";
      if (wasLoggedIn || messages.length === 0) {
        currentChatId = null;
        clearChatUI();
      }
    }
  });
}

// =====================================
// // FIRESTORE CHAT HISTORY
//
// =====================================
function updateActiveSidebarChat(chatId) {
  document.querySelectorAll("#chatHistoryList .chat-item-wrapper").forEach((wrap) => {
    const item = wrap.querySelector(".chat-item");
    if (!item) return;
    if (chatId && wrap.getAttribute("data-chat-id") === chatId) {
      item.classList.add("active");
    } else {
      item.classList.remove("active");
    }
  });
}

async function loadSidebarChats() {
  if (!currentUser || currentUser.isLanzarId || !db) return;
  const listEl = document.getElementById("chatHistoryList");
  listEl.innerHTML = "<em>Loading past sessions...</em>";

  try {
    const q = query(collection(db, `users/${currentUser.uid}/pythos_chats`), orderBy("timestamp", "desc"));
    const snapshot = await getDocs(q);
    listEl.innerHTML = "";

    if (snapshot.empty) {
      listEl.innerHTML = '<em style="color:#94a3b8;padding:8px;font-size:0.85rem;">No chats yet. Start one!</em>';
      return;
    }

    let latestValidChatId = null;

    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const chatId = docSnap.id;
      const title = (data.title || "Unknown Session").trim();

      // Prevent developer test & benchmark artifacts from appearing in student-facing history
      const isTestArtifact = /^(Math Exam \d+|Test Suite|Benchmark Run|Automated Test|E2E Test|CI_TEST)/i.test(title) ||
                             (data.isTest === true) ||
                             (data.testArtifact === true);
      if (isTestArtifact) return;

      if (!latestValidChatId) {
        latestValidChatId = chatId;
      }

      // Wrapper
      const wrapper = document.createElement("div");
      wrapper.className = "chat-item-wrapper";
      wrapper.setAttribute("data-chat-id", chatId);

      // Chat title
      const titleEl = document.createElement("div");
      titleEl.className = "chat-item";
      titleEl.textContent = title;
      if (chatId === currentChatId) titleEl.classList.add("active");
      titleEl.addEventListener("click", () => loadChat(chatId));

      // Action buttons container
      const actions = document.createElement("div");
      actions.className = "chat-actions";

      // Rename button (pencil icon)
      const renameBtn = document.createElement("button");
      renameBtn.className = "chat-action-btn";
      renameBtn.title = "Rename";
      renameBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`;
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        startRename(wrapper, chatId, data.title || "");
      });

      // Delete button (trash icon)
      const deleteBtn = document.createElement("button");
      deleteBtn.className = "chat-action-btn delete";
      deleteBtn.title = "Delete";
      deleteBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
      deleteBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteChat(chatId);
      });

      actions.appendChild(renameBtn);
      actions.appendChild(deleteBtn);
      wrapper.appendChild(titleEl);
      wrapper.appendChild(actions);
      listEl.appendChild(wrapper);
    });

    // Starts in a fresh new session by default
  } catch (e) {
    console.error(e);
    listEl.innerHTML = "<em>Failed to load chats</em>";
  }
}

// ----- Rename -----
function startRename(wrapper, chatId, currentTitle) {
  // Replace wrapper content with an input
  const existingTitle = wrapper.querySelector(".chat-item");
  const existingActions = wrapper.querySelector(".chat-actions");
  existingTitle.style.display = "none";
  existingActions.style.display = "none";

  const renameInput = document.createElement("input");
  renameInput.type = "text";
  renameInput.className = "rename-input";
  renameInput.value = currentTitle;
  wrapper.appendChild(renameInput);
  renameInput.focus();
  renameInput.select();

  const finishRename = async () => {
    const newTitle = renameInput.value.trim();
    if (newTitle && newTitle !== currentTitle) {
      try {
        const docRef = doc(db, `users/${currentUser.uid}/pythos_chats`, chatId);
        await updateDoc(docRef, { title: newTitle });
      } catch (e) {
        console.error("Rename failed", e);
      }
    }
    loadSidebarChats();
  };

  renameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finishRename();
    if (e.key === "Escape") loadSidebarChats(); // cancel
  });

  renameInput.addEventListener("blur", finishRename);
}

// ----- Greek Quotes on Erasure, Impermanence & Dissolution -----
const GREEK_DELETION_QUOTES = [
  `"What is written on the slate may be erased, but wisdom once gained remains." — Classical Proverb`,
  `"No man ever steps in the same river twice, for it's not the same river and he's not the same man." — Heraclitus`,
  `"Time is a game played beautifully by children, building and sweeping away the sands." — Heraclitus`,
  `"Nothing exists except atoms and empty space; everything else is opinion." — Democritus`,
  `"All is flux, nothing stays still... to clear the past is to make way for the new." — Heraclitus`,
  `"The secret of change is to focus all of your energy not on fighting the old, but on building the new." — Socrates`,
  `"To dissolve a problem is often more enlightening than to retain its confusion." — Aristotle`,
  `"Let this discourse return to the void, that fresh inquiry may begin." — Socratic Reflection`
];

let lastQuoteIndex = -1;

function getRandomGreekQuote() {
  let nextIdx;
  do {
    nextIdx = Math.floor(Math.random() * GREEK_DELETION_QUOTES.length);
  } while (nextIdx === lastQuoteIndex && GREEK_DELETION_QUOTES.length > 1);
  lastQuoteIndex = nextIdx;
  return GREEK_DELETION_QUOTES[nextIdx];
}

// ----- Custom Pythos Confirmation Modal Helper -----
function showPythosConfirm(message = "Are you sure you wish to delete this chat session?") {
  return new Promise((resolve) => {
    const modal = document.getElementById("pythosConfirmModal");
    const msgEl = document.getElementById("pythosConfirmMessage");
    const quoteEl = document.getElementById("pythosConfirmQuote");
    const okBtn = document.getElementById("pythosConfirmOk");
    const cancelBtn = document.getElementById("pythosConfirmCancel");
    const previouslyFocused = document.activeElement;

    if (!modal) {
      return resolve(window.confirm(message));
    }

    if (msgEl) msgEl.textContent = message;
    if (quoteEl) quoteEl.textContent = getRandomGreekQuote();
    modal.classList.add("visible");
    if (okBtn) {
      okBtn.focus();
    } else if (cancelBtn) {
      cancelBtn.focus();
    }
    requestAnimationFrame(() => {
      if (okBtn) okBtn.focus();
    });

    const cleanup = (result) => {
      modal.classList.remove("visible");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      modal.removeEventListener("keydown", onKey);
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cleanup(false);
      }
      // Focus trap
      if (e.key === "Tab") {
        const focusable = [cancelBtn, okBtn].filter(Boolean);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
    modal.addEventListener("keydown", onKey);
  });
}

// ----- Delete -----
async function deleteChat(chatId) {
  if (!currentUser || currentUser.isLanzarId || !db) return;
  const confirmed = await showPythosConfirm("Are you sure you wish to delete this discussion from the archives?");
  if (!confirmed) return;
  try {
    const docRef = doc(db, `users/${currentUser.uid}/pythos_chats`, chatId);
    await deleteDoc(docRef);
    // If we deleted the active chat, reset
    if (chatId === currentChatId) {
      currentChatId = null;
      clearChatUI();
    }
    loadSidebarChats();
  } catch (e) {
    console.error("Delete failed", e);
    alert("Failed to delete chat.");
  }
}

async function loadChat(chatId) {
  if (!currentUser || currentUser.isLanzarId || !db) return;
  currentChatId = chatId;
  acknowledgedFormattingWarnings = [];
  formattingUndoSnapshot = null;
  updateMathPreviewGuard(null, "");
  
  output.innerHTML = "";
  try {
    const docRef = doc(db, `users/${currentUser.uid}/pythos_chats`, chatId);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const rawMessages = docSnap.data().messages || [];
      // Sanitize restored history: Ensure persistence placeholders like "[IMAGE_ATTACHED]"
      // are recognized as historical indicators without leaking into runtime base64 validation
      messages = rawMessages.map(msg => {
        if (!msg) return msg;
        const restored = { ...msg };
        if (Array.isArray(restored.images)) {
          const validImages = restored.images.filter(img => typeof img === "string" && img !== "[IMAGE_ATTACHED]" && sanitizeImageSrc(img) !== "");
          if (validImages.length > 0) {
            restored.images = validImages;
          } else {
            delete restored.images;
            restored.hasHistoricalImage = true;
          }
        }
        return restored;
      });
      messages.forEach(msg => {
        if (msg.role === "assistant" && msg.isDeepThought) {
          showDeepThoughtResponse(msg.dtLocale || "en");
        } else if (msg.role === "user" && typeof msg.content === "string" && msg.content.startsWith("[SIMULATION STATE - ")) {
          const simMatch = msg.content.match(/^\[SIMULATION STATE - ([^\]]+)\]/);
          const simTitle = simMatch ? simMatch[1] : "Simulation";
          const questionParts = msg.content.split("\n\nUser Question: ");
          const displayText = questionParts.length > 1 ? questionParts.slice(1).join("\n\nUser Question: ") : msg.content;
          appendMessage(msg.role, displayText, msg.images || null, { simAttachment: { title: simTitle } });
        } else {
          appendMessage(msg.role, msg.content, msg.images || null);
        }
      });
    }
    updateActiveSidebarChat(chatId);
    closeMobileSidebar();
  } catch(e) {
    console.error("Error loading chat", e);
  }
}

document.getElementById("newChatBtn").addEventListener("click", () => {
  currentChatId = null;
  clearChatUI();
  updateActiveSidebarChat(null);
  closeMobileSidebar();
});

async function saveChatState(userMessage, botReply) {
  if (!currentUser || currentUser.isLanzarId || !db) return; // Client Firestore only available for Firebase Auth users

  try {
    const chatsRef = collection(db, `users/${currentUser.uid}/pythos_chats`);
    
    // Sanitize messages so raw base64 image strings never bloat Firestore documents over 1MB limit
    const sanitizedMessages = messages.map(m => {
      if (!m) return m;
      const clean = { ...m };
      if (clean.images && Array.isArray(clean.images)) {
        // Retain only metadata / thumbnail flag instead of huge multi-megabyte base64
        clean.images = clean.images.map(img => {
          if (typeof img === "string" && img.length > 500) {
            return "[IMAGE_ATTACHED]";
          }
          return img;
        });
      }
      return clean;
    });

    if (!currentChatId) {
      // Generate a title based on the first user message
      const title = userMessage.length > 30 ? userMessage.substring(0, 30) + "..." : userMessage;
      const newDoc = await addDoc(chatsRef, {
        title: title,
        timestamp: serverTimestamp(),
        messages: sanitizedMessages
      });
      currentChatId = newDoc.id;
      loadSidebarChats(); // Refresh sidebar to show new chat
    } else {
      // Update existing chat
      const docRef = doc(db, `users/${currentUser.uid}/pythos_chats`, currentChatId);
      await updateDoc(docRef, {
        messages: sanitizedMessages,
        timestamp: serverTimestamp() // bump to top
      });
    }
  } catch (err) {
    console.warn("Non-fatal: Failed to persist chat session to Firestore:", err);
  }
}

// =====================================
// DEEP THOUGHT
// =====================================
const DEEP_THOUGHT_LOCALES = {
  en: {
    header: "PYTHOS // DEEP THOUGHT MODE",
    quote: '"The answer to the great question... of Life, the Universe and Everything... is forty-two."',
    author: "— Deep Thought, <em>The Hitchhiker's Guide to the Galaxy</em>",
    subquote: '"I think the problem, to be quite honest with you, is that you\'ve never actually known what the question is."'
  },
  es: {
    header: "PYTHOS // MODO PENSAMIENTO PROFUNDO",
    quote: '«La respuesta a la gran pregunta... sobre la vida, el universo y todo lo demás... es cuarenta y dos.»',
    author: "— Pensamiento Profundo, <em>Guía del autoestopista galáctico</em>",
    subquote: '«El problema, si le soy sincero, es que ustedes jamás supieron cuál era la pregunta.»'
  },
  fr: {
    header: "PYTHOS // MODE PENSÉES PROFONDES",
    quote: '« La réponse à la grande question sur la vie, l\'univers et le reste... est quarante-deux. »',
    author: "— Pensées Profondes, <em>Le Guide du voyageur galactique</em>",
    subquote: '« Je crois que le problème, pour être tout à fait franc, c\'est que vous n\'avez jamais vraiment su quelle était la question. »'
  },
  de: {
    header: "PYTHOS // DEEP THOUGHT MODUS",
    quote: '„Die Antwort auf die große Frage nach dem Leben, dem Universum und dem ganzen Rest... lautet zweiundvierzig.“',
    author: "— Deep Thought, <em>Per Anhalter durch die Galaxis</em>",
    subquote: '„Ich glaube, das Problem liegt ganz einfach darin, dass ihr eigentlich nie gewusst habt, wie die Frage überhaupt lautete.“'
  },
  pt: {
    header: "PYTHOS // MODO PENSADOR PROFUNDO",
    quote: '«A resposta para a Grande Questão sobre a Vida, o Universo e Tudo Mais... é quarenta e dois.»',
    author: "— Pensador Profundo, <em>O Guia do Mochileiro das Galáxias</em>",
    subquote: '«O problema, para ser bem honesto, é que vocês nunca souberam qual era a pergunta de fato.»'
  },
  it: {
    header: "PYTHOS // MODALITÀ PENSIERO PROFONDO",
    quote: '«La risposta alla Grande Domanda sulla Vita, l\'Universo e Tutto Quanto... è quarantadue.»',
    author: "— Pensiero Profondo, <em>Guida galattica per autostoppisti</em>",
    subquote: '«Il problema, a esser del tutto franchi, è che non avete mai saputo quale fosse la domanda.»'
  },
  ru: {
    header: "PYTHOS // РЕЖИМ ДУМАТЕЛЯ",
    quote: '«Ответ на Главный вопрос жизни, Вселенной и всего такого... это сорок два.»',
    author: "— Думатель, <em>«Автостопом по галактике»</em>",
    subquote: '«По-моему, вся загвоздка в том, что вы так толком и не знали, в чём состоит вопрос.»'
  },
  zh: {
    header: "PYTHOS // 深思模式",
    quote: '“关于生命、宇宙以及一切的终极问题的答案……是四十二。”',
    author: "—— 深思，<em>《银河系漫游指南》</em>",
    subquote: '“老实说，我认为真正的问题在于……你们根本不知道真正的问题是什么。”'
  },
  ja: {
    header: "PYTHOS // ディープ・ソート・モード",
    quote: '「生命、宇宙、そして万物についての究極の疑問の答えは……四十二です」',
    author: "—— ディープ・ソート、<em>『銀河ヒッチハイク・ガイド』</em>",
    subquote: '「率直に申し上げて問題は、みなさんがその問いが何であるかを正確にご存じなかったことにあると思います」'
  },
  ko: {
    header: "PYTHOS // 깊은 생각 모드",
    quote: '“삶, 우주, 그리고 모든 것에 대한 궁극적인 질문의 답은... 42입니다.”',
    author: "— 깊은 생각, <em>《은하수를 여행하는 히치하이커를 위한 안내서》</em>",
    subquote: '“솔직히 말씀드리면, 진짜 문제는 당신들이 질문이 무엇이었는지 전혀 몰랐다는 데 있다고 봅니다.”'
  },
  ar: {
    header: "PYTHOS // وضع الفكر العميق",
    quote: '«الجواب على السؤال العظيم... عن الحياة، والكون وكل شيء... هو اثنان وأربعون.»',
    author: "— الفكر العميق، <em>دليل المسافر إلى المجرة</em>",
    subquote: '«أعتقد أن المشكلة، لكي أكون صادقاً تماماً معك، هي أنكم لم تعرفوا قط ما هو السؤال.»'
  }
};

const MATH_OPERATOR_REGEX = /[+*/^=<>%√]|(?:\b\d+\s*-\s*\d+\b)|(?:\s+-\s+)/;
const MATH_KEYWORD_REGEX = /\b(solve|calculate|compute|derive|differentiate|integrate|factor|factors|prime|graph|plot|simplify|evaluate|expand|proof|prove|equation|formula|polynomial|matrix|vector|limit|function|sin|cos|tan|log|ln|dx|dy|algebra|calculus|geometry|physics|velocity|acceleration|force|mass|momentum|energy|work|joules|meters|seconds|degrees|radians|pi|number|even|odd|composite|divisible)\b/i;
const STEM_EXCLUSIONS = /\b(half[\-\s]life|life[\-\s]cycle|cellular\s+life|marine\s+life|plant\s+life|animal\s+life|battery\s+life|shelf\s+life|wildlife)\b/i;

function detectDeepThoughtLocale(text) {
  if (!text) return null;
  const clean = text.trim().toLowerCase().replace(/['"`’‘]/g, "'");

  // STRICT MATH & TUTORING PROTECTION:
  // If the query contains any math operators, math keywords, or science topics, NEVER hijack it.
  if (MATH_OPERATOR_REGEX.test(clean)) return null;
  if (MATH_KEYWORD_REGEX.test(clean)) return null;
  if (STEM_EXCLUSIONS.test(clean)) return null;

  // Standalone numbers or student answers (like '42', 'answer is 42', 'it is 42', '42 kg') must NEVER trigger.
  if (/^(\d+|forty[\-\s]two|cuarenta\s+y\s+dos|quarante[\-\s]deux|zweiundvierzig|42)(\s*(m|cm|mm|km|s|sec|kg|g|n|j|w|hz|v|deg|rad))?[\?\.\!]*$/i.test(clean)) return null;
  if (/\b(answer\s+is|got|result\s+is|equals?|is\s+it)\s+(\d+|forty[\-\s]two)\b/i.test(clean)) return null;
  if (/^(what|why)\s+is\s+(\d+|forty[\-\s]two)[\?\.\!]*$/i.test(clean)) return null;

  // 1. Spanish
  if (/\b(autoestopista\s+gal[aá]ctico|gu[ií]a\s+del\s+autoestopista|pensamiento\s+profundo|no\s+te\s+asustes)\b/i.test(clean) ||
      /\b(que\s+no\s+cunda\s+el\s+p[aá]nico)\b/i.test(clean) ||
      /\b(sentido|significado|prop[oó]sito|raz[oó]n|secreto)\s+de\s+(la\s+)?(vida|existencia)\b/i.test(clean) ||
      /\b(vida[,\s]+(el\s+)?universo\s+y\s+todo\s+lo\s+dem[aá]s)\b/i.test(clean) ||
      (/\b(la\s+gran\s+pregunta|la\s+respuesta\s+definitiva)\b/i.test(clean) && /\b(vida|universo)\b/i.test(clean)) ||
      /\bqu[eé]\s+es\s+la\s+vida\b/i.test(clean) ||
      /\bpor\s*qu[eé]\s+(estamos\s+aqu[ií]|existimos|vivimos)\b/i.test(clean)) {
    return "es";
  }

  // 2. French
  if (/\b(guide\s+du\s+voyageur\s+galactique|h2g2|pens[eé]es\s+profondes|pas\s+de\s+panique)\b/i.test(clean) ||
      /\b(sens|but|signification|myst[eè]re)\s+de\s+la\s+vie\b/i.test(clean) ||
      /\bla\s+vie[,\s]+(l['’]univers\s+et\s+(tout\s+)?le\s+reste)\b/i.test(clean) ||
      (/\b(la\s+grande\s+question|la\s+r[eé]ponse\s+ultime)\b/i.test(clean) && /\b(vie|univers)\b/i.test(clean)) ||
      /\bqu['’]est[\-\s]ce\s+que\s+la\s+vie\b/i.test(clean) ||
      /\bpourquoi\s+(existons[\-\s]nous|sommes[\-\s]nous\s+l[aà]|vivons[\-\s]nous)\b/i.test(clean)) {
    return "fr";
  }

  // 3. German
  if (/\b(per\s+anhalter\s+durch\s+die\s+galaxis|keine\s+panik)\b/i.test(clean) ||
      /\b(sinn|zweck|geheimnis)\s+des\s+lebens\b/i.test(clean) ||
      /\bdas\s+leben[,\s]+(das\s+)?universum\s+und\s+(der\s+ganze\s+rest|alles)\b/i.test(clean) ||
      (/\b(die\s+gro[ßs]e\s+frage|die\s+ultimative\s+frage|die\s+antwort)\b/i.test(clean) && /\b(leben|universum)\b/i.test(clean)) ||
      /\bwas\s+ist\s+das\s+leben\b/i.test(clean) ||
      /\bwarum\s+(sind\s+wir\s+hier|existieren\s+wir|leben\s+wir)\b/i.test(clean)) {
    return "de";
  }

  // 4. Portuguese
  if (/\b(mochileiro\s+das\s+gal[aá]xias|pensador\s+profundo|n[aã]o\s+(entre\s+em\s+)?p[aâ]nico)\b/i.test(clean) ||
      /\b(sentido|significado|prop[oó]sito|raz[aã]o)\s+da\s+vida\b/i.test(clean) ||
      /\ba\s+vida[,\s]+(o\s+)?universo\s+e\s+tudo\s+mais\b/i.test(clean) ||
      (/\b(a\s+grande\s+quest[aã]o|a\s+resposta\s+definitiva)\b/i.test(clean) && /\b(vida|universo)\b/i.test(clean)) ||
      /\bo\s+que\s+[eé]\s+a\s+vida\b/i.test(clean) ||
      /\bpor\s*que\s+(existimos|estamos\s+aqui|vivemos)\b/i.test(clean)) {
    return "pt";
  }

  // 5. Italian
  if (/\b(guida\s+galattica\s+per\s+autostoppisti|pensiero\s+profondo|niente\s+panico)\b/i.test(clean) ||
      /\b(senso|significato|scopo)\s+della\s+vita\b/i.test(clean) ||
      /\bla\s+vita[,\s]+(l['’]universo\s+e\s+tutto\s+quanto)\b/i.test(clean) ||
      (/\b(la\s+grande\s+domanda|la\s+risposta\s+definitiva)\b/i.test(clean) && /\b(vida|universo)\b/i.test(clean)) ||
      /\bche\s+cos['’][eè]\s+la\s+vida\b/i.test(clean) ||
      /\bche\s+cos['’][eè]\s+la\s+vita\b/i.test(clean) ||
      /\bperch[eé]\s+(esistiamo|siamo\s+qui|viviamo)\b/i.test(clean)) {
    return "it";
  }

  // 6. Russian
  if (/(автостопом\s+по\s+галактике|думатель|без\s+паники|не\s+паникуй)/i.test(clean) ||
      /(смысл|цель|суть|тайна)\s+жизни/i.test(clean) ||
      /(жизнь[,\s]+(вселенная|вселенной)\s+и\s+(вс[её]|всего)\s+(такого|остального))/i.test(clean) ||
      /(главный\s+вопрос|ответ\s+на\s+вопрос).*(жизни|вселенной)/i.test(clean) ||
      /(в\s+ч[её]м\s+смысл\s+жизни|что\s+такое\s+жизнь)/i.test(clean) ||
      /(зачем|почему)\s+(мы\s+здесь|мы\s+живем|мы\s+живём|мы\s+существуем)/i.test(clean)) {
    return "ru";
  }

  // 7. Chinese
  if (/(银河系漫游指南|银河漫游指南|深思|不要慌|别慌)/.test(clean) ||
      /(生命|人生|活着)的(意义|本质|真谛|目的)/.test(clean) ||
      /(生命[，,\s]*宇宙以及一切|宇宙以及一切的终极答案)/.test(clean) ||
      /(终极问题|终极答案).*(生命|宇宙)/.test(clean) ||
      /(人为什么活着|我们为什么存在|为什么我们在这里)/.test(clean)) {
    return "zh";
  }

  // 8. Japanese
  if (/(銀河ヒッチハイク|ディープ・ソート|ディープソート|パニックになるな)/.test(clean) ||
      /(人生|生命|生きる)(の)?(意味|目的|真理)/.test(clean) ||
      /(生命[、,\s]*宇宙[、,\s]*そして万物)/.test(clean) ||
      /(究極の疑問|究極の問い|究極の答え)/.test(clean) ||
      /(なぜ私たちは存在するのか|何のために生きるのか|生きる意味とは)/.test(clean)) {
    return "ja";
  }

  // 9. Korean
  if (/(히치하이커를\s+위한\s+안내서|깊은\s+생각|당황하지\s+마)/.test(clean) ||
      /(삶|인생|생명)의\s*(의미|목적|이유)/.test(clean) ||
      /(삶[,\s]*우주[,\s]*그리고\s*모든\s*것)/.test(clean) ||
      /(궁극적인?\s*질문|궁극의\s*답)/.test(clean) ||
      /(우리는\s*왜\s*(존재하는가|여기\s*있는가|살아가는가))/.test(clean)) {
    return "ko";
  }

  // 10. Arabic
  if (/(دليل\s+المسافر\s+إلى\s+المجرة|الفكر\s+العميق|لا\s+داعي\s+للذعر)/.test(clean) ||
      /(معنى|هدف|سر|غاية)\s+الحياة/.test(clean) ||
      /(الحياة\s+والكون\s+وكل\s+شيء|السؤال\s+الأعظم|الجواب\s+النهائي)/.test(clean) ||
      /(لماذا\s+نحن\s+هنا|لماذا\s+نوجد|ما\s+هو\s+معنى\s+الحياة)/.test(clean)) {
    return "ar";
  }

  // 11. English
  if (/\bhitchhiker('?s)?(\s+guide)?\b/i.test(clean) ||
      /\bdeep\s+thought\b/i.test(clean) ||
      /\bdon'?t\s+panic\b/i.test(clean) ||
      (/\b(great|ultimate)\s+(question|answer)\b/i.test(clean) && /\b(life|universe|everything)\b/i.test(clean)) ||
      /\blife[,\s]+(the\s+)?universe[,\s]+(and\s+)?everything\b/i.test(clean) ||
      (/\b(universe|everything)\b/i.test(clean) && /\b(meaning|question|answer)\b/i.test(clean) && /\blife\b/i.test(clean)) ||
      /\bquestion\s+(of|to|behind|for)\s+(life|existence)\b/i.test(clean) ||
      /\banswer\s+(to|of|for|behind)\s+(life|everything|the\s+universe)\b/i.test(clean) ||
      /\b(meaning|purpose|point|secret|reason|mystery)\s+(of|for|behind)\s+(life|living|existence|our\s+existence|human\s+existence|it\s+all)\b/i.test(clean) ||
      /\bwhat\s+is\s+life\s+(all\s+)?about\b/i.test(clean) ||
      /\bwhat('s|\s+is)\s+the\s+meaning\s+of\s+it\s+all\b/i.test(clean) ||
      /^why\s+(are\s+we\s+here|do\s+we\s+exist|do\s+we\s+live|were\s+we\s+created|are\s+we\s+alive)[\?\.\!]*$/i.test(clean)) {
    return "en";
  }

  return null;
}

function fakeThinkingDelay(ms) {
  const thinkEl = showThinking();
  return new Promise(resolve => {
    setTimeout(() => {
      removeThinking(thinkEl);
      resolve();
    }, ms);
  });
}

function showDeepThoughtResponse(localeKey = "en") {
  const loc = DEEP_THOUGHT_LOCALES[localeKey] || DEEP_THOUGHT_LOCALES.en;
  const div = document.createElement("div");
  div.className = "message assistant deep-thought";
  div.setAttribute("data-clarity-mask", "true");
  div.innerHTML = `
    <div class="dt-header">${loc.header}</div>
    <div class="dt-quote">${loc.quote}</div>
    <div class="dt-author">${loc.author}</div>
    <div class="dt-answer">42</div>
    <div class="dt-subquote" style="text-align: center; font-size: 0.85rem; opacity: 0.8; font-style: italic; line-height: 1.5; margin-top: 12px; color: #a0ffc8;">
      ${loc.subquote}
    </div>
  `;
  output.appendChild(div);
  scrollToMessageTop(div, true);
}
// =====================================
window.DeterministicMath = {
  // Evaluate raw mathematical expressions deterministically
  evaluate: function(expression) {
    try {
      if (window.math) {
        return window.math.evaluate(expression);
      }
      return null;
    } catch (e) {
      console.warn("[MATH ENGINE] Eval error:", e.message);
      return null;
    }
  },

  // Simplify an algebraic expression
  simplify: function(expression) {
    try {
      if (window.math && window.math.simplify) {
        return window.math.simplify(expression).toString();
      }
      return null;
    } catch (e) {
      console.warn("[MATH ENGINE] Simplify error:", e.message);
      return null;
    }
  },

  // Deterministically verify an equation and candidate substitution
  // e.g. equation: "2*x + 7 = 19", variable: "x", value: 5
  verifyEquationSolution: function(leftExpr, rightExpr, variable, proposedValue) {
    try {
      if (!window.math) return null;
      const engine = window.PythosMathInputEngine;
      const normLeft = engine && typeof engine.normalizeMathInputForParser === "function"
        ? engine.normalizeMathInputForParser(leftExpr)
        : leftExpr;
      const normRight = engine && typeof engine.normalizeMathInputForParser === "function"
        ? engine.normalizeMathInputForParser(rightExpr)
        : rightExpr;
      const scope = {};
      scope[variable] = proposedValue;
      const leftVal = window.math.evaluate(normLeft, scope);
      const rightVal = window.math.evaluate(normRight, scope);
      const isCorrect = Math.abs(leftVal - rightVal) < 1e-9;
      return {
        isCorrect,
        leftVal,
        rightVal,
        leftExpr,
        rightExpr,
        proposedValue
      };
    } catch (e) {
      console.warn("[MATH ENGINE] Verification error:", e.message);
      return null;
    }
  }
};

// =====================================
// // VISION & IMAGE UPLOAD HANDLING
//
// =====================================
// pendingImages declared in top-level state: Array of { base64: string, name: string }

const pendingImagesStrip = document.getElementById("pendingImagesStrip");
const pendingSimAttachmentStrip = document.getElementById("pendingSimAttachmentStrip");
const pendingSimChip = document.getElementById("pendingSimChip");
const pendingSimDetails = document.getElementById("pendingSimDetails");
const pendingSimCloseBtn = document.getElementById("pendingSimCloseBtn");
const imageFileInput = document.getElementById("imageFileInput");
const attachImgBtn = document.getElementById("attachImgBtn");
const inputWrapper = document.querySelector(".input-wrapper");

// =====================================
// VISION CAPACITY TIMER (IMAGE BUTTON COOLDOWN)
// =====================================
let visionCooldownEndTime = 0;
let visionCooldownTimer = null;
let attachImgBtnOriginalHTML = null;
let attachImgBtnOriginalTitle = null;
let attachImgBtnOriginalAriaLabel = null;

if (attachImgBtn) {
  attachImgBtnOriginalHTML = attachImgBtn.innerHTML;
  attachImgBtnOriginalTitle = attachImgBtn.getAttribute("title") || "Attach picture of math/physics problem or handwritten work";
  attachImgBtnOriginalAriaLabel = attachImgBtn.getAttribute("aria-label") || "Attach picture of problem or notes";
}

/**
 * Restores the surviving image button to its normal camera state.
 */
function restoreCameraState() {
  if (!attachImgBtn) return;
  attachImgBtn.disabled = false;
  attachImgBtn.removeAttribute("aria-disabled");
  attachImgBtn.classList.remove("countdown-active");
  if (attachImgBtnOriginalHTML !== null) {
    attachImgBtn.innerHTML = attachImgBtnOriginalHTML;
  }
  if (attachImgBtnOriginalTitle !== null) {
    attachImgBtn.setAttribute("title", attachImgBtnOriginalTitle);
  }
  if (attachImgBtnOriginalAriaLabel !== null) {
    attachImgBtn.setAttribute("aria-label", attachImgBtnOriginalAriaLabel);
  }
}

/**
 * Formats seconds into MM:SS or H:MM:SS countdown format.
 * - Under 1 hour: MM:SS (e.g. 1094s -> "18:14", 65s -> "01:05", 5s -> "00:05")
 * - 1 hour or more: H:MM:SS (e.g. 3600s -> "1:00:00")
 */
function formatTimerCountdown(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;

  const pad = n => String(n).padStart(2, "0");

  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

function isVisionCooldownActive() {
  return typeof visionCooldownEndTime === "number" && visionCooldownEndTime > Date.now();
}

function updateVisionTimerUI() {
  if (!attachImgBtn) return;
  const remainingMs = visionCooldownEndTime - Date.now();
  const remainingSecs = Math.ceil(remainingMs / 1000);

  if (remainingSecs <= 0) {
    clearVisionCooldown();
    return;
  }

  const formattedTime = formatTimerCountdown(remainingSecs);

  // Disable button while preserving accessibility semantics
  attachImgBtn.disabled = true;
  attachImgBtn.setAttribute("aria-disabled", "true");
  attachImgBtn.setAttribute("title", `Image reasoning temporarily busy. Available in ${formattedTime}`);
  attachImgBtn.setAttribute("aria-label", `Image reasoning temporarily busy. Available in ${formattedTime}`);

  // Transform camera button into countdown indicator: [ ⏳ MM:SS ]
  attachImgBtn.classList.add("countdown-active");
  attachImgBtn.innerHTML = `<span>⏳ ${formattedTime}</span>`;
}

function startVisionCooldown(retryAfterSeconds) {
  if (
    typeof retryAfterSeconds !== "number" ||
    !Number.isFinite(retryAfterSeconds) ||
    retryAfterSeconds <= 0
  ) {
    return;
  }

  // Cache original button presentation and accessible labels on first activation
  if (attachImgBtn && attachImgBtnOriginalHTML === null) {
    attachImgBtnOriginalHTML = attachImgBtn.innerHTML;
    attachImgBtnOriginalTitle = attachImgBtn.getAttribute("title") || "Attach picture of math/physics problem or handwritten work";
    attachImgBtnOriginalAriaLabel = attachImgBtn.getAttribute("aria-label") || "Attach picture of problem or notes";
  }

  // Clear any existing countdown interval if replacing existing timer
  if (visionCooldownTimer) {
    clearInterval(visionCooldownTimer);
    visionCooldownTimer = null;
  }

  visionCooldownEndTime = Date.now() + Math.ceil(retryAfterSeconds) * 1000;
  updateVisionTimerUI();

  visionCooldownTimer = setInterval(() => {
    updateVisionTimerUI();
  }, 1000);
}

function clearVisionCooldown() {
  if (visionCooldownTimer) {
    clearInterval(visionCooldownTimer);
    visionCooldownTimer = null;
  }
  visionCooldownEndTime = 0;
  restoreCameraState();
}

/**
 * Inspects binary magic bytes from the first 24 bytes of a Blob/File to determine
 * true image format regardless of extension or reported MIME type.
 */
async function sniffImageFormat(file) {
  if (!file) return 'unknown';
  try {
    const slice = file.slice(0, 32);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length < 4) return 'unknown';

    // JPEG: FF D8 FF
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
      return 'jpeg';
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
      return 'png';
    }

    // GIF: 47 49 46 38
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
      return 'gif';
    }

    // WebP: RIFF....WEBP (52 49 46 46 ... 57 45 42 50)
    if (bytes.length >= 12 &&
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return 'webp';
    }

    // BMP: 42 4D
    if (bytes[0] === 0x42 && bytes[1] === 0x4D) {
      return 'bmp';
    }

    // HEIC / HEIF / ISO Base Media File Format:
    // Box structure: 4 bytes length, 4 bytes "ftyp" (66 74 79 70), then major brand
    if (bytes.length >= 12 &&
        bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      const heifBrands = ['heic', 'heix', 'hevc', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'mp42'];
      if (heifBrands.includes(brand)) {
        return 'heic';
      }
      // Check compatible brands if major brand is generic
      if (bytes.length >= 24) {
        for (let offset = 16; offset <= bytes.length - 4; offset += 4) {
          const compBrand = String.fromCharCode(bytes[offset], bytes[offset+1], bytes[offset+2], bytes[offset+3]).toLowerCase();
          if (heifBrands.includes(compBrand)) return 'heic';
        }
      }
      return 'heic';
    }

    // Check extension fallback if reported type or filename implies HEIC
    const ext = (file.name || '').split('.').pop().toLowerCase();
    if (ext === 'heic' || ext === 'heif') {
      return 'heic';
    }

    // If file.type starts with image/, return generic image
    if (file.type && file.type.startsWith('image/')) {
      return file.type.replace('image/', '').toLowerCase();
    }

    return 'unknown';
  } catch (err) {
    console.warn('[MIME SNIFFER ERROR]:', err);
    return 'unknown';
  }
}

/**
 * Loads heic2any on-demand if not already loaded in the document.
 */
async function ensureHeic2AnyLoaded() {
  if (typeof window.heic2any === 'function') {
    return window.heic2any;
  }
  return new Promise((resolve, reject) => {
    // Check if script element already exists
    const existing = document.querySelector('script[src*="heic2any"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.heic2any));
      existing.addEventListener('error', () => reject(new Error('Failed to load HEIC converter')));
      // In case it finished loading right before this check
      if (typeof window.heic2any === 'function') return resolve(window.heic2any);
    }
    const script = document.createElement('script');
    script.src = 'assets/vendor/heic2any.min.js';
    script.onload = () => {
      if (typeof window.heic2any === 'function') {
        resolve(window.heic2any);
      } else {
        reject(new Error('heic2any library loaded but function is unavailable'));
      }
    };
    script.onerror = () => {
      // Fallback to CDN if local bundle fails
      const cdnScript = document.createElement('script');
      cdnScript.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      cdnScript.onload = () => resolve(window.heic2any);
      cdnScript.onerror = () => reject(new Error('Failed to load HEIC image conversion engine.'));
      document.head.appendChild(cdnScript);
    };
    document.head.appendChild(script);
  });
}

/**
 * Converts a HEIC / HEIF file to a standard JPEG Blob.
 */
async function convertHeicToJpegBlob(file) {
  // Test native browser decoding first (Safari iOS/macOS can decode HEIC natively)
  const canNativeDecode = await new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const testImg = new Image();
    testImg.onload = () => { URL.revokeObjectURL(url); resolve(true); };
    testImg.onerror = () => { URL.revokeObjectURL(url); resolve(false); };
    testImg.src = url;
  });

  if (canNativeDecode) {
    return file; // Browser can render natively, no Wasm conversion required
  }

  // Load heic2any and perform client-side conversion
  const converter = await ensureHeic2AnyLoaded();
  const conversionResult = await converter({
    blob: file,
    toType: 'image/jpeg',
    quality: 0.90
  });

  // heic2any can return single Blob or Array of Blobs (for multi-frame HEIC)
  const jpegBlob = Array.isArray(conversionResult) ? conversionResult[0] : conversionResult;
  return jpegBlob;
}

/**
 * Resizes and compresses an image client-side to JPEG format using HTML5 Canvas.
 * Automatically respects and preserves EXIF orientation via createImageBitmap
 * or Image element, capping maximum dimension to 1600px.
 */
async function compressAndResizeImage(sourceFile, maxDimension = 1024, quality = 0.78) {
  if (!sourceFile) {
    throw new Error("No image file provided");
  }

  // 1. Detect binary format via magic bytes
  const format = await sniffImageFormat(sourceFile);
  if (format === 'unknown') {
    throw new Error("Unsupported image format or corrupted file.");
  }

  let processableBlob = sourceFile;
  let originalName = sourceFile.name || "phone-photo.jpg";

  // 2. Client-side HEIC/HEIF conversion if applicable
  if (format === 'heic') {
    try {
      processableBlob = await convertHeicToJpegBlob(sourceFile);
      originalName = originalName.replace(/\.(heic|heif)$/i, '.jpg');
    } catch (heicErr) {
      throw new Error(`Could not decode iPhone HEIC photo: ${heicErr.message || "corrupted file"}`);
    }
  }

  // 3. Render image with EXIF orientation correction
  // Modern browsers support createImageBitmap with imageOrientation: 'from-image'
  let drawSource = null;
  let sourceWidth = 0;
  let sourceHeight = 0;
  let cleanupBitmap = false;

  if (typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(processableBlob, { imageOrientation: 'from-image' });
      drawSource = bitmap;
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      cleanupBitmap = true;
    } catch (_) {
      drawSource = null; // Fallback to HTMLImageElement
    }
  }

  if (!drawSource) {
    // Fallback using standard Image element
    await new Promise((resolve, reject) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(processableBlob);
      img.onload = () => {
        drawSource = img;
        sourceWidth = img.naturalWidth || img.width;
        sourceHeight = img.naturalHeight || img.height;
        URL.revokeObjectURL(objUrl);
        resolve();
      };
      img.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error("Image is corrupted or could not be decoded."));
      };
      img.src = objUrl;
    });
  }

  if (!sourceWidth || !sourceHeight) {
    if (cleanupBitmap && drawSource && typeof drawSource.close === 'function') drawSource.close();
    throw new Error("Failed to determine valid image dimensions.");
  }

  // 4. Calculate bounded dimensions (preserving aspect ratio)
  let targetWidth = sourceWidth;
  let targetHeight = sourceHeight;
  if (targetWidth > maxDimension || targetHeight > maxDimension) {
    if (targetWidth > targetHeight) {
      targetHeight = Math.round((targetHeight * maxDimension) / targetWidth);
      targetWidth = maxDimension;
    } else {
      targetWidth = Math.round((targetWidth * maxDimension) / targetHeight);
      targetHeight = maxDimension;
    }
  }

  // 5. Draw to canvas with clean white background (flatten transparency)
  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(drawSource, 0, 0, targetWidth, targetHeight);

  if (cleanupBitmap && drawSource && typeof drawSource.close === 'function') {
    drawSource.close();
  }

  // 6. Export as high-quality compressed JPEG base64
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const base64 = dataUrl.split("base64,")[1];

  if (!base64 || base64.length < 50) {
    throw new Error("Failed to generate image payload.");
  }

  return {
    name: originalName,
    dataUrl: dataUrl,
    base64: base64,
    width: targetWidth,
    height: targetHeight,
    format: format
  };
}

function updatePendingSimulationAttachmentUI() {
  const strip = document.getElementById("pendingSimAttachmentStrip");
  const chip = document.getElementById("pendingSimChip");
  const details = document.getElementById("pendingSimDetails");
  const inputEl = document.getElementById("userInput");
  if (!strip) return;

  if (!pendingSimulationAttachment) {
    strip.style.display = "none";
    strip.classList.remove("active");
    if (inputEl && inputEl.dataset.simPlaceholderSet === "true") {
      inputEl.placeholder = "Ask a math or physics question, or attach a photo...";
      delete inputEl.dataset.simPlaceholderSet;
    }
    return;
  }

  strip.style.display = "flex";
  strip.classList.add("active");
  if (chip) {
    chip.textContent = `🔬 ${pendingSimulationAttachment.title || "Lab State"}`;
  }
  if (details) {
    details.textContent = pendingSimulationAttachment.details || "";
  }
  if (inputEl && !inputEl.value.trim()) {
    inputEl.placeholder = `Ask a question about ${pendingSimulationAttachment.title || "this instrument"} (or press Enter for overview)...`;
    inputEl.dataset.simPlaceholderSet = "true";
  }
}

if (pendingSimCloseBtn) {
  pendingSimCloseBtn.addEventListener("click", () => {
    pendingSimulationAttachment = null;
    updatePendingSimulationAttachmentUI();
  });
}

window.attachSimulationToInput = function(attachmentData) {
  pendingSimulationAttachment = attachmentData;
  updatePendingSimulationAttachmentUI();
  const inputEl = document.getElementById("userInput");
  if (inputEl) {
    inputEl.focus();
  }
};

function updatePendingImagesUI() {
  if (!pendingImagesStrip) return;
  pendingImagesStrip.innerHTML = "";

  if (pendingImages.length === 0) {
    pendingImagesStrip.style.display = "none";
    return;
  }

  pendingImagesStrip.style.display = "flex";

  pendingImages.forEach((imgObj, idx) => {
    const wrap = document.createElement("div");
    wrap.className = "pending-img-thumb-wrap";

    const thumb = document.createElement("img");
    thumb.className = "pending-img-thumb";
    thumb.src = imgObj.dataUrl;
    thumb.alt = imgObj.name || `Attached image ${idx + 1}`;

    const rmBtn = document.createElement("button");
    rmBtn.className = "pending-img-remove-btn";
    rmBtn.setAttribute("type", "button");
    rmBtn.setAttribute("aria-label", `Remove ${imgObj.name || "attached image"}`);
    rmBtn.innerHTML = "×";
    rmBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      pendingImages.splice(idx, 1);
      updatePendingImagesUI();
    });

    wrap.appendChild(thumb);
    wrap.appendChild(rmBtn);
    pendingImagesStrip.appendChild(wrap);
  });

  const label = document.createElement("span");
  label.className = "pending-img-name";
  label.textContent = `${pendingImages.length} image${pendingImages.length > 1 ? "s" : ""} attached (ready for Oracle)`;
  pendingImagesStrip.appendChild(label);
}

async function handleImageFiles(files) {
  if (!files || files.length === 0) return;

  const fileList = Array.from(files);
  for (const file of fileList) {
    // Accept standard image MIME types OR common mobile extensions even if OS reports octet-stream
    const fileName = (file.name || '').toLowerCase();
    const isMobileExt = /\.(heic|heif|jpg|jpeg|png|webp|bmp|gif)$/i.test(fileName);
    const isImageMime = file.type && file.type.startsWith("image/");

    if (!isImageMime && !isMobileExt) {
      alert(`⚠️ "${file.name || 'File'}" is not a recognized image format. Please select a photo (.heic, .jpg, .png, or .webp).`);
      continue;
    }

    try {
      // Temporary indicator if converting large HEIC photo
      if (fileName.endsWith('.heic') || fileName.endsWith('.heif')) {
        if (pendingImagesStrip) {
          pendingImagesStrip.style.display = "flex";
          pendingImagesStrip.innerHTML = `<span style="font-size:0.8rem; color:#3b82f6; display:inline-flex; align-items:center; gap:6px; padding:4px 8px;">🔄 Converting phone photo...</span>`;
        }
      }

      const compressed = await compressAndResizeImage(file);
      pendingImages.push(compressed);
    } catch (err) {
      console.warn("[IMAGE PROCESSING ERROR]:", err.message);
      alert(`⚠️ Could not process "${file.name || 'image'}": ${err.message}`);
      if (!isVisionCooldownActive()) {
        restoreCameraState();
      }
    }
  }

  updatePendingImagesUI();
  if (!isVisionCooldownActive()) {
    restoreCameraState();
  }
  if (input) input.focus();
}

if (attachImgBtn && imageFileInput) {
  attachImgBtn.addEventListener("click", () => {
    if (isVisionCooldownActive()) {
      const remainingSecs = Math.ceil((visionCooldownEndTime - Date.now()) / 1000);
      alert(`⏳ Image reasoning is temporarily busy with high demand. Available in ${formatTimerCountdown(remainingSecs)}.`);
      return;
    }
    imageFileInput.click();
  });
}
if (imageFileInput) {
  imageFileInput.addEventListener("change", (e) => {
    if (isVisionCooldownActive()) {
      imageFileInput.value = "";
      const remainingSecs = Math.ceil((visionCooldownEndTime - Date.now()) / 1000);
      alert(`⏳ Image reasoning is temporarily busy with high demand. Available in ${formatTimerCountdown(remainingSecs)}.`);
      return;
    }
    handleImageFiles(e.target.files);
    imageFileInput.value = "";
    if (!isVisionCooldownActive()) {
      restoreCameraState();
    }
  });

  imageFileInput.addEventListener("cancel", () => {
    imageFileInput.value = "";
    if (!isVisionCooldownActive()) {
      restoreCameraState();
    }
  });
}

// Clipboard Paste (Ctrl+V / Cmd+V) Listener for screenshots & phone photos
document.addEventListener("paste", async (e) => {
  const clipboardData = e.clipboardData || window.clipboardData;
  if (!clipboardData) return;

  const textData = clipboardData.getData("text/plain") || "";
  const hasMeaningfulText = textData.trim().length > 0;
  const isInputFocused = document.activeElement === input;

  // If focused on the Pythos text input and clipboard contains meaningful text,
  // preserve natural text paste behavior and do not convert incidental rich-DOM image artifacts.
  if (isInputFocused && hasMeaningfulText) {
    return;
  }

  const items = clipboardData.items;
  if (!items) return;

  const imageFiles = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type && item.type.startsWith("image/")) {
      const blob = item.getAsFile();
      if (blob) imageFiles.push(blob);
    } else if (item.kind === "file" && item.type.indexOf("image") !== -1) {
      const blob = item.getAsFile();
      if (blob) imageFiles.push(blob);
    }
  }

  // Only intercept paste as an image attachment if image files exist and there is NO meaningful text
  // (e.g. standalone screenshot or photo paste), or if the user is not actively pasting text into the input.
  if (imageFiles.length > 0 && !hasMeaningfulText) {
    e.preventDefault();
    if (isVisionCooldownActive()) {
      const remainingSecs = Math.ceil((visionCooldownEndTime - Date.now()) / 1000);
      alert(`⏳ Image reasoning is temporarily busy with high demand. Available in ${formatTimerCountdown(remainingSecs)}.`);
      return;
    }
    await handleImageFiles(imageFiles);
  }
});

// Drag and drop listener on input wrapper
if (inputWrapper) {
  inputWrapper.addEventListener("dragover", (e) => {
    e.preventDefault();
    inputWrapper.classList.add("drag-over");
  });
  inputWrapper.addEventListener("dragleave", () => {
    inputWrapper.classList.remove("drag-over");
  });
  inputWrapper.addEventListener("drop", (e) => {
    e.preventDefault();
    inputWrapper.classList.remove("drag-over");
    if (e.dataTransfer && e.dataTransfer.files) {
      if (isVisionCooldownActive()) {
        const remainingSecs = Math.ceil((visionCooldownEndTime - Date.now()) / 1000);
        alert(`⏳ Image reasoning is temporarily busy with high demand. Available in ${formatTimerCountdown(remainingSecs)}.`);
        return;
      }
      handleImageFiles(e.dataTransfer.files);
    }
  });
}


// =====================================
// // OLLAMA INTEGRATION & GENERATION CONTROL
//
// =====================================
let isProcessing = false;
let activeAbortController = null;
let activeStreamReader = null;
let activeThinkingElement = null;
let activeDraftBubble = null;
let userStoppedGeneration = false;
let activeRequestSeq = 0;
const cancelledRequestSeqs = new Set();
const MAX_INPUT_LENGTH = 1500;
const charCounter = document.getElementById("charCounter");

// Feature 7: Optional Tutor / Hint Mode (Default OFF = Normal Mode unchanged)
const TUTOR_MODE_STORAGE_KEY = "pythos_tutor_mode";
let isTutorModeEnabled = false;
try {
  isTutorModeEnabled = typeof localStorage !== "undefined" && localStorage.getItem(TUTOR_MODE_STORAGE_KEY) === "true";
} catch (_) {}

function updateTutorModeUI() {
  const toggleBtn = document.getElementById("tutorModeToggleBtn");
  const bannerEl = document.getElementById("tutorModeBanner");
  if (toggleBtn) {
    toggleBtn.classList.toggle("tutor-mode-active", isTutorModeEnabled);
    toggleBtn.setAttribute("aria-pressed", isTutorModeEnabled ? "true" : "false");
  }
  if (bannerEl) {
    bannerEl.style.display = isTutorModeEnabled ? "flex" : "none";
  }
}

function setTutorModeEnabled(enabled) {
  isTutorModeEnabled = Boolean(enabled);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TUTOR_MODE_STORAGE_KEY, isTutorModeEnabled ? "true" : "false");
    }
  } catch (_) {}
  updateTutorModeUI();
}

setTimeout(() => {
  updateTutorModeUI();
  const tutorToggleBtn = document.getElementById("tutorModeToggleBtn");
  const tutorExitBtn = document.getElementById("tutorModeExitBtn");
  if (tutorToggleBtn) {
    tutorToggleBtn.addEventListener("click", () => {
      setTutorModeEnabled(!isTutorModeEnabled);
    });
  }
  if (tutorExitBtn) {
    tutorExitBtn.addEventListener("click", () => {
      setTutorModeEnabled(false);
    });
  }
}, 50);

const SEND_ICON_HTML = `<svg class="send-icon" viewBox="0 0 24 24" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>`;
const STOP_ICON_HTML = `<svg class="stop-icon" viewBox="0 0 24 24" aria-hidden="true" width="14" height="14" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2"></rect></svg>`;

function setInputLocked(locked) {
  isProcessing = locked;
  input.disabled = locked;
  input.style.opacity = locked ? "0.7" : "1";

  if (locked) {
    // Transform Send button into active Stop button
    button.disabled = false;
    button.classList.add("stop-mode");
    button.setAttribute("aria-label", "Stop generating response");
    button.setAttribute("title", "Stop generating (Esc)");
    button.innerHTML = STOP_ICON_HTML;
    button.style.opacity = "1";
    button.style.cursor = "pointer";
  } else {
    // Restore Stop button back to standard Send button
    button.disabled = false;
    button.classList.remove("stop-mode");
    button.setAttribute("aria-label", "Send question to Pythos");
    button.removeAttribute("title");
    button.innerHTML = SEND_ICON_HTML;
    button.style.opacity = "1";
    button.style.cursor = "pointer";

    // Restore focus to chat input if the student is not actively focusing on another interactive element (e.g. tool window, modal, math-field)
    const active = document.activeElement;
    const isInteractingElsewhere = active && (
      active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "MATH-FIELD" ||
      active.closest(".floating-window") ||
      active.closest(".math-guide-overlay")
    );

    if (!isInteractingElsewhere) {
      input.focus();
    }
  }
}

function stopGeneration() {
  if (!isProcessing && !activeAbortController && !activeStreamReader && !activeThinkingElement && !activeDraftBubble) {
    return;
  }
  userStoppedGeneration = true;
  if (activeRequestSeq > 0) {
    cancelledRequestSeqs.add(activeRequestSeq);
  }

  const thinkingToRemove = activeThinkingElement;
  const draftToFinalize = activeDraftBubble;

  if (activeStreamReader) {
    try {
      activeStreamReader.cancel();
    } catch (_) {}
    activeStreamReader = null;
  }

  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch (_) {}
    activeAbortController = null;
  }

  activeThinkingElement = null;
  activeDraftBubble = null;

  let stoppedContent = "*(Response stopped)* — client request canceled before upstream response arrived.";
  if (thinkingToRemove) {
    removeThinking(thinkingToRemove);
  }
  if (draftToFinalize) {
    const partialText = (draftToFinalize.querySelector(".message-content")?.textContent || "").trim();
    if (draftToFinalize.parentNode) {
      draftToFinalize.remove();
    }
    stoppedContent = partialText
      ? `${partialText}\n\n*(Response stopped)* — client stream closed cleanly (in-flight upstream generation cannot always be recalled after tokens start).`
      : "*(Response stopped)*";
  }

  messages.push({ role: "assistant", content: stoppedContent });
  appendMessage("assistant", stoppedContent, null, { stoppedByUser: true });
  setInputLocked(false);
}

/**
 * Client-Side Vision Intent Helper:
 * Determines if user query actually requires the attached or historical image.
 */
function isVisionIntent(text, hasAttachedImage = false) {
  if (!text) return true;
  const trimmed = text.trim();
  if (trimmed === "Please inspect and help me with this problem.") return true;

  // Explicit visual reference or student handwriting/diagram inspection
  const visualPattern = /\b(?:image|photo|picture|diagram|graph|drawing|screenshot|worksheet|figure|handwriting|handwritten|sketch|check\s+(?:my\s+)?work|inspect\s+(?:my\s+)?work|my\s+work|my\s+steps|my\s+attempt|my\s+solution)\b/i;
  const deicticPattern = /\b(?:look\s+at\s+(?:this|the|my|again|closer)|look\s+again|see\s+attached|what\s+does\s+(?:the\s+(?:image|picture|diagram|photo|figure)|it)\s+(?:show|say|mean)|can\s+you\s+(?:see|read|inspect|transcribe)|in\s+the\s+photo|on\s+the\s+page|from\s+the\s+photo|based\s+on\s+the\s+(?:image|diagram|drawing)|according\s+to\s+the\s+(?:image|diagram|worksheet))\b/i;
  if (visualPattern.test(trimmed) || deicticPattern.test(trimmed)) return true;

  // Terse image-dependent phrases
  const tersePattern = /^(?:(?:can\s+you\s+)?(?:please\s+)?(?:help(?:\s+me)?|solve|check|work\s+out|look\s+at|inspect)\s+(?:this|my\s+work)|here\s+(?:is|'s)\s+(?:my\s+)?(?:problem|work|homework)|solve\s+this|what\s+is\s+this|check\s+this|is\s+this\s+right|is\s+my\s+answer\s+correct|how\s+do\s+i\s+do\s+this|how\s+do\s+i\s+solve\s+this|what\s+do\s+i\s+do\s+here|find\s+the\s+answer|help)[.?!]?$/i;
  if (tersePattern.test(trimmed)) return true;

  // If an image is attached, check if text is a complete self-contained math/science problem
  if (hasAttachedImage) {
    const hasEquation = /[a-zA-Z0-9+\-*\/^().\s]+\s*=\s*[a-zA-Z0-9+\-*\/^().\s]+/.test(trimmed) && !/^[a-zA-Z]\s*=/.test(trimmed);
    const hasArithmetic = /^(?:(?:calculate|compute|evaluate|what\s+is)\s*)?[-+*\/^0-9.(),\s]+$/i.test(trimmed) && /\d/.test(trimmed);
    const hasCalculus = /\b(?:derivative|integral|integrate|differentiate|limit|dx|dy\/dx)\b/i.test(trimmed);
    const hasConceptual = /\b(?:what\s+is\s+the\s+formula|why\s+is|explain\s+the\s+concept|theorem|definition)\b/i.test(trimmed);

    if (hasEquation || hasArithmetic || hasCalculus || hasConceptual) {
      return false; // Complete text math problem, doesn't require vision
    }

    return true; // Fragment or incomplete text with attached image
  }

  return false;
}

async function askPythos(userText) {
  const hasPendingImages = pendingImages.length > 0;
  const hasPendingSim = pendingSimulationAttachment !== null;
  if ((!userText || !userText.trim()) && !hasPendingImages && !hasPendingSim) return;
  if (isProcessing) return; // Block spam
  isProcessing = true;

  // Cap input length
  let cleanText = (userText || "").trim();
  if (cleanText.length > MAX_INPUT_LENGTH) {
    cleanText = cleanText.substring(0, MAX_INPUT_LENGTH);
  }
  if (!cleanText && hasPendingImages) {
    cleanText = "Please inspect and help me with this problem.";
  }
  if (!cleanText && hasPendingSim) {
    cleanText = pendingSimulationAttachment.defaultPrompt || `Can you explain the current setup of ${pendingSimulationAttachment.title || "this simulation"}?`;
  }

  // Snapshot simulation attachment for this turn
  let activeSimAttachment = null;
  if (hasPendingSim) {
    activeSimAttachment = pendingSimulationAttachment;
    pendingSimulationAttachment = null;
    updatePendingSimulationAttachmentUI();
  }

  // Client-side vision intent determination: Does this specific turn require vision reasoning?
  const requiresVision = hasPendingImages && isVisionIntent(cleanText, hasPendingImages);

  // Client-side prevention: If student attempts an image request while vision cooldown timer is active
  if (hasPendingImages && isVisionCooldownActive()) {
    if (requiresVision) {
      isProcessing = false;
      const remainingSecs = Math.ceil((visionCooldownEndTime - Date.now()) / 1000);
      const formatted = formatTimerCountdown(remainingSecs);
      appendMessage(
        "assistant",
        `⏳ Pythos image reasoning is temporarily busy with high demand. Please wait ${formatted} before submitting another image, or ask your question in text.`
      );
      return;
    }
  }

  // Snapshot images for current message (only attach if this turn requires vision)
  let imagesToSend = [];
  let dataUrlsToDisplay = [];

  if (hasPendingImages && requiresVision) {
    imagesToSend = pendingImages.map(img => img.base64);
    dataUrlsToDisplay = pendingImages.map(img => img.dataUrl);

    // Clear pending image attachments once consumed for this vision turn
    pendingImages = [];
    updatePendingImagesUI();
  }
  updatePendingImagesUI();

  const requestSeq = ++activeRequestSeq;
  const isStaleOrCancelled = () => requestSeq !== activeRequestSeq || cancelledRequestSeqs.has(requestSeq);

  userStoppedGeneration = false;
  activeAbortController = new AbortController();
  activeStreamReader = null;
  activeThinkingElement = null;
  activeDraftBubble = null;

  setInputLocked(true);

  // Append user message to history
  let promptTextToSend = cleanText;
  if (activeSimAttachment && activeSimAttachment.contextText) {
    promptTextToSend = `${activeSimAttachment.contextText}\n\nUser Question: ${cleanText}`;
  }
  const userMsgObj = { role: "user", content: promptTextToSend };
  if (imagesToSend.length > 0) {
    userMsgObj.images = imagesToSend;
  }
  messages.push(userMsgObj);

  // Rollback helper: removes specifically this unconfirmed user message if the request fails
  const removeFailedUserMessage = () => {
    const idx = messages.lastIndexOf(userMsgObj);
    if (idx !== -1) {
      messages.splice(idx, 1);
    }
  };
  appendMessage("user", cleanText, dataUrlsToDisplay.length > 0 ? dataUrlsToDisplay : null, {
    simAttachment: activeSimAttachment ? { title: activeSimAttachment.title, details: activeSimAttachment.details } : null
  });
  input.value = "";
  autoResizeInput();
  if (charCounter) charCounter.style.display = "none";
  // Hide the math preview
  const preview = document.getElementById("mathPreview");
  if (preview) preview.style.display = "none";

  // ===== Deep Thought =====
  const dtLocale = detectDeepThoughtLocale(cleanText);
  if (dtLocale) {
    await fakeThinkingDelay(1800);
    showDeepThoughtResponse(dtLocale);
    const loc = DEEP_THOUGHT_LOCALES[dtLocale] || DEEP_THOUGHT_LOCALES.en;
    const cleanQuote = loc.quote.replace(/[«»“”„"]/g, '"');
    const cleanSubquote = loc.subquote.replace(/[«»“”„"]/g, '"');
    const cleanAuthor = loc.author.replace(/<\/?em>/g, '');
    const deepThoughtContent = `${cleanQuote}\n\n${cleanAuthor}\n\n42\n\n${cleanSubquote}`;
    messages.push({ role: "assistant", content: deepThoughtContent, isDeepThought: true, dtLocale: dtLocale });
    await saveChatState(cleanText, deepThoughtContent);
    isProcessing = false;
    setInputLocked(false);
    activeThinkingElement = null;
    return;
  }

  const thinking = showThinking();
  activeThinkingElement = thinking;

  // Pythos API Endpoint: Resilient local and production resolution
  let pythosApiUrl = "/api/chat";
  if (window.location.protocol === "file:") {
    pythosApiUrl = "http://localhost:3006/api/chat";
  } else if (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") {
    if (window.location.port && window.location.port !== "3006") {
      pythosApiUrl = `http://${window.location.hostname}:3006/api/chat`;
    } else {
      pythosApiUrl = "/api/chat";
    }
  } else if (window.location.hostname.includes("lanzar.me") || window.location.hostname.includes("netlify.app")) {
    pythosApiUrl = "https://pythos-api.lanzar.me/api/chat";
  }

  try {
    const headers = {
      "Content-Type": "application/json",
      "Accept": "application/x-ndjson, application/json"
    };
    if (currentUser && typeof currentUser.getIdToken === "function") {
      try {
        const token = await currentUser.getIdToken();
        if (token) headers["Authorization"] = `Bearer ${token}`;
      } catch (_) {}
    }

    const res = await fetch(pythosApiUrl, {
      method: "POST",
      headers,
      signal: activeAbortController ? activeAbortController.signal : undefined,
      body: JSON.stringify({
        messages: messages,
        stream: true,
        tutorMode: Boolean(isTutorModeEnabled),
        options: { temperature: 0.3 },
        chatId: currentChatId || null,
        displayName: (currentUser && currentUser.displayName) ? currentUser.displayName : null,
        acknowledgedFormattingWarnings: acknowledgedFormattingWarnings.length > 0 ? acknowledgedFormattingWarnings : undefined
      })
    });

    if (isStaleOrCancelled()) {
      removeThinking(thinking);
      return;
    }

    const contentType = res.headers.get("content-type") || "";

    // Handle Streaming Responses (application/x-ndjson)
    if (res.ok && contentType.includes("application/x-ndjson") && res.body && typeof res.body.getReader === "function") {
      removeThinking(thinking);
      activeThinkingElement = null;

      // Create drafting assistant message bubble immediately
      const draftBubble = document.createElement("div");
      draftBubble.className = "message assistant drafting";
      draftBubble.dataset.role = "assistant";
      draftBubble.setAttribute("data-clarity-mask", "true");
      activeDraftBubble = draftBubble;

      const statusBadge = document.createElement("div");
      statusBadge.className = "msg-stream-badge drafting-badge";
      statusBadge.style.cssText = "display:inline-flex; align-items:center; gap:6px; font-size:0.75rem; color:#64748b; margin-bottom:6px; font-style:italic;";
      statusBadge.innerHTML = `<span class="stream-dot" style="width:6px; height:6px; border-radius:50%; background:#3b82f6;"></span><span>Connecting to stream...</span>`;
      draftBubble.appendChild(statusBadge);

      const contentDiv = document.createElement("div");
      contentDiv.className = "message-content";
      draftBubble.appendChild(contentDiv);

      output.appendChild(draftBubble);
      
      // Viewport starts at the TOP of the drafting assistant bubble
      isUserScrolledUp = false;
      scrollToMessageTop(draftBubble, false);

      const reader = res.body.getReader();
      activeStreamReader = reader;
      const decoder = new TextDecoder();
      let streamedText = "";
      let lineBuffer = "";
      let metaClaims = [];
      let metaVerification = [];
      let metaVerificationAudit = [];
      let metaModel = "pythos:latest";
      let metaWithheld = false;
      let metaWithholdingReason = null;
      let metaWithholdingExplanation = null;
      let metaWithholdingDetails = null;
      let metaVerificationState = null;
      let metaVerificationSummary = null;
      let metaHandoffContract = null;
      let metaProofAudit = null;
      let metaCasScratchpadUsed = false;
      let metaCasScratchpadTools = [];
      let metaAdversarialGuards = [];
      let metaIsTutorHint = false;

      let isStreamDone = false;
      let isStreamError = false;
      let isTruncated = false;
      let isInterrupted = false;
      let metaFinishReason = null;
      let verificationTimer = null;

      while (true) {
        if (userStoppedGeneration) break;
        let readResult;
        try {
          readResult = await reader.read();
        } catch (_) {
          break;
        }
        if (userStoppedGeneration) break;
        const { value, done } = readResult;
        if (done) {
          lineBuffer += decoder.decode();
          break;
        }

        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split("\n");
        lineBuffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let ev;
          try {
            ev = JSON.parse(trimmed);
          } catch (e) {
            continue;
          }

          if (ev.type === "token") {
            streamedText = (streamedText + ev.content).replace(/([A-Za-z])\uFFFD+(s|t|re|ve|ll|d|m)\b/g, "$1'$2");
            contentDiv.textContent = streamedText;

            // During streaming: ONLY follow tokens if the user has NOT scrolled away.
            // If the user has scrolled upward to read, respect their position and NEVER yank them back down.
            if (!isUserScrolledUp && isNearBottom(output, 80)) {
              scrollToChatBottom(false);
            }
          } else if (ev.type === "status") {
            const stage = ev.stage || "";
            if (stage === "drafting") {
              statusBadge.style.color = "#3b82f6";
              statusBadge.innerHTML = `<span class="stream-dot" style="width:6px; height:6px; border-radius:50%; background:#3b82f6;"></span><span>${escapeHtml(ev.label || "Drafting mathematical solution...")}</span>`;
            } else if (stage === "verifying" || stage === "checking_constraints" || stage === "revising" || stage === "finalizing") {
              const colorMap = {
                verifying: "#d97706",
                checking_constraints: "#0284c7",
                revising: "#9333ea",
                finalizing: "#16a34a"
              };
              const fallbackLabelMap = {
                verifying: "Running symbolic verification...",
                checking_constraints: "Checking mathematical constraints...",
                revising: "Revising solution...",
                finalizing: "Finalizing verified response..."
              };
              const col = colorMap[stage] || "#d97706";
              statusBadge.style.color = col;
              statusBadge.innerHTML = `<span class="stream-dot" style="width:6px; height:6px; border-radius:50%; background:${col};"></span><span>${escapeHtml(ev.label || fallbackLabelMap[stage])}</span>`;
              if (verificationTimer) clearTimeout(verificationTimer);
              verificationTimer = setTimeout(() => {
                if (reader) {
                  try { reader.cancel(); } catch (_) {}
                }
              }, 35000);
            }
          } else if (ev.type === "revision" && ev.revisedContent) {
            streamedText = ev.revisedContent;
            contentDiv.textContent = streamedText;
            if (ev.withheld) {
              statusBadge.style.color = "#d97706";
              statusBadge.innerHTML = `<span style="color:#d97706; font-weight:500;">Clarification Needed</span>`;
            } else {
              statusBadge.style.color = "#059669";
              statusBadge.innerHTML = `<span style="color:#059669; font-weight:600;">✓ Solution revised & verified</span>`;
            }
          } else if (ev.type === "correction") {
            // Span-anchored correction: apply replacement safely if span matches
            if (typeof ev.startIndex === "number" && typeof ev.endIndex === "number" && ev.startIndex >= 0 && ev.endIndex <= streamedText.length) {
              const currentSlice = streamedText.slice(ev.startIndex, ev.endIndex);
              if (currentSlice === ev.originalMatch) {
                streamedText = streamedText.slice(0, ev.startIndex) + ev.replacement + streamedText.slice(ev.endIndex);
              } else if (ev.revisedContent) {
                streamedText = ev.revisedContent;
              }
            } else if (ev.revisedContent) {
              streamedText = ev.revisedContent;
            }
            contentDiv.textContent = streamedText;
            statusBadge.style.color = "#059669";
            statusBadge.innerHTML = `<span style="color:#059669; font-weight:600;">✓ Calculation verified & corrected</span>`;
          } else if (ev.type === "verified") {
            if (verificationTimer) { clearTimeout(verificationTimer); verificationTimer = null; }
            if (ev.claims) metaClaims = ev.claims;
            if (ev.verification) metaVerification = ev.verification;
            if (ev.verificationAudit) metaVerificationAudit = ev.verificationAudit;
            if (ev.model) metaModel = ev.model;
            if (ev.truncated) isTruncated = true;
            if (ev.finishReason) metaFinishReason = ev.finishReason;
            if (ev.withheld) metaWithheld = true;
            if (ev.withholdingReason) metaWithholdingReason = ev.withholdingReason;
            if (ev.withholdingExplanation) metaWithholdingExplanation = ev.withholdingExplanation;
            if (ev.withholdingDetails) metaWithholdingDetails = ev.withholdingDetails;
            if (ev.verificationSummary) metaVerificationSummary = ev.verificationSummary;
            if (ev.handoffContract) metaHandoffContract = ev.handoffContract;
            if (ev.proofAudit) metaProofAudit = ev.proofAudit;
            if (ev.casScratchpadUsed) metaCasScratchpadUsed = true;
            if (Array.isArray(ev.casScratchpadTools)) metaCasScratchpadTools = ev.casScratchpadTools;
            if (Array.isArray(ev.adversarialGuards)) metaAdversarialGuards = ev.adversarialGuards;
            if (ev.isTutorHint) metaIsTutorHint = true;

            // CRITICAL-01: Replace streamedText and visible DOM content when withheld, recovered, or finalContent differs
            if (typeof ev.finalContent === "string" && ev.finalContent.trim()) {
              streamedText = ev.finalContent;
              contentDiv.textContent = streamedText;
            } else if (ev.withheld) {
              const reasonKey = ev.withholdingReason || "CLAIM_NOT_VERIFIED";
              const fallbackCfg = (typeof CLIENT_WITHHOLDING_EXPLANATIONS !== "undefined" && CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey])
                ? CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey]
                : CLIENT_WITHHOLDING_EXPLANATIONS.CLAIM_NOT_VERIFIED;
              const headline = (ev.withholdingDetails && ev.withholdingDetails.headline) || fallbackCfg.headline;
              const explanation = ev.withholdingExplanation || (ev.withholdingDetails && ev.withholdingDetails.explanation) || fallbackCfg.explanation;
              streamedText = `**${headline}**\n\n${explanation}`;
              contentDiv.textContent = streamedText;
            }

            // 4-State Trust System evaluation (strictly distinguishes VERIFIED, PARTIALLY_VERIFIED, UNVERIFIED, WITHHELD)
            const verList = Array.isArray(ev.verification) ? ev.verification : [];
            const totalClaimsCount = verList.length;
            const verifiedClaimsCount = verList.filter(v => v && v.verified === true && (v.status === "VERIFIED" || v.status === "CONDITIONALLY_EQUIVALENT")).length;
            const unknownClaimsCount = verList.filter(v => v && v.verified === false && v.status === "UNKNOWN").length;
            const rejectedClaimsCount = verList.filter(v => v && v.verified === false && v.status !== "UNKNOWN").length;

            const resolvedState = ev.verificationState || (
              (ev.withheld || rejectedClaimsCount > 0)
                ? "WITHHELD"
                : (totalClaimsCount > 0 && verifiedClaimsCount === totalClaimsCount && unknownClaimsCount === 0)
                  ? "VERIFIED"
                  : (totalClaimsCount > 0 && verifiedClaimsCount > 0 && unknownClaimsCount > 0 && rejectedClaimsCount === 0)
                    ? "PARTIALLY_VERIFIED"
                    : (totalClaimsCount > 0 && verifiedClaimsCount === 0 && unknownClaimsCount > 0 && rejectedClaimsCount === 0)
                      ? "UNVERIFIED"
                      : (ev.safeResponseRecovered ? "VERIFIED" : "UNVERIFIED_CONCEPTUAL")
            );
            metaVerificationState = resolvedState;

            if (ev.withheld || resolvedState === "WITHHELD") {
              statusBadge.style.color = "#d97706";
              statusBadge.innerHTML = `<span style="color:#d97706; font-weight:500;">Clarification Needed</span>`;
            } else if (resolvedState === "VERIFIED" && !isTruncated && ev.verificationSummary?.trustReport?.showFullVerifiedBadge) {
              statusBadge.style.color = "#16a34a";
              const streamTrustLbl = ev.verificationSummary.trustReport.badgeLabel || "Verified";
              statusBadge.innerHTML = `<span style="color:#16a34a; font-weight:500;">✓ ${escapeHtml(streamTrustLbl)}</span>`;
            } else if (resolvedState === "VERIFIED" && !isTruncated) {
              statusBadge.style.color = "#16a34a";
              statusBadge.innerHTML = `<span style="color:#16a34a; font-weight:500;">✓ Verified</span>`;
            } else if (resolvedState === "PARTIALLY_VERIFIED" && !isTruncated) {
              statusBadge.style.color = "#b45309";
              statusBadge.innerHTML = `<span style="color:#b45309; font-weight:500;" title="Some steps verified; remaining steps could not be independently verified by CAS">○ Partially Verified (${verifiedClaimsCount}/${totalClaimsCount} checks)</span>`;
            } else if (resolvedState === "UNVERIFIED" && !isTruncated) {
              statusBadge.style.color = "#b45309";
              statusBadge.innerHTML = `<span style="color:#b45309; font-weight:500;" title="No errors detected, though automated checker could not independently confirm the result">○ Unverified · Double-check</span>`;
            } else if (isTruncated) {
              statusBadge.style.color = "#d97706";
              statusBadge.innerHTML = `<span style="color:#d97706; font-weight:500;">⚠️ Interrupted</span>`;
            } else {
              statusBadge.style.color = "#64748b";
              statusBadge.innerHTML = `<span style="color:#64748b; font-weight:500;">Socratic Solution</span>`;
            }
          } else if (ev.type === "done") {
            if (verificationTimer) { clearTimeout(verificationTimer); verificationTimer = null; }
            isStreamDone = true;
            break;
          } else if (ev.type === "error") {
            if (verificationTimer) { clearTimeout(verificationTimer); verificationTimer = null; }
            if (ev.interrupted) isInterrupted = true;
            isStreamDone = true;
            isStreamError = true;
            streamedText = ev.message || "An error occurred during inference.";
            contentDiv.textContent = streamedText;
            statusBadge.style.color = "#dc2626";
            statusBadge.innerHTML = `<span>⚠️ ${escapeHtml(ev.error || "Inference Error")}</span>`;

            // If upstream rate limited with valid retryAfter, start or update Image button countdown timer
            if (ev.error === "UPSTREAM_RATE_LIMITED" && typeof ev.retryAfter === "number" && Number.isFinite(ev.retryAfter) && ev.retryAfter > 0) {
              startVisionCooldown(ev.retryAfter);
            }
          }
        }
        if (isStreamDone) break;
      }
      if (verificationTimer) { clearTimeout(verificationTimer); verificationTimer = null; }

      // Process any trailing buffered line
      if (lineBuffer.trim()) {
        try {
          const ev = JSON.parse(lineBuffer.trim());
          if (ev.type === "token") {
            streamedText = (streamedText + ev.content).replace(/([A-Za-z])\uFFFD+(s|t|re|ve|ll|d|m)\b/g, "$1'$2");
          }
          if (ev.type === "revision" && ev.revisedContent) {
            streamedText = ev.revisedContent;
          }
          if (ev.type === "verified") {
            if (ev.claims) metaClaims = ev.claims;
            if (ev.verification) metaVerification = ev.verification;
            if (ev.verificationAudit) metaVerificationAudit = ev.verificationAudit;
            if (ev.model) metaModel = ev.model;
            if (ev.withheld) metaWithheld = true;
            if (ev.withholdingReason) metaWithholdingReason = ev.withholdingReason;
            if (ev.withholdingExplanation) metaWithholdingExplanation = ev.withholdingExplanation;
            if (ev.withholdingDetails) metaWithholdingDetails = ev.withholdingDetails;
            if (ev.verificationState) metaVerificationState = ev.verificationState;
            if (ev.verificationSummary) metaVerificationSummary = ev.verificationSummary;
            if (ev.handoffContract) metaHandoffContract = ev.handoffContract;
            if (ev.proofAudit) metaProofAudit = ev.proofAudit;
            if (ev.casScratchpadUsed) metaCasScratchpadUsed = true;
            if (Array.isArray(ev.casScratchpadTools)) metaCasScratchpadTools = ev.casScratchpadTools;
            if (Array.isArray(ev.adversarialGuards)) metaAdversarialGuards = ev.adversarialGuards;
            if (ev.isTutorHint) metaIsTutorHint = true;
            if (typeof ev.finalContent === "string" && ev.finalContent.trim()) {
              streamedText = ev.finalContent;
            } else if (ev.withheld) {
              const reasonKey = ev.withholdingReason || "CLAIM_NOT_VERIFIED";
              const fallbackCfg = (typeof CLIENT_WITHHOLDING_EXPLANATIONS !== "undefined" && CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey])
                ? CLIENT_WITHHOLDING_EXPLANATIONS[reasonKey]
                : CLIENT_WITHHOLDING_EXPLANATIONS.CLAIM_NOT_VERIFIED;
              const headline = (ev.withholdingDetails && ev.withholdingDetails.headline) || fallbackCfg.headline;
              const explanation = ev.withholdingExplanation || (ev.withholdingDetails && ev.withholdingDetails.explanation) || fallbackCfg.explanation;
              streamedText = `**${headline}**\n\n${explanation}`;
            }
          }
        } catch (_) {}
      }

      // Finalize and promote from draft to fully rendered message
      // Remember current scroll position or relative offset so promotion does not jump or yank the student
      const prePromotionScrollTop = output ? output.scrollTop : 0;
      const wasScrolledUpBeforePromotion = isUserScrolledUp;

      if (draftBubble.parentNode) {
        draftBubble.remove();
      }
      if (activeDraftBubble === draftBubble) {
        activeDraftBubble = null;
      }

      if (isStaleOrCancelled() || userStoppedGeneration) {
        // Already finalized & unlocked synchronously in stopGeneration() or superseded by a newer request
        return;
      } else {
        let sanitizedReply = streamedText.trim()
          .replace(/([A-Za-z])\uFFFD+(s|t|re|ve|ll|d|m)\b/g, "$1'$2")
          .replace(/\s+\uFFFD+\s+/g, " — ");
        // Remove trailing unescaped backslashes or orphaned spacing backslashes at end of lines or blocks
        sanitizedReply = sanitizedReply.replace(/(?:\\;|\s)*\\+(?=\s*(?:\r?\n|$|\\\]|\$\$))/g, '');
        // Auto-close unclosed display math delimiters to prevent KaTeX fracture (ignoring LaTeX row breaks like \\[4pt])
        const openDisplayMath = (sanitizedReply.match(/(?<!\\)\\\[/g) || []).length;
        const closeDisplayMath = (sanitizedReply.match(/(?<!\\)\\\]/g) || []).length;
        if (openDisplayMath > closeDisplayMath) {
          sanitizedReply += '\n\\]';
        }
        // Sanitize any runaway ASCII loops or broken unclosed code blocks before markdown rendering
        sanitizedReply = sanitizedReply.replace(/```(?:[a-zA-Z0-9_-]*\n)?[\s\S]*?(?:\|[ \t]*\\|\\[ \t]*\|)[\s\S]*?(?:```|$)/gi, '');
        sanitizedReply = sanitizedReply.replace(/(?:\|\s*\\){2,}[^\n]*/gi, '');
        sanitizedReply = sanitizedReply.replace(/---\s*###\s*\d+\.\s*Visualizing\s+the\s+triangle[\s\S]*$/gi, '');
        let finalReply = sanitizedReply.trim() || "The Oracle is silent. (Empty response)";
        if (isStreamError) {
          removeFailedUserMessage();
          const errorDisplayReply = (finalReply.startsWith("⏳") || finalReply.startsWith("⚠️") || finalReply.startsWith("⚙️") || finalReply.startsWith("🌩️") || finalReply.startsWith("🔌") || finalReply.startsWith("❌"))
            ? finalReply
            : `⚠️ ${finalReply}`;
          appendMessage("assistant", errorDisplayReply, null, {
            question: cleanText,
            model: metaModel,
            interrupted: true,
            isError: true
          });
          if (wasScrolledUpBeforePromotion && output) {
            output.scrollTop = prePromotionScrollTop;
          }
        } else {
          if (isTruncated && !metaWithheld) {
            finalReply += "\n\n> ⚠️ *[Response interrupted: reached maximum output token limit. Say \"continue\" to proceed.]*";
          } else if (!isStreamDone && !userStoppedGeneration && !isInterrupted && streamedText.length > 0 && !metaWithheld) {
            finalReply += "\n\n> ⚠️ *[Response interrupted: stream closed unexpectedly.]*";
          }
          messages.push({ role: "assistant", content: finalReply });
          appendMessage("assistant", finalReply, null, {
            question: cleanText,
            claims: metaClaims,
            verification: metaVerification,
            verificationAudit: metaVerificationAudit,
            model: metaModel,
            truncated: isTruncated,
            interrupted: isInterrupted || (!isStreamDone && !userStoppedGeneration),
            finishReason: metaFinishReason,
            withheld: metaWithheld,
            withholdingReason: metaWithholdingReason,
            withholdingExplanation: metaWithholdingExplanation,
            withholdingDetails: metaWithholdingDetails,
            verificationState: metaVerificationState,
            verificationSummary: metaVerificationSummary,
            handoffContract: metaHandoffContract,
            proofAudit: metaProofAudit,
            casScratchpadUsed: metaCasScratchpadUsed,
            casScratchpadTools: metaCasScratchpadTools,
            adversarialGuards: metaAdversarialGuards,
            isTutorHint: metaIsTutorHint
          });

          // If user was reading scrolled up during streaming, preserve their exact reading position
          if (wasScrolledUpBeforePromotion && output) {
            output.scrollTop = prePromotionScrollTop;
          }

          await saveChatState(userText, finalReply);
        }
      }
    } else if (!res.ok) {
      removeThinking(thinking);
      if (isStaleOrCancelled()) return;
      removeFailedUserMessage();
      let errorMsg = `Server error (${res.status})`;
      try {
        const errData = await res.json();
        // Prefer explicit student-facing message over machine error code
        if (errData.message) {
          errorMsg = errData.message;
        } else if (errData.error) {
          errorMsg = errData.error;
        }

        // If upstream rate limited with valid retryAfter, start or update Image button countdown timer
        if (errData && errData.error === "UPSTREAM_RATE_LIMITED" && typeof errData.retryAfter === "number" && Number.isFinite(errData.retryAfter) && errData.retryAfter > 0) {
          startVisionCooldown(errData.retryAfter);
        }
      } catch (_) {
        if (res.status === 413) {
          errorMsg = "The attached image exceeds the maximum supported size. Please upload a smaller image.";
        } else if (res.status === 429) {
          errorMsg = "⏳ Pythos is temporarily busy with high demand. Please wait a moment and try again.";
        } else if (res.status === 504) {
          errorMsg = "⏳ Analysis timed out. Please try asking again or breaking the problem into a smaller step.";
        }
      }
      appendMessage("assistant", errorMsg.startsWith("⏳") || errorMsg.startsWith("⚠️") || errorMsg.startsWith("⚙️") || errorMsg.startsWith("🌩️") || errorMsg.startsWith("🔌") || errorMsg.startsWith("❌") ? errorMsg : `⚠️ ${errorMsg}`);
    } else {
      // Legacy Synchronous JSON Fallback
      const data = await res.json();
      removeThinking(thinking);
      if (isStaleOrCancelled()) return;

      if (data.message && data.message.content) {
        const botReply = data.message.content.trim();
        messages.push({ role: "assistant", content: botReply });
        appendMessage("assistant", botReply, null, {
          question: cleanText,
          claims: data.claims || [],
          verification: data.verification || [],
          verificationAudit: data.verificationAudit || [],
          model: data.model || "pythos:latest",
          withheld: data.withheld || false,
          withholdingReason: data.withholdingReason || null,
          withholdingExplanation: data.withholdingExplanation || null,
          withholdingDetails: data.withholdingDetails || null,
          verificationState: data.verificationState || null,
          verificationSummary: data.verificationSummary || null,
          handoffContract: data.handoffContract || null,
          proofAudit: data.proofAudit || null,
          casScratchpadUsed: Boolean(data.casScratchpadUsed),
          casScratchpadTools: Array.isArray(data.casScratchpadTools) ? data.casScratchpadTools : [],
          adversarialGuards: Array.isArray(data.adversarialGuards) ? data.adversarialGuards : [],
          isTutorHint: Boolean(data.isTutorHint)
        });

        // Save to Firebase
        await saveChatState(userText, botReply);
      } else {
        removeFailedUserMessage();
        // If legacy response returns error structure with UPSTREAM_RATE_LIMITED and retryAfter
        if (data && data.error === "UPSTREAM_RATE_LIMITED" && typeof data.retryAfter === "number" && Number.isFinite(data.retryAfter) && data.retryAfter > 0) {
          startVisionCooldown(data.retryAfter);
        }
        const errNotice = data.message || "The Oracle is silent. (API Error)";
        appendMessage("assistant", errNotice);
      }
    }

  } catch (err) {
    if (isStaleOrCancelled() || userStoppedGeneration || (err && (err.name === 'AbortError' || String(err.message || '').toLowerCase().includes('abort')))) {
      removeThinking(thinking);
      return;
    }
    console.error(err);
    removeThinking(thinking);
    removeFailedUserMessage();
    appendMessage("assistant", "The connection to Athens has been lost. Is the inference server running?");
  } finally {
    if (requestSeq === activeRequestSeq) {
      activeAbortController = null;
      activeStreamReader = null;
      activeThinkingElement = null;
      activeDraftBubble = null;
      userStoppedGeneration = false;
      setInputLocked(false);
    }
  }
}

// =====================================
// CHAT PROMPT HISTORY (CLI ↑ / ↓ STYLE)
// =====================================
const promptHistory = [];
let historyIndex = -1;
let savedDraft = "";

function addToPromptHistory(text) {
  const trimmed = text.trim();
  if (!trimmed) return;
  // Do not duplicate consecutive identical entries
  if (promptHistory.length === 0 || promptHistory[promptHistory.length - 1] !== trimmed) {
    promptHistory.push(trimmed);
  }
  historyIndex = -1;
  savedDraft = "";
}

// =====================================
// EVENTS
// =====================================
button.addEventListener("click", () => {
  if (isProcessing) {
    stopGeneration();
    return;
  }
  addToPromptHistory(input.value);
  askPythos(input.value);
});

// Escape key stops generation if Pythos is thinking or streaming
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && isProcessing) {
    const modalVisible = (typeof reportModalEl !== "undefined" && reportModalEl && reportModalEl.classList.contains("visible")) ||
      (typeof guideOverlay !== "undefined" && guideOverlay && guideOverlay.classList.contains("visible")) ||
      (document.getElementById("pythosConfirmModal") && document.getElementById("pythosConfirmModal").classList.contains("visible"));
    if (!modalVisible) {
      e.preventDefault();
      stopGeneration();
    }
  }
});

const userInputContainer = document.getElementById("userInputContainer");
const userInputBackdrop = document.getElementById("userInputBackdrop");

function syncInputOverlay() {
  if (window.PythosMathInputEngine && userInputBackdrop && input) {
    window.PythosMathInputEngine.syncInputBackdrop(input, userInputBackdrop, userInputContainer);
  }
}

function autoResizeInput() {
  if (!input) return;
  input.style.height = "auto";
  const newHeight = Math.min(Math.max(input.scrollHeight, 38), 180);
  input.style.height = `${newHeight}px`;
  input.style.overflowY = input.scrollHeight > 180 ? "auto" : "hidden";
  if (userInputBackdrop) {
    userInputBackdrop.scrollTop = input.scrollTop;
  }
}

// Ensure the enclosing form cannot trigger a separate submission
const inputForm = document.querySelector(".input-wrapper");
if (inputForm) {
  inputForm.addEventListener("submit", e => {
    e.preventDefault();
  });
}

input.addEventListener("keydown", e => {
  // Ignore Enter during IME composition or virtual keyboard input
  if (e.isComposing || e.keyCode === 229) return;

  if (e.key === "Enter") {
    if (e.shiftKey) {
      // Shift + Enter creates a new line in the text input
      // Native textarea inserts \n; auto-resize on next tick or input event
      setTimeout(autoResizeInput, 0);
      return;
    }

    // Regular Enter without Shift submits the query
    e.preventDefault();
    if (e.repeat || isProcessing) return;
    addToPromptHistory(input.value);
    askPythos(input.value);
    return;
  }

  // Handle terminal-style Arrow Up / Down navigation
  if (e.key === "ArrowUp") {
    // Only intercept if cursor is at the very beginning of the input (or single-line input)
    if (input.selectionStart === 0 && input.selectionEnd === 0) {
      if (promptHistory.length > 0) {
        if (historyIndex === -1) {
          savedDraft = input.value; // Save whatever the user was typing
          historyIndex = promptHistory.length - 1;
        } else if (historyIndex > 0) {
          historyIndex--;
        }
        input.value = promptHistory[historyIndex];
        e.preventDefault();
        autoResizeInput();
        renderInputPreview();
      }
    }
  } else if (e.key === "ArrowDown") {
    // Only intercept if cursor is at the end of the input (or moving forward through history)
    if (historyIndex !== -1) {
      if (historyIndex < promptHistory.length - 1) {
        historyIndex++;
        input.value = promptHistory[historyIndex];
      } else {
        // Return to the current draft
        historyIndex = -1;
        input.value = savedDraft;
      }
      e.preventDefault();
      autoResizeInput();
      renderInputPreview();
    }
  }
});

// Real-time In-Bar Math Rendering & Auto-Formatting
input.addEventListener("input", () => {
  if (input.value.length > MAX_INPUT_LENGTH) {
    input.value = input.value.substring(0, MAX_INPUT_LENGTH);
  }
  if (window.PythosMathInputEngine) {
    window.PythosMathInputEngine.applyAutoFormatToInputElement(input);
  }
  autoResizeInput();
  syncInputOverlay();
  const len = input.value.length;
  if (charCounter) {
    if (len > 100) {
      charCounter.style.display = "inline";
      charCounter.textContent = `${len}/${MAX_INPUT_LENGTH}`;
      charCounter.style.color = len > 1400 ? "#ef4444" : "var(--text-muted)";
    } else {
      charCounter.style.display = "none";
    }
  }
  renderInputPreview();
});

input.addEventListener("paste", () => {
  setTimeout(() => {
    if (window.PythosMathInputEngine) {
      window.PythosMathInputEngine.applyAutoFormatToInputElement(input);
    }
    autoResizeInput();
    renderInputPreview();
  }, 10);
});

input.addEventListener("scroll", () => {
  if (userInputBackdrop) {
    userInputBackdrop.scrollTop = input.scrollTop;
    userInputBackdrop.scrollLeft = input.scrollLeft;
  }
});

// Initialize input sizing
autoResizeInput();

// Mobile menu toggle & sidebar backdrop management
const sidebar = document.getElementById("sidebar");
const sidebarOverlay = document.getElementById("sidebarOverlay");
const mobileMenuBtn = document.getElementById("mobileMenuBtn");
const sidebarCloseBtn = document.getElementById("sidebarCloseBtn");

function openMobileSidebar() {
  if (sidebar) sidebar.classList.add("open");
  if (sidebarOverlay) sidebarOverlay.classList.add("visible");
}

function closeMobileSidebar() {
  if (sidebar) sidebar.classList.remove("open");
  if (sidebarOverlay) sidebarOverlay.classList.remove("visible");
}

if (mobileMenuBtn) {
  mobileMenuBtn.addEventListener("click", () => {
    if (sidebar && sidebar.classList.contains("open")) {
      closeMobileSidebar();
    } else {
      openMobileSidebar();
    }
  });
}

if (sidebarCloseBtn) {
  sidebarCloseBtn.addEventListener("click", closeMobileSidebar);
}

if (sidebarOverlay) {
  sidebarOverlay.addEventListener("click", closeMobileSidebar);
}

// Close sidebar on Escape key
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && sidebar && sidebar.classList.contains("open")) {
    closeMobileSidebar();
  }
});

// =====================================
// MATH INPUT GUIDE
// =====================================
const guideOverlay = document.getElementById("mathGuideOverlay");
const helpBtn = document.getElementById("helpBtn");
const mathGuideClose = document.getElementById("mathGuideClose");

function openMathGuide() {
  if (!guideOverlay) return;
  guideOverlay.classList.add("visible");
  if (helpBtn) helpBtn.setAttribute("aria-expanded", "true");
  if (mathGuideClose) mathGuideClose.focus();
}

function closeMathGuide() {
  if (!guideOverlay) return;
  guideOverlay.classList.remove("visible");
  if (helpBtn) {
    helpBtn.setAttribute("aria-expanded", "false");
    helpBtn.focus();
  }
}

if (helpBtn) {
  helpBtn.addEventListener("click", openMathGuide);
}

if (mathGuideClose) {
  mathGuideClose.addEventListener("click", closeMathGuide);
}

if (guideOverlay) {
  guideOverlay.addEventListener("click", (e) => {
    if (e.target === guideOverlay) closeMathGuide();
  });
}

// Click-to-insert: clicking a guide example or starter phrase inserts text into the input
document.querySelectorAll(".guide-item[data-insert], .starter-tag[data-insert]").forEach(item => {
  item.addEventListener("click", () => {
    const text = item.getAttribute("data-insert");
    const inputEl = document.getElementById("userInput");
    // If it's a starter phrase, set it cleanly; if it's a math item, insert at cursor
    if (item.classList.contains("starter-tag")) {
      inputEl.value = text;
      closeMathGuide();
    } else {
      const start = inputEl.selectionStart;
      const end = inputEl.selectionEnd;
      const current = inputEl.value;
      inputEl.value = current.substring(0, start) + text + current.substring(end);
    }
    inputEl.focus();
    inputEl.dispatchEvent(new Event("input"));
  });
});

// Close guide with Escape key
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && guideOverlay && guideOverlay.classList.contains("visible")) {
    closeMathGuide();
  }
});

// =====================================
// // FLOATING WINDOW UTILITIES
//
// =====================================
let topFloatingZIndex = 1005;
function bringFloatingWindowToFront(winEl) {
  if (!winEl || winEl.classList.contains("docked-equation-drawer")) return;
  topFloatingZIndex += 1;
  winEl.style.zIndex = String(topFloatingZIndex);
}

function makeDraggable(winEl, handleEl) {
  let isDragging = false;
  let activePointerId = null;
  let offsetX = 0;
  let offsetY = 0;

  const bringFront = () => bringFloatingWindowToFront(winEl);
  winEl.addEventListener("mousedown", bringFront);
  if (window.PointerEvent) {
    winEl.addEventListener("pointerdown", bringFront);
  }

  const startDrag = (clientX, clientY, pointerId = null) => {
    if (winEl.classList.contains("docked-equation-drawer")) return false;
    isDragging = true;
    activePointerId = pointerId;
    const r = winEl.getBoundingClientRect();
    offsetX = clientX - r.left;
    offsetY = clientY - r.top;
    bringFloatingWindowToFront(winEl);
    return true;
  };

  const moveDrag = (clientX, clientY) => {
    if (!isDragging) return;
    const x = Math.max(10, Math.min(window.innerWidth - winEl.offsetWidth - 10, clientX - offsetX));
    const y = Math.max(10, Math.min(window.innerHeight - winEl.offsetHeight - 10, clientY - offsetY));
    winEl.style.left = `${x}px`;
    winEl.style.top = `${y}px`;
    winEl.style.right = "auto";
  };

  const endDrag = () => {
    isDragging = false;
    activePointerId = null;
  };

  // Modern Unified Pointer Events (Mouse, Touch, Pen)
  if (window.PointerEvent) {
    handleEl.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button") || e.target.closest("input") || e.target.closest("select")) return;
      if (startDrag(e.clientX, e.clientY, e.pointerId)) {
        try { handleEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
    });

    handleEl.addEventListener("pointermove", (e) => {
      if (!isDragging || e.pointerId !== activePointerId) return;
      moveDrag(e.clientX, e.clientY);
    });

    const onPointerEnd = (e) => {
      if (isDragging && (activePointerId === null || e.pointerId === activePointerId)) {
        try {
          if (handleEl.hasPointerCapture(e.pointerId)) {
            handleEl.releasePointerCapture(e.pointerId);
          }
        } catch (_) {}
        endDrag();
      }
    };
    handleEl.addEventListener("pointerup", onPointerEnd);
    handleEl.addEventListener("pointercancel", onPointerEnd);
  } else {
    // Touch & Mouse fallbacks
    handleEl.addEventListener("mousedown", (e) => {
      if (e.target.closest("button") || e.target.closest("input") || e.target.closest("select")) return;
      startDrag(e.clientX, e.clientY);
    });
    document.addEventListener("mousemove", (e) => {
      if (isDragging) moveDrag(e.clientX, e.clientY);
    });
    document.addEventListener("mouseup", endDrag);

    handleEl.addEventListener("touchstart", (e) => {
      if (e.target.closest("button") || e.target.closest("input") || e.target.closest("select")) return;
      if (e.touches && e.touches[0]) {
        startDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });
    document.addEventListener("touchmove", (e) => {
      if (isDragging && e.touches && e.touches[0]) {
        moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, { passive: true });
    document.addEventListener("touchend", endDrag);
  }
}

// Visual Viewport Mobile Keyboard Handling
if (typeof window !== "undefined" && window.visualViewport) {
  const onViewportChange = () => {
    if (window.innerWidth <= 768) {
      const output = document.getElementById("output");
      if (output && document.activeElement && (document.activeElement.tagName === "TEXTAREA" || document.activeElement.tagName === "INPUT")) {
        output.scrollTop = output.scrollHeight;
      }
    }
  };
  window.visualViewport.addEventListener("resize", onViewportChange);
}

function syncPearsonExpandButtonState(isOpen) {
  const pearsonBtn = document.getElementById("pearsonExpandBtn");
  const pearsonLabel = document.getElementById("pearsonExpandLabel");
  if (pearsonBtn) {
    pearsonBtn.classList.toggle("active", Boolean(isOpen));
    pearsonBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  }
  if (pearsonLabel) {
    pearsonLabel.textContent = isOpen ? "∑ Hide Builder ▾" : "∑ More Equations ▴";
  }
}

function openFloatingWindowById(windowId, toggleBtnId) {
  const win = document.getElementById(windowId);
  const toggleBtn = toggleBtnId ? document.getElementById(toggleBtnId) : document.querySelector(`[aria-controls="${windowId}"]`);
  if (!win) return;

  // Allow multiple applets to stay open simultaneously on desktop;
  // only collapse other floating windows on narrow mobile screens (<= 640px)
  if (window.innerWidth <= 640 && !win.classList.contains("docked-equation-drawer")) {
    document.querySelectorAll(".floating-window:not(.docked-equation-drawer)").forEach(other => {
      if (other !== win) {
        other.style.setProperty("display", "none", "important");
        other.classList.remove("active");
        const otherBtn = document.querySelector(`[aria-controls="${other.id}"]`);
        if (otherBtn) {
          otherBtn.classList.remove("active");
          otherBtn.setAttribute("aria-expanded", "false");
        }
      }
    });
  }

  win.style.setProperty("display", "flex", "important");
  win.classList.add("active");
  bringFloatingWindowToFront(win);
  if (toggleBtn) {
    toggleBtn.classList.add("active");
    toggleBtn.setAttribute("aria-expanded", "true");
  }
  if (windowId === "floatEditorWindow") {
    syncPearsonExpandButtonState(true);
    ensureMathLiveLoaded().catch(() => {});
  }
}

function closeFloatingWindowById(windowId, toggleBtnId) {
  const win = document.getElementById(windowId);
  const toggleBtn = toggleBtnId ? document.getElementById(toggleBtnId) : document.querySelector(`[aria-controls="${windowId}"]`);
  if (!win) return;
  win.style.setProperty("display", "none", "important");
  win.classList.remove("active");
  if (toggleBtn) {
    toggleBtn.classList.remove("active");
    toggleBtn.setAttribute("aria-expanded", "false");
  }
  if (windowId === "floatEditorWindow") {
    syncPearsonExpandButtonState(false);
  }
}

function setupFloatingTool(toggleBtnId, windowId, closeBtnId) {
  const toggleBtn = document.getElementById(toggleBtnId);
  const win = document.getElementById(windowId);
  const closeBtn = document.getElementById(closeBtnId);
  if (!toggleBtn || !win || !closeBtn) return;
  const header = win.querySelector(".window-header");

  if (header && !win.classList.contains("docked-equation-drawer")) {
    makeDraggable(win, header);
  }

  function openTool() {
    openFloatingWindowById(windowId, toggleBtnId);
    const targetInput = win.querySelector("input:not([readonly]), math-field, button");
    if (targetInput) {
      setTimeout(() => targetInput.focus(), 60);
    }
  }

  function closeTool() {
    closeFloatingWindowById(windowId, toggleBtnId);
    toggleBtn.focus();
  }

  toggleBtn.addEventListener("click", () => {
    const isVisible = win.classList.contains("active") || (win.style.display !== "none" && window.getComputedStyle(win).display !== "none");
    if (isVisible) {
      closeTool();
    } else {
      openTool();
    }
  });

  closeBtn.addEventListener("click", () => {
    closeTool();
  });

  win.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeTool();
    }
  });
}

// Initialize tools
setupFloatingTool("toolCalcBtn", "floatCalcWindow", "calcCloseBtn");
setupFloatingTool("toolGraphBtn", "floatGraphWindow", "graphCloseBtn");
setupFloatingTool("toolCheckBtn", "floatCheckWindow", "checkCloseBtn");
setupFloatingTool("toolUnitsBtn", "floatUnitsWindow", "unitsCloseBtn");
setupFloatingTool("toolMatrixBtn", "floatMatrixWindow", "matrixCloseBtn");
setupFloatingTool("toolEditorBtn", "floatEditorWindow", "editorCloseBtn");

// =====================================
// PHASE 3: STRUCTURED CONTEXTUAL TOOL HANDOFF
// =====================================
function isSafeHandoffString(val, maxLen = 300) {
  return typeof val === "string" && val.trim().length > 0 && val.length <= maxLen && !/[<>`]/.test(val);
}

function validateToolHandoffAction(action) {
  if (!action || typeof action !== "object" || typeof action.id !== "string") {
    return { valid: false, reason: "Invalid handoff action payload." };
  }
  const params = (action.params && typeof action.params === "object") ? action.params : {};
  switch (action.id) {
    case "graph":
      return isSafeHandoffString(params.expression) &&
        !/^(?:it|this|that|these|those|the\s+(?:function|curve|graph|equation))$/i.test(params.expression.trim()) &&
        (Boolean(getCompiledGraphExpr(params.expression)) || Boolean(parseCircleExpr(params.expression)))
        ? { valid: true }
        : { valid: false, reason: "Invalid or missing graph expression." };
    case "check_work":
      return isSafeHandoffString(params.equation) && params.equation.includes("=")
        ? { valid: true }
        : { valid: false, reason: "Check Work requires a valid equation containing '='." };
    case "matrix":
      if (params.matrixA !== undefined) {
        try {
          const parsed = JSON.parse(params.matrixA);
          if (!Array.isArray(parsed) || !parsed.length || !Array.isArray(parsed[0])) {
            return { valid: false, reason: "Malformed matrix payload." };
          }
        } catch (_) {
          return { valid: false, reason: "Unparseable matrix payload." };
        }
      }
      return { valid: true };
    case "units":
      return (isSafeHandoffString(params.valueWithUnit, 100) && isSafeHandoffString(params.targetUnit, 60))
        ? { valid: true }
        : { valid: false, reason: "Invalid unit conversion parameters." };
    case "sim_lab":
      return isSafeHandoffString(params.simId, 80)
        ? { valid: true }
        : { valid: false, reason: "Missing simulation identifier." };
    case "domain_restrictions":
      return (Array.isArray(action.restrictions) && action.restrictions.length > 0)
        ? { valid: true }
        : { valid: false, reason: "No verified domain restrictions to display." };
    case "try_another_method":
      return isSafeHandoffString(action.prompt, 800)
        ? { valid: true }
        : { valid: false, reason: "Missing follow-up prompt." };
    default:
      return { valid: false, reason: `Unsupported tool handoff: ${action.id}` };
  }
}

function closeToolboxPopoverIfOpen() {
  const pop = document.getElementById("toolboxPopoverMenu");
  const btn = document.getElementById("toolboxMenuBtn");
  if (pop && pop.classList.contains("open")) {
    pop.classList.remove("open");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
}

function executeContextualToolHandoff(action, contract, opts = {}) {
  const check = validateToolHandoffAction(action);
  if (!check.valid) {
    console.warn("[TOOL HANDOFF REJECTED]:", check.reason);
    return { ok: false, reason: check.reason };
  }

  closeToolboxPopoverIfOpen();
  const engine = window.PythosMathInputEngine;
  const params = action.params || {};

  if (action.id === "graph") {
    const graphInputEl = document.getElementById("graphFuncInput");
    const expr = engine && typeof engine.normalizeMathInputForParser === "function"
      ? engine.normalizeMathInputForParser(params.expression)
      : params.expression.trim();
    if (!isSafeHandoffString(expr)) return { ok: false, reason: "Unsupported expression for graphing." };
    openFloatingWindowById("floatGraphWindow", "toolGraphBtn");
    if (graphInputEl) {
      graphInputEl.value = expr;
      if (typeof drawGraph === "function") {
        try { drawGraph(expr); } catch (_) {}
      }
      setTimeout(() => graphInputEl.focus(), 40);
    }
    return { ok: true, tool: "floatGraphWindow" };
  }

  if (action.id === "check_work") {
    const checkEqEl = document.getElementById("checkEqInput");
    const checkVarEl = document.getElementById("checkVarInput");
    const checkAnsEl = document.getElementById("checkAnsInput");
    const checkResEl = document.getElementById("checkResultArea");
    const checkAskBtnEl = document.getElementById("checkAskPythosBtn");
    const eq = engine && typeof engine.normalizeMathInputForParser === "function"
      ? engine.normalizeMathInputForParser(params.equation)
      : params.equation.trim();
    if (!eq.includes("=")) return { ok: false, reason: "Equation must contain '='." };
    openFloatingWindowById("floatCheckWindow", "toolCheckBtn");
    if (checkEqEl) checkEqEl.value = eq;
    if (checkVarEl && isSafeHandoffString(params.variable || "", 12)) {
      checkVarEl.value = String(params.variable).trim();
    }
    // Always leave student's answer/work area empty so they solve/verify their own work
    if (checkAnsEl) checkAnsEl.value = "";
    if (checkResEl) checkResEl.style.display = "none";
    if (checkAskBtnEl) checkAskBtnEl.style.display = "none";
    if (checkAnsEl) setTimeout(() => checkAnsEl.focus(), 40);
    return { ok: true, tool: "floatCheckWindow" };
  }

  if (action.id === "matrix") {
    openFloatingWindowById("floatMatrixWindow", "toolMatrixBtn");
    const matAEl = document.getElementById("matrixAInput");
    const matBEl = document.getElementById("matrixBInput");
    if (matAEl && params.matrixA) matAEl.value = params.matrixA;
    if (matBEl && params.matrixB) matBEl.value = params.matrixB;
    if (matAEl) setTimeout(() => matAEl.focus(), 40);
    return { ok: true, tool: "floatMatrixWindow" };
  }

  if (action.id === "units") {
    openFloatingWindowById("floatUnitsWindow", "toolUnitsBtn");
    const uValEl = document.getElementById("unitsValueInput");
    const uTgtEl = document.getElementById("unitsTargetInput");
    if (uValEl && params.valueWithUnit) uValEl.value = params.valueWithUnit;
    if (uTgtEl && params.targetUnit) uTgtEl.value = params.targetUnit;
    if (typeof runUnitConversion === "function") {
      try { runUnitConversion(); } catch (_) {}
    }
    return { ok: true, tool: "floatUnitsWindow" };
  }

  if (action.id === "sim_lab") {
    const simApi = window.PythosSimLab;
    if (!simApi || typeof simApi.open !== "function") {
      return { ok: false, reason: "Simulation Lab is unavailable." };
    }
    const validCatalog = Array.isArray(simApi.catalog) && simApi.catalog.some(s => s.id === params.simId);
    if (!validCatalog) {
      return { ok: false, reason: "Unsupported simulation topic." };
    }
    simApi.open();
    if (typeof simApi.launch === "function") {
      simApi.launch(params.simId);
    }
    return { ok: true, tool: "simLabOverlay", simId: params.simId };
  }

  if (action.id === "domain_restrictions") {
    const container = opts.containerEl;
    if (!container) return { ok: false, reason: "No message container for restrictions." };
    let panel = container.querySelector(".pythos-domain-restrictions-panel");
    if (panel) {
      const nextVisible = panel.style.display === "none";
      panel.style.display = nextVisible ? "block" : "none";
      if (opts.btnEl) {
        opts.btnEl.classList.toggle("active", nextVisible);
        opts.btnEl.setAttribute("aria-expanded", nextVisible ? "true" : "false");
      }
      return { ok: true, expanded: nextVisible };
    }
    const formatDomainMath = (rawText) => String(rawText)
      .replace(/!=/g, "≠")
      .replace(/>=/g, "≥")
      .replace(/<=/g, "≤")
      .replace(/\bn\*pi\b/g, "nπ")
      .replace(/\bpi\b/g, "π")
      .replace(/n\s*(?:in|∈)\s*Z\b/g, "n ∈ ℤ");
    panel = document.createElement("div");
    panel.className = "pythos-domain-restrictions-panel";
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "Verified domain restrictions");
    const listHtml = action.restrictions.map(r => `<li><code>${escapeHtml(formatDomainMath(r))}</code></li>`).join("");
    panel.innerHTML = `<strong>Domain Restrictions${contract?.normalizedExpression ? ` for <code>${escapeHtml(contract.normalizedExpression)}</code>` : ""}:</strong><ul>${listHtml}</ul>`;
    container.appendChild(panel);
    if (opts.btnEl) {
      opts.btnEl.classList.add("active");
      opts.btnEl.setAttribute("aria-expanded", "true");
    }
    return { ok: true, expanded: true };
  }

  if (action.id === "try_another_method") {
    if (isProcessing) return { ok: false, reason: "Busy processing another request." };
    if (typeof addToPromptHistory === "function") addToPromptHistory(action.prompt);
    askPythos(action.prompt);
    return { ok: true, tool: "chat" };
  }

  return { ok: false, reason: "Unhandled handoff action." };
}

function getHandoffActionIcon(id) {
  switch (id) {
    case "graph": return "📈";
    case "check_work": return "✓";
    case "domain_restrictions": return "⚠️";
    case "try_another_method": return "🔄";
    case "matrix": return "⊞";
    case "units": return "⚖️";
    case "sim_lab": return "🧪";
    default: return "↗";
  }
}

function renderContextualHandoffRow(contentDiv, contract) {
  if (!contentDiv || !contract || !Array.isArray(contract.tools) || contract.tools.length === 0) return;
  const validActions = contract.tools.filter(a => validateToolHandoffAction(a).valid);
  if (validActions.length === 0) return;

  const row = document.createElement("div");
  row.className = "pythos-handoff-row";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Open problem in Pythos tools");

  validActions.forEach((action) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pythos-handoff-btn";
    btn.dataset.handoffId = action.id;
    btn.innerHTML = `<span aria-hidden="true">${getHandoffActionIcon(action.id)}</span><span>${escapeHtml(action.label || action.id)}</span>`;
    btn.addEventListener("click", () => {
      executeContextualToolHandoff(action, contract, { containerEl: contentDiv, btnEl: btn });
    });
    row.appendChild(btn);
  });

  contentDiv.appendChild(row);
}

if (typeof window !== "undefined") {
  window.PythosToolHandoff = {
    validateToolHandoffAction,
    executeContextualToolHandoff
  };
}

// =====================================
// // VISUAL EQUATION EDITOR & PEARSON BAR (MathLive — Lazy-Loaded on Demand)
//
// =====================================
const mathField = document.getElementById("visualMathField");
const editorStatusMsg = document.getElementById("editorStatusMsg");
const editorModeToggle = document.getElementById("editorModeToggle");
const editorPaletteContainer = document.getElementById("editorPaletteContainer");
const pearsonExpandBtn = document.getElementById("pearsonExpandBtn");

let mathLiveLoadPromise = null;
function ensureMathLiveLoaded() {
  if (editorPaletteContainer && !editorPaletteContainer.dataset.mathRendered) {
    editorPaletteContainer.dataset.mathRendered = "true";
    renderMath(editorPaletteContainer);
  }
  if (typeof window.customElements !== "undefined" && window.customElements.get("math-field")) {
    return Promise.resolve();
  }
  if (mathLiveLoadPromise) return mathLiveLoadPromise;
  mathLiveLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/mathlive@0.101.0/mathlive.min.js";
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load MathLive equation editor"));
    document.head.appendChild(script);
  });
  return mathLiveLoadPromise;
}

const toolEditorBtnEl = document.getElementById("toolEditorBtn");
if (toolEditorBtnEl) {
  toolEditorBtnEl.addEventListener("click", () => {
    ensureMathLiveLoaded().catch(() => {});
  });
}

if (pearsonExpandBtn) {
  pearsonExpandBtn.addEventListener("click", () => {
    const editorWin = document.getElementById("floatEditorWindow");
    if (!editorWin) return;
    const isVisible = editorWin.classList.contains("active") || (editorWin.style.display !== "none" && window.getComputedStyle(editorWin).display !== "none");
    if (isVisible) {
      closeFloatingWindowById("floatEditorWindow", "toolEditorBtn");
    } else {
      openFloatingWindowById("floatEditorWindow", "toolEditorBtn");
      if (mathField) setTimeout(() => mathField.focus(), 60);
    }
  });
}

// Track last focused math input so Pearson quick-strip buttons insert into active input or chat bar
let lastFocusedMathInput = document.getElementById("userInput");
["userInput", "calcDisplay", "graphFuncInput", "checkEqInput", "matrixAInput", "unitsValueInput"].forEach(id => {
  const el = document.getElementById(id);
  if (el) {
    el.addEventListener("focus", () => {
      lastFocusedMathInput = el;
    });
  }
});

// Wire Pearson Quick Math Bar buttons
document.querySelectorAll(".pearson-quick-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    const quickLatex = btn.getAttribute("data-quick-latex") || "";
    const quickText = btn.getAttribute("data-quick-text") || quickLatex;
    const editorWin = document.getElementById("floatEditorWindow");
    const editorOpen = editorWin && (editorWin.classList.contains("active") || (editorWin.style.display !== "none" && window.getComputedStyle(editorWin).display !== "none"));

    if (editorOpen && mathField) {
      insertIntoMathField(quickLatex);
      return;
    }

    const targetEl = lastFocusedMathInput || document.getElementById("userInput");
    if (targetEl) {
      const start = typeof targetEl.selectionStart === "number" ? targetEl.selectionStart : targetEl.value.length;
      const end = typeof targetEl.selectionEnd === "number" ? targetEl.selectionEnd : targetEl.value.length;
      const cur = targetEl.value === "0" && targetEl.id === "calcDisplay" ? "" : targetEl.value;
      targetEl.value = cur.substring(0, start) + quickText + cur.substring(end);
      targetEl.focus();
      const newCursor = start + quickText.length;
      try { targetEl.setSelectionRange(newCursor, newCursor); } catch (_) {}
      targetEl.dispatchEvent(new Event("input"));
    }
  });
});

let isKeyboardMode = false;

if (editorModeToggle) {
  editorModeToggle.addEventListener("click", () => {
    isKeyboardMode = !isKeyboardMode;
    if (isKeyboardMode) {
      editorModeToggle.textContent = "🎨 Visual Palette";
      editorModeToggle.style.background = "var(--primary-color)";
      editorModeToggle.style.color = "#ffffff";
      if (editorPaletteContainer) editorPaletteContainer.style.display = "none";
      showEditorStatus("Keyboard Mode: Type naturally (e.g. x^2 + sqrt(x))");
    } else {
      editorModeToggle.textContent = "⌨️ Keyboard Mode";
      editorModeToggle.style.background = "var(--sidebar-hover)";
      editorModeToggle.style.color = "var(--text-main)";
      if (editorPaletteContainer) editorPaletteContainer.style.display = "block";
      showEditorStatus("Visual Mode: Click templates to build expressions");
    }
    if (mathField) mathField.focus();
  });
}

function showEditorStatus(msg) {
  if (!editorStatusMsg) return;
  editorStatusMsg.style.display = "block";
  editorStatusMsg.textContent = msg;
  setTimeout(() => { editorStatusMsg.style.display = "none"; }, 2500);
}

function getEquationBuilderLatex() {
  if (mathField) {
    if (typeof mathField.getValue === "function") {
      const v = mathField.getValue("latex");
      if (v && v.trim()) return v.trim();
    }
    if (typeof mathField.value === "string" && mathField.value.trim()) {
      return mathField.value.trim();
    }
    if (typeof mathField.textContent === "string" && mathField.textContent.trim()) {
      return mathField.textContent.trim();
    }
  }
  const userInp = document.getElementById("userInput");
  if (userInp && userInp.value.trim()) {
    return userInp.value.trim().replace(/^\$+|\$+$/g, "");
  }
  return "";
}

function insertIntoMathField(template) {
  if (!mathField || !template) return;
  if (typeof mathField.insert === "function") {
    mathField.insert(template, { focus: true });
    return;
  }
  const cleaned = template.replace(/#\?/g, "x");
  if (typeof mathField.value === "string") {
    mathField.value = (mathField.value ? mathField.value + " " : "") + cleaned;
  } else {
    mathField.textContent = (mathField.textContent ? mathField.textContent + " " : "") + cleaned;
  }
  ensureMathLiveLoaded().then(() => {
    if (mathField && typeof mathField.focus === "function") mathField.focus();
  }).catch(() => {});
}

function convertLatexToMathJs(rawLatex, { stripFunctionPrefix = false, stripAllLhs = false } = {}) {
  if (!rawLatex) return "";
  let s = String(rawLatex).trim();
  s = s.replace(/\\placeholder\{([^}]*)\}/g, "$1").replace(/#\?/g, "x");
  if (stripFunctionPrefix) {
    s = s.replace(/^[fgh]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*/i, "").replace(/^y\s*=\s*/i, "");
  }
  if (stripAllLhs && s.includes("=")) {
    const parts = s.split("=");
    if (parts.length === 2 && /^[a-zA-Z0-9_()^\s]+$/.test(parts[0].trim()) && parts[0].trim().length <= 8) {
      s = parts[1].trim();
    }
  }
  s = s.replace(/\\begin\{[pbvBV]?matrix\}([\s\S]*?)\\end\{[pbvBV]?matrix\}/g, (_, body) => {
    const rows = body.split(/\\\\/).map(r => r.trim()).filter(Boolean);
    const parsedRows = rows.map(r => `[${r.split("&").map(c => c.trim() || "0").join(", ")}]`);
    return `[${parsedRows.join(", ")}]`;
  });
  for (let i = 0; i < 5; i++) {
    s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "(($1)/($2))");
    s = s.replace(/\\frac\s*(\d)\s*(\d)/g, "(($1)/($2))");
    s = s.replace(/\\sqrt\s*\[([^\[\]]+)\]\s*\{([^{}]+)\}/g, "nthRoot($2, $1)");
    s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, "sqrt($1)");
    s = s.replace(/\\left\|([^|]+)\\right\|/g, "abs($1)");
  }
  s = s
    .replace(/\\left\s*([(\[{])/g, "$1")
    .replace(/\\right\s*([)\]}])/g, "$1")
    .replace(/\\(?:cdot|times)/g, "*")
    .replace(/\\div/g, "/")
    .replace(/\\pm/g, "+")
    .replace(/\\pi\b/g, "pi")
    .replace(/\\theta\b/g, "theta")
    .replace(/\\infty\b/g, "Infinity")
    .replace(/\\le\b/g, "<=")
    .replace(/\\ge\b/g, ">=")
    .replace(/\\neq\b/g, "!=")
    .replace(/\\(?:sin|cos|tan|sec|csc|cot|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log)\b/g, (m) => m.slice(1))
    .replace(/\^\{([^{}]+)\}/g, "^($1)")
    .replace(/_\{([^{}]+)\}/g, "_$1")
    .replace(/[{}]/g, (ch) => (ch === "{" ? "(" : ")"))
    .replace(/\\,/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

// Click-to-insert palette templates directly into visual math-field
document.querySelectorAll(".palette-btn[data-insert]").forEach(btn => {
  btn.addEventListener("click", () => {
    const template = btn.getAttribute("data-insert");
    insertIntoMathField(template);
  });
});

// 1. Send Expression to Pythos Chat
document.getElementById("sendEqToPythos").addEventListener("click", () => {
  const latex = getEquationBuilderLatex();
  if (!latex) return;
  const inputEl = document.getElementById("userInput");
  inputEl.value += (inputEl.value ? " " : "") + `$${latex}$`;
  inputEl.focus();
  inputEl.dispatchEvent(new Event("input"));
  showEditorStatus("Inserted into chat input!");
});

// 2. Send Expression to Scientific Calculator
document.getElementById("sendEqToCalc").addEventListener("click", () => {
  const latex = getEquationBuilderLatex();
  if (!latex) return;
  const expr = convertLatexToMathJs(latex, { stripFunctionPrefix: true, stripAllLhs: true });

  openFloatingWindowById("floatCalcWindow", "toolCalcBtn");
  const calcDisplayEl = document.getElementById("calcDisplay");
  if (calcDisplayEl) {
    calcDisplayEl.value = expr;
    calcCurrentExpr = expr;
    if (!/[a-df-zA-Z]/.test(expr.replace(/\b(sin|cos|tan|sqrt|ln|log|pi|abs|nthRoot)\b/g, ""))) {
      try { evaluateCalculator(); } catch (_) {}
    }
  }
  showEditorStatus("Sent to Scientific Calculator!");
});

// 3. Send Expression to Function Grapher
document.getElementById("sendEqToGraph").addEventListener("click", () => {
  const latex = getEquationBuilderLatex();
  if (!latex) return;
  const expr = convertLatexToMathJs(latex, { stripFunctionPrefix: true, stripAllLhs: true });

  openFloatingWindowById("floatGraphWindow", "toolGraphBtn");
  const graphInput = document.getElementById("graphFuncInput");
  if (graphInput) {
    graphInput.value = expr;
    const plotBtn = document.getElementById("graphPlotBtn");
    if (plotBtn) setTimeout(() => plotBtn.click(), 30);
  }
  showEditorStatus("Sent & Plotted in Function Grapher!");
});

// 4. Send Expression to Check My Work
document.getElementById("sendEqToCheck").addEventListener("click", () => {
  const latex = getEquationBuilderLatex();
  if (!latex) return;
  const expr = convertLatexToMathJs(latex, { stripFunctionPrefix: false, stripAllLhs: false });

  openFloatingWindowById("floatCheckWindow", "toolCheckBtn");
  const checkEqInputEl = document.getElementById("checkEqInput");
  if (checkEqInputEl) {
    checkEqInputEl.value = expr.includes("=") ? expr : `${expr} = 0`;
    checkEqInputEl.focus();
  }
  showEditorStatus("Sent to Check My Work!");
});

// 5. Send Expression to Matrix Calculator
const sendEqToMatrixBtn = document.getElementById("sendEqToMatrix");
if (sendEqToMatrixBtn) {
  sendEqToMatrixBtn.addEventListener("click", () => {
    const latex = getEquationBuilderLatex();
    if (!latex) return;
    const expr = convertLatexToMathJs(latex);

    openFloatingWindowById("floatMatrixWindow", "toolMatrixBtn");
    const matAInput = document.getElementById("matrixAInput");
    if (matAInput) {
      matAInput.value = expr.startsWith("[") ? expr : `[${expr}]`;
      matAInput.focus();
    }
    showEditorStatus("Sent to Matrix Calculator!");
  });
}

// 6. Copy LaTeX Code
document.getElementById("copyEqLaTeX").addEventListener("click", () => {
  const latex = getEquationBuilderLatex();
  if (!latex) return;
  navigator.clipboard.writeText(latex);
  showEditorStatus("LaTeX copied to clipboard!");
});

// =====================================
// // UNIT CONVERTER LOGIC
//
// =====================================
const unitsValueInput = document.getElementById("unitsValueInput");
const unitsTargetInput = document.getElementById("unitsTargetInput");
const unitsConvertBtn = document.getElementById("unitsConvertBtn");
const unitsResultArea = document.getElementById("unitsResultArea");
const unitsSendToPythos = document.getElementById("unitsSendToPythos");

// Custom Units Registration for Physics & Everyday Conversions
function registerCustomUnits(m) {
  if (!m || !m.createUnit) return;
  try {
    m.createUnit('mph', '1 mi/h', { override: true });
    m.createUnit('kph', '1 km/h', { override: true });
    m.createUnit('kmh', '1 km/h', { override: true });
    m.createUnit('mps', '1 m/s', { override: true });
    m.createUnit('fps', '1 ft/s', { override: true });
    m.createUnit('knot', '1.852 km/h', { override: true });
    m.createUnit('knots', '1 knot', { override: true });
    m.createUnit('cal', '4.184 J', { override: true });
    m.createUnit('kcal', '4184 J', { override: true });
    m.createUnit('btu', '1 BTU', { override: true });
  } catch (_) {}
}

function normalizeUnitString(str) {
  if (!str) return "";
  let s = str.trim().replace(/^(?:to|in)\s+/i, "");
  s = s.replace(/°\s*C\b/gi, "degC")
       .replace(/°\s*F\b/gi, "degF")
       .replace(/°\s*K\b/gi, "K");
  s = s.replace(/\bcelsius\b/gi, "degC");
  s = s.replace(/\bfahrenheit\b/gi, "degF");
  s = s.replace(/\bC\b/g, "degC");
  s = s.replace(/\bF\b/g, "degF");
  s = s.replace(/\bkph\b/gi, "kph");
  s = s.replace(/\bmph\b/gi, "mph");
  s = s.replace(/\bkmh\b/gi, "kmh");
  return s;
}

function runUnitConversion() {
  const rawVal = unitsValueInput.value.trim();
  const rawTarget = unitsTargetInput.value.trim();

  if (!rawVal) {
    unitsResultArea.style.display = "block";
    unitsResultArea.className = "check-result-area check-result-fail";
    unitsResultArea.innerHTML = "<strong>Error:</strong> Please enter a value and starting unit (e.g. 100 kph).";
    return;
  }
  if (!rawTarget) {
    unitsResultArea.style.display = "block";
    unitsResultArea.className = "check-result-area check-result-fail";
    unitsResultArea.innerHTML = "<strong>Error:</strong> Please enter a target unit (e.g. mph).";
    return;
  }

  try {
    if (window.math && window.math.unit) {
      registerCustomUnits(window.math);
      const normVal = normalizeUnitString(rawVal);
      const normTarget = normalizeUnitString(rawTarget);
      const u = window.math.unit(normVal);
      const converted = u.to(normTarget);
      unitsResultArea.style.display = "block";
      unitsResultArea.className = "check-result-area check-result-pass";
      unitsResultArea.innerHTML = `<strong>Result:</strong> ${escapeHtml(rawVal)} = <strong>${escapeHtml(converted.toString())}</strong>`;
    }
  } catch (err) {
    unitsResultArea.style.display = "block";
    unitsResultArea.className = "check-result-area check-result-fail";
    unitsResultArea.innerHTML = `<strong>Error:</strong> Cannot convert <em>${escapeHtml(rawVal)}</em> to <em>${escapeHtml(rawTarget)}</em>.`;
  }
}

unitsConvertBtn.addEventListener("click", runUnitConversion);

[unitsValueInput, unitsTargetInput].forEach(inp => {
  if (inp) {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runUnitConversion();
      }
    });
  }
});

unitsSendToPythos.addEventListener("click", () => {
  const text = unitsResultArea.innerText.replace("Result: ", "").trim() || `${unitsValueInput.value} to ${unitsTargetInput.value}`;
  const inputEl = document.getElementById("userInput");
  inputEl.value += (inputEl.value ? " " : "") + text;
  inputEl.focus();
  inputEl.dispatchEvent(new Event("input"));
});

// =====================================
// // MATRIX CALCULATOR LOGIC
//
// =====================================
const matrixAInput = document.getElementById("matrixAInput");
const matrixBInput = document.getElementById("matrixBInput");
const matrixResultArea = document.getElementById("matrixResultArea");
const matrixSendToPythos = document.getElementById("matrixSendToPythos");

function parseMatrix(inputStr) {
  let raw = String(inputStr || "").trim();
  // Support pasted LaTeX \begin{bmatrix}...\end{bmatrix} / pmatrix / vmatrix
  const matMatch = raw.match(/\\begin\{[bpv]?matrix\}([\s\S]*?)\\end\{[bpv]?matrix\}/);
  if (matMatch) {
    const rows = matMatch[1].trim().split(/\\\\/).map(r =>
      r.trim().split("&").map(cell => cell.trim()).filter(Boolean)
    ).filter(r => r.length > 0);
    if (rows.length > 0) {
      raw = `[${rows.map(r => `[${r.join(", ")}]`).join(", ")}]`;
    }
  }
  raw = raw.replace(/[−–—]/g, "-").replace(/[×·]/g, "*");
  try {
    return JSON.parse(raw);
  } catch (e) {
    return window.math.evaluate(raw);
  }
}

function displayMatrixResult(res, opName) {
  matrixResultArea.style.display = "block";
  matrixResultArea.className = "check-result-area check-result-pass";
  const arr = (res && typeof res === "object" && typeof res.toArray === "function") ? res.toArray() : res;
  if (Array.isArray(arr) && arr.length > 0 && Array.isArray(arr[0])) {
    const rowsHtml = arr.map(row =>
      `<div>[${row.map(v => typeof v === "number" ? cleanFloat(v) : escapeHtml(String(v))).join(",  ")}]</div>`
    ).join("");
    matrixResultArea.innerHTML = `<strong>${escapeHtml(opName)}:</strong><div style="font-family:monospace; margin-top:4px; line-height:1.45;">${rowsHtml}</div>`;
    return;
  }
  const formatted = typeof arr === "number" ? cleanFloat(arr) : JSON.stringify(arr);
  matrixResultArea.innerHTML = `<strong>${escapeHtml(opName)}:</strong><br><code>${escapeHtml(String(formatted))}</code>`;
}

document.getElementById("matDetBtn").addEventListener("click", () => {
  try {
    const a = parseMatrix(matrixAInput.value);
    const d = window.math.det(a);
    displayMatrixResult(d, "det(A)");
  } catch (err) {
    matrixResultArea.style.display = "block";
    matrixResultArea.className = "check-result-area check-result-fail";
    matrixResultArea.innerHTML = `Error: ${escapeHtml(err.message)}`;
  }
});

document.getElementById("matInvBtn").addEventListener("click", () => {
  try {
    const a = parseMatrix(matrixAInput.value);
    const inv = window.math.inv(a);
    displayMatrixResult(inv, "inv(A)");
  } catch (err) {
    matrixResultArea.style.display = "block";
    matrixResultArea.className = "check-result-area check-result-fail";
    matrixResultArea.innerHTML = `Error: ${escapeHtml(err.message)}`;
  }
});

document.getElementById("matMulBtn").addEventListener("click", () => {
  try {
    const a = parseMatrix(matrixAInput.value);
    const b = parseMatrix(matrixBInput.value);
    const prod = window.math.multiply(a, b);
    displayMatrixResult(prod, "A × B");
  } catch (err) {
    matrixResultArea.style.display = "block";
    matrixResultArea.className = "check-result-area check-result-fail";
    matrixResultArea.innerHTML = `Error: ${escapeHtml(err.message)}`;
  }
});

document.getElementById("matAddBtn").addEventListener("click", () => {
  try {
    const a = parseMatrix(matrixAInput.value);
    const b = parseMatrix(matrixBInput.value);
    const sum = window.math.add(a, b);
    displayMatrixResult(sum, "A + B");
  } catch (err) {
    matrixResultArea.style.display = "block";
    matrixResultArea.className = "check-result-area check-result-fail";
    matrixResultArea.innerHTML = `Error: ${escapeHtml(err.message)}`;
  }
});

matrixSendToPythos.addEventListener("click", () => {
  const resultText = matrixResultArea.innerText.trim() || `Matrix A: ${matrixAInput.value}`;
  const inputEl = document.getElementById("userInput");
  inputEl.value += (inputEl.value ? " " : "") + resultText;
  inputEl.focus();
  inputEl.dispatchEvent(new Event("input"));
});

// =====================================
// // SCIENTIFIC CALCULATOR LOGIC
//
// =====================================
const calcDisplay = document.getElementById("calcDisplay");
const calcHistory = document.getElementById("calcHistory");
const calcDegRadBtn = document.getElementById("calcDegRad");
let isDegMode = true;
function cleanFloat(v) {
  if (typeof v !== "number") return v;
  if (Math.abs(v) < 1e-14) return 0;
  const rounded = parseFloat(v.toPrecision(12));
  return Math.abs(rounded - Math.round(rounded)) < 1e-12 ? Math.round(rounded) : rounded;
}
let calcCurrentExpr = "";

calcDegRadBtn.addEventListener("click", () => {
  isDegMode = !isDegMode;
  calcDegRadBtn.textContent = isDegMode ? "DEG" : "RAD";
});

function cleanCalculatorHistory(raw) {
  if (!raw) return "";
  return String(raw).trim()
    .replace(/\(\(([0-9.]+)\)\/\(([0-9.]+)\)\)/g, "$1 ÷ $2")
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 ÷ $2")
    .replace(/\//g, " ÷ ");
}

function fallbackEvaluateMath(exprStr, isDeg) {
  let s = String(exprStr)
    .replace(/\bpi\b/gi, String(Math.PI))
    .replace(/\be\b/gi, String(Math.E))
    .replace(/\bsin\s*\(([^()]+)\)/gi, (_, x) => {
      const v = fallbackEvaluateMath(x, isDeg);
      return String(cleanFloat(Math.sin(isDeg ? v * Math.PI / 180 : v)));
    })
    .replace(/\bcos\s*\(([^()]+)\)/gi, (_, x) => {
      const v = fallbackEvaluateMath(x, isDeg);
      return String(cleanFloat(Math.cos(isDeg ? v * Math.PI / 180 : v)));
    })
    .replace(/\btan\s*\(([^()]+)\)/gi, (_, x) => {
      const v = fallbackEvaluateMath(x, isDeg);
      return String(cleanFloat(Math.tan(isDeg ? v * Math.PI / 180 : v)));
    })
    .replace(/\bsqrt\s*\(([^()]+)\)/gi, (_, x) => String(Math.sqrt(fallbackEvaluateMath(x, isDeg))))
    .replace(/\bln\s*\(([^()]+)\)/gi, (_, x) => String(Math.log(fallbackEvaluateMath(x, isDeg))))
    .replace(/\blog\s*\(([^()]+)\)/gi, (_, x) => String(Math.log10(fallbackEvaluateMath(x, isDeg))))
    .replace(/\^/g, "**");

  if (/^[-+*/%^.0-9()\s]+$/.test(s)) {
    return Function('"use strict"; return (' + s + ')')();
  }
  throw new Error("Cannot evaluate expression");
}

function clearCalculator() {
  calcCurrentExpr = "";
  calcDisplay.value = "0";
  calcHistory.textContent = "";
}

function evaluateCalculator() {
  const raw = calcDisplay.value.trim();
  if (!raw || raw === "Error") return;

  try {
    const engine = window.PythosMathInputEngine;
    let expr = (engine ? engine.normalizeMathInputForParser(raw) : raw)
      .replace(/÷/g, "/")
      .replace(/×/g, "*")
      .replace(/π/g, "pi")
      .replace(/√\(/g, "sqrt(")
      .replace(/√/g, "sqrt")
      .replace(/\^\{([^}]+)\}/g, "^($1)")
      .replace(/\*\*/g, "^")
      .replace(/(\d+|\))\s*pow\s*(\d+|\()/gi, "$1^$2");

    let evalRes;
    if (window.math) {
      const scope = {
        ln: (x) => window.math.log(x),
        log: (x, base) => base !== undefined ? window.math.log(x, base) : window.math.log10(x)
      };
      if (isDegMode) {
        scope.sin = (x) => cleanFloat(Math.sin(x * Math.PI / 180));
        scope.cos = (x) => cleanFloat(Math.cos(x * Math.PI / 180));
        scope.tan = (x) => {
          if (Math.abs((x - 90) % 180) < 1e-9) throw new Error("Tangent undefined at 90°");
          return cleanFloat(Math.tan(x * Math.PI / 180));
        };
      }
      evalRes = window.math.evaluate(expr, scope);
    } else {
      evalRes = fallbackEvaluateMath(expr, isDegMode);
    }

    if (evalRes && typeof evalRes === "object" && typeof evalRes.valueOf === "function") {
      evalRes = evalRes.valueOf();
    }
    const numericRes = typeof evalRes === "number" ? evalRes : Number(evalRes);
    const res = Number.isFinite(numericRes) ? cleanFloat(numericRes) : evalRes;
    calcHistory.textContent = `${cleanCalculatorHistory(raw)} =`;
    calcDisplay.value = String(res);
    calcCurrentExpr = String(res);
  } catch (e) {
    calcDisplay.value = "Error";
  }
}

calcDisplay.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation();
    evaluateCalculator();
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    clearCalculator();
  }
});

calcDisplay.addEventListener("input", () => {
  if (window.PythosMathInputEngine) {
    window.PythosMathInputEngine.applyAutoFormatToInputElement(calcDisplay, { disableFractions: true });
  }
  calcCurrentExpr = calcDisplay.value;
});

calcDisplay.addEventListener("focus", () => {
  if (calcDisplay.value === "0") {
    calcDisplay.select();
  }
});

document.querySelectorAll(".calc-key").forEach(btn => {
  btn.addEventListener("click", () => {
    const val = btn.getAttribute("data-calc");
    if (!val || val === "rad-deg") return;

    if (val === "clear") {
      clearCalculator();
    } else if (val === "=") {
      evaluateCalculator();
    } else if (val === "copy") {
      navigator.clipboard.writeText(calcDisplay.value);
      calcHistory.textContent = "Copied to clipboard!";
    } else {
      let base = (calcDisplay.value === "0" || calcDisplay.value === "Error") ? "" : calcDisplay.value;
      if (val === "sqrt") {
        base += "sqrt(";
      } else if (val === "pow" || val === "^") {
        base += "^";
      } else if (val === "sin" || val === "cos" || val === "tan" || val === "ln" || val === "log") {
        base += `${val}(`;
      } else {
        base += val;
      }
      calcCurrentExpr = base;
      calcDisplay.value = base;
    }
  });
});

document.getElementById("calcSendToPythos").addEventListener("click", () => {
  const result = calcDisplay.value;
  const inputEl = document.getElementById("userInput");
  inputEl.value += (inputEl.value ? " " : "") + result;
  inputEl.focus();
  inputEl.dispatchEvent(new Event("input"));
});

// =====================================
// // FUNCTION GRAPHER LOGIC
//
// =====================================
const graphCanvas = document.getElementById("graphCanvas");
const graphCtx = graphCanvas.getContext("2d");
const graphFuncInput = document.getElementById("graphFuncInput");
const graphPlotBtn = document.getElementById("graphPlotBtn");
if (graphFuncInput) {
  graphFuncInput.addEventListener("input", () => {
    if (window.PythosMathInputEngine) {
      window.PythosMathInputEngine.applyAutoFormatToInputElement(graphFuncInput);
    }
  });
}

function drawGraph(exprString) {
  const width = graphCanvas.width;
  const height = graphCanvas.height;
  graphCtx.clearRect(0, 0, width, height);

  if (!exprString || !exprString.trim()) return;

  const circle = parseCircleExpr(exprString);
  if (circle) {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const gridCol = isDark ? "#1e293b" : "#f1f5f9";
    const axisCol = isDark ? "#475569" : "#cbd5e1";
    const labelCol = isDark ? "#94a3b8" : "#64748b";
    const curveCol = isDark ? "#38bdf8" : "#2a728f";

    // Maintain 1:1 Euclidean aspect ratio across modal canvas dimensions
    const rSpan = circle.r * 2.8;
    const yMin = circle.k - rSpan / 2;
    const yMax = circle.k + rSpan / 2;
    const scale = height / (yMax - yMin);
    const xSpan = width / scale;
    const xMin = circle.h - xSpan / 2;
    const xMax = circle.h + xSpan / 2;

    const toCanvasX = x => ((x - xMin) / (xMax - xMin)) * width;
    const toCanvasY = y => height - ((y - yMin) / (yMax - yMin)) * height;

    // Background
    graphCtx.fillStyle = bgCol;
    graphCtx.fillRect(0, 0, width, height);

    // Grid
    graphCtx.strokeStyle = gridCol;
    graphCtx.lineWidth = 1;
    const gridStep = Math.max(1, Math.round(circle.r / 3));
    for (let x = Math.floor(xMin); x <= Math.ceil(xMax); x += gridStep) {
      graphCtx.beginPath();
      graphCtx.moveTo(toCanvasX(x), 0);
      graphCtx.lineTo(toCanvasX(x), height);
      graphCtx.stroke();
    }
    for (let y = Math.floor(yMin); y <= Math.ceil(yMax); y += gridStep) {
      graphCtx.beginPath();
      graphCtx.moveTo(0, toCanvasY(y));
      graphCtx.lineTo(width, toCanvasY(y));
      graphCtx.stroke();
    }

    // Axes
    graphCtx.strokeStyle = axisCol;
    graphCtx.lineWidth = 1.5;
    graphCtx.beginPath();
    const clampedY0 = Math.max(0, Math.min(height, toCanvasY(0)));
    const clampedX0 = Math.max(0, Math.min(width, toCanvasX(0)));
    graphCtx.moveTo(0, clampedY0);
    graphCtx.lineTo(width, clampedY0);
    graphCtx.moveTo(clampedX0, 0);
    graphCtx.lineTo(clampedX0, height);
    graphCtx.stroke();

    // Axis Labels
    graphCtx.fillStyle = labelCol;
    graphCtx.font = "10px Inter, sans-serif";
    graphCtx.fillText("x", width - 12, clampedY0 > height - 15 ? clampedY0 - 15 : clampedY0 - 4);
    graphCtx.fillText("y", clampedX0 < 15 ? clampedX0 + 15 : clampedX0 + 4, 12);

    // Draw Circle Curve
    graphCtx.strokeStyle = curveCol;
    graphCtx.lineWidth = 2.5;
    graphCtx.beginPath();
    const steps = 180;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * 2 * Math.PI;
      const px = circle.h + circle.r * Math.cos(theta);
      const py = circle.k + circle.r * Math.sin(theta);
      const cx = toCanvasX(px);
      const cy = toCanvasY(py);
      if (i === 0) graphCtx.moveTo(cx, cy);
      else graphCtx.lineTo(cx, cy);
    }
    graphCtx.closePath();
    graphCtx.stroke();

    // Key Reference Points: Center + 4 Cardinal Points
    const keyPoints = [
      { x: circle.h, y: circle.k, label: `(${circle.h}, ${circle.k})` },
      { x: circle.h + circle.r, y: circle.k, label: `(${circle.h + circle.r}, ${circle.k})` },
      { x: circle.h - circle.r, y: circle.k, label: `(${circle.h - circle.r}, ${circle.k})` },
      { x: circle.h, y: circle.k + circle.r, label: `(${circle.h}, ${circle.k + circle.r})` },
      { x: circle.h, y: circle.k - circle.r, label: `(${circle.h}, ${circle.k - circle.r})` }
    ];

    graphCtx.font = "bold 9px Inter, sans-serif";
    graphCtx.textAlign = "center";
    for (const pt of keyPoints) {
      const canX = toCanvasX(pt.x);
      const canY = toCanvasY(pt.y);
      if (canX >= 0 && canX <= width && canY >= 0 && canY <= height) {
        graphCtx.beginPath();
        graphCtx.arc(canX, canY, 4, 0, 2 * Math.PI);
        graphCtx.fillStyle = isDark ? "#f59e0b" : "#d97706";
        graphCtx.fill();
        graphCtx.lineWidth = 1.5;
        graphCtx.strokeStyle = isDark ? "#ffffff" : "#0f172a";
        graphCtx.stroke();

        graphCtx.fillStyle = isDark ? "#fbbf24" : "#b45309";
        const offset = pt.y >= circle.k ? -8 : 13;
        graphCtx.fillText(pt.label, canX, Math.max(10, Math.min(height - 4, canY + offset)));
      }
    }

    return;
  }

  const parsed = getCompiledGraphExpr(exprString);
  if (!parsed) return;

  try {
    const { compiled, cleanExpr } = parsed;

    // Unified adaptive viewport & scaling across renderers
    const viewport = computeGraphViewport(compiled, cleanExpr);
    const { xMin, xMax, yMin, yMax } = viewport;

    const toCanvasX = x => ((x - xMin) / (xMax - xMin)) * width;
    const toCanvasY = y => height - ((y - yMin) / (yMax - yMin)) * height;

    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const bgCol = isDark ? "#0b1120" : "#ffffff";
    const gridCol = isDark ? "#1e293b" : "#f1f5f9";
    const axisCol = isDark ? "#475569" : "#cbd5e1";
    const labelCol = isDark ? "#94a3b8" : "#64748b";
    const curveCol = isDark ? "#38bdf8" : "#2a728f";

    // Draw Background
    graphCtx.fillStyle = bgCol;
    graphCtx.fillRect(0, 0, width, height);

    // Draw Grid
    graphCtx.strokeStyle = gridCol;
    graphCtx.lineWidth = 1;

    const xGridStep = Math.max(2, Math.round((xMax - xMin) / 10));
    const yGridStep = Math.max(2, Math.round((yMax - yMin) / 10));
    for (let x = Math.ceil(xMin / xGridStep) * xGridStep; x <= xMax; x += xGridStep) {
      graphCtx.beginPath();
      graphCtx.moveTo(toCanvasX(x), 0);
      graphCtx.lineTo(toCanvasX(x), height);
      graphCtx.stroke();
    }
    for (let y = Math.ceil(yMin / yGridStep) * yGridStep; y <= yMax; y += yGridStep) {
      graphCtx.beginPath();
      graphCtx.moveTo(0, toCanvasY(y));
      graphCtx.lineTo(width, toCanvasY(y));
      graphCtx.stroke();
    }

    // Draw Axes
    graphCtx.strokeStyle = axisCol;
    graphCtx.lineWidth = 1.5;
    graphCtx.beginPath();
    const clampedY0 = Math.max(0, Math.min(height, toCanvasY(0)));
    const clampedX0 = Math.max(0, Math.min(width, toCanvasX(0)));
    graphCtx.moveTo(0, clampedY0);
    graphCtx.lineTo(width, clampedY0);
    graphCtx.moveTo(clampedX0, 0);
    graphCtx.lineTo(clampedX0, height);
    graphCtx.stroke();

    // Axis Labels & Numeric Tick Markers
    graphCtx.fillStyle = labelCol;
    graphCtx.font = "10px Inter, sans-serif";
    const fmtTick = (v) => Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
    for (let x = Math.ceil(xMin / xGridStep) * xGridStep; x <= xMax; x += xGridStep) {
      if (Math.abs(x) < 1e-9) continue;
      const px = toCanvasX(x);
      if (px > 16 && px < width - 16) {
        const ty = clampedY0 > height - 16 ? height - 4 : clampedY0 + 11;
        graphCtx.fillText(fmtTick(x), px - 5, ty);
      }
    }
    for (let y = Math.ceil(yMin / yGridStep) * yGridStep; y <= yMax; y += yGridStep) {
      if (Math.abs(y) < 1e-9) continue;
      const py = toCanvasY(y);
      if (py > 12 && py < height - 8) {
        const tx = clampedX0 < 24 ? clampedX0 + 4 : (clampedX0 > width - 28 ? width - 26 : clampedX0 + 4);
        graphCtx.fillText(fmtTick(y), tx, py + 3);
      }
    }
    graphCtx.fillText("x", width - 12, clampedY0 > height - 15 ? clampedY0 - 15 : clampedY0 - 4);
    graphCtx.fillText("y", clampedX0 < 15 ? clampedX0 + 15 : clampedX0 + 4, 12);

    const hintEl = document.querySelector("#floatGraphWindow .graph-hint");
    if (hintEl) {
      hintEl.textContent = `Range: x ∈ [${fmtTick(xMin)}, ${fmtTick(xMax)}], y ∈ [${fmtTick(yMin)}, ${fmtTick(yMax)}].`;
    }

    // Plot Curve with Discontinuity & Asymptote Detection
    graphCtx.strokeStyle = curveCol;
    graphCtx.lineWidth = 2.5;
    graphCtx.beginPath();

    let started = false;
    let prevY = null;
    const step = (xMax - xMin) / width;
    const ySpan = yMax - yMin;

    for (let cx = 0; cx <= width; cx++) {
      const xVal = xMin + cx * step;
      try {
        const yVal = compiled.evaluate({ x: xVal });
        if (typeof yVal === "number" && !isNaN(yVal) && isFinite(yVal) && Math.abs(yVal - (yMin + yMax) / 2) <= ySpan * 4) {
          const isJump = prevY !== null && Math.abs(yVal - prevY) > ySpan * 0.65 && (yVal * prevY <= 0 || Math.abs(yVal) > ySpan || Math.abs(prevY) > ySpan);
          if (isJump) {
            graphCtx.stroke();
            graphCtx.beginPath();
            started = false;
          }

          const cy = toCanvasY(yVal);
          if (!started) {
            graphCtx.moveTo(cx, cy);
            started = true;
          } else {
            graphCtx.lineTo(cx, cy);
          }
          prevY = yVal;
        } else {
          if (started) {
            graphCtx.stroke();
            graphCtx.beginPath();
            started = false;
          }
          prevY = null;
        }
      } catch (e) {
        if (started) {
          graphCtx.stroke();
          graphCtx.beginPath();
          started = false;
        }
        prevY = null;
      }
    }
    graphCtx.stroke();
  } catch (err) {
    console.warn("[GRAPHER] Parse error:", err.message);
  }
}

graphPlotBtn.addEventListener("click", () => drawGraph(graphFuncInput.value));
graphFuncInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") drawGraph(graphFuncInput.value);
});
document.getElementById("toolGraphBtn").addEventListener("click", () => {
  setTimeout(() => drawGraph(graphFuncInput.value), 50);
});

document.getElementById("graphSendToPythos").addEventListener("click", () => {
  const func = graphFuncInput.value;
  const contextSummary = `[SIMULATION STATE - Function Grapher]\n• Live Settings: f(x) = ${func}`;
  const defaultPrompt = `Can you analyze and explain the behavior of the function f(x) = ${func}?`;

  if (typeof window.attachSimulationToInput === "function") {
    window.attachSimulationToInput({
      type: "graph",
      title: "Function Grapher",
      details: `f(x) = ${func}`,
      contextText: contextSummary,
      defaultPrompt: defaultPrompt
    });
  } else {
    askPythos(defaultPrompt);
  }
});

// =====================================
// // CHECK MY WORK (STEP VERIFIER)
//
// =====================================
const checkEqInput = document.getElementById("checkEqInput");
const checkVarInput = document.getElementById("checkVarInput");
const checkAnsInput = document.getElementById("checkAnsInput");
const checkRunBtn = document.getElementById("checkRunBtn");
const checkResultArea = document.getElementById("checkResultArea");
const checkAskPythosBtn = document.getElementById("checkAskPythosBtn");

let lastFailedVerification = null;
if (checkEqInput) {
  checkEqInput.addEventListener("input", () => {
    if (window.PythosMathInputEngine) {
      window.PythosMathInputEngine.applyAutoFormatToInputElement(checkEqInput);
    }
  });
}
if (checkAnsInput) {
  checkAnsInput.addEventListener("input", () => {
    if (window.PythosMathInputEngine) {
      window.PythosMathInputEngine.applyAutoFormatToInputElement(checkAnsInput, { disableFractions: true });
    }
  });
}

function parseCheckWorkAnswerValue(rawVal) {
  const s = String(rawVal || "").trim();
  if (!s) return NaN;
  const engine = window.PythosMathInputEngine;
  const normalized = (engine && typeof engine.normalizeMathInputForParser === "function")
    ? engine.normalizeMathInputForParser(s)
    : s;
  const clean = normalized
    .replace(/÷/g, "/")
    .replace(/[×·]/g, "*")
    .replace(/[−–—]/g, "-")
    .replace(/π/g, "pi");
  if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) {
    return parseFloat(clean);
  }
  try {
    if (window.math && typeof window.math.evaluate === "function") {
      const evaluated = window.math.evaluate(clean);
      const num = typeof evaluated === "number" ? evaluated : Number(evaluated);
      if (Number.isFinite(num)) return num;
    }
  } catch (_) {}
  return NaN;
}

function runCheckWorkVerification() {
  const rawEq = checkEqInput.value.trim();
  const variable = checkVarInput.value.trim() || "x";
  const proposedVal = checkAnsInput.value.trim();

  if (!rawEq.includes("=")) {
    checkResultArea.style.display = "block";
    checkResultArea.className = "check-result-area check-result-fail";
    checkResultArea.innerHTML = "Please enter an equation containing '=' (e.g. <code>2*x + 7 = 19</code>).";
    checkAskPythosBtn.style.display = "none";
    return;
  }

  const [leftExpr, rightExpr] = rawEq.split("=").map(s => s.trim());
  const parsedVal = parseCheckWorkAnswerValue(proposedVal);

  if (!Number.isFinite(parsedVal)) {
    checkResultArea.style.display = "block";
    checkResultArea.className = "check-result-area check-result-fail";
    checkResultArea.innerHTML = "Please enter a valid numerical answer, fraction (e.g. <code>3/2</code>), or expression (e.g. <code>pi/6</code>).";
    checkAskPythosBtn.style.display = "none";
    return;
  }

  const res = window.DeterministicMath.verifyEquationSolution(leftExpr, rightExpr, variable, parsedVal);
  const displayLeft = res && typeof res.leftVal === "number" ? cleanFloat(res.leftVal) : res?.leftVal;
  const displayRight = res && typeof res.rightVal === "number" ? cleanFloat(res.rightVal) : res?.rightVal;

  checkResultArea.style.display = "block";
  if (res && res.isCorrect) {
    checkResultArea.className = "check-result-area check-result-pass";
    checkResultArea.innerHTML = `<strong>✓ Correct!</strong> Substituting ${escapeHtml(variable)} = ${escapeHtml(proposedVal)} gives: <br>Left Side = ${escapeHtml(String(displayLeft))} | Right Side = ${escapeHtml(String(displayRight))} (Matches!)`;
    checkAskPythosBtn.style.display = "none";
    lastFailedVerification = null;
  } else if (res) {
    checkResultArea.className = "check-result-area check-result-fail";
    checkResultArea.innerHTML = `<strong>✗ Incorrect.</strong> Substituting ${escapeHtml(variable)} = ${escapeHtml(proposedVal)} gives: <br>Left Side: <code>${escapeHtml(String(displayLeft))}</code> ≠ Right Side: <code>${escapeHtml(String(displayRight))}</code>`;
    checkAskPythosBtn.style.display = "block";
    lastFailedVerification = {
      equation: rawEq,
      variable,
      proposedVal,
      leftVal: displayLeft,
      rightVal: displayRight
    };
  } else {
    checkResultArea.className = "check-result-area check-result-fail";
    checkResultArea.innerHTML = "Could not parse or verify this expression. Check formatting.";
    checkAskPythosBtn.style.display = "none";
  }
}

checkRunBtn.addEventListener("click", runCheckWorkVerification);
[checkEqInput, checkVarInput, checkAnsInput].forEach(inp => {
  if (inp) {
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runCheckWorkVerification();
      }
    });
  }
});

checkAskPythosBtn.addEventListener("click", () => {
  if (lastFailedVerification) {
    const { equation, variable, proposedVal, leftVal, rightVal } = lastFailedVerification;
    askPythos(`I was solving ${equation} and guessed that ${variable} = ${proposedVal}, but that yielded ${leftVal} instead of ${rightVal}. Can you guide me on where I went wrong?`);
  }
});

// =====================================
// PHASE C (v1.9.18) — STEP-BY-STEP DERIVATION WORKBENCH
// =====================================
const checkTabQuickBtn = document.getElementById("checkTabQuickBtn");
const checkTabStepsBtn = document.getElementById("checkTabStepsBtn");
const checkQuickPane = document.getElementById("checkQuickPane");
const checkStepsPane = document.getElementById("checkStepsPane");
const workbenchProblemInput = document.getElementById("workbenchProblemInput");
const workbenchStepsInput = document.getElementById("workbenchStepsInput");
const workbenchLoadSampleBtn = document.getElementById("workbenchLoadSampleBtn");
const workbenchAuditBtn = document.getElementById("workbenchAuditBtn");
const workbenchResultArea = document.getElementById("workbenchResultArea");

function switchCheckWorkTab(mode) {
  const isSteps = mode === "steps";
  if (checkTabQuickBtn) {
    checkTabQuickBtn.classList.toggle("active", !isSteps);
    checkTabQuickBtn.setAttribute("aria-selected", !isSteps ? "true" : "false");
  }
  if (checkTabStepsBtn) {
    checkTabStepsBtn.classList.toggle("active", isSteps);
    checkTabStepsBtn.setAttribute("aria-selected", isSteps ? "true" : "false");
  }
  if (checkQuickPane) checkQuickPane.style.display = isSteps ? "none" : "block";
  if (checkStepsPane) checkStepsPane.style.display = isSteps ? "block" : "none";
}

if (checkTabQuickBtn) checkTabQuickBtn.addEventListener("click", () => switchCheckWorkTab("quick"));
if (checkTabStepsBtn) checkTabStepsBtn.addEventListener("click", () => switchCheckWorkTab("steps"));

if (workbenchLoadSampleBtn && workbenchProblemInput && workbenchStepsInput) {
  workbenchLoadSampleBtn.addEventListener("click", () => {
    workbenchProblemInput.value = "(x^2 - 5*x + 6)/(x - 2) = 1";
    workbenchStepsInput.value = "((x - 2)*(x - 3))/(x - 2) = 1\nx - 3 = 1\nx = 4";
  });
}

async function runDerivationWorkbenchAudit() {
  if (!workbenchProblemInput || !workbenchStepsInput || !workbenchResultArea) return;
  const problem = workbenchProblemInput.value.trim();
  const steps = workbenchStepsInput.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  if (!problem || steps.length === 0) {
    workbenchResultArea.style.display = "flex";
    workbenchResultArea.innerHTML = `<div class="workbench-step-card is-invalid"><div class="workbench-step-reason">Enter an original problem and at least one step (one per line).</div></div>`;
    return;
  }

  if (workbenchAuditBtn) {
    workbenchAuditBtn.disabled = true;
    workbenchAuditBtn.textContent = "Auditing with SymPy CAS...";
  }
  workbenchResultArea.style.display = "flex";
  workbenchResultArea.innerHTML = `<div class="workbench-step-card"><div class="workbench-step-reason">Checking every step symbolically...</div></div>`;

  try {
    const apiBase = getPythosApiBase();
    const res = await fetch(`${apiBase}/api/check-steps`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ problem, steps })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      workbenchResultArea.innerHTML = `<div class="workbench-step-card is-invalid"><div class="workbench-step-reason">${escapeHtml(data.error || "Unable to audit derivation steps.")}</div></div>`;
      return;
    }

    workbenchResultArea.innerHTML = "";
    if (Array.isArray(data.originalDomainRestrictions) && data.originalDomainRestrictions.length > 0) {
      const domBar = document.createElement("div");
      domBar.className = "workbench-domain-bar";
      domBar.innerHTML = `<strong>⚠ Preserved Domain Restrictions:</strong> <code>${escapeHtml(data.originalDomainRestrictions.join(", "))}</code>`;
      workbenchResultArea.appendChild(domBar);
    }

    (data.steps || []).forEach((st) => {
      const card = document.createElement("div");
      const statusCls = st.status === "EQUIVALENT"
        ? "is-equivalent"
        : (st.status === "DOMAIN_WARNING"
            ? "is-domain-warning"
            : (st.status === "WARNING" ? "is-warning" : (st.status === "INVALID" ? "is-invalid" : "is-unknown")));
      const icon = st.status === "EQUIVALENT" ? "✓" : (st.status === "INVALID" ? "✗" : (st.status === "UNKNOWN" ? "○" : "⚠"));
      card.className = `workbench-step-card ${statusCls}`;
      card.innerHTML = `
        <div class="workbench-step-top">
          <span class="workbench-step-math">Step ${st.index}: ${escapeHtml(st.raw)}</span>
          <span class="workbench-step-badge">${icon} ${escapeHtml(st.badge || st.status)}</span>
        </div>
        <div class="workbench-step-reason">${escapeHtml(st.reason || "")}</div>
      `;
      if (st.status !== "EQUIVALENT") {
        const hintBtn = document.createElement("button");
        hintBtn.type = "button";
        hintBtn.className = "workbench-hint-btn";
        hintBtn.textContent = `Ask Pythos for a hint on Step ${st.index} ↵`;
        hintBtn.addEventListener("click", () => {
          askPythos(`I'm working on: ${problem}. On step ${st.index} I wrote "${st.raw}" and got flagged (${st.badge}: ${st.reason}). Can you give me a hint without spoiling the whole answer?`);
        });
        card.appendChild(hintBtn);
      }
      workbenchResultArea.appendChild(card);
    });
  } catch (err) {
    workbenchResultArea.innerHTML = `<div class="workbench-step-card is-invalid"><div class="workbench-step-reason">Could not reach the symbolic checker. Please try again.</div></div>`;
  } finally {
    if (workbenchAuditBtn) {
      workbenchAuditBtn.disabled = false;
      workbenchAuditBtn.textContent = "Audit Every Step (SymPy CAS)";
    }
  }
}

if (workbenchAuditBtn) {
  workbenchAuditBtn.addEventListener("click", runDerivationWorkbenchAudit);
}

// =====================================
// // THEME SWITCHER (DARK / LIGHT MODE)
//
// =====================================
const themeToggleBtn = document.getElementById("themeToggleBtn");
const themeIconSun = document.getElementById("themeIconSun");
const themeIconMoon = document.getElementById("themeIconMoon");

function applyTheme(theme) {
  if (theme === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
    if (themeIconSun) themeIconSun.style.display = "block";
    if (themeIconMoon) themeIconMoon.style.display = "none";
  } else {
    document.documentElement.removeAttribute("data-theme");
    if (themeIconSun) themeIconSun.style.display = "none";
    if (themeIconMoon) themeIconMoon.style.display = "block";
  }

  // Redraw floating window graph if active
  try {
    const gInput = document.getElementById("graphFuncInput");
    if (gInput && gInput.value && typeof drawGraph === "function") {
      drawGraph(gInput.value);
    }
  } catch (_) {}

  // Redraw all inline chat graph canvases
  try {
    document.querySelectorAll(".msg-inline-graph-card").forEach(card => {
      const c = card.querySelector("canvas");
      const f = card.dataset.formula || (card.querySelector("code") ? card.querySelector("code").textContent.replace(/^f\(x\)\s*=\s*/, "") : null);
      if (c && f && typeof renderInlineGraph === "function") {
        renderInlineGraph(c, f);
      }
    });
  } catch (_) {}
}

// Load saved theme or system preference
const savedTheme = localStorage.getItem("pythos_theme") || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
applyTheme(savedTheme);


const exportNotesBtn = document.getElementById("exportNotesBtn") || document.getElementById("toolExportNotesBtn");
if (exportNotesBtn) {
  exportNotesBtn.addEventListener("click", exportLessonNotes);
}
const toolExportNotesBtn = document.getElementById("toolExportNotesBtn");
if (toolExportNotesBtn && toolExportNotesBtn !== exportNotesBtn) {
  toolExportNotesBtn.addEventListener("click", exportLessonNotes);
}

if (themeToggleBtn) {
  themeToggleBtn.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const nextTheme = isDark ? "light" : "dark";
    applyTheme(nextTheme);
    localStorage.setItem("pythos_theme", nextTheme);
  });
}

// =====================================
// // VOICE INPUT (SPEECH-TO-TEXT)
//
// =====================================
const voiceBtn = document.getElementById("voiceBtn");
let recognition = null;
let isRecording = false;

if ("webkitSpeechRecognition" in window || "SpeechRecognition" in window) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  recognition = new SpeechRec();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.lang = "en-US";

  recognition.onstart = () => {
    isRecording = true;
    if (voiceBtn) voiceBtn.classList.add("recording");
    input.placeholder = "Listening... Speak your math problem or question...";
  };

  recognition.onresult = (event) => {
    let transcript = "";
    for (let i = event.resultIndex; i < event.results.length; ++i) {
      transcript += event.results[i][0].transcript;
    }
    if (transcript.trim()) {
      input.value = transcript;
      input.dispatchEvent(new Event("input"));
    }
  };

  recognition.onerror = (event) => {
    console.warn("[SPEECH ERROR]:", event.error);
    isRecording = false;
    if (voiceBtn) voiceBtn.classList.remove("recording");
    input.placeholder = "Speak to the Oracle...";
  };

  recognition.onend = () => {
    isRecording = false;
    if (voiceBtn) voiceBtn.classList.remove("recording");
    input.placeholder = "Speak to the Oracle...";
  };
}

if (voiceBtn) {
  voiceBtn.addEventListener("click", () => {
    if (!recognition) {
      alert("Speech recognition is not supported in this browser. Please try Chrome, Edge, or Safari.");
      return;
    }
    if (isRecording) {
      recognition.stop();
    } else {
      recognition.start();
    }
  });
}

// =====================================
// ACCESSIBILITY: SKIP LINKS & KEYBOARD FOCUS
// =====================================
document.querySelectorAll(".skip-link").forEach(link => {
  link.addEventListener("click", (e) => {
    const targetId = link.getAttribute("href").replace(/^#/, "");
    const targetEl = document.getElementById(targetId);
    if (targetEl) {
      e.preventDefault();
      targetEl.focus();
      targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
      const announcer = document.getElementById("srLiveRegion");
      if (announcer) {
        announcer.textContent = `Navigated to ${targetId === "userInput" ? "math problem input" : "conversation history"}`;
      }
    }
  });
});

// =====================================
// ACCESSIBILITY: INTERACTIVE LANGUAGE SELECTOR
// =====================================
const LANG_LOCALES = {
  en: { code: "en-US", name: "English", placeholder: "Ask a math or physics question, or attach a photo..." },
  es: { code: "es-MX", name: "Español", placeholder: "Habla con el Oráculo o haz una pregunta de matemáticas..." },
  fr: { code: "fr-FR", name: "Français", placeholder: "Parlez à l'Oracle ou posez une question de maths..." },
  de: { code: "de-DE", name: "Deutsch", placeholder: "Sprich mit dem Orakel oder stelle eine Matheaufgabe..." },
  ja: { code: "ja-JP", name: "日本語", placeholder: "オラクルに数学や物理の質問をする..." },
  zh: { code: "zh-CN", name: "中文", placeholder: "向神谕询问数学或物理问题..." },
  ko: { code: "ko-KR", name: "한국어", placeholder: "오라클에게 수학이나 물리학 질문을 해보세요..." },
  it: { code: "it-IT", name: "Italiano", placeholder: "Parla con l'Oracolo o fai una domanda di matematica..." },
  hi: { code: "hi-IN", name: "हिन्दी", placeholder: "ओरेकल से गणित या भौतिकी का प्रश्न पूछें..." },
  pt: { code: "pt-BR", name: "Português", placeholder: "Fale com o Oráculo ou faça uma pergunta de matemática..." }
};

document.querySelectorAll(".lang-chip").forEach(chip => {
  chip.addEventListener("click", () => {
    const langKey = chip.getAttribute("data-lang");
    const langInfo = LANG_LOCALES[langKey] || LANG_LOCALES.en;

    document.querySelectorAll(".lang-chip").forEach(c => {
      c.classList.remove("active");
      c.setAttribute("aria-pressed", "false");
      const cName = c.getAttribute("data-lang-name") || "Language";
      c.setAttribute("aria-label", `Switch language to ${cName}`);
    });

    chip.classList.add("active");
    chip.setAttribute("aria-pressed", "true");
    chip.setAttribute("aria-label", `Selected Language: ${langInfo.name}`);

    if (input) {
      input.placeholder = langInfo.placeholder;
      input.focus();
    }

    if (recognition) {
      recognition.lang = langInfo.code;
    }

    const announcer = document.getElementById("srLiveRegion");
    if (announcer) {
      announcer.textContent = `Language switched to ${langInfo.name}. You can type or dictate your math problem in ${langInfo.name}.`;
    }
  });
});

// =====================================
// BUG & ERROR REPORTING MODAL (Priority 1 & 6)
// =====================================
let activeReportContext = null;

function openReportModal(context) {
  activeReportContext = context;
  const modal = document.getElementById("pythosReportModal");
  const snippet = document.getElementById("reportContextSnippet");
  const notes = document.getElementById("reportStudentNotes");
  const statusMsg = document.getElementById("reportStatusMessage");
  const submitBtn = document.getElementById("reportSubmitBtn");

  if (!modal) return;

  const qSnippet = context.question ? `Question: "${context.question.slice(0, 150)}..."\n\n` : "";
  const rSnippet = context.response ? `Pythos: "${context.response.slice(0, 200)}..."` : "";
  if (snippet) snippet.textContent = (qSnippet + rSnippet) || "No context attached";
  if (notes) notes.value = "";
  if (statusMsg) {
    statusMsg.style.display = "none";
    statusMsg.textContent = "";
  }
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.textContent = "Submit Report";
  }

  modal.classList.add("visible");
  if (notes) notes.focus();
}

function closeReportModal() {
  const modal = document.getElementById("pythosReportModal");
  if (modal) modal.classList.remove("visible");
  activeReportContext = null;
}

async function submitProblemReport() {
  if (!activeReportContext) return;
  const notesInput = document.getElementById("reportStudentNotes");
  const statusMsg = document.getElementById("reportStatusMessage");
  const submitBtn = document.getElementById("reportSubmitBtn");

  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Submitting...";
  }

  const payload = {
    question: activeReportContext.question || "",
    response: activeReportContext.response || "",
    claims: activeReportContext.claims || [],
    verification: activeReportContext.verification || [],
    model: activeReportContext.model || "pythos:latest",
    description: notesInput ? notesInput.value.trim() : "",
    metadata: {
      url: window.location.href,
      userAgent: navigator.userAgent
    }
  };

  try {
    const apiBase = getPythosApiBase();

    // Attach Firebase ID token if user is signed in — lets the server optionally
    // link the report to the submitter's UID for admin follow-up.
    // Falls back to anonymous submission if user is logged out or token fails.
    const headers = { "Content-Type": "application/json" };
    if (currentUser) {
      try {
        const idToken = await currentUser.getIdToken(/* forceRefresh= */ false);
        if (idToken) headers["Authorization"] = `Bearer ${idToken}`;
      } catch (_) {
        // Token unavailable — submit anonymously, no impact on report flow
      }
    }

    const res = await fetch(`${apiBase}/api/report`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });

    const data = await res.json();
    if (res.ok && data.status === "ok") {
      if (statusMsg) {
        statusMsg.style.display = "block";
        statusMsg.style.color = "#166534";
        statusMsg.textContent = `✓ Report logged successfully! Ref: ${data.reportId}`;
      }
      setTimeout(() => {
        closeReportModal();
      }, 1800);
    } else {
      throw new Error(data.message || "Submission rejected");
    }
  } catch (err) {
    console.error("[REPORT SUBMISSION ERROR]:", err);
    if (statusMsg) {
      statusMsg.style.display = "block";
      statusMsg.style.color = "#dc2626";
      statusMsg.textContent = `Could not submit report: ${err.message}`;
    }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Try Again";
    }
  }
}

// Modal event bindings
const reportCloseBtn = document.getElementById("reportModalCloseBtn");
const reportCancelBtn = document.getElementById("reportCancelBtn");
const reportSubmitBtn = document.getElementById("reportSubmitBtn");
const reportModalEl = document.getElementById("pythosReportModal");

if (reportCloseBtn) reportCloseBtn.addEventListener("click", closeReportModal);
if (reportCancelBtn) reportCancelBtn.addEventListener("click", closeReportModal);
if (reportSubmitBtn) reportSubmitBtn.addEventListener("click", submitProblemReport);

if (reportModalEl) {
  reportModalEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeReportModal();
    }
  });
}

// Check if feature flag for bug reporting is enabled on backend
async function checkReportingStatus() {
  try {
    const apiBase = getPythosApiBase();
    const res = await fetch(`${apiBase}/api/report/status`);
    if (res.ok) {
      const data = await res.json();
      reportingEnabled = Boolean(data.reportingEnabled);
      // If disabled, hide any existing report buttons
      if (!reportingEnabled) {
        document.querySelectorAll(".msg-report-btn").forEach(btn => btn.remove());
      }
    }
  } catch (e) {
    // If report endpoint unreachable or disabled, default to false safely
    reportingEnabled = false;
  }
}

// =====================================
// // PYTHOS PERSONAL MEMORY MODAL
//
// =====================================
const memoryBtn = document.getElementById("memoryBtn");
const pythosMemoryModal = document.getElementById("pythosMemoryModal");
const memoryModalCloseBtn = document.getElementById("memoryModalCloseBtn");
const memoryDoneBtn = document.getElementById("memoryDoneBtn");
const memoryClearAllBtn = document.getElementById("memoryClearAllBtn");
const memoryItemsList = document.getElementById("memoryItemsList");
const memoryStatusNotice = document.getElementById("memoryStatusNotice");

function openMemoryModal() {
  if (!pythosMemoryModal) return;
  pythosMemoryModal.style.display = "flex";
  loadStudentMemoryUI();
}

function closeMemoryModal() {
  if (!pythosMemoryModal) return;
  pythosMemoryModal.style.display = "none";
}

async function loadStudentMemoryUI() {
  if (!currentUser) {
    memoryItemsList.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:20px;">Please sign in to view and manage personal memory.</div>';
    return;
  }

  memoryItemsList.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:20px;">Retrieving your memory ledger...</div>';

  try {
    const token = await currentUser.getIdToken();
    const apiBase = getPythosApiBase();
    const res = await fetch(`${apiBase}/api/memory`, {
      headers: { "Authorization": `Bearer ${token}` }
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const items = data.items || [];

    if (items.length === 0) {
      memoryItemsList.innerHTML = '<div style="text-align:center; color:var(--text-muted); padding:20px; font-style:italic;">No personal memory recorded yet. As you study with Pythos, it will remember your preferred name and style.</div>';
      return;
    }

    memoryItemsList.innerHTML = "";
    items.forEach(item => {
      const card = document.createElement("div");
      card.style.cssText = "background:var(--input-bg); border:1px solid var(--border-color); border-radius:6px; padding:10px 12px; display:flex; justify-content:space-between; align-items:center; gap:12px;";
      
      const left = document.createElement("div");
      left.style.cssText = "flex:1; overflow:hidden;";

      const titleRow = document.createElement("div");
      titleRow.style.cssText = "display:flex; align-items:center; gap:8px; margin-bottom:4px;";

      const tag = document.createElement("span");
      tag.style.cssText = "font-size:0.72rem; text-transform:uppercase; font-weight:700; color:var(--primary-color); background:var(--sidebar-hover); padding:1px 6px; border-radius:4px;";
      tag.textContent = `${item.category}: ${item.facet}`;

      const val = document.createElement("span");
      val.style.cssText = "font-weight:600; font-size:0.9rem; color:var(--text-main);";
      val.textContent = typeof item.value === "string" ? item.value : JSON.stringify(item.value);

      titleRow.appendChild(tag);
      titleRow.appendChild(val);
      left.appendChild(titleRow);

      if (item.evidence && item.evidence.length > 0 && item.evidence[0].quote) {
        const quoteEl = document.createElement("div");
        quoteEl.style.cssText = "font-size:0.78rem; color:var(--text-muted); font-style:italic;";
        quoteEl.textContent = `“${item.evidence[0].quote}”`;
        left.appendChild(quoteEl);
      }

      const delBtn = document.createElement("button");
      delBtn.className = "report-btn cancel";
      delBtn.style.cssText = "padding:4px 8px; font-size:0.75rem; border-color:var(--border-color); color:var(--text-muted);";
      delBtn.textContent = "✕ Forget";
      delBtn.addEventListener("click", async () => {
        delBtn.disabled = true;
        try {
          const delRes = await fetch(`${apiBase}/api/memory/${item.id}`, {
            method: "DELETE",
            headers: { "Authorization": `Bearer ${token}` }
          });
          if (delRes.ok) {
            loadStudentMemoryUI();
          }
        } catch (_) {
          delBtn.disabled = false;
        }
      });

      card.appendChild(left);
      card.appendChild(delBtn);
      memoryItemsList.appendChild(card);
    });

  } catch (err) {
    memoryItemsList.innerHTML = `<div style="color:#ef4444; padding:12px; font-size:0.85rem;">Failed to load memory: ${err.message}</div>`;
  }
}

if (memoryBtn) {
  memoryBtn.addEventListener("click", openMemoryModal);
}
if (memoryModalCloseBtn) {
  memoryModalCloseBtn.addEventListener("click", closeMemoryModal);
}
if (memoryDoneBtn) {
  memoryDoneBtn.addEventListener("click", closeMemoryModal);
}
if (memoryClearAllBtn) {
  memoryClearAllBtn.addEventListener("click", async () => {
    if (!confirm("Are you sure you want Pythos to forget everything about you?\nThis clears all your personal preferences, learning weaknesses, and identity.")) {
      return;
    }

    if (!currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      const apiBase = getPythosApiBase();
      const res = await fetch(`${apiBase}/api/memory/clear`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (res.ok) {
        loadStudentMemoryUI();
      }
    } catch (e) {
      alert("Failed to clear memory: " + e.message);
    }
  });
}


// =====================================
// PYTHOS RIGHT TRIANGLE & TRIGONOMETRY INSPECTOR
// =====================================
const pythosTrigModal = document.getElementById("pythosTrigModal");
const trigModalCloseBtn = document.getElementById("trigModalCloseBtn");
const trigModalDoneBtn = document.getElementById("trigModalDoneBtn");
const trigModalAskPythosBtn = document.getElementById("trigModalAskPythosBtn");
const trigModalAngleSlider = document.getElementById("trigModalAngleSlider");
const trigModalHypSlider = document.getElementById("trigModalHypSlider");

function renderTrigModalCanvas(a, b, c, thetaDeg) {
  const canvas = document.getElementById("trigModalCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const bgCol = isDark ? "#0b1120" : "#ffffff";
  const strokeCol = isDark ? "#38bdf8" : "#0284c7";
  const textCol = isDark ? "#e2e8f0" : "#1e293b";
  const fillCol = isDark ? "rgba(56, 189, 248, 0.12)" : "rgba(2, 132, 199, 0.08)";
  const arcCol = isDark ? "#fb923c" : "#ea580c";

  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, width, height);

  // Compute layout & scaling
  const pad = 36;
  const availW = width - 2 * pad;
  const availH = height - 2 * pad;
  const scale = Math.min(availW / Math.max(0.1, b), availH / Math.max(0.1, a));

  // Vertices: C is right-angle at bottom-left, B is at bottom-right, A is at top-left
  const C = { x: pad + 15, y: height - pad };
  const B = { x: C.x + b * scale, y: C.y };
  const A = { x: C.x, y: C.y - a * scale };

  // Fill
  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.moveTo(A.x, A.y);
  ctx.lineTo(B.x, B.y);
  ctx.lineTo(C.x, C.y);
  ctx.closePath();
  ctx.fill();

  // Outline
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(A.x, A.y);
  ctx.lineTo(B.x, B.y);
  ctx.lineTo(C.x, C.y);
  ctx.closePath();
  ctx.stroke();

  // Right-angle square at C
  const sq = 14;
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(C.x, C.y - sq);
  ctx.lineTo(C.x + sq, C.y - sq);
  ctx.lineTo(C.x + sq, C.y);
  ctx.stroke();

  // Arc for theta at B
  const arcRadius = 26;
  const angleAtB = Math.atan2(a * scale, b * scale);
  ctx.strokeStyle = arcCol;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(B.x, B.y, arcRadius, Math.PI, Math.PI + angleAtB, false);
  ctx.stroke();

  // Theta label
  ctx.font = "bold 14px system-ui, sans-serif";
  ctx.fillStyle = arcCol;
  ctx.textAlign = "right";
  ctx.fillText("θ", B.x - arcRadius - 4, B.y - 6);

  // Vertex labels
  ctx.font = "bold 13px system-ui, sans-serif";
  ctx.fillStyle = textCol;
  ctx.textAlign = "center";
  ctx.fillText("A", A.x, A.y - 10);
  ctx.fillText("B", B.x + 12, B.y + 14);
  ctx.fillText("C", C.x - 12, C.y + 14);

  // Side dimension labels
  ctx.font = "12px system-ui, sans-serif";
  // Opposite (left leg: a)
  ctx.textAlign = "right";
  ctx.fillText(`opp = ${a.toFixed(2)}`, C.x - 8, (A.y + C.y) / 2);
  // Adjacent (bottom leg: b)
  ctx.textAlign = "center";
  ctx.fillText(`adj = ${b.toFixed(2)}`, (B.x + C.x) / 2, C.y + 18);
  // Hypotenuse (slant leg: c)
  const hypMidX = (A.x + B.x) / 2 + 16;
  const hypMidY = (A.y + B.y) / 2 - 8;
  ctx.textAlign = "left";
  ctx.fillText(`hyp = ${c.toFixed(2)}`, hypMidX, hypMidY);
}

function updateTrigInspectorUI() {
  if (!trigModalAngleSlider || !trigModalHypSlider) return;

  const thetaDeg = parseFloat(trigModalAngleSlider.value) || 45;
  const hyp = parseFloat(trigModalHypSlider.value) || 2;

  const thetaRad = (thetaDeg * Math.PI) / 180;
  const opp = hyp * Math.sin(thetaRad);
  const adj = hyp * Math.cos(thetaRad);
  const compAngle = 90 - thetaDeg;

  const angleVal = document.getElementById("trigModalAngleVal");
  if (angleVal) angleVal.textContent = `${thetaDeg}°`;

  const hypVal = document.getElementById("trigModalHypVal");
  if (hypVal) hypVal.textContent = hyp.toFixed(2);

  const radVal = document.getElementById("trigModalRadianVal");
  if (radVal) {
    let radFrac = "";
    if (Math.abs(thetaDeg - 30) < 0.1) radFrac = " (π/6)";
    else if (Math.abs(thetaDeg - 45) < 0.1) radFrac = " (π/4)";
    else if (Math.abs(thetaDeg - 60) < 0.1) radFrac = " (π/3)";
    radVal.textContent = `${thetaRad.toFixed(3)} rad${radFrac}`;
  }

  const sinVal = document.getElementById("trigModalSinVal");
  if (sinVal) sinVal.textContent = Math.sin(thetaRad).toFixed(4);

  const cosVal = document.getElementById("trigModalCosVal");
  if (cosVal) cosVal.textContent = Math.cos(thetaRad).toFixed(4);

  const tanVal = document.getElementById("trigModalTanVal");
  if (tanVal) tanVal.textContent = Math.tan(thetaRad).toFixed(4);

  const oppVal = document.getElementById("trigModalOppVal");
  if (oppVal) oppVal.textContent = opp.toFixed(4);

  const adjVal = document.getElementById("trigModalAdjVal");
  if (adjVal) adjVal.textContent = adj.toFixed(4);

  const compVal = document.getElementById("trigModalCompAngleVal");
  if (compVal) compVal.textContent = `${compAngle.toFixed(0)}°`;

  const pythagVal = document.getElementById("trigModalPythagVal");
  if (pythagVal) {
    const sumSq = opp * opp + adj * adj;
    pythagVal.textContent = `c² = ${sumSq.toFixed(2)} (${hyp.toFixed(2)}²)`;
  }

  renderTrigModalCanvas(opp, adj, hyp, thetaDeg);
}

function openTrigInspectorModal(config = {}) {
  if (!pythosTrigModal) return;

  const rawOpp = parseFloat(config.opp !== undefined ? config.opp : config.a) || 1.7321;
  const rawAdj = parseFloat(config.adj !== undefined ? config.adj : config.b) || 1.0;
  const rawHyp = parseFloat(config.hyp !== undefined ? config.hyp : config.c) || Math.hypot(rawOpp, rawAdj);

  let thetaDeg = Math.round((Math.atan2(rawOpp, rawAdj) * 180) / Math.PI);
  if (thetaDeg < 1) thetaDeg = 1;
  if (thetaDeg > 89) thetaDeg = 89;

  if (trigModalAngleSlider) trigModalAngleSlider.value = thetaDeg;
  if (trigModalHypSlider) {
    const clampedHyp = Math.max(1, Math.min(25, Math.round(rawHyp * 2) / 2));
    trigModalHypSlider.value = clampedHyp;
  }

  updateTrigInspectorUI();
  pythosTrigModal.style.display = "flex";
  if (trigModalAngleSlider) trigModalAngleSlider.focus();
}

function closeTrigInspectorModal() {
  if (!pythosTrigModal) return;
  pythosTrigModal.style.display = "none";
}

if (trigModalCloseBtn) trigModalCloseBtn.addEventListener("click", closeTrigInspectorModal);
if (trigModalDoneBtn) trigModalDoneBtn.addEventListener("click", closeTrigInspectorModal);
if (trigModalAngleSlider) trigModalAngleSlider.addEventListener("input", updateTrigInspectorUI);
if (trigModalHypSlider) trigModalHypSlider.addEventListener("input", updateTrigInspectorUI);

if (trigModalAskPythosBtn) {
  trigModalAskPythosBtn.addEventListener("click", () => {
    closeTrigInspectorModal();
    const deg = trigModalAngleSlider ? trigModalAngleSlider.value : 60;
    const hyp = trigModalHypSlider ? trigModalHypSlider.value : 2;
    const rad = ((deg * Math.PI) / 180).toFixed(3);
    const opp = (hyp * Math.sin((deg * Math.PI) / 180)).toFixed(2);
    const adj = (hyp * Math.cos((deg * Math.PI) / 180)).toFixed(2);
    const contextSummary = `[SIMULATION STATE - Right Triangle Trigonometry]\n• Live Settings: θ = ${deg}°, Hypotenuse = ${hyp}\n• Calculated Values: Radians = ${rad} rad, Opposite = ${opp}, Adjacent = ${adj}`;
    const defaultPrompt = `Can you explain the trigonometric properties of a right triangle with angle θ = ${deg}° and hypotenuse ${hyp}?`;

    if (typeof window.attachSimulationToInput === "function") {
      window.attachSimulationToInput({
        type: "trig",
        title: "Right Triangle Trigonometry",
        details: `θ = ${deg}°, hyp = ${hyp}, opp = ${opp}, adj = ${adj}`,
        contextText: contextSummary,
        defaultPrompt: defaultPrompt
      });
    } else {
      const inputElem = document.getElementById("userInput") || document.getElementById("messageInput");
      const sendButton = document.getElementById("submitBtn") || document.getElementById("sendBtn");
      if (inputElem) {
        inputElem.value = defaultPrompt;
        inputElem.focus();
        inputElem.dispatchEvent(new Event("input", { bubbles: true }));
        if (sendButton) setTimeout(() => sendButton.click(), 60);
      }
    }
  });
}

if (pythosTrigModal) {
  pythosTrigModal.addEventListener("click", (e) => {
    if (e.target === pythosTrigModal) {
      closeTrigInspectorModal();
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pythosTrigModal && pythosTrigModal.style.display === "flex") {
    closeTrigInspectorModal();
  }
});


// =====================================
// // PYTHOS NUMBER LINE & INTERVAL INSPECTOR
//
// =====================================
const pythosNumberLineModal = document.getElementById("pythosNumberLineModal");
const numLineModalCloseBtn = document.getElementById("numLineModalCloseBtn");
const numLineDoneBtn = document.getElementById("numLineDoneBtn");
const numLineAskPythosBtn = document.getElementById("numLineAskPythosBtn");
const numLineLeftVal = document.getElementById("numLineLeftVal");
const numLineRightVal = document.getElementById("numLineRightVal");
const numLineLeftClosed = document.getElementById("numLineLeftClosed");
const numLineLeftOpen = document.getElementById("numLineLeftOpen");
const numLineRightClosed = document.getElementById("numLineRightClosed");
const numLineRightOpen = document.getElementById("numLineRightOpen");

function renderNumLineModalCanvas(min, max, leftVal, rightVal, leftClosed, rightClosed) {
  const canvas = document.getElementById("numLineModalCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const bgCol = isDark ? "#0b1120" : "#ffffff";
  const lineCol = isDark ? "#cbd5e1" : "#1e293b";
  const highlightCol = isDark ? "#38bdf8" : "#0284c7";
  const textCol = isDark ? "#94a3b8" : "#475569";

  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, width, height);

  const paddingX = 45;
  const axisY = height / 2;
  const scaleX = (val) => paddingX + ((val - min) / (max - min)) * (width - 2 * paddingX);

  // Main axis line
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(paddingX - 20, axisY);
  ctx.lineTo(width - paddingX + 20, axisY);
  ctx.stroke();

  // Arrows
  const arrowSize = 7;
  ctx.fillStyle = lineCol;
  ctx.beginPath();
  ctx.moveTo(paddingX - 20, axisY);
  ctx.lineTo(paddingX - 20 + arrowSize, axisY - arrowSize);
  ctx.lineTo(paddingX - 20 + arrowSize, axisY + arrowSize);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(width - paddingX + 20, axisY);
  ctx.lineTo(width - paddingX + 20 - arrowSize, axisY - arrowSize);
  ctx.lineTo(width - paddingX + 20 - arrowSize, axisY + arrowSize);
  ctx.closePath();
  ctx.fill();

  // Tick marks
  ctx.font = "12px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = textCol;

  const span = max - min;
  const step = span <= 14 ? 1 : Math.ceil(span / 12);
  for (let v = Math.ceil(min); v <= Math.floor(max); v += step) {
    const cx = scaleX(v);
    ctx.strokeStyle = lineCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, axisY - 6);
    ctx.lineTo(cx, axisY + 6);
    ctx.stroke();
    ctx.fillText(String(v), cx, axisY + 10);
  }

  // Draw interval segment
  const aClamped = Math.max(min, Math.min(max, Math.min(leftVal, rightVal)));
  const bClamped = Math.max(min, Math.min(max, Math.max(leftVal, rightVal)));
  const lx = scaleX(aClamped);
  const rx = scaleX(bClamped);

  ctx.strokeStyle = highlightCol;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(lx, axisY);
  ctx.lineTo(rx, axisY);
  ctx.stroke();

  // Left circle endpoint
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = highlightCol;
  ctx.beginPath();
  ctx.arc(lx, axisY, 6, 0, 2 * Math.PI);
  if (leftClosed) {
    ctx.fillStyle = highlightCol;
    ctx.fill();
  } else {
    ctx.fillStyle = bgCol;
    ctx.fill();
    ctx.stroke();
  }

  // Right circle endpoint
  ctx.beginPath();
  ctx.arc(rx, axisY, 6, 0, 2 * Math.PI);
  if (rightClosed) {
    ctx.fillStyle = highlightCol;
    ctx.fill();
  } else {
    ctx.fillStyle = bgCol;
    ctx.fill();
    ctx.stroke();
  }
}

function updateNumberLineInspectorUI() {
  if (!numLineLeftVal || !numLineRightVal) return;

  let a = parseFloat(numLineLeftVal.value) || -2;
  let b = parseFloat(numLineRightVal.value) || 3;
  if (a > b) {
    const tmp = a;
    a = b;
    b = tmp;
  }

  const leftClosed = numLineLeftClosed ? numLineLeftClosed.checked : true;
  const rightClosed = numLineRightClosed ? numLineRightClosed.checked : true;

  const leftDisp = document.getElementById("numLineLeftDisp");
  if (leftDisp) leftDisp.textContent = a;
  const rightDisp = document.getElementById("numLineRightDisp");
  if (rightDisp) rightDisp.textContent = b;

  const intBracketLeft = leftClosed ? "[" : "(";
  const intBracketRight = rightClosed ? "]" : ")";
  const intervalStr = `${intBracketLeft}${a}, ${b}${intBracketRight}`;

  const ineqLeft = leftClosed ? "≤" : "<";
  const ineqRight = rightClosed ? "≤" : "<";
  const inequalityStr = `${a} ${ineqLeft} x ${ineqRight} ${b}`;

  const length = Math.abs(b - a);
  const midpoint = (a + b) / 2;

  const intElem = document.getElementById("numLineIntervalText");
  if (intElem) intElem.textContent = intervalStr;
  const ineqElem = document.getElementById("numLineInequalityText");
  if (ineqElem) ineqElem.textContent = inequalityStr;
  const lenElem = document.getElementById("numLineLengthText");
  if (lenElem) lenElem.textContent = length.toFixed(2);
  const midElem = document.getElementById("numLineMidpointText");
  if (midElem) midElem.textContent = midpoint.toFixed(2);

  const min = Math.min(-10, a - 2);
  const max = Math.max(10, b + 2);
  renderNumLineModalCanvas(min, max, a, b, leftClosed, rightClosed);
}

function openNumberLineInspectorModal(config = {}) {
  if (!pythosNumberLineModal) return;

  let left = -2;
  let right = 3;
  let leftClosed = true;
  let rightClosed = true;

  if (config.interval && typeof config.interval === "string") {
    const intMatch = config.interval.match(/([\[\(])\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*([\]\)])/);
    if (intMatch) {
      leftClosed = intMatch[1] === "[";
      left = parseFloat(intMatch[2]);
      right = parseFloat(intMatch[3]);
      rightClosed = intMatch[4] === "]";
    }
  } else if (config.min !== undefined && config.max !== undefined) {
    left = parseFloat(config.min) || -2;
    right = parseFloat(config.max) || 3;
  }

  if (numLineLeftVal) numLineLeftVal.value = left;
  if (numLineRightVal) numLineRightVal.value = right;
  if (numLineLeftClosed) numLineLeftClosed.checked = leftClosed;
  if (numLineLeftOpen) numLineLeftOpen.checked = !leftClosed;
  if (numLineRightClosed) numLineRightClosed.checked = rightClosed;
  if (numLineRightOpen) numLineRightOpen.checked = !rightClosed;

  updateNumberLineInspectorUI();
  pythosNumberLineModal.style.display = "flex";
  if (numLineLeftVal) numLineLeftVal.focus();
}

function closeNumberLineInspectorModal() {
  if (!pythosNumberLineModal) return;
  pythosNumberLineModal.style.display = "none";
}

if (numLineModalCloseBtn) numLineModalCloseBtn.addEventListener("click", closeNumberLineInspectorModal);
if (numLineDoneBtn) numLineDoneBtn.addEventListener("click", closeNumberLineInspectorModal);
if (numLineLeftVal) numLineLeftVal.addEventListener("input", updateNumberLineInspectorUI);
if (numLineRightVal) numLineRightVal.addEventListener("input", updateNumberLineInspectorUI);
if (numLineLeftClosed) numLineLeftClosed.addEventListener("change", updateNumberLineInspectorUI);
if (numLineLeftOpen) numLineLeftOpen.addEventListener("change", updateNumberLineInspectorUI);
if (numLineRightClosed) numLineRightClosed.addEventListener("change", updateNumberLineInspectorUI);
if (numLineRightOpen) numLineRightOpen.addEventListener("change", updateNumberLineInspectorUI);

if (numLineAskPythosBtn) {
  numLineAskPythosBtn.addEventListener("click", () => {
    closeNumberLineInspectorModal();
    const intervalStr = document.getElementById("numLineIntervalText")?.textContent || "[-2, 3]";
    const ineqStr = document.getElementById("numLineInequalityText")?.textContent || "-2 ≤ x ≤ 3";
    const contextSummary = `[SIMULATION STATE - Number Line & Inequalities]\n• Live Settings: Interval = ${intervalStr}, Inequality = ${ineqStr}`;
    const defaultPrompt = `Can you explain the interval ${intervalStr} and the solutions to ${ineqStr}?`;

    if (typeof window.attachSimulationToInput === "function") {
      window.attachSimulationToInput({
        type: "numline",
        title: "Number Line & Inequalities",
        details: `${ineqStr} (${intervalStr})`,
        contextText: contextSummary,
        defaultPrompt: defaultPrompt
      });
    } else {
      const inputElem = document.getElementById("userInput") || document.getElementById("messageInput");
      const sendButton = document.getElementById("submitBtn") || document.getElementById("sendBtn");
      if (inputElem) {
        inputElem.value = defaultPrompt;
        inputElem.focus();
        inputElem.dispatchEvent(new Event("input", { bubbles: true }));
        if (sendButton) setTimeout(() => sendButton.click(), 60);
      }
    }
  });
}

if (pythosNumberLineModal) {
  pythosNumberLineModal.addEventListener("click", (e) => {
    if (e.target === pythosNumberLineModal) {
      closeNumberLineInspectorModal();
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pythosNumberLineModal && pythosNumberLineModal.style.display === "flex") {
    closeNumberLineInspectorModal();
  }
});

// =====================================
// // PYTHOS DISTRIBUTION & STATISTICS INSPECTOR
//
// =====================================
const pythosChartModal = document.getElementById("pythosChartModal");
const chartModalCloseBtn = document.getElementById("chartModalCloseBtn");
const chartModalDoneBtn = document.getElementById("chartModalDoneBtn");
const chartModalAskPythosBtn = document.getElementById("chartModalAskPythosBtn");

let activeChartData = {
  title: "Data Distribution",
  labels: ["A", "B"],
  values: [0.5, 0.5]
};

function renderChartModalCanvas(labels, values, title) {
  const canvas = document.getElementById("chartModalCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const width = canvas.width;
  const height = canvas.height;
  ctx.clearRect(0, 0, width, height);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  const bgCol = isDark ? "#0b1120" : "#ffffff";
  const barCol = isDark ? "#38bdf8" : "#0284c7";
  const textCol = isDark ? "#94a3b8" : "#475569";
  const titleCol = isDark ? "#e2e8f0" : "#1e293b";
  const gridCol = isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)";

  ctx.fillStyle = bgCol;
  ctx.fillRect(0, 0, width, height);

  const padLeft = 45;
  const padBottom = 40;
  const padTop = 32;
  const padRight = 25;

  if (title) {
    ctx.font = "bold 13px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = titleCol;
    ctx.fillText(String(title), width / 2, 20);
  }

  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const n = labels.length;
  const maxVal = Math.max(...values, 1);
  const barSpacing = chartW / Math.max(1, n);
  const barWidth = Math.min(52, barSpacing * 0.65);

  // Baseline
  ctx.strokeStyle = isDark ? "#475569" : "#cbd5e1";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padLeft, height - padBottom);
  ctx.lineTo(width - padRight, height - padBottom);
  ctx.stroke();

  // Bars & labels
  labels.forEach((label, i) => {
    const val = values[i] !== undefined ? values[i] : 0;
    const barH = (val / maxVal) * chartH;
    const x = padLeft + i * barSpacing + (barSpacing - barWidth) / 2;
    const y = height - padBottom - barH;

    // Grid line behind bar
    ctx.strokeStyle = gridCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(width - padRight, y);
    ctx.stroke();

    // Bar
    ctx.fillStyle = barCol;
    ctx.fillRect(x, y, barWidth, barH);

    // Value on top
    ctx.font = "bold 11px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = titleCol;
    ctx.fillText(String(val), x + barWidth / 2, y - 5);

    // Category label
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillStyle = textCol;
    ctx.fillText(String(label), x + barWidth / 2, height - padBottom + 16);
  });
}

function updateChartInspectorUI() {
  const { labels, values, title } = activeChartData;
  const n = values.length;
  const sum = values.reduce((acc, v) => acc + v, 0);
  const mean = n > 0 ? sum / n : 0;
  const max = n > 0 ? Math.max(...values) : 0;
  const min = n > 0 ? Math.min(...values) : 0;

  const countElem = document.getElementById("chartModalCount");
  if (countElem) countElem.textContent = n;
  const sumElem = document.getElementById("chartModalSum");
  if (sumElem) sumElem.textContent = sum.toFixed(2);
  const meanElem = document.getElementById("chartModalMean");
  if (meanElem) meanElem.textContent = mean.toFixed(2);
  const maxElem = document.getElementById("chartModalMax");
  if (maxElem) maxElem.textContent = max.toFixed(2);
  const minElem = document.getElementById("chartModalMin");
  if (minElem) minElem.textContent = min.toFixed(2);

  const breakdown = document.getElementById("chartModalBreakdown");
  if (breakdown) {
    let rowsHtml = `<table style="width: 100%; border-collapse: collapse; text-align: left;">
      <thead>
        <tr style="border-bottom: 1px solid var(--border-color); color: var(--text-muted); font-size: 0.72rem;">
          <th style="padding: 4px;">Category</th>
          <th style="padding: 4px;">Value</th>
          <th style="padding: 4px;">Relative Frequency</th>
        </tr>
      </thead>
      <tbody>`;
    labels.forEach((l, i) => {
      const v = values[i] || 0;
      const pct = sum > 0 ? ((v / sum) * 100).toFixed(1) + "%" : "0%";
      rowsHtml += `
        <tr style="border-bottom: 1px solid rgba(255,255,255,0.04);">
          <td style="padding: 4px; font-weight: 600;">${escapeHtml(String(l))}</td>
          <td style="padding: 4px;">${v}</td>
          <td style="padding: 4px; color: var(--primary-color);">${pct}</td>
        </tr>
      `;
    });
    rowsHtml += `</tbody></table>`;
    breakdown.innerHTML = rowsHtml;
  }

  renderChartModalCanvas(labels, values, title);
}

function openChartInspectorModal(config = {}) {
  if (!pythosChartModal) return;

  const labels = Array.isArray(config.labels) ? config.labels : ["A", "B"];
  const values = Array.isArray(config.values) ? config.values.map(v => parseFloat(v) || 0) : [0.5, 0.5];
  const title = config.title || "Data Distribution";

  activeChartData = { labels, values, title };
  updateChartInspectorUI();
  pythosChartModal.style.display = "flex";
}

function closeChartInspectorModal() {
  if (!pythosChartModal) return;
  pythosChartModal.style.display = "none";
}

if (chartModalCloseBtn) chartModalCloseBtn.addEventListener("click", closeChartInspectorModal);
if (chartModalDoneBtn) chartModalDoneBtn.addEventListener("click", closeChartInspectorModal);

if (chartModalAskPythosBtn) {
  chartModalAskPythosBtn.addEventListener("click", () => {
    closeChartInspectorModal();
    const distData = JSON.stringify(activeChartData.labels.map((l, i) => ({ category: l, value: activeChartData.values[i] })));
    const contextSummary = `[SIMULATION STATE - Statistical Distribution]\n• Calculated Values: ${distData}`;
    const defaultPrompt = `Can you analyze this statistical distribution: ${distData}?`;

    if (typeof window.attachSimulationToInput === "function") {
      window.attachSimulationToInput({
        type: "chart",
        title: "Statistical Distribution",
        details: `${activeChartData.labels.length} categories`,
        contextText: contextSummary,
        defaultPrompt: defaultPrompt
      });
    } else {
      const inputElem = document.getElementById("userInput") || document.getElementById("messageInput");
      const sendButton = document.getElementById("submitBtn") || document.getElementById("sendBtn");
      if (inputElem) {
        inputElem.value = defaultPrompt;
        inputElem.focus();
        inputElem.dispatchEvent(new Event("input", { bubbles: true }));
        if (sendButton) setTimeout(() => sendButton.click(), 60);
      }
    }
  });
}

if (pythosChartModal) {
  pythosChartModal.addEventListener("click", (e) => {
    if (e.target === pythosChartModal) {
      closeChartInspectorModal();
    }
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && pythosChartModal && pythosChartModal.style.display === "flex") {
    closeChartInspectorModal();
  }
});

// =====================================
// INIT
// =====================================
// Promote non-blocking external stylesheets once DOM is interactive
const googleFontsLink = document.getElementById("googleFontsStylesheet");
if (googleFontsLink) googleFontsLink.media = "all";
const katexLink = document.getElementById("katexStylesheet");
if (katexLink) katexLink.media = "all";

// Bind Study Hub Close Button (replaces inline onclick)
const studyHubCloseBtn = document.getElementById("studyHubCloseBtn");
if (studyHubCloseBtn) {
  studyHubCloseBtn.addEventListener("click", () => {
    const details = document.getElementById("studyHubDetails");
    if (details) details.removeAttribute("open");
  });
}

// Bind Searchable Quick-Start Filter inside Study Hub Drawer (Phase 4.6)
const studyHubSearchInput = document.getElementById("studyHubSearchInput");
if (studyHubSearchInput) {
  studyHubSearchInput.addEventListener("input", () => {
    const q = studyHubSearchInput.value.trim().toLowerCase();
    document.querySelectorAll("#studyHubDrawer .study-nav-chip, #studyHubDrawer .study-faq-item").forEach(el => {
      const text = (el.textContent || "").toLowerCase();
      el.style.display = (!q || text.includes(q)) ? "" : "none";
    });
  });
}

// Bind Secondary Toolbox Popover Menu & Shortcuts (Phase 4.1)
const toolboxMenuBtn = document.getElementById("toolboxMenuBtn");
const toolboxPopoverMenu = document.getElementById("toolboxPopoverMenu");
function closeToolboxPopover() {
  if (toolboxPopoverMenu) toolboxPopoverMenu.classList.remove("open");
  if (toolboxMenuBtn) toolboxMenuBtn.setAttribute("aria-expanded", "false");
}
if (toolboxMenuBtn && toolboxPopoverMenu) {
  toolboxMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = !toolboxPopoverMenu.classList.contains("open");
    if (willOpen) {
      toolboxPopoverMenu.classList.add("open");
      toolboxMenuBtn.setAttribute("aria-expanded", "true");
      const firstItem = toolboxPopoverMenu.querySelector("button");
      if (firstItem) setTimeout(() => firstItem.focus(), 30);
    } else {
      closeToolboxPopover();
    }
  });
  toolboxPopoverMenu.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      closeToolboxPopover();
    });
  });
  document.addEventListener("click", (e) => {
    if (!toolboxPopoverMenu.contains(e.target) && e.target !== toolboxMenuBtn) {
      closeToolboxPopover();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && toolboxPopoverMenu.classList.contains("open")) {
      closeToolboxPopover();
      toolboxMenuBtn.focus();
    }
  });
}

const toolFormulasBtn = document.getElementById("toolFormulasBtn");
if (toolFormulasBtn) {
  toolFormulasBtn.addEventListener("click", () => {
    if (typeof openMathGuide === "function") openMathGuide();
  });
}

const toolScratchpadBtn = document.getElementById("toolScratchpadBtn");
if (toolScratchpadBtn) {
  toolScratchpadBtn.addEventListener("click", () => {
    if (input) {
      input.rows = 4;
      input.placeholder = "Scratchpad Mode: Write multi-line steps, equations, or notes here (Shift+Enter for new line, Enter to verify with Pythos)...";
      autoResizeInput();
      input.focus();
    }
  });
}

// Bind LANZAR ID Authentication & Consent Modal (Phase 4.2, 4.3, 4.4)
const lanzarIdLoginBtn = document.getElementById("lanzarIdLoginBtn");
const lanzarIdModal = document.getElementById("lanzarIdModal");
const lanzarIdModalCloseBtn = document.getElementById("lanzarIdModalCloseBtn");
const lanzarCancelBtn = document.getElementById("lanzarCancelBtn");
const lanzarSubmitBtn = document.getElementById("lanzarSubmitBtn");
const lanzarModeLoginTab = document.getElementById("lanzarModeLoginTab");
const lanzarModeRegisterTab = document.getElementById("lanzarModeRegisterTab");
const lanzarDisplayNameGroup = document.getElementById("lanzarDisplayNameGroup");
const lanzarDisplayNameInput = document.getElementById("lanzarDisplayNameInput");
const lanzarEmailInput = document.getElementById("lanzarEmailInput");
const lanzarPasswordInput = document.getElementById("lanzarPasswordInput");
const mailingListConsentCheckbox = document.getElementById("mailingListConsentCheckbox");
const lanzarNewsletterGroup = document.getElementById("lanzarNewsletterGroup");
const lanzarUnsubscribeBtn = document.getElementById("lanzarUnsubscribeBtn");
const lanzarAuthStatusMsg = document.getElementById("lanzarAuthStatusMsg");

let lanzarAuthMode = "login";
let lanzarAuthProviderPromise = null;

async function getLanzarIdProvider() {
  if (window.lanzarIdAuthProvider) return window.lanzarIdAuthProvider;
  if (!lanzarAuthProviderPromise) {
    lanzarAuthProviderPromise = import("./js/lanzarIdAuth.js").then(mod => {
      const ProviderClass = mod.LanzarIdAuthProvider || mod.default;
      window.lanzarIdAuthProvider = new ProviderClass(getPythosApiBase());
      return window.lanzarIdAuthProvider;
    });
  }
  return lanzarAuthProviderPromise;
}

function applyLanzarIdUserSession(user, token) {
  if (!user || !token) return;
  currentUser = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || user.email,
    photoURL: "assets/pythos_avatar.jpg",
    isLanzarId: true,
    getIdToken: async () => token
  };
  if (loginBtn) loginBtn.style.display = "none";
  if (lanzarIdLoginBtn) lanzarIdLoginBtn.style.display = "none";
  const anonNotice = document.getElementById("anonSyncNotice");
  if (anonNotice) anonNotice.style.display = "none";
  if (userInfo) userInfo.style.display = "flex";
  if (logoutBtn) logoutBtn.style.display = "block";
  if (userName) userName.textContent = `${currentUser.displayName} (LANZAR ID)`;
  if (userAvatar) userAvatar.src = currentUser.photoURL;
}

function openLanzarIdModal() {
  if (!lanzarIdModal) return;
  if (mailingListConsentCheckbox) mailingListConsentCheckbox.checked = false;
  if (lanzarAuthStatusMsg) lanzarAuthStatusMsg.style.display = "none";
  if (lanzarNewsletterGroup) lanzarNewsletterGroup.style.display = (lanzarAuthMode === "register") ? "block" : "none";
  lanzarIdModal.style.display = "flex";
  if (lanzarEmailInput) setTimeout(() => lanzarEmailInput.focus(), 40);
}

function closeLanzarIdModal() {
  if (!lanzarIdModal) return;
  lanzarIdModal.style.display = "none";
  if (lanzarIdLoginBtn) lanzarIdLoginBtn.focus();
}

if (lanzarIdLoginBtn) lanzarIdLoginBtn.addEventListener("click", openLanzarIdModal);
if (lanzarIdModalCloseBtn) lanzarIdModalCloseBtn.addEventListener("click", closeLanzarIdModal);
if (lanzarCancelBtn) lanzarCancelBtn.addEventListener("click", closeLanzarIdModal);

if (lanzarModeLoginTab && lanzarModeRegisterTab) {
  lanzarModeLoginTab.addEventListener("click", () => {
    lanzarAuthMode = "login";
    lanzarModeLoginTab.classList.add("active");
    lanzarModeLoginTab.setAttribute("aria-selected", "true");
    lanzarModeRegisterTab.classList.remove("active");
    lanzarModeRegisterTab.setAttribute("aria-selected", "false");
    if (lanzarDisplayNameGroup) lanzarDisplayNameGroup.style.display = "none";
    if (lanzarNewsletterGroup) lanzarNewsletterGroup.style.display = "none";
    if (lanzarSubmitBtn) {
      lanzarSubmitBtn.textContent = "Sign In with LANZAR ID";
      lanzarSubmitBtn.setAttribute("aria-label", "Sign In with LANZAR ID");
    }
  });
  lanzarModeRegisterTab.addEventListener("click", () => {
    lanzarAuthMode = "register";
    lanzarModeRegisterTab.classList.add("active");
    lanzarModeRegisterTab.setAttribute("aria-selected", "true");
    lanzarModeLoginTab.classList.remove("active");
    lanzarModeLoginTab.setAttribute("aria-selected", "false");
    if (lanzarDisplayNameGroup) lanzarDisplayNameGroup.style.display = "block";
    if (lanzarNewsletterGroup) lanzarNewsletterGroup.style.display = "block";
    if (lanzarSubmitBtn) {
      lanzarSubmitBtn.textContent = "Create LANZAR ID";
      lanzarSubmitBtn.setAttribute("aria-label", "Create LANZAR ID");
    }
  });
}

const lanzarForgotPasswordBtn = document.getElementById("lanzarForgotPasswordBtn");
if (lanzarForgotPasswordBtn) {
  lanzarForgotPasswordBtn.addEventListener("click", async () => {
    const email = (lanzarEmailInput && lanzarEmailInput.value) ? lanzarEmailInput.value.trim() : "";
    if (!email) {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#f97316";
        lanzarAuthStatusMsg.textContent = "Please enter your email address above, then click 'Forgot Password?' to receive a reset link.";
      }
      if (lanzarEmailInput) lanzarEmailInput.focus();
      return;
    }

    try {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "var(--text-muted)";
        lanzarAuthStatusMsg.textContent = "Sending password reset instructions...";
      }

      await ensureFirebaseInitialized();
      if (typeof sendPasswordResetEmail === "function" && auth) {
        await sendPasswordResetEmail(auth, email);
      } else {
        window.location.href = "https://auth.lanzar.me?view=reset&email=" + encodeURIComponent(email);
        return;
      }

      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#10b981";
        lanzarAuthStatusMsg.textContent = "A password reset link has been dispatched to " + email + ". Check your inbox.";
      }
    } catch (err) {
      console.warn("[AUTH] In-app reset fallback to Central Auth:", err);
      window.location.href = "https://auth.lanzar.me?view=reset&email=" + encodeURIComponent(email);
    }
  });
}

const lanzarOpenCentralHubBtn = document.getElementById("lanzarOpenCentralHubBtn");
if (lanzarOpenCentralHubBtn) {
  lanzarOpenCentralHubBtn.addEventListener("click", async () => {
    try {
      const provider = await getLanzarIdProvider();
      await provider.redirectToCentralAuth(lanzarAuthMode);
    } catch (err) {
      console.error("[AUTH] Central LANZAR ID redirect error:", err);
      const redirectUri = encodeURIComponent(window.location.origin);
      window.location.href = "https://auth.lanzar.me?client_id=pythos&redirect_uri=" + redirectUri;
    }
  });
}

function handleLanzarInputKeydown(e) {
  if (e.key === "Enter" || e.keyCode === 13) {
    e.preventDefault();
    if (lanzarSubmitBtn) {
      lanzarSubmitBtn.click();
    }
  }
}
if (lanzarEmailInput) lanzarEmailInput.addEventListener("keydown", handleLanzarInputKeydown);
if (lanzarPasswordInput) lanzarPasswordInput.addEventListener("keydown", handleLanzarInputKeydown);
if (lanzarDisplayNameInput) lanzarDisplayNameInput.addEventListener("keydown", handleLanzarInputKeydown);

if (lanzarSubmitBtn) {
  lanzarSubmitBtn.addEventListener("click", async () => {
    const email = lanzarEmailInput ? lanzarEmailInput.value.trim() : "";
    const password = lanzarPasswordInput ? lanzarPasswordInput.value : "";
    const displayName = lanzarDisplayNameInput ? lanzarDisplayNameInput.value.trim() : "";
    const mailingListOptIn = Boolean(mailingListConsentCheckbox && mailingListConsentCheckbox.checked);

    if (!email || !password) {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#ef4444";
        lanzarAuthStatusMsg.textContent = "Please enter both your email and password.";
      }
      return;
    }

    try {
      const provider = await getLanzarIdProvider();
      const res = await provider.signInOrRegister({
        email,
        password,
        displayName,
        mode: lanzarAuthMode,
        mailingListOptIn
      });
      applyLanzarIdUserSession(res.user, res.token);
      closeLanzarIdModal();
    } catch (err) {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#ef4444";
        lanzarAuthStatusMsg.textContent = err.message || "Authentication failed.";
      }
    }
  });
}

if (lanzarUnsubscribeBtn) {
  lanzarUnsubscribeBtn.addEventListener("click", async (e) => {
    e.preventDefault();
    const email = lanzarEmailInput ? lanzarEmailInput.value.trim() : "";
    if (!email) {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "var(--primary-color)";
        lanzarAuthStatusMsg.textContent = "Enter your email address above and click 'unsubscribe anytime' to opt out immediately.";
      }
      return;
    }
    try {
      const provider = await getLanzarIdProvider();
      await provider.unsubscribeMailingList(email);
      if (mailingListConsentCheckbox) mailingListConsentCheckbox.checked = false;
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#10b981";
        lanzarAuthStatusMsg.textContent = `Unsubscribed ${email} from all mailing lists.`;
      }
    } catch (err) {
      if (lanzarAuthStatusMsg) {
        lanzarAuthStatusMsg.style.display = "block";
        lanzarAuthStatusMsg.style.color = "#ef4444";
        lanzarAuthStatusMsg.textContent = err.message || "Unsubscribe request failed.";
      }
    }
  });
}

clearChatUI();
if (input) {
  input.focus();
}

// Complete incoming OAuth PKCE redirect immediately on load if ?code= or ?token= is present;
// otherwise defer Firebase Auth hydration until after initial paint so LCP is never delayed
const _hasIncomingLanzarAuthParams = typeof window !== "undefined" && /[?&](code|token|id_token)=/.test(window.location.search || "");
if (_hasIncomingLanzarAuthParams) {
  ensureFirebaseInitialized()
    .then(() => getLanzarIdProvider())
    .then(provider => provider.handleIncomingAuthRedirect())
    .catch(err => console.warn("[AUTH] Incoming redirect completion warning:", err?.message || err));
}

if (document.readyState === "complete") {
  checkReportingStatus();
  setTimeout(() => {
    ensureFirebaseInitialized().catch(() => {});
  }, _hasIncomingLanzarAuthParams ? 0 : 2500);
} else {
  window.addEventListener("load", () => {
    checkReportingStatus();
    setTimeout(() => {
      ensureFirebaseInitialized().catch(() => {});
    }, _hasIncomingLanzarAuthParams ? 0 : 2500);
  }, { once: true });
}

if (typeof window !== "undefined") {
  window.latexToMathText = latexToMathText;
  window.getKaTeXMathText = getKaTeXMathText;
  window.extractKaTeXDomText = extractKaTeXDomText;
  window.stopGeneration = stopGeneration;
  window.setInputLocked = setInputLocked;
  window.isVisionIntent = isVisionIntent;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports.latexToMathText = latexToMathText;
  module.exports.getKaTeXMathText = getKaTeXMathText;
  module.exports.extractKaTeXDomText = extractKaTeXDomText;
  module.exports.stopGeneration = stopGeneration;
  module.exports.setInputLocked = setInputLocked;
  module.exports.isVisionIntent = isVisionIntent;
}
