/**
 * server/worksheet/worksheetEngine.js
 *
 * Multi-Problem Homework / Worksheet Mode Engine (Phase E — v2.0.0)
 *
 * Parses multi-problem math/physics worksheets into a tracked checklist with
 * domain-restriction hazard previews, audits student answers/work deterministically
 * via SymPy CAS + Derivation Workbench, feeds the Diagnostic Mastery Map, and
 * generates a clean Markdown / LaTeX verified study summary export.
 */

const { extractOriginalDomainProfile } = require('../mathIR');
const { auditDerivationSteps } = require('../derivationWorkbench');
const {
  inferSkillTopicFromProblem,
  classifyDiagnosticError,
  buildMasteryMapFromEvents,
  SKILL_CATALOG,
  ERROR_TAXONOMY
} = require('../mastery/diagnosticMasteryEngine');

const MAX_WORKSHEET_ITEMS = 20;

/**
 * Parses a pasted homework sheet (numbered `1.`, `2)`, `Q3:`, `Problem 4:`,
 * bulleted, or blank-line separated) into clean individual problem items.
 */
function parseWorksheetProblems(rawText = '') {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  // Prefer explicit numbered/labeled problem splits when present (e.g. "1. ...", "2) ...", "Q3: ...", "Problem 4: ...")
  const lines = clean.split('\n');
  const numberedStartRe = /^\s*(?:(?:problem|question|q|ex(?:ercise)?)\s*#?\s*\d+\s*[:.)-]|\d+\s*[.):]|[-*•]\s+)/i;
  const numberedCount = lines.filter(l => numberedStartRe.test(l)).length;

  let rawBlocks = [];
  if (numberedCount >= 2) {
    let current = '';
    for (const line of lines) {
      if (numberedStartRe.test(line)) {
        if (current.trim()) rawBlocks.push(current.trim());
        current = line.replace(numberedStartRe, '').trim();
      } else if (line.trim()) {
        current = current ? `${current} ${line.trim()}` : line.trim();
      }
    }
    if (current.trim()) rawBlocks.push(current.trim());
  } else {
    // Fall back to non-empty lines or blank-line separated blocks
    const paraSplit = clean.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    if (paraSplit.length >= 2) {
      rawBlocks = paraSplit.map(p => p.replace(numberedStartRe, '').trim());
    } else {
      rawBlocks = lines.map(l => l.replace(numberedStartRe, '').trim()).filter(Boolean);
    }
  }

  return rawBlocks.slice(0, MAX_WORKSHEET_ITEMS).map((problemText, idx) => {
    const domProfile = extractOriginalDomainProfile(problemText);
    const domainRestrictions = Array.isArray(domProfile?.restrictions) ? domProfile.restrictions : [];
    const skillTopic = inferSkillTopicFromProblem(problemText);
    return {
      index: idx + 1,
      id: `ws_item_${idx + 1}`,
      problem: problemText,
      skillTopic,
      skillLabel: SKILL_CATALOG[skillTopic]?.label || skillTopic,
      domain: SKILL_CATALOG[skillTopic]?.domain || 'ALGEBRA',
      domainRestrictions,
      hasDomainHazard: domainRestrictions.length > 0,
      status: 'pending'
    };
  });
}

/**
 * Audits a batch of worksheet items where each item may include `answer` (string)
 * or `steps` (array of strings) submitted by the student.
 */
async function auditWorksheetSession({ items = [], title = 'Pythos Study Worksheet' } = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: 'Provide at least one worksheet problem to audit.' };
  }

  const bounded = items.slice(0, MAX_WORKSHEET_ITEMS);
  const auditedItems = [];
  const sessionEvents = [];

  for (let i = 0; i < bounded.length; i++) {
    const it = bounded[i] || {};
    const problemText = String(it.problem || '').trim();
    const skillTopic = it.skillTopic && SKILL_CATALOG[it.skillTopic]
      ? it.skillTopic
      : inferSkillTopicFromProblem(problemText);

    const rawSteps = Array.isArray(it.steps) && it.steps.length > 0
      ? it.steps.map(s => String(s || '').trim()).filter(Boolean)
      : (it.answer && String(it.answer).trim() ? [String(it.answer).trim()] : []);

    if (!problemText) continue;

    if (rawSteps.length === 0) {
      auditedItems.push({
        index: i + 1,
        problem: problemText,
        skillTopic,
        status: 'UNATTEMPTED',
        badge: 'Not Yet Attempted',
        domainRestrictions: extractOriginalDomainProfile(problemText)?.restrictions || [],
        feedback: 'Enter an answer or derivation steps to check with SymPy CAS.',
        diagnosticErrorTag: null
      });
      continue;
    }

    const wb = await auditDerivationSteps({ problem: problemText, steps: rawSteps });
    if (!wb.ok) {
      auditedItems.push({
        index: i + 1,
        problem: problemText,
        skillTopic,
        status: 'UNKNOWN',
        badge: 'Could Not Check',
        domainRestrictions: [],
        feedback: wb.error || 'Could not audit this item.',
        diagnosticErrorTag: null
      });
      continue;
    }

    const overall = wb.summary?.overallStatus || 'PARTIAL';
    const isCorrect = overall === 'ALL_VALID';
    const flaggedStep = (wb.steps || []).find(s => s.status === 'INVALID' || s.status === 'DOMAIN_WARNING' || s.status === 'WARNING') || wb.steps?.[wb.steps.length - 1];
    const diagTag = isCorrect
      ? null
      : classifyDiagnosticError({
          status: flaggedStep?.status || overall,
          badge: flaggedStep?.badge || '',
          reason: flaggedStep?.reason || '',
          topic: skillTopic,
          prompt: problemText
        });

    auditedItems.push({
      index: i + 1,
      problem: problemText,
      skillTopic,
      skillLabel: SKILL_CATALOG[skillTopic]?.label || skillTopic,
      status: overall,
      correct: isCorrect,
      badge: isCorrect
        ? 'Verified Correct'
        : (overall === 'HAS_WARNINGS' ? 'Domain / Step Warning' : (overall === 'HAS_ERRORS' ? 'Needs Correction' : 'Partial Check')),
      domainRestrictions: wb.originalDomainRestrictions || [],
      steps: wb.steps || [],
      feedback: isCorrect
        ? 'Every step and final answer confirmed by SymPy CAS.'
        : (flaggedStep?.reason || 'One or more steps need review.'),
      diagnosticErrorTag: diagTag,
      remediationTip: diagTag ? (ERROR_TAXONOMY[diagTag]?.remediationTip || null) : null
    });

    sessionEvents.push({
      skillTopic,
      correct: isCorrect,
      usedHint: Boolean(it.usedHint),
      errorTag: diagTag,
      status: flaggedStep?.status || overall,
      badge: flaggedStep?.badge || '',
      reason: flaggedStep?.reason || '',
      problem: problemText
    });
  }

  const attempted = auditedItems.filter(a => a.status !== 'UNATTEMPTED');
  const solvedCount = auditedItems.filter(a => a.correct === true).length;
  const warningCount = auditedItems.filter(a => a.status === 'HAS_WARNINGS').length;
  const errorCount = auditedItems.filter(a => a.status === 'HAS_ERRORS').length;
  const scorePct = attempted.length > 0 ? Math.round((solvedCount / attempted.length) * 100) : 0;

  const sessionMastery = buildMasteryMapFromEvents(sessionEvents);
  const markdownExport = formatWorksheetMarkdownExport({
    title,
    auditedItems,
    scorePct,
    solvedCount,
    attemptedCount: attempted.length,
    sessionMastery
  });

  return {
    ok: true,
    title,
    summary: {
      totalProblems: auditedItems.length,
      attemptedCount: attempted.length,
      solvedCount,
      warningCount,
      errorCount,
      scorePct
    },
    items: auditedItems,
    sessionMastery,
    sessionEvents,
    markdownExport
  };
}

