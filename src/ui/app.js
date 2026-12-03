/* ErrorAtlas UI — vanilla SPA. No build step, no CDNs, no dependencies.
 * Tabs: Registry | Findings | Contract | Codegen | Docs.
 * Tab data is lazy-loaded on first open and cached in memory.
 */
(() => {
  "use strict";

  // Spec helper: every API call carries the XTransformPort marker.
  const api = (p, opts) =>
    fetch(p + (p.includes("?") ? "&" : "?") + "XTransformPort=" + window.XT_PORT, opts).then((r) => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });

  const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
  const FILTERS = ["all", "critical", "high", "medium", "low", "info"];

  const state = {
    report: null,
    codegen: null,
    contract: null,
    history: null,
    docs: null,
    filter: "all",
    loaded: { registry: false, findings: false, contract: false, codegen: false, docs: false },
  };

  const $ = (sel) => document.querySelector(sel);
  const panes = {
    registry: $("#pane-registry"),
    findings: $("#pane-findings"),
    contract: $("#pane-contract"),
    codegen: $("#pane-codegen"),
    docs: $("#pane-docs"),
    creator: $("#pane-creator") /* __creator_tab_support__ */,
  };
  const errorBanner = $("#error-banner");

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

  function showError(on) {
    errorBanner.classList.toggle("hidden", !on);
  }

  function setVersion(v) {
    const badge = $("#version-badge");
    if (badge && v) badge.textContent = "v" + v;
  }

  const SKELETON_REG =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton" style="height:260px"></div>';
  const SKELETON_LIST =
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>' +
    '<div class="skeleton card-skel"></div><div class="skeleton card-skel"></div>';
  const SKELETON_PRE = '<div class="skeleton" style="height:320px"></div>';

  function statCard(cls, label, value) {
    return (
      '<div class="card stat ' + cls + '">' +
      '<div class="stat-label">' + esc(label) + '</div>' +
      '<div class="stat-value">' + esc(value) + '</div></div>'
    );
  }

  // ── Registry ────────────────────────────────────────────────
  function chipFor(status) {
    if (!status || status === "pass") return '<span class="chip pass">✓ pass</span>';
    return '<span class="chip ' + esc(status) + '"><span class="dot"></span>' + esc(status) + "</span>";
  }

  function renderRegistry(report) {
    const codes = report.stats.codes;

    const rows = report.registry
      .map((row) => {
        const used = row.usedIn.length;
        const locTitle = used ? row.usedIn.join("\n") : "never thrown in scanned code";
        const http = row.httpStatus !== undefined && row.httpStatus !== null ? String(row.httpStatus) : "—";
        return (
          "<tr>" +
          '<td class="key">' + esc(row.code) + "</td>" +
          '<td class="msg" title="' + esc(row.message ?? "") + '">' + esc(row.message ?? "—") + "</td>" +
          '<td class="mono">' + esc(http) + "</td>" +
          "<td>" + esc(row.severity ?? "—") + "</td>" +
          '<td class="mono center" title="' + esc(locTitle) + '">' + used + "</td>" +
          "<td>" + chipFor(row.status) + "</td>" +
          "</tr>"
        );
      })
      .join("");

    panes.registry.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Registry</h2>' +
      '<div class="subtle">scanned ' + esc(report.meta.dir) + " · " + report.meta.filesScanned +
      " files · " + report.registry.length + " codes tracked</div>" +
      "</div>" +
      '<button class="btn" id="rescan" type="button">↻ Re-scan</button>' +
      '<button class="btn ghost" id="export-json" type="button" title="Download the current report as JSON">⬇ JSON</button>' +
      '<button class="btn ghost" id="export-md" type="button" title="Download the current report as Markdown">⬇ MD</button>' +
      '<button class="btn ghost" id="export-csv" type="button" title="Download the reconciled registry as CSV">⬇ CSV</button>' +
      "</div>" +
      '<div class="card target-card">' +
      '<h3 class="card-title">Analyze any project</h3>' +
      '<div class="subtle" style="margin-bottom:8px">Point ErrorAtlas at any project folder on this machine (absolute path, or relative to the ErrorAtlas root) to audit its error-code registry — same engine as the CLI.</div>' +
      '<div class="target-row">' +
      '<input id="target-path" class="target-input" type="text" spellcheck="false" placeholder="/home/z/my-project/devtools/erroratlas" aria-label="Project folder to analyze" />' +
      '<button class="btn" id="analyze" type="button">Analyze</button>' +
      '<button class="btn ghost" id="scan-demo" type="button" title="Return to the bundled demo fixture">Demo fixture</button>' +
      "</div>" +
      '<div id="target-status" class="subtle" role="status"></div>' +
      "</div>" +
      '<div class="card" id="history-card">' +
      '<h3 class="card-title">Recent scans</h3>' +
      '<div class="subtle" style="margin-bottom:8px">The last scans across every target — click one to reopen its full report.</div>' +
      '<div id="history-list" class="history-list"><div class="subtle">loading…</div></div>' +
      "</div>" +
      '<div class="stats">' +
      statCard("total", "Total codes", codes.total) +
      statCard("unregistered", "Unregistered", codes.unregistered) +
      statCard("dead", "Dead", codes.dead) +
      statCard("drifted", "Drifted", codes.drifted) +
      "</div>" +
      '<div class="card">' +
      '<h3 class="card-title">Error-code registry</h3>' +
      '<div class="scroll-x">' +
      '<table class="matrix">' +
      "<thead><tr>" +
      "<th>CODE</th>" +
      "<th>MESSAGE</th>" +
      "<th>HTTP</th>" +
      "<th>SEVERITY</th>" +
      '<th class="center">USED IN</th>' +
      "<th>STATUS</th>" +
      "</tr></thead>" +
      "<tbody>" + rows + "</tbody>" +
      "</table></div></div>";

    const btn = $("#rescan");
    if (btn) btn.addEventListener("click", onRescan);
    const analyze = $("#analyze");
    if (analyze) analyze.addEventListener("click", onAnalyze);
    const demo = $("#scan-demo");
    if (demo) demo.addEventListener("click", onScanDemo);
    const input = $("#target-path");
    if (input) input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") onAnalyze();
    });
    bindExportButtons();
    loadHistory();
  }

  // ── Export (report download: JSON / Markdown / CSV) ──────────
  async function downloadExport(format) {
    const res = await fetch("/api/export?format=" + format + "&XTransformPort=" + window.XT_PORT);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download =
      format === "md" ? "erroratlas-report.md" : format === "csv" ? "erroratlas-registry.csv" : "erroratlas-report.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function bindExportButtons() {
    const bind = (id, format) => {
      const btn = $(id);
      if (!btn) return;
      btn.addEventListener("click", async () => {
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = "…";
        try {
          await downloadExport(format);
          btn.textContent = "✓ downloaded";
        } catch (err) {
          btn.textContent = "✗ failed";
          showError(true);
        } finally {
          setTimeout(() => {
            btn.textContent = label;
            btn.disabled = false;
          }, 1500);
        }
      });
    };
    bind("#export-json", "json");
    bind("#export-md", "md");
    bind("#export-csv", "csv");
  }

  // ── Recent scans (history) ──────────────────────────────────
  function renderHistory(entries) {
    const list = $("#history-list");
    if (!list) return;
    if (!entries || entries.length === 0) {
      list.innerHTML = '<div class="subtle">no scans recorded yet</div>';
      return;
    }
    list.innerHTML = entries
      .map((e) => {
        const t = String(e.at || "").replace("T", " ").slice(0, 19);
        return (
          '<button class="history-item" data-id="' + e.id + '" type="button">' +
          '<span class="history-target">' + esc(e.target) + "</span>" +
          '<span class="history-meta">' + esc(t) + " · " + esc(e.summary) + "</span>" +
          "</button>"
        );
      })
      .join("");
    list.querySelectorAll(".history-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const entry = (state.history ?? []).find((x) => String(x.id) === btn.dataset.id);
        if (!entry) return;
        applyReport(entry.report);
        const status = $("#target-status");
        if (status) status.textContent = "✓ restored scan #" + entry.id + " — " + entry.target;
      });
    });
  }

  async function loadHistory() {
    try {
      const data = await api("/api/history");
      state.history = data.entries ?? [];
      renderHistory(state.history);
    } catch (err) {
      // history is a pro feature — never break the registry tab over it
    }
  }

  function applyReport(report) {
    state.report = report;
    state.loaded.registry = true;
    state.loaded.findings = true;
    // Codegen + contract output depend on the report — invalidate the caches.
    state.codegen = null;
    state.loaded.codegen = false;
    state.contract = null;
    state.loaded.contract = false;
    setVersion(report.meta.version);
    renderRegistry(report);
    renderFindings(report);
    loadHistory();
  }

  async function scanTarget(body, statusText) {
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    const status = $("#target-status");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    if (status) status.textContent = statusText;
    try {
      const report = await api("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      applyReport(report);
      if (status) status.textContent = "✓ scanned " + report.meta.dir + " — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "scan failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onAnalyze() {
    const input = $("#target-path");
    const path = input && input.value ? input.value.trim() : "";
    if (!path) {
      const status = $("#target-status");
      if (status) status.textContent = "✗ enter a project folder path first";
      return;
    }
    await scanTarget({ path }, "scanning…");
  }

  async function onScanDemo() {
    const input = $("#target-path");
    if (input) input.value = "";
    const status = $("#target-status");
    if (status) status.textContent = "restoring demo fixture…";
    const analyze = $("#analyze");
    const demo = $("#scan-demo");
    if (analyze) analyze.disabled = true;
    if (demo) demo.disabled = true;
    try {
      const report = await api("/api/scan/reset", { method: "POST" });
      applyReport(report);
      if (status) status.textContent = "✓ demo fixture restored — " + report.stats.total + " finding(s)";
      showError(false);
    } catch (err) {
      if (status) status.textContent = "✗ " + (err && err.message ? err.message : "reset failed");
      showError(true);
    } finally {
      if (analyze) analyze.disabled = false;
      if (demo) demo.disabled = false;
    }
  }

  async function onRescan() {
    const btn = $("#rescan");
    if (btn) btn.disabled = true;
    try {
      // Re-scan the CURRENT target (falls back to the demo fixture server-side).
      const path = state.report && state.report.meta && state.report.meta.dir ? state.report.meta.dir : null;
      const report = await api("/api/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(path ? { path } : {}),
      });
      applyReport(report);
      showError(false);
    } catch (err) {
      showError(true);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── Findings ────────────────────────────────────────────────
  function renderFindings(report) {
    const counts = report.stats.bySeverity;
    const chips = FILTERS.map((f) => {
      const label = f === "all" ? "All" : f.charAt(0).toUpperCase() + f.slice(1);
      const n = f === "all" ? report.findings.length : counts[f] ?? 0;
      return (
        '<button class="filter-chip ' + (state.filter === f ? "active" : "") +
        '" data-filter="' + f + '" type="button">' + label + " (" + n + ")</button>"
      );
    }).join("");

    const list = report.findings.filter((f) => state.filter === "all" || f.severity === state.filter);
    const cards = list.length
      ? list
          .map(
            (f) =>
              '<div class="finding">' +
              '<div class="finding-head">' +
              '<span class="code-chip ' + f.severity + '">' + esc(f.code) + "</span>" +
              '<span class="finding-title">' + esc(f.title) + "</span>" +
              "</div>" +
              '<div class="finding-msg">' + esc(f.message) + "</div>" +
              '<div class="finding-loc">' + (f.file ? esc(f.file) + ":" + (f.line ?? 0) : "—") + "</div>" +
              '<div class="finding-fix"><span class="arrow">→ Fix:</span> ' + esc(f.fix) + "</div>" +
              "</div>",
          )
          .join("")
      : '<div class="empty">No ' +
        (state.filter === "all" ? "" : esc(state.filter) + " ") +
        "findings — the error-code registry is clean at this severity. 🎉</div>";

    panes.findings.innerHTML =
      '<h2 class="h-title">Findings</h2>' +
      '<div class="filters">' + chips + "</div>" +
      cards;

    panes.findings.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        state.filter = chip.dataset.filter;
        if (state.report) renderFindings(state.report);
      });
    });
  }

  // ── Contract (v0.2.0) ───────────────────────────────
  function bindCopyButton(btn, getText) {
    if (!btn) return;
    btn.addEventListener("click", async () => {
      const text = getText();
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch (err) {
        // textarea fallback for non-secure contexts
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          ok = document.execCommand("copy");
        } catch (err2) {
          ok = false;
        }
        ta.remove();
      }
      btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
      setTimeout(() => {
        btn.textContent = "⧉ Copy";
      }, 1600);
    });
  }

  function renderContract(contract) {
    const groups = contract.byStatus || [];
    const totals = contract.totals || { statuses: 0, registered: 0 };

    const chips = groups
      .map(
        (g) =>
          '<span class="chip http">' +
          esc("HTTP " + g.status + " · " + g.codes.length + (g.codes.length === 1 ? " code" : " codes")) +
          "</span>",
      )
      .join("");

    const tables = groups
      .map((g) => {
        const rows = g.codes
          .map(
            (c) =>
              "<tr>" +
              '<td class="mono">HTTP ' + esc(String(g.status)) + "</td>" +
              '<td class="key">' + esc(c.code) + "</td>" +
              '<td class="msg" title="' + esc(c.message) + '">' + esc(c.message) + "</td>" +
              "<td>" + esc(c.severity ?? "—") + "</td>" +
              '<td class="mono center" title="' + esc(c.usedCount + " throw site(s)") + '">' + c.usedCount + "</td>" +
              "</tr>",
          )
          .join("");
        return (
          '<div class="card">' +
          '<h3 class="card-title">HTTP ' + esc(String(g.status)) + " — " + g.codes.length +
          (g.codes.length === 1 ? " code" : " codes") + "</h3>" +
          '<div class="scroll-x">' +
          '<table class="matrix">' +
          "<thead><tr>" +
          "<th>STATUS</th>" +
          "<th>CODE</th>" +
          "<th>MESSAGE</th>" +
          "<th>SEVERITY</th>" +
          '<th class="center">USED IN</th>' +
          "</tr></thead>" +
          "<tbody>" + rows + "</tbody>" +
          "</table></div></div>"
        );
      })
      .join("");

    const unmapped = contract.unmapped || [];
    const unmappedCard = unmapped.length
      ? '<div class="card unmapped-card">' +
        '<h3 class="card-title">Unmapped codes</h3>' +
        '<div class="subtle" style="margin-bottom:8px">These codes have no row in the status tables — clients cannot map them to an HTTP response yet.</div>' +
        unmapped
          .map((u) => '<div class="unmapped-row">⚠ ' + esc(u.code) + " — " + esc(u.reason) + "</div>")
          .join("") +
        "</div>"
      : "";

    panes.contract.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Contract</h2>' +
      '<div class="subtle">API error contract — client-facing map of every registered failure mode · ' +
      esc(String(totals.statuses)) + " statuses · " + esc(String(totals.registered)) + " registered codes</div>" +
      "</div>" +
      '<button class="btn ghost" id="copy-contract" type="button">⧉ Copy</button>' +
      "</div>" +
      (chips ? '<div class="contract-chips">' + chips + "</div>" : "") +
      (groups.length
        ? '<div class="contract-tables">' + tables + "</div>"
        : '<div class="empty">No registered codes map to a valid HTTP status (400–599) yet.</div>') +
      unmappedCard +
      '<div class="card">' +
      '<h3 class="card-title">Contract markdown (error-contract.md)</h3>' +
      '<pre class="code" id="contract-pre">' + esc(contract.markdown) + "</pre>" +
      "</div>";

    bindCopyButton($("#copy-contract"), () => contract.markdown);
  }

  // ── Codegen ─────────────────────────────────────────────────
  function renderCodegen(data) {
    panes.codegen.innerHTML =
      '<div class="toolbar">' +
      "<div>" +
      '<h2 class="h-title">Codegen</h2>' +
      '<div class="subtle">' + esc(data.file) +
      " — typed error module generated from the reconciled registry (sorted, unregistered codes excluded)</div>" +
      "</div>" +
      '<button class="btn ghost" id="copy-schema" type="button">⧉ Copy</button>' +
      "</div>" +
      '<pre class="code" id="schema-pre">' + esc(data.content) + "</pre>";

    const btn = $("#copy-schema");
    if (btn) {
      btn.addEventListener("click", async () => {
        const text = data.content;
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch (err) {
          // textarea fallback for non-secure contexts
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          try {
            ok = document.execCommand("copy");
          } catch (err2) {
            ok = false;
          }
          ta.remove();
        }
        btn.textContent = ok ? "✓ Copied" : "✗ Copy failed";
        setTimeout(() => {
          btn.textContent = "⧉ Copy";
        }, 1600);
      });
    }
  }

  // ── Docs ────────────────────────────────────────────────────
  function renderDocs(data) {
    panes.docs.innerHTML = '<div class="docs">' + data.html + "</div>";
  }

  // ── tab loading (lazy, cached) ──────────────────────────────
  async function loadTab(tab) {
    if (tab === "creator") { state.loaded.creator = true; return; } /* __creator_tab_support__ */
    if (state.loaded[tab]) return;
    const pane = panes[tab];
    pane.innerHTML =
      tab === "registry"
        ? SKELETON_REG
        : tab === "codegen" || tab === "contract"
          ? SKELETON_LIST + SKELETON_PRE
          : SKELETON_LIST;
    try {
      if (tab === "registry" || tab === "findings") {
        const report = state.report ?? (await api("/api/report"));
        state.report = report;
        setVersion(report.meta.version);
        if (tab === "registry") renderRegistry(report);
        else renderFindings(report);
      } else if (tab === "contract") {
        if (!state.contract) state.contract = await api("/api/contract");
        renderContract(state.contract);
      } else if (tab === "codegen") {
        if (!state.codegen) state.codegen = await api("/api/codegen");
        renderCodegen(state.codegen);
      } else {
        const data = state.docs ?? (await api("/api/docs"));
        state.docs = data;
        renderDocs(data);
      }
      state.loaded[tab] = true;
      showError(false);
    } catch (err) {
      pane.innerHTML = '<div class="empty">Could not load this tab.</div>';
      showError(true);
    }
  }

  function switchTab(tab) {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
      b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
    });
    Object.entries(panes).forEach(([name, el]) => el.classList.toggle("hidden", name !== tab));
    loadTab(tab);
  }

  document.querySelectorAll(".tab").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab));
  });

  switchTab("registry");
})();
