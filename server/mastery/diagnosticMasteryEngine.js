/**
 * server/mastery/diagnosticMasteryEngine.js
 *
 * Diagnostic Error Taxonomy & Adaptive Concept Mastery Map (Phase E — v2.0.0)
 *
 * Maps deterministic CAS & Derivation Workbench findings into a structured
 * diagnostic error taxonomy and computes evidence-based per-skill mastery
 * (distinguishing unassisted mastery from assisted/hinted solutions and
 * recurring mistake patterns).
 */

const ERROR_TAXONOMY = Object.freeze({
  DOMAIN_RESTRICTION_DROPPED: {
    id: 'DOMAIN_RESTRICTION_DROPPED',
    label: 'Domain Restriction Dropped Before Cancelling',
    skillTopic: 'rational_domain_traps',
    skillLabel: 'Rational Equations & Domain Preservation',
    remediationTip: 'Record denominator restrictions (e.g. x ≠ 2) before factoring or cancelling common terms.',
    drillTopic: 'rational_domain_traps'
  },
  EXTRANEOUS_ROOT_ACCEPTED: {
    id: 'EXTRANEOUS_ROOT_ACCEPTED',
    label: 'Extraneous Root Not Checked in Original Equation',
    skillTopic: 'radical_extraneous_roots',
    skillLabel: 'Radical Equations & Extraneous Root Checks',
    remediationTip: 'Always substitute every candidate root back into the original un-squared equation to verify sign and domain.',
    drillTopic: 'radical_extraneous_roots'
  },
  SIGN_DISTRIBUTION_ERROR: {
    id: 'SIGN_DISTRIBUTION_ERROR',
    label: 'Sign Flip or Algebraic Isolation Error',
    skillTopic: 'linear_sign_discipline',
    skillLabel: 'Linear Isolation & Sign Discipline',
    remediationTip: 'Apply the inverse operation symmetrically to both sides and double-check negative signs during distribution.',
    drillTopic: 'linear_sign_discipline'
  },
  INCOMPLETE_ROOT_SET: {
    id: 'INCOMPLETE_ROOT_SET',
    label: 'Incomplete Solution Branch Set',
    skillTopic: 'quadratic_factoring',
    skillLabel: 'Quadratic & Multi-Branch Root Solving',
    remediationTip: 'Check whether factoring, taking square roots (±), or trig periodicity produces additional valid roots.',
    drillTopic: 'quadratic_factoring'
  },
  CHAIN_RULE_INNER_DERIVATIVE: {
    id: 'CHAIN_RULE_INNER_DERIVATIVE',
    label: 'Derivative Rule / Chain Factor Slip',
    skillTopic: 'calculus_derivatives',
    skillLabel: 'Differentiation & Chain Rule',
    remediationTip: 'Apply power, product, and chain rules term-by-term and verify inner derivatives explicitly.',
    drillTopic: 'calculus_derivatives'
  },
  TRIG_QUADRANT_SIGN: {
    id: 'TRIG_QUADRANT_SIGN',
    label: 'Trig Quadrant Sign or Periodic Branch Miss',
    skillTopic: 'trig_exact_equations',
    skillLabel: 'Trigonometric Equations & Unit Circle',
    remediationTip: 'Locate all angles on the unit circle matching the reference angle and sign in [0, 2π).',
    drillTopic: 'trig_exact_equations'
  },
  INEQUALITY_BOUNDARY_ERROR: {
    id: 'INEQUALITY_BOUNDARY_ERROR',
    label: 'Inequality Pole or Interval Boundary Error',
    skillTopic: 'rational_inequalities',
    skillLabel: 'Inequalities & Sign Charts',
    remediationTip: 'Keep vertical asymptotes (denominator zeros) strictly open even for ≥ / ≤ inequalities.',
    drillTopic: 'rational_inequalities'
  },
  INTEGRATION_EVALUATION_ERROR: {
    id: 'INTEGRATION_EVALUATION_ERROR',
    label: 'Antiderivative or Definite Bound Error',
    skillTopic: 'definite_integrals',
    skillLabel: 'Integration & Fundamental Theorem',
    remediationTip: 'Differentiate your antiderivative to confirm it matches the integrand before plugging in upper minus lower bounds.',
    drillTopic: 'definite_integrals'
  }
});