function formatWorksheetMarkdownExport({ title, auditedItems, scorePct, solvedCount, attemptedCount, sessionMastery }) {
  const lines = [
    `# ${title} — Pythos CAS Verified Study Summary`,
    ``,
    `- **Verified Score:** ${solvedCount} / ${attemptedCount} (${scorePct}%)`,
    `- **Generated:** ${new Date().toISOString()}`,
    ``
  ];

  for (const item of auditedItems) {
    const icon = item.correct ? '✅' : (item.status === 'HAS_WARNINGS' ? '⚠️' : (item.status === 'UNATTEMPTED' ? '⬜' : '❌'));
    lines.push(`## ${icon} Problem ${item.index}: \`${item.problem}\``);
    lines.push(`- **Status:** ${item.badge}`);
    if (item.domainRestrictions && item.domainRestrictions.length > 0) {
      lines.push(`- **Preserved Domain Restrictions:** \`${item.domainRestrictions.join(', ')}\``);
    }
    lines.push(`- **CAS Audit:** ${item.feedback}`);
    if (item.remediationTip) {
      lines.push(`- **Study Tip:** ${item.remediationTip}`);
    }
    lines.push('');
  }

  if (sessionMastery?.recurringMistakes?.length > 0) {
    lines.push(`## Recommended Focus Areas`);
    for (const m of sessionMastery.recurringMistakes) {
      lines.push(`- **${m.label}** (${m.count}x): ${m.remediationTip}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

module.exports = {
  parseWorksheetProblems,
  auditWorksheetSession,
  formatWorksheetMarkdownExport
};
