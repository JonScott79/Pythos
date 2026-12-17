/**
 * server/routes/v200Routes.js
 *
 * Pythos v2.0.0 (Phase E) API Router:
 *  - POST /api/worksheet/parse         Parse multi-problem homework sheet into tracked checklist
 *  - POST /api/worksheet/audit         Batch CAS audit of student answers/steps + mastery summary + export
 *  - POST /api/practice/verified-drill Generate a SymPy-verified targeted practice drill
 *  - POST /api/practice/check-drill    Grade a drill attempt deterministically + update mastery map
 *  - GET  /api/mastery/map             Retrieve diagnostic Concept Mastery Map & recommended drills
 *  - POST /api/mastery/record          Record a practice/workbench mastery event
 *  - GET  /api/validation/metrics      Serve reproducible automated v2.0.0 KPI benchmark record
 */

const express = require('express');
const fs = require('fs');
const path = require('path');

const { parseWorksheetProblems, auditWorksheetSession } = require('../worksheet/worksheetEngine');
const { generateCasVerifiedDrill, checkDrillAnswer } = require('../mastery/casVerifiedDrillGenerator');
const {
  getMasteryMap,
  recordMasteryEvent,
  SKILL_CATALOG,
  ERROR_TAXONOMY
} = require('../mastery/diagnosticMasteryEngine');

function createV200Router({ rateLimiter } = {}) {
  const router = express.Router();
  const limitMiddleware = rateLimiter && typeof rateLimiter.middleware === 'function'
    ? rateLimiter.middleware
    : (_req, _res, next) => next();

  const resolveStudentKey = (req) => {
    const hdr = req.headers['x-pythos-session'] || req.body?.sessionId || req.query?.sessionId || '';
    if (hdr && String(hdr).trim()) return String(hdr).trim();
    return req.ip || 'anonymous';
  };

  // 1. Parse Worksheet
  router.post('/worksheet/parse', limitMiddleware, (req, res) => {
    const rawText = req.body?.text || req.body?.worksheet || '';
    if (!rawText || typeof rawText !== 'string' || !rawText.trim()) {
      return res.status(400).json({ ok: false, error: 'Please paste at least one math problem to parse.' });
    }
    if (rawText.length > 8000) {
      return res.status(400).json({ ok: false, error: 'Worksheet text exceeds the 8,000-character limit.' });
    }
    const items = parseWorksheetProblems(rawText);
    return res.status(200).json({
      ok: true,
      count: items.length,
      items
    });
  });

  // 2. Audit Worksheet Batch
  router.post('/worksheet/audit', limitMiddleware, async (req, res) => {
    try {
      const items = req.body?.items;
      const title = typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 100)
        : 'Pythos Study Worksheet';
      const result = await auditWorksheetSession({ items, title });
      if (!result.ok) {
        return res.status(400).json(result);
      }

      const studentKey = resolveStudentKey(req);
      let updatedMastery = getMasteryMap(studentKey);
      for (const ev of (result.sessionEvents || [])) {
        updatedMastery = recordMasteryEvent(studentKey, ev);
      }
      return res.status(200).json({
        ...result,
        masteryMap: updatedMastery
      });
    } catch (err) {
      console.error('[WORKSHEET AUDIT] Error:', err.message);
      return res.status(500).json({ ok: false, error: 'Worksheet audit encountered an unexpected error.' });
    }
  });

  // 3. SymPy-Verified Targeted Practice Drill
  router.post('/practice/verified-drill', limitMiddleware, async (req, res) => {
    try {
      const studentKey = resolveStudentKey(req);
      let topic = req.body?.topic || '';
      if (!topic || topic === 'auto') {
        const map = getMasteryMap(studentKey);
        topic = map.recommendedDrills?.[0]?.topic || 'rational_domain_traps';
      }
      const difficulty = req.body?.difficulty || 'medium';
      const seed = req.body?.seed !== undefined ? req.body.seed : null;

      const drill = await generateCasVerifiedDrill({ topic, difficulty, seed });
      if (!drill.ok) {
        return res.status(503).json(drill);
      }
      return res.status(200).json(drill);
    } catch (err) {
      console.error('[VERIFIED DRILL] Error:', err.message);
      return res.status(500).json({ ok: false, error: 'Unable to generate CAS-verified drill.' });
    }
  });

  // 4. Grade Drill Answer Deterministically
  router.post('/practice/check-drill', limitMiddleware, async (req, res) => {
    try {
      const { drill, studentAnswer, usedHint } = req.body || {};
      const grade = await checkDrillAnswer({ drill, studentAnswer });
      if (!grade.ok) {
        return res.status(400).json(grade);
      }
      const studentKey = resolveStudentKey(req);
      const masteryMap = recordMasteryEvent(studentKey, {
        skillTopic: drill?.topic || 'linear_sign_discipline',
        correct: Boolean(grade.correct),
        usedHint: Boolean(usedHint),
        errorTag: grade.diagnosticErrorTag,
        status: grade.status,
        reason: grade.feedback,
        problem: drill?.prompt || ''
      });
      return res.status(200).json({
        ...grade,
        masteryMap
      });
    } catch (err) {
      console.error('[CHECK DRILL] Error:', err.message);
      return res.status(500).json({ ok: false, error: 'Unable to grade drill answer.' });
    }
  });

  // 5. Concept Mastery Map
  router.get('/mastery/map', (req, res) => {
    const studentKey = resolveStudentKey(req);
    return res.status(200).json({
      ok: true,
      masteryMap: getMasteryMap(studentKey),
      skillCatalog: Object.values(SKILL_CATALOG),
      errorTaxonomy: Object.values(ERROR_TAXONOMY)
    });
  });

  router.post('/mastery/record', limitMiddleware, (req, res) => {
    const studentKey = resolveStudentKey(req);
    const ev = req.body?.event || req.body || {};
    const masteryMap = recordMasteryEvent(studentKey, ev);
    return res.status(200).json({ ok: true, masteryMap });
  });

  // 6. Live Public KPI Benchmark Metrics
  router.get('/validation/metrics', (_req, res) => {
    const candidates = [
      path.join(__dirname, '..', '..', 'validation', 'benchmark-v200.json'),
      path.join(__dirname, '..', 'site_sources', 'validation', 'benchmark-v200.json')
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        try {
          const data = JSON.parse(fs.readFileSync(p, 'utf8'));
          return res.status(200).json({ ok: true, ...data });
        } catch (_) {}
      }
    }
    return res.status(404).json({ ok: false, error: 'Benchmark KPI snapshot not found.' });
  });

  return router;
}

module.exports = {
  createV200Router
};