const SKILL_CATALOG = Object.freeze({
  rational_domain_traps: { id: 'rational_domain_traps', label: 'Rational Equations & Domain Preservation', domain: 'ALGEBRA' },
  radical_extraneous_roots: { id: 'radical_extraneous_roots', label: 'Radical Equations & Extraneous Roots', domain: 'ALGEBRA' },
  linear_sign_discipline: { id: 'linear_sign_discipline', label: 'Linear Isolation & Sign Discipline', domain: 'ALGEBRA' },
  quadratic_factoring: { id: 'quadratic_factoring', label: 'Quadratic & Multi-Branch Root Solving', domain: 'ALGEBRA' },
  calculus_derivatives: { id: 'calculus_derivatives', label: 'Differentiation & Chain Rule', domain: 'CALCULUS' },
  definite_integrals: { id: 'definite_integrals', label: 'Integration & Fundamental Theorem', domain: 'CALCULUS' },
  rational_inequalities: { id: 'rational_inequalities', label: 'Inequalities & Sign Charts', domain: 'ALGEBRA' },
  trig_exact_equations: { id: 'trig_exact_equations', label: 'Trigonometric Equations & Unit Circle', domain: 'TRIGONOMETRY' }
});

// Bounded in-memory event store per studentKey (max 200 sessions, 120 events each)
const MAX_STUDENTS = 200;
const MAX_EVENTS_PER_STUDENT = 120;
const studentEventStore = new Map();

function sanitizeStudentKey(rawKey) {
  const clean = String(rawKey || 'anonymous').trim().replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 64);
  return clean || 'anonymous';
}

/**
 * Deterministically maps a Workbench step, drill check, or verifier outcome into a Diagnostic Error ID.
 */
