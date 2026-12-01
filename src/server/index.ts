import express from "express";
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { scan } from "../engine/index";
import { generateErrorCodesModule } from "../engine/codegen";
import { buildContract } from "../engine/contract";
import { getVersion, reportToCsv, reportToMarkdown } from "../engine/reporter";
import { renderMarkdown } from "../md";
import type { ErrorAtlasReport } from "../engine/types";

// ── PATH RULE ────────────────────────────────────────────────────────────────
// Every filesystem path anchors to this module's URL — NEVER process.cwd() —
// so the server runs from any cwd.
const HERE = fileURLToPath(new URL(".", import.meta.url)); // .../erroratlas/src/server/
const ROOT = resolve(HERE, "..", ".."); // .../erroratlas/
const FIXTURE_DIR = join(ROOT, "fixtures", "demo-app");
const UI_DIR = join(ROOT, "src", "ui");
const DOCS_MD = join(ROOT, "docs", "DOCS.md");

const PORT = Number(process.env.PORT) || 3107;
const BOOT_MS = Date.now();

let lastReport: ErrorAtlasReport | null = null;
let scannedAt: string | null = null;
/** Current scan target — null means the bundled demo fixture. */
let lastScanDir: string | null = null;

// ── SCAN HISTORY (in-memory ring buffer, newest first) ──────────────────────
// Pro feature: every scan (boot, demo restore or "analyze any project") is
// recorded so the UI can list and revisit recent reports.
interface HistoryEntry {
  id: number;
  at: string;
  target: string;
  summary: string;
  report: ErrorAtlasReport;
}
const HISTORY_LIMIT = 8;
const history: HistoryEntry[] = [];
let historySeq = 0;

function recordHistory(report: ErrorAtlasReport): void {
  history.unshift({
    id: ++historySeq,
    at: report.meta.generatedAt,
    target: report.meta.dir,
    summary: `${report.stats.total} finding(s) · ${report.registry.length} codes · ${report.meta.filesScanned} files`,
    report,
  });
  if (history.length > HISTORY_LIMIT) history.pop();
}

function runScan(): ErrorAtlasReport {
  const report = scan(lastScanDir ?? FIXTURE_DIR);
  lastReport = report;
  scannedAt = report.meta.generatedAt;
  recordHistory(report);
  return report;
}

/**
 * Resolve a user-supplied scan target (UI "analyze any project" input).
 * Accepts absolute paths and paths relative to the ErrorAtlas package root.
 * Throws with an actionable message when the target is not a directory.
 */
function resolveScanTarget(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error(
      'missing "path" in request body — e.g. { "path": "/home/z/my-project/devtools/erroratlas" }',
    );
  }
  const raw = input.trim();
  const abs = resolve(raw.startsWith("/") ? raw : join(ROOT, raw));
  if (!existsSync(abs)) throw new Error(`scan target does not exist: ${abs}`);
  if (!statSync(abs).isDirectory()) throw new Error(`scan target is not a directory: ${abs}`);
  return abs;
}

// Boot scan — never crash the server on failure.
try {
  runScan();
} catch (err) {
  console.error("[erroratlas] boot scan failed:", err);
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
app.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const h =
  (fn: express.RequestHandler): express.RequestHandler =>
  (req, res, next) => {
    // Promise.resolve().then(...) also catches synchronous throws from fn.
    Promise.resolve()
      .then(() => fn(req, res, next))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (!res.headersSent) res.status(500).json({ error: message });
        else next(err);
      });
  };

app.get(
  "/api/health",
  h((_req, res) => {
    res.json({
      ok: true,
      name: "erroratlas",
      version: getVersion(),
      uptimeSec: Math.round((Date.now() - BOOT_MS) / 1000),
      codeCount: lastReport ? lastReport.registry.length : 0,
    });
  }),
);

