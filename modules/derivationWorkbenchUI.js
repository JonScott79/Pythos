/**
 * modules/derivationWorkbenchUI.js
 *
 * Modular Frontend ES Module for Pythos Line-by-Line Derivation Workbench UI (Phase D — v1.9.19)
 * Handles multi-line step parsing and color-coded SymPy audit card rendering.
 */

export function parseWorkbenchStepsInput(rawText) {
  return String(rawText || "")
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
}

export function getWorkbenchStatusMeta(status) {
  switch (status) {
    case "EQUIVALENT":
      return { statusCls: "is-equivalent", icon: "✓" };
    case "DOMAIN_WARNING":
      return { statusCls: "is-domain-warning", icon: "⚠" };
    case "WARNING":
      return { statusCls: "is-warning", icon: "⚠" };
    case "INVALID":
      return { statusCls: "is-invalid", icon: "✗" };
    default:
      return { statusCls: "is-unknown", icon: "○" };
  }
}

export function renderWorkbenchAuditResults({ container, data, problem, escapeHtml, onRequestHint }) {
  if (!container) return;
  container.innerHTML = "";

  if (Array.isArray(data.originalDomainRestrictions) && data.originalDomainRestrictions.length > 0) {
    const domBar = document.createElement("div");
    domBar.className = "workbench-domain-bar";
    domBar.innerHTML = `<strong>⚠ Preserved Domain Restrictions:</strong> <code>${escapeHtml(data.originalDomainRestrictions.join(", "))}</code>`;
    container.appendChild(domBar);
  }

  (data.steps || []).forEach((st) => {
    const card = document.createElement("div");
    const { statusCls, icon } = getWorkbenchStatusMeta(st.status);
    card.className = `workbench-step-card ${statusCls}`;
    card.innerHTML = `
      <div class="workbench-step-top">
        <span class="workbench-step-math">Step ${st.index}: ${escapeHtml(st.raw)}</span>
        <span class="workbench-step-badge">${icon} ${escapeHtml(st.badge || st.status)}</span>
      </div>
      <div class="workbench-step-reason">${escapeHtml(st.reason || "")}</div>
    `;
    if (st.status !== "EQUIVALENT" && typeof onRequestHint === "function") {
      const hintBtn = document.createElement("button");
      hintBtn.type = "button";
      hintBtn.className = "workbench-hint-btn";
      hintBtn.textContent = `Ask Pythos for a hint on Step ${st.index} ↵`;
      hintBtn.addEventListener("click", () => {
        onRequestHint(`I'm working on: ${problem}. On step ${st.index} I wrote "${st.raw}" and got flagged (${st.badge}: ${st.reason}). Can you give me a hint without spoiling the whole answer?`);
      });
      card.appendChild(hintBtn);
    }
    container.appendChild(card);
  });
}