function classifyDiagnosticError({ status = '', badge = '', reason = '', topic = '', prompt = '' } = {}) {
  const combined = `${status} ${badge} ${reason} ${prompt}`.toLowerCase();
  if (status === 'DOMAIN_WARNING' || /domain\s+alert|domain\s+violation|cancelling\s+the\s+denominator|excluded\s+from\s+the\s+domain|makes\s+the\s+original\s+expression\s+undefined/.test(combined)) {
    return ERROR_TAXONOMY.DOMAIN_RESTRICTION_DROPPED.id;
  }
  if (/extraneous|violates\s+the\s+original|principal\s+square\s+root|sqrt\(|√/.test(combined) && /invalid|incorrect|rejected|extraneous|warning/.test(combined)) {
    return ERROR_TAXONOMY.EXTRANEOUS_ROOT_ACCEPTED.id;
  }
  if (status === 'INCOMPLETE_ROOT_SET' || /incomplete\s+solution|additional\s+valid\s+(?:root|solution)|missing\s+root/.test(combined)) {
    return ERROR_TAXONOMY.INCOMPLETE_ROOT_SET.id;
  }
  if (topic === 'calculus_derivatives' || /derivative|differenti|chain\s+rule|d\/dx/.test(combined)) {
    return ERROR_TAXONOMY.CHAIN_RULE_INNER_DERIVATIVE.id;
  }
  if (topic === 'definite_integrals' || /integral|antiderivative|\\int/.test(combined)) {
    return ERROR_TAXONOMY.INTEGRATION_EVALUATION_ERROR.id;
  }
  if (topic === 'trig_exact_equations' || /\b(?:sin|cos|tan|quadrant|radian)\b/.test(combined)) {
    return ERROR_TAXONOMY.TRIG_QUADRANT_SIGN.id;
  }
  if (topic === 'rational_inequalities' || /inequalit|pole|interval/.test(combined)) {
    return ERROR_TAXONOMY.INEQUALITY_BOUNDARY_ERROR.id;
  }
  return ERROR_TAXONOMY.SIGN_DISTRIBUTION_ERROR.id;
}

function inferSkillTopicFromProblem(problemText = '') {
  const p = String(problemText || '').toLowerCase();
  if (/\\int|∫|\bintegrat/.test(p)) return 'definite_integrals';
  if (/d\/dx|\\frac\{d|differenti|derivative/.test(p)) return 'calculus_derivatives';
  if (/\b(?:sin|cos|tan|sec|csc|cot)\b/.test(p)) return 'trig_exact_equations';
  if (/[<>≤≥]|\\ge|\\le/.test(p)) return 'rational_inequalities';
  if (/sqrt|√/.test(p)) return 'radical_extraneous_roots';
  if (/\/\s*\(?[^)]*[a-z]/.test(p)) return 'rational_domain_traps';
  if (/\^2|²|quadratic/.test(p)) return 'quadratic_factoring';
  return 'linear_sign_discipline';
}

function computeMasteryLevel(score, attempts) {
  if (attempts === 0) return 'UNASSESSED';
  if (score >= 85 && attempts >= 2) return 'MASTERY';
  if (score >= 65) return 'COMPETENT';
  if (score >= 35) return 'DEVELOPING';
  return 'NOVICE';
}

/**
 * Builds a complete Concept Mastery Map from an array of mastery events.
 */
function buildMasteryMapFromEvents(events = []) {
  const bySkill = {};
  for (const [id, meta] of Object.entries(SKILL_CATALOG)) {
    bySkill[id] = {
      id,
      label: meta.label,
      domain: meta.domain,
      attempts: 0,
      unassistedCorrect: 0,
      assistedCorrect: 0,
      incorrectCount: 0,
      masteryScore: 0,
      level: 'UNASSESSED',
      errorCounts: {},
      topMistakePattern: null,
      lastPracticedAt: null
    };
  }

  const globalErrorCounts = {};

  for (const ev of (events || [])) {
    if (!ev || typeof ev !== 'object') continue;
    const skillId = SKILL_CATALOG[ev.skillTopic] ? ev.skillTopic : inferSkillTopicFromProblem(ev.problem || '');
    const entry = bySkill[skillId];
    entry.attempts += 1;
    entry.lastPracticedAt = ev.timestamp || new Date().toISOString();

    if (ev.correct === true) {
      if (ev.usedHint) entry.assistedCorrect += 1;
      else entry.unassistedCorrect += 1;
    } else {
      entry.incorrectCount += 1;
      const errId = (ev.errorTag && ERROR_TAXONOMY[ev.errorTag])
        ? ev.errorTag
        : classifyDiagnosticError({ status: ev.status, badge: ev.badge, reason: ev.reason, topic: skillId, prompt: ev.problem });
      entry.errorCounts[errId] = (entry.errorCounts[errId] || 0) + 1;
      globalErrorCounts[errId] = (globalErrorCounts[errId] || 0) + 1;
    }
  }

  const skills = Object.values(bySkill).map(s => {
    if (s.attempts > 0) {
      // Unassisted correct = 1.0 credit, assisted = 0.65 credit, incorrect = 0
      const weightedSuccess = (s.unassistedCorrect * 1.0) + (s.assistedCorrect * 0.65);
      // Slight Bayesian smoothing so 1/1 is 80 (COMPETENT) and 3/3 reaches 95+ (MASTERY)
      const rawRatio = (weightedSuccess + 0.4) / (s.attempts + 0.6);
      s.masteryScore = Math.max(0, Math.min(100, Math.round(rawRatio * 100)));
      s.level = computeMasteryLevel(s.masteryScore, s.attempts);
    }
    const sortedErrs = Object.entries(s.errorCounts).sort((a, b) => b[1] - a[1]);
    if (sortedErrs.length > 0) {
      const topId = sortedErrs[0][0];
      s.topMistakePattern = {
        id: topId,
        label: ERROR_TAXONOMY[topId]?.label || topId,
        count: sortedErrs[0][1],
        remediationTip: ERROR_TAXONOMY[topId]?.remediationTip || ''
      };
    }
    return s;
  });

  const recurringMistakes = Object.entries(globalErrorCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, count]) => ({
      id,
      count,
      label: ERROR_TAXONOMY[id]?.label || id,
      remediationTip: ERROR_TAXONOMY[id]?.remediationTip || '',
      drillTopic: ERROR_TAXONOMY[id]?.drillTopic || 'linear_sign_discipline'
    }));

  const assessed = skills.filter(s => s.attempts > 0);
  const overallMasteryScore = assessed.length > 0
    ? Math.round(assessed.reduce((acc, s) => acc + s.masteryScore, 0) / assessed.length)
    : 0;

  // Recommend drills: weakest assessed skills first, then top unassessed foundational skills
  const weakestAssessed = [...assessed]
    .filter(s => s.masteryScore < 85)
    .sort((a, b) => a.masteryScore - b.masteryScore);
  const recommendedDrills = [
    ...weakestAssessed.map(s => ({
      topic: s.id,
      label: s.label,
      reason: s.topMistakePattern
        ? `Target recurring slip: ${s.topMistakePattern.label}`
        : `Build mastery (${s.masteryScore}% current)`
    })),
    ...skills
      .filter(s => s.attempts === 0)
      .slice(0, 3)
      .map(s => ({
        topic: s.id,
        label: s.label,
        reason: 'New skill diagnostic check'
      }))
  ].slice(0, 4);

  return {
    overallMasteryScore,
    totalAttempts: events.length,
    assessedSkillsCount: assessed.length,
    totalSkillsCount: skills.length,
    skills,
    recurringMistakes,
    recommendedDrills
  };
}

