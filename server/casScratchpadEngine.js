/**
 * server/casScratchpadEngine.js
 *
 * Pythos Live Multi-Step CAS Scratchpad Engine (Phase B — v1.9.17)
 *
 * Deterministically decomposes specialized/multi-domain math prompts into exact
 * SymPy scratchpad tool calls BEFORE LLM narration:
 *   - Rational, polynomial, and absolute-value inequalities
 *   - 1st/2nd-order ODEs with initial conditions
 *   - Linear algebra (eigenvalues + charpoly, determinant, dot/orthogonality, 3D cross product)
 *   - Number theory & combinatorics (modular exponentiation, primality, GCD/LCM, word arrangements)
 *   - Taylor / Maclaurin polynomials
 *   - Implicit differentiation (symbolic + point evaluation)
 *
 * Runs over a persistent sandboxed Python SymPy worker (~10–40ms warm latency)
 * with unref() lifecycle hygiene so processes and test suites exit cleanly.
 */

const child_process = require('child_process');
const path = require('path');

const WORKER_SCRIPT = path.join(__dirname, 'engines', 'cas_scratchpad_worker.py');
let workerProc = null;
let stdoutBuf = '';
let nextReqId = 1;
const pending = new Map();

function getPythonBin() {
  if (process.env.PYTHON_BIN) return process.env.PYTHON_BIN;
  return process.platform === 'win32' ? 'python' : 'python3';
}

function ensureWorker() {
  if (workerProc && !workerProc.killed && workerProc.exitCode === null) {
    return workerProc;
  }
  stdoutBuf = '';
  workerProc = child_process.spawn(getPythonBin(), [WORKER_SCRIPT], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
  });
  if (typeof workerProc.unref === 'function') workerProc.unref();
  if (workerProc.stdout && typeof workerProc.stdout.unref === 'function') workerProc.stdout.unref();
  if (workerProc.stderr && typeof workerProc.stderr.unref === 'function') workerProc.stderr.unref();
  if (workerProc.stdin && typeof workerProc.stdin.unref === 'function') workerProc.stdin.unref();

  workerProc.stdout.setEncoding('utf8');
  workerProc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk;
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        const entry = pending.get(msg._id);
        if (entry) {
          pending.delete(msg._id);
          clearTimeout(entry.timer);
          entry.resolve(msg);
        }
      } catch (_) {}
    }
  });

  const failAll = (reason) => {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: reason });
      pending.delete(id);
    }
    workerProc = null;
  };
  workerProc.on('exit', () => failAll('CAS scratchpad worker exited'));
  workerProc.on('error', (e) => failAll(`CAS scratchpad worker error: ${e.message}`));
  return workerProc;
}

function shutdownCasScratchpadWorker() {
  if (workerProc && !workerProc.killed) {
    try { workerProc.kill(); } catch (_) {}
  }
  workerProc = null;
}

function stripDelims(str) {
  let s = String(str || '')
    .replace(/\\\[|\\\]|\\\(|\\\)|\$\$|\$/g, ' ')
    .replace(/\\(?:left|right|bigl|bigr|Bigl|Bigr|displaystyle|textstyle|quad|qquad)\b/g, ' ')
    .replace(/\\[,;!: ]/g, ' ')
    .replace(/\u2212/g, '-');
  let prev;
  do {
    prev = s;
    s = s.replace(/\\(?:text|mathrm|textbf|textit|mathbf)\s*\{([^{}]*)\}/g, ' $1 ');
  } while (s !== prev);
  return s.replace(/\s+/g, ' ').trim();
}

function extractMatrixRaw(src) {
  const envM = String(src || '').match(/\\begin\{[bpvV]?matrix\}([\s\S]*?)\\end\{[bpvV]?matrix\}/);
  if (envM) return envM[0];
  const brM = String(src || '').match(/\[\s*\[[^\]]+\](?:\s*,\s*\[[^\]]+\])+\s*\]/);
  return brM ? brM[0] : null;
}

/**
 * Deterministically extracts 0..N CAS scratchpad tool tasks from user text.
 */