app.get(
  "/api/report",
  h((_req, res) => {
    if (!lastReport) {
      res.status(500).json({ error: "no report available — boot scan failed; POST /api/scan to retry" });
      return;
    }
    res.json(lastReport);
  }),
);

app.post(
  "/api/scan",
  h((req, res) => {
    const body = (req.body ?? {}) as { path?: unknown };
    const hasPath =
      body.path !== undefined && body.path !== null && !(typeof body.path === "string" && body.path.trim() === "");
    if (hasPath) {
      // User pointed the UI at a project — validate, then adopt it as the new target.
      try {
        lastScanDir = resolveScanTarget(body.path);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
        return;
      }
    } else {
      // No path in the body → rescan the bundled demo fixture.
      lastScanDir = null;
    }
    res.json(runScan());
  }),
);

app.post(
  "/api/scan/reset",
  h((_req, res) => {
    lastScanDir = null; // back to the bundled demo fixture
    res.json(runScan());
  }),
);

app.get(
  "/api/codegen",
  h((_req, res) => {
    const report = lastReport ?? runScan();
    res.json({ file: "error-codes.ts", content: generateErrorCodesModule(report) });
  }),
);

// API error contract — the client-facing artifact built from the current report (v0.2.0).
app.get(
  "/api/contract",
  h((_req, res) => {
    if (!lastReport) {
      res.status(500).json({ error: "no report available — boot scan failed; POST /api/scan to retry" });
      return;
    }
    res.json(buildContract(lastReport));
  }),
);

// Scan history — newest first; includes the full stored reports for one-click revisit.
app.get(
  "/api/history",
  h((_req, res) => {
    res.json({
      entries: history.map((e) => ({ id: e.id, at: e.at, target: e.target, summary: e.summary, report: e.report })),
    });
  }),
);

// Report export — download the current report as JSON, Markdown or CSV (v0.2.0).
app.get(
  "/api/export",
  h((req, res) => {
    const report = lastReport ?? runScan();
    const format = req.query.format === "md" ? "md" : req.query.format === "csv" ? "csv" : "json";
    if (format === "md") {
      res.set("Content-Type", "text/markdown; charset=utf-8");
      res.set("Content-Disposition", 'attachment; filename="erroratlas-report.md"');
      res.send(reportToMarkdown(report));
      return;
    }
    if (format === "csv") {
      res.set("Content-Type", "text/csv; charset=utf-8");
      res.set("Content-Disposition", 'attachment; filename="erroratlas-registry.csv"');
      res.send(reportToCsv(report));
      return;
    }
    res.set("Content-Type", "application/json; charset=utf-8");
    res.set("Content-Disposition", 'attachment; filename="erroratlas-report.json"');
    res.send(JSON.stringify(report, null, 2));
  }),
);

app.get(
  "/api/docs",
  h((_req, res) => {
    const markdown = readFileSync(DOCS_MD, "utf8");
    res.json({ markdown, html: renderMarkdown(markdown) });
  }),
);

function sendIndex(res: express.Response): void {
  let html = readFileSync(join(UI_DIR, "index.html"), "utf8");
  html = html.split("__XT_PORT__").join(String(PORT));
  if (html.includes("__XT_PORT__")) {
    // Template bug guard: placeholders must be replaced exactly once.
    res.status(500).json({ error: "UI template still contains __XT_PORT__ after replacement — template bug" });
    return;
  }
  res.type("html").send(html);
}

app.get("/", h((_req, res) => sendIndex(res)));
app.get("/index.html", h((_req, res) => sendIndex(res)));

app.use(express.static(UI_DIR));

app.use("/api", (_req, res) => {
  res.status(404).json({
    error: "not found",
    hint: "try /api/health, /api/report, POST /api/scan, POST /api/scan/reset, /api/codegen, /api/contract, /api/history, /api/export?format=json|md|csv, /api/docs",
  });
});

app.listen(PORT, () => {
  console.log(`[erroratlas] UI + API listening on http://localhost:${PORT}`);
});
