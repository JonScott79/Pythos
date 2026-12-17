/**
 * modules/worksheetAndMasteryUI.js
 *
 * Modular Frontend ES Module for Pythos v2.0.0 Study Hub (Phase E):
 *  - Tab 1: Multi-Problem Worksheet Mode (parse homework sheet, CAS batch audit, export Markdown)
 *  - Tab 2: CAS-Verified Targeted Drills (SymPy-verified generator, progressive hints, instant grading)
 *  - Tab 3: Concept Mastery Map (skill progress bars, recurring mistake diagnostics, 1-click practice)
 */

export function getOrCreateStudySessionId() {
  try {
    let sid = localStorage.getItem("pythos_study_session_id");
    if (!sid) {
      sid = `stu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem("pythos_study_session_id", sid);
    }
    return sid;
  } catch (_) {
    return "stu_local";
  }
}

export function renderMasteryMapHtml(masteryMap, escapeHtml) {
  if (!masteryMap || !Array.isArray(masteryMap.skills)) {
    return `<div class="v2-empty-note">Complete a practice drill or worksheet audit to start mapping your math mastery.</div>`;
  }

  let html = `
    <div class="v2-mastery-overview">
      <div class="v2-kpi-pill"><strong>${masteryMap.overallMasteryScore}%</strong><span>Overall Mastery</span></div>
      <div class="v2-kpi-pill"><strong>${masteryMap.totalAttempts}</strong><span>CAS Checks</span></div>
      <div class="v2-kpi-pill"><strong>${masteryMap.assessedSkillsCount}/${masteryMap.totalSkillsCount}</strong><span>Skills Mapped</span></div>
    </div>
  `;

  if (Array.isArray(masteryMap.recurringMistakes) && masteryMap.recurringMistakes.length > 0) {
    html += `<div class="v2-mistakes-box"><div class="v2-subhead">Recurring Mistake Patterns</div>`;
    masteryMap.recurringMistakes.forEach(m => {
      html += `
        <div class="v2-mistake-row">
          <div><strong>${escapeHtml(m.label)}</strong> <span class="v2-count-tag">${m.count}x</span>
          <div class="v2-tip">${escapeHtml(m.remediationTip)}</div></div>
          <button type="button" class="v2-mini-btn" data-drill-topic="${escapeHtml(m.drillTopic)}">Practice →</button>
        </div>
      `;
    });
    html += `</div>`;
  }

  html += `<div class="v2-skills-list">`;
  masteryMap.skills.forEach(s => {
    const pct = s.attempts > 0 ? s.masteryScore : 0;
    const lvlCls = s.level === "MASTERY"
      ? "is-mastery"
      : (s.level === "COMPETENT" ? "is-competent" : (s.level === "DEVELOPING" ? "is-developing" : "is-novice"));
    html += `
      <div class="v2-skill-row">
        <div class="v2-skill-top">
          <span class="v2-skill-name">${escapeHtml(s.label)}</span>
          <span class="v2-skill-badge ${lvlCls}">${escapeHtml(s.level)}${s.attempts > 0 ? ` · ${pct}%` : ""}</span>
        </div>
        <div class="v2-skill-bar"><div class="v2-skill-fill ${lvlCls}" style="width:${pct}%"></div></div>
        <div class="v2-skill-actions">
          <span>${s.attempts} attempt(s)</span>
          <button type="button" class="v2-link-btn" data-drill-topic="${escapeHtml(s.id)}">🎯 Practice Skill</button>
        </div>
      </div>
    `;
  });
  html += `</div>`;
  return html;
}

export function initWorksheetAndMasteryHub({ getApiBase, escapeHtml, askPythos }) {
  const modal = document.getElementById("studyHubModal");
  const openBtn = document.getElementById("studyHubBtn");
  const closeBtn = document.getElementById("closeStudyHubBtn");
  if (!modal || !openBtn) return;

  const sessionId = getOrCreateStudySessionId();
  const headers = () => ({ "Content-Type": "application/json", "X-Pythos-Session": sessionId });

  const tabBtns = modal.querySelectorAll("[data-hub-tab]");
  const panes = {
    worksheet: document.getElementById("hubPaneWorksheet"),
    drills: document.getElementById("hubPaneDrills"),
    mastery: document.getElementById("hubPaneMastery")
  };

  let parsedWorksheetItems = [];
  let lastMarkdownExport = "";
  let currentDrill = null;
  let hintLevel = 0;

  function switchTab(tabName) {
    tabBtns.forEach(b => b.classList.toggle("active", b.dataset.hubTab === tabName));
    Object.entries(panes).forEach(([k, el]) => {
      if (el) el.style.display = k === tabName ? "block" : "none";
    });
    if (tabName === "mastery") refreshMasteryMap();
  }

  tabBtns.forEach(b => b.addEventListener("click", () => switchTab(b.dataset.hubTab)));
  openBtn.addEventListener("click", () => {
    modal.style.display = "flex";
    refreshMasteryMap();
  });
  if (closeBtn) closeBtn.addEventListener("click", () => { modal.style.display = "none"; });

  // --- TAB 1: WORKSHEET MODE ---
  const wsInput = document.getElementById("wsRawInput");
  const wsParseBtn = document.getElementById("wsParseBtn");
  const wsSampleBtn = document.getElementById("wsSampleBtn");
  const wsAuditBtn = document.getElementById("wsAuditBtn");
  const wsExportBtn = document.getElementById("wsExportBtn");
  const wsChecklist = document.getElementById("wsChecklist");
  const wsSummaryBox = document.getElementById("wsSummaryBox");

  if (wsSampleBtn && wsInput) {
    wsSampleBtn.addEventListener("click", () => {
      wsInput.value = [
        "1. (x^2 - 5*x + 6)/(x - 2) = 1",
        "2. 2*x + 5 = 11",
        "3. x^2 - 5*x + 6 = 0"
      ].join("\n");
    });
  }

  function renderChecklist() {
    if (!wsChecklist) return;
    wsChecklist.innerHTML = "";
    parsedWorksheetItems.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = "v2-ws-item";
      const domHtml = it.domainRestrictions?.length
        ? `<span class="v2-domain-chip">⚠ ${escapeHtml(it.domainRestrictions.join(", "))}</span>`
        : "";
      row.innerHTML = `
        <div class="v2-ws-head">
          <strong>#${it.index}: ${escapeHtml(it.problem)}</strong>
          ${domHtml}
        </div>
        <div class="v2-ws-controls">
          <input type="text" class="v2-ws-ans-input" data-ws-idx="${idx}" placeholder="Enter your answer (e.g. x = 4)" value="${escapeHtml(it.studentAnswer || "")}" />
          <button type="button" class="v2-mini-btn" data-ws-tutor="${idx}">🎓 Ask Pythos</button>
        </div>
        <div class="v2-ws-feedback" id="wsFeedback_${idx}"></div>
      `;
      wsChecklist.appendChild(row);
    });

    wsChecklist.querySelectorAll(".v2-ws-ans-input").forEach(inp => {
      inp.addEventListener("input", () => {
        const i = Number(inp.dataset.wsIdx);
        if (parsedWorksheetItems[i]) parsedWorksheetItems[i].studentAnswer = inp.value;
      });
    });
    wsChecklist.querySelectorAll("[data-ws-tutor]").forEach(btn => {
      btn.addEventListener("click", () => {
        const it = parsedWorksheetItems[Number(btn.dataset.wsTutor)];
        if (it && typeof askPythos === "function") {
          modal.style.display = "none";
          askPythos(`Help me work through Problem ${it.index} from my worksheet step by step: ${it.problem}`);
        }
      });
    });
    if (wsAuditBtn) wsAuditBtn.style.display = parsedWorksheetItems.length > 0 ? "inline-flex" : "none";
  }

  if (wsParseBtn && wsInput) {
    wsParseBtn.addEventListener("click", async () => {
      const text = wsInput.value.trim();
      if (!text) return;
      wsParseBtn.disabled = true;
      try {
        const res = await fetch(`${getApiBase()}/api/worksheet/parse`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({ text })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          parsedWorksheetItems = data.items || [];
          renderChecklist();
          if (wsSummaryBox) wsSummaryBox.innerHTML = "";
          if (wsExportBtn) wsExportBtn.style.display = "none";
        }
      } finally {
        wsParseBtn.disabled = false;
      }
    });
  }

  if (wsAuditBtn) {
    wsAuditBtn.addEventListener("click", async () => {
      if (parsedWorksheetItems.length === 0) return;
      wsAuditBtn.disabled = true;
      wsAuditBtn.textContent = "Auditing with SymPy CAS...";
      try {
        const res = await fetch(`${getApiBase()}/api/worksheet/audit`, {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({
            title: "My Pythos Worksheet",
            items: parsedWorksheetItems.map(it => ({
              problem: it.problem,
              skillTopic: it.skillTopic,
              answer: it.studentAnswer || ""
            }))
          })
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          (data.items || []).forEach((au, idx) => {
            const fb = document.getElementById(`wsFeedback_${idx}`);
            if (!fb) return;
            const cls = au.correct ? "is-ok" : (au.status === "UNATTEMPTED" ? "is-muted" : "is-err");
            fb.className = `v2-ws-feedback ${cls}`;
            fb.textContent = `${au.badge}: ${au.feedback}`;
          });
          lastMarkdownExport = data.markdownExport || "";
          if (wsSummaryBox && data.summary) {
            wsSummaryBox.innerHTML = `<div class="v2-summary-banner">CAS Audit Complete: <strong>${data.summary.solvedCount}/${data.summary.attemptedCount} verified (${data.summary.scorePct}%)</strong></div>`;
          }
          if (wsExportBtn && lastMarkdownExport) wsExportBtn.style.display = "inline-flex";
          if (data.masteryMap) renderMasteryIntoDom(data.masteryMap);
        }
      } finally {
        wsAuditBtn.disabled = false;
        wsAuditBtn.textContent = "✓ Audit All Answers (SymPy CAS)";
      }
    });
  }

  if (wsExportBtn) {
    wsExportBtn.addEventListener("click", async () => {
      if (!lastMarkdownExport) return;
      try {
        await navigator.clipboard.writeText(lastMarkdownExport);
        wsExportBtn.textContent = "✓ Copied Study Summary";
        setTimeout(() => { wsExportBtn.textContent = "📋 Copy Verified Summary (Markdown)"; }, 1800);
      } catch (_) {}
    });
  }

  // --- TAB 2: CAS-VERIFIED DRILLS ---
  const drillTopicSel = document.getElementById("drillTopicSelect");
  const drillDiffSel = document.getElementById("drillDiffSelect");
  const drillGenBtn = document.getElementById("drillGenerateBtn");
  const drillCard = document.getElementById("drillCardArea");

  async function loadNewDrill(forcedTopic = null) {
    if (!drillCard) return;
    const topic = forcedTopic || (drillTopicSel ? drillTopicSel.value : "auto");
    if (forcedTopic && drillTopicSel) drillTopicSel.value = forcedTopic;
    const difficulty = drillDiffSel ? drillDiffSel.value : "medium";
    drillCard.innerHTML = `<div class="v2-empty-note">Generating & certifying problem with SymPy CAS...</div>`;
    hintLevel = 0;
    try {
      const res = await fetch(`${getApiBase()}/api/practice/verified-drill`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ topic, difficulty })
      });
      const drill = await res.json();
      if (!res.ok || !drill.ok) {
        drillCard.innerHTML = `<div class="v2-ws-feedback is-err">${escapeHtml(drill.error || "Could not generate drill.")}</div>`;
        return;
      }
      currentDrill = drill;
      drillCard.innerHTML = `
        <div class="v2-drill-box">
          <div class="v2-drill-meta">
            <span class="v2-cas-badge">✓ CAS-Verified Drill (${escapeHtml(drill.verificationEngine || "sympy")})</span>
            <span>${escapeHtml(drill.topicLabel || drill.topic)} · ${escapeHtml(drill.difficulty)}</span>
          </div>
          <div class="v2-drill-prompt">${escapeHtml(drill.prompt)}</div>
          <div class="v2-ws-controls">
            <input type="text" id="drillAnswerInput" class="v2-ws-ans-input" placeholder="Enter exact answer..." />
            <button type="button" id="drillCheckBtn" class="v2-primary-btn">Check with CAS</button>
          </div>
          <div class="v2-drill-actions">
            <button type="button" id="drillHintBtn" class="v2-mini-btn">💡 Hint (0/${(drill.hints || []).length})</button>
            <button type="button" id="drillRevealBtn" class="v2-mini-btn">👁 Show Verified Steps</button>
          </div>
          <div id="drillHintArea"></div>
          <div id="drillGradeArea"></div>
        </div>
      `;

      const hintBtn = document.getElementById("drillHintBtn");
      const hintArea = document.getElementById("drillHintArea");
      if (hintBtn && hintArea) {
        hintBtn.addEventListener("click", () => {
          const hints = currentDrill?.hints || [];
          if (hintLevel < hints.length) {
            hintLevel++;
            hintBtn.textContent = `💡 Hint (${hintLevel}/${hints.length})`;
            hintArea.innerHTML = hints.slice(0, hintLevel).map((h, i) => `<div class="v2-hint-pill"><strong>Hint ${i + 1}:</strong> ${escapeHtml(h)}</div>`).join("");
          }
        });
      }

      const revealBtn = document.getElementById("drillRevealBtn");
      const gradeArea = document.getElementById("drillGradeArea");
      if (revealBtn && gradeArea) {
        revealBtn.addEventListener("click", () => {
          const steps = (currentDrill?.solutionSteps || []).map((s, i) => `<div>${i + 1}. ${escapeHtml(s)}</div>`).join("");
          gradeArea.innerHTML = `<div class="v2-solution-box"><strong>Verified Solution (${escapeHtml(currentDrill.expectedAnswer)}):</strong>${steps}</div>`;
        });
      }

      const checkBtn = document.getElementById("drillCheckBtn");
      const ansInp = document.getElementById("drillAnswerInput");
      if (checkBtn && ansInp && gradeArea) {
        checkBtn.addEventListener("click", async () => {
          const studentAnswer = ansInp.value.trim();
          if (!studentAnswer) return;
          checkBtn.disabled = true;
          try {
            const gRes = await fetch(`${getApiBase()}/api/practice/check-drill`, {
              method: "POST",
              headers: headers(),
              body: JSON.stringify({ drill: currentDrill, studentAnswer, usedHint: hintLevel > 0 })
            });
            const grade = await gRes.json();
            const cls = grade.correct ? "is-ok" : "is-err";
            gradeArea.innerHTML = `<div class="v2-ws-feedback ${cls}"><strong>${grade.correct ? "✓ Correct!" : "✗ Not quite:"}</strong> ${escapeHtml(grade.feedback || "")}</div>`;
            if (grade.masteryMap) renderMasteryIntoDom(grade.masteryMap);
          } finally {
            checkBtn.disabled = false;
          }
        });
      }
    } catch (_) {
      drillCard.innerHTML = `<div class="v2-ws-feedback is-err">Could not reach Pythos CAS drill service.</div>`;
    }
  }

  if (drillGenBtn) drillGenBtn.addEventListener("click", () => loadNewDrill());

  // --- TAB 3: CONCEPT MASTERY MAP ---
  const masteryContainer = document.getElementById("masteryMapArea");
  function renderMasteryIntoDom(mapObj) {
    if (!masteryContainer) return;
    masteryContainer.innerHTML = renderMasteryMapHtml(mapObj, escapeHtml);
    masteryContainer.querySelectorAll("[data-drill-topic]").forEach(btn => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.drillTopic;
        switchTab("drills");
        loadNewDrill(t);
      });
    });
  }

  async function refreshMasteryMap() {
    try {
      const res = await fetch(`${getApiBase()}/api/mastery/map?sessionId=${encodeURIComponent(sessionId)}`);
      const data = await res.json();
      if (res.ok && data.ok && data.masteryMap) {
        renderMasteryIntoDom(data.masteryMap);
      }
    } catch (_) {}
  }
}