function extractScratchpadTasks(userText) {
  const tasks = [];
  if (!userText || typeof userText !== 'string') return tasks;
  const raw = userText.trim();
  const clean = stripDelims(raw);

  // 1. Rational / Polynomial / Absolute-value Inequality
  if (!/\b(?:differentiate|derivative|integrate|integral|limit|lim_|sum_|series|dy\/dx|differential\s+equation|eigenvalue|determinant|prove\s+or\s+disprove)\b/i.test(raw)) {
    let rawIneq = null;
    const delims = [...raw.matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
    for (const m of delims) {
      const inner = (m[1] || m[2] || m[3] || m[4] || '').trim();
      if (/(?:<=|>=|<|>|\\le(?:q)?\b|\\ge(?:q)?\b|≤|≥)/.test(inner) && !/(?<![<>!])=(?!=)/.test(inner)) {
        rawIneq = inner;
        break;
      }
    }
    if (!rawIneq) {
      const stripped = clean
        .replace(/^(?:please\s+|can\s+you\s+)?(?:solve|find\s+(?:all\s+(?:real\s+)?)?(?:solutions?\s+(?:to|of|for)|the\s+solution\s+set\s+(?:of|to|for)))\s*(?:the\s+inequality\s*)?:?\s*/i, '')
        .replace(/[?.!]+$/, '')
        .trim();
      if (/(?:<=|>=|<|>|\\le(?:q)?\b|\\ge(?:q)?\b|≤|≥)/.test(stripped) &&
          !/(?<![<>!])=(?!=)/.test(stripped) &&
          !/\b(?:for|with|where|given)\s+[a-zA-Z]\s*(?:>|<|>=|<=)\s*0$/i.test(stripped)) {
        rawIneq = stripped;
      }
    }
    if (rawIneq && /\bx\b/.test(rawIneq)) {
      tasks.push({ tool: 'solve_inequality', args: { inequality: rawIneq, variable: 'x' } });
    }
  }

  // 2. Ordinary Differential Equations (ODEs + Initial Conditions)
  if (!/\bfind\s+(?:\\(?:d|t)?frac\{dy\}\{dx\}|dy\/dx)\b/i.test(clean) &&
      (/\b(?:d\^2[a-zA-Z]\s*\/\s*d[a-zA-Z]\^2|d[a-zA-Z]\s*\/\s*d[a-zA-Z]|differential\s+equation)\b/i.test(clean) ||
       /\\(?:d|t)?frac\s*\{\s*d(?:\^2)?\s*[a-zA-Z]\s*\}\s*\{\s*d\s*[a-zA-Z](?:\^2)?\s*\}/i.test(raw) ||
       /\b[a-zA-Z]'{1,2}\s*(?:\([a-zA-Z]\))?\s*[+\-=]/i.test(clean))) {
    let odeRaw = null;
    const delims = [...raw.matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
    for (const m of delims) {
      const inner = (m[1] || m[2] || m[3] || m[4] || '').trim();
      if (inner.includes('=') && /(?:d\^?2?[a-zA-Z]\s*\/\s*d[a-zA-Z]|\\(?:d|t)?frac\s*\{\s*d|[a-zA-Z]')/i.test(inner)) {
        odeRaw = inner;
        break;
      }
    }
    if (!odeRaw) {
      const m = clean.match(/((?:d\^?2?[a-zA-Z]\s*\/\s*d[a-zA-Z]\^?2?|[a-zA-Z]'{1,2}(?:\([a-zA-Z]\))?)[^,.;\n]*=[^,.;\n]+)/i);
      if (m) odeRaw = m[1].trim();
    }
    if (odeRaw) {
      const dvM = odeRaw.match(/d(?:\^2)?\s*([a-zA-Z])\s*(?:\/|\}\s*\{\s*)d\s*([a-zA-Z])/);
      const depVar = dvM ? dvM[1] : 'y';
      const indepVar = dvM ? dvM[2] : 'x';
      const ics = [];
      const icRe = new RegExp(`\\b(${depVar}'{0,1}\\s*\\(\\s*[^)]+\\s*\\)\\s*=\\s*[-+]?[a-zA-Z0-9.\\\\/{}^()+\\-*]+)`, 'g');
      let im;
      while ((im = icRe.exec(clean)) !== null) {
        const ic = im[1].replace(/[.,;]+$/, '').trim();
        if (!ics.includes(ic)) ics.push(ic);
      }
      tasks.push({ tool: 'solve_ode', args: { ode: odeRaw, dependent_var: depVar, independent_var: indepVar, initial_conditions: ics } });
    }
  }

  // 3. Linear Algebra: Eigenvalues, Determinant, Dot Product / Orthogonality, 3D Cross Product
  const matRaw = extractMatrixRaw(raw);
  if (matRaw && /\beigenvalues?\b/i.test(clean)) {
    tasks.push({ tool: 'linalg_compute', args: { operation: 'eigenvalues', matrix: matRaw } });
  } else if (matRaw && /\b(?:determinant|det\s*\()\b/i.test(clean)) {
    tasks.push({ tool: 'linalg_compute', args: { operation: 'determinant', matrix: matRaw } });
  }
  const crossM = clean.match(/\(\s*([^()]+,[^()]+,[^()]+)\s*\)\s*(?:\\times|×|\bx\b)\s*\(\s*([^()]+,[^()]+,[^()]+)\s*\)/i) ||
    (/\bcross\s+product\b/i.test(clean) && clean.match(/\(\s*([^()]+,[^()]+,[^()]+)\s*\)[\s\S]*?\(\s*([^()]+,[^()]+,[^()]+)\s*\)/));
  if (crossM) {
    tasks.push({ tool: 'linalg_compute', args: { operation: 'cross_product', vector_a: `(${crossM[1]})`, vector_b: `(${crossM[2]})` } });
  } else if (/\b(?:perpendicular|orthogonal|dot\s+product)\b/i.test(clean)) {
    const vecs = [...clean.matchAll(/\(\s*([-+]?\d+(?:\.\d+)?(?:\s*,\s*[-+]?\d+(?:\.\d+)?)+)\s*\)/g)];
    if (vecs.length >= 2) {
      tasks.push({ tool: 'linalg_compute', args: { operation: 'dot_product', vector_a: `(${vecs[0][1]})`, vector_b: `(${vecs[1][1]})` } });
    }
  }

  // 4. Number Theory & Combinatorics
  const modM = clean.match(/\bremainder\s+when\s+(\d+)\s*\^\s*\{?\s*(\d+)\s*\}?\s+is\s+divided\s+by\s+(\d+)/i) ||
               clean.match(/(\d+)\s*\^\s*\{?\s*(\d+)\s*\}?\s*(?:\\?bmod|\\?pmod|\bmod\b)\s*\{?\s*(\d+)\s*\}?/i);
  if (modM) {
    tasks.push({ tool: 'number_theory_compute', args: { operation: 'modular_arithmetic', base: modM[1], exponent: modM[2], modulus: modM[3] } });
  }
  const primeM = clean.match(/\bis\s+(\d+\s*\^\s*\{?\s*\d+\s*\}?\s*[-+]\s*\d+|\d[\d,]*)\s+(?:a\s+)?prime\b/i);
  if (primeM) {
    tasks.push({ tool: 'number_theory_compute', args: { operation: 'primality', number: primeM[1].replace(/[,\s{}]+/g, '') } });
  }
  const glM = clean.match(/\b(?:gcd|greatest\s+common\s+divisor|lcm|least\s+common\s+multiple)\b[\s\S]{0,60}?\bof\s+(\d[\d,]*)\s+and\s+(\d[\d,]*)/i);
  if (glM) {
    tasks.push({ tool: 'number_theory_compute', args: { operation: 'gcd_lcm', a: glM[1].replace(/,/g, ''), b: glM[2].replace(/,/g, '') } });
  }
  const wordM = clean.match(/\b(?:arrangements?|permutations?|anagrams?)\b[\s\S]{0,80}?\b(?:letters?\s+(?:of|in)\s+(?:the\s+word\s+)?|word\s+)["'“”]?([A-Z]{4,})["'“”]?/i);
  if (wordM) {
    tasks.push({ tool: 'number_theory_compute', args: { operation: 'word_arrangements', word: wordM[1].toUpperCase() } });
  }
  // Pythagorean triple / integer right triangle with specified perimeter
  if (/\b(?:right[- ]angled?\s+triangle|right\s+triangle|pythagorean\s+triple)\b/i.test(clean) &&
      /\b(?:integer|whole[- ]number|natural|pythagorean\s+triple|diophantine)\b/i.test(clean)) {
    const pythPerimM = clean.match(/\bperimeter\s+(?:of|is|equals?|=|be|to\s+be)?\s*(?:exact(?:ly)?\s+)?(\d[\d,]*)\b/i);
    if (pythPerimM) {
      const pVal = parseInt(pythPerimM[1].replace(/,/g, ''), 10);
      if (Number.isFinite(pVal) && pVal > 0 && pVal <= 1e9) {
        tasks.push({ tool: 'number_theory_compute', args: { operation: 'pythagorean_perimeter', perimeter: pVal } });
      }
    }
  }

  // 5. Taylor / Maclaurin Polynomials
  if (/\b(?:taylor|maclaurin)\s+(?:polynomial|series|expansion)\b/i.test(clean)) {
    const ordWords = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5 };
    const degWordM = clean.match(/\b(first|second|third|fourth|fifth|sixth|1st|2nd|3rd|4th|5th)[-\s]+(?:degree|order)\b/i);
    const degNumM = clean.match(/\b(?:degree|order)\s*(\d+)\b/i);
    const degree = degWordM ? ordWords[degWordM[1].toLowerCase()] : (degNumM ? parseInt(degNumM[1], 10) : null);
    const centerM = clean.match(/\b(?:centered\s+at|about|at)\s+(?:[a-zA-Z]\s*=\s*)?(zero|[-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?|\\?pi(?:\s*\/\s*\d+)?)\b/i);
    const center = centerM ? (/^zero$/i.test(centerM[1]) ? '0' : centerM[1]) : '0';
    const fnM = clean.match(/\b(?:for|of)\s+(?:f\([a-zA-Z]\)\s*=\s*)?([^\n,.;]+?)(?:\s+(?:centered|about|at\b|around|up\s+to|of\s+degree)|[.,;?!]|$)/i);
    if (degree !== null && fnM && fnM[1]) {
      tasks.push({ tool: 'taylor_expand', args: { function: fnM[1].trim(), variable: 'x', center, degree } });
    }
  }

  // 6. Implicit Differentiation
  if (/\bfind\s+(?:\\(?:d|t)?frac\s*\{\s*dy\s*\}\s*\{\s*dx\s*\}|dy\s*\/\s*dx|y')\b/i.test(raw) && clean.includes('=')) {
    let eqRaw = null;
    const delims = [...raw.matchAll(/\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$|\$([^$\n]+)\$/g)];
    for (const m of delims) {
      const inner = stripDelims(m[1] || m[2] || m[3] || m[4] || '');
      if (inner.includes('=') && /x/.test(inner) && /y/.test(inner)) {
        eqRaw = inner;
        break;
      }
    }
    if (!eqRaw) {
      const em = clean.match(/(?:given|for|if)\s+([^,.;\n]+?=[^,.;\n]+)/i);
      if (em && /x/.test(em[1]) && /y/.test(em[1])) eqRaw = em[1].trim();
    }
    if (eqRaw) {
      const ptM = clean.match(/\bat\s+(?:the\s+point\s+)?\(\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?(?:\s*\/\s*\d+)?)\s*\)/i);
      const point = ptM ? { x: ptM[1].replace(/\s+/g, ''), y: ptM[2].replace(/\s+/g, '') } : null;
      tasks.push({ tool: 'implicit_diff', args: { equation: eqRaw, dependent_var: 'y', independent_var: 'x', ...(point ? { point } : {}) } });
    }
  }

  return tasks;
}

function formatScratchpadContext(results = []) {
  const okItems = (results || []).filter(r => r && r.ok);
  if (okItems.length === 0) return '';

  const lines = [
    '\n\n[VERIFIED MATHEMATICAL WORKSHEET — INTERNAL REFERENCE ONLY]',
    'Use these exact mathematical results to guide your step-by-step derivation naturally. NEVER mention internal tools, worksheets, verifiers, or CAS to the student.'
  ];

  for (const r of okItems) {
    if (r.tool === 'solve_inequality') {
      lines.push(`- Inequality (${r.inequality}): Exact real solution set = ${r.solution_set} (LaTeX: ${r.solution_latex})${r.excluded_poles?.length ? `; MUST exclude denominator pole(s): ${r.excluded_poles.join(', ')}` : ''}`);
    } else if (r.tool === 'solve_ode') {
      lines.push(`- ODE (${r.ode}${r.initial_conditions?.length ? `, IC: ${r.initial_conditions.join(', ')}` : ''}): Exact solution = ${r.solution} (LaTeX: ${r.solution_latex})`);
    } else if (r.tool === 'linalg_compute') {
      if (r.operation === 'eigenvalues') {
        lines.push(`- Eigenvalues: Characteristic polynomial = ${r.characteristic_polynomial}; Exact eigenvalues = [${r.eigenvalues.join(', ')}]`);
      } else if (r.operation === 'determinant') {
        lines.push(`- Matrix Determinant: Exact det = ${r.determinant}`);
      } else if (r.operation === 'dot_product') {
        lines.push(`- Dot Product: Exact value = ${r.dot_product} (${r.is_orthogonal ? 'vectors ARE perpendicular/orthogonal' : 'vectors are NOT perpendicular'})`);
      } else if (r.operation === 'cross_product') {
        lines.push(`- 3D Cross Product: Exact result = (${r.cross_product.join(', ')})`);
      }
    } else if (r.tool === 'number_theory_compute') {
      if (r.operation === 'modular_arithmetic') {
        lines.push(`- Modular Arithmetic: ${r.expression} = ${r.remainder}`);
      } else if (r.operation === 'primality') {
        lines.push(`- Primality: ${r.number} is ${r.is_prime ? 'PRIME' : 'COMPOSITE (NOT prime)'}${r.factorization ? ` (factorization: ${JSON.stringify(r.factorization)})` : ''}`);
      } else if (r.operation === 'gcd_lcm') {
        lines.push(`- GCD & LCM of (${r.a}, ${r.b}): GCD = ${r.gcd}, LCM = ${r.lcm}`);
      } else if (r.operation === 'word_arrangements') {
        lines.push(`- Distinct Arrangements of "${r.word}" (length ${r.length}, counts ${JSON.stringify(r.letter_counts)}): Exact count = ${r.count}`);
      } else if (r.operation === 'pythagorean_perimeter') {
        if (r.exists) {
          lines.push(`- Integer Right Triangle with Perimeter ${r.perimeter}: EXISTS; exact solution triple(s) = ${JSON.stringify(r.solutions)} (from P = 2km(m+n), H = P/2 = ${r.half_perimeter}).`);
        } else {
          lines.push(`- Integer Right Triangle with Perimeter ${r.perimeter}: IMPOSSIBLE (NO positive integer solution exists). ${r.impossibility_reason}`);
        }
      }
    } else if (r.tool === 'taylor_expand') {
      lines.push(`- Degree-${r.degree} Taylor Polynomial of ${r.function} at x = ${r.center}: ${r.polynomial} (LaTeX: ${r.polynomial_latex})`);
    } else if (r.tool === 'implicit_diff') {
      lines.push(`- Implicit Differentiation (${r.equation}): Symbolic dy/dx = ${r.symbolic_derivative}${r.value_at_point !== undefined ? `; at (${r.point.x}, ${r.point.y}), dy/dx = ${r.value_at_point}` : ''}`);
    }
  }

  return lines.join('\n') + '\n';
}

async function runCasScratchpad(userText, { timeoutMs = 9000 } = {}) {
  const tasks = extractScratchpadTasks(userText);
  if (tasks.length === 0) {
    return { matched: false, tasks: [], results: [], contextBlock: '', latencyMs: 0 };
  }
  const t0 = Date.now();
  try {
    const proc = ensureWorker();
    const id = nextReqId++;
    const response = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ ok: false, error: 'CAS scratchpad timeout' });
      }, timeoutMs);
      pending.set(id, { resolve, timer });
      proc.stdin.write(JSON.stringify({ _id: id, tasks }) + '\n');
    });
    const results = Array.isArray(response?.results) ? response.results : [];
    const contextBlock = formatScratchpadContext(results);
    return {
      matched: results.some(r => r && r.ok),
      tasks,
      results,
      contextBlock,
      latencyMs: Date.now() - t0
    };
  } catch (err) {
    return { matched: false, tasks, results: [], contextBlock: '', error: err.message, latencyMs: Date.now() - t0 };
  }
}

module.exports = {
  extractScratchpadTasks,
  formatScratchpadContext,
  runCasScratchpad,
  shutdownCasScratchpadWorker
};