function recordMasteryEvent(studentKey, event = {}) {
  const key = sanitizeStudentKey(studentKey);
  if (!studentEventStore.has(key) && studentEventStore.size >= MAX_STUDENTS) {
    const oldestKey = studentEventStore.keys().next().value;
    if (oldestKey) studentEventStore.delete(oldestKey);
  }
  const list = studentEventStore.get(key) || [];
  const normalized = {
    skillTopic: SKILL_CATALOG[event.skillTopic] ? event.skillTopic : inferSkillTopicFromProblem(event.problem || ''),
    correct: Boolean(event.correct),
    usedHint: Boolean(event.usedHint),
    errorTag: event.errorTag || null,
    status: event.status || '',
    badge: event.badge || '',
    reason: event.reason || '',
    problem: String(event.problem || '').slice(0, 200),
    timestamp: new Date().toISOString()
  };
  list.push(normalized);
  if (list.length > MAX_EVENTS_PER_STUDENT) {
    list.splice(0, list.length - MAX_EVENTS_PER_STUDENT);
  }
  studentEventStore.set(key, list);
  return buildMasteryMapFromEvents(list);
}

function getMasteryMap(studentKey) {
  const key = sanitizeStudentKey(studentKey);
  return buildMasteryMapFromEvents(studentEventStore.get(key) || []);
}

function resetMasteryStore(studentKey = null) {
  if (studentKey) studentEventStore.delete(sanitizeStudentKey(studentKey));
  else studentEventStore.clear();
}

module.exports = {
  ERROR_TAXONOMY,
  SKILL_CATALOG,
  classifyDiagnosticError,
  inferSkillTopicFromProblem,
  buildMasteryMapFromEvents,
  recordMasteryEvent,
  getMasteryMap,
  resetMasteryStore
};
