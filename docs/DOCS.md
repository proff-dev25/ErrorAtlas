# ErrorAtlas — a versioned error-code registry with codegen & drift gates

> Every error code your code *throws*, every place it is *registered*, and the drift between them — in one registry, one severity-scored report, one CI gate, one web UI.

## 1. What is ErrorAtlas?

ErrorAtlas is a standalone, open-source **error-code registry auditor**. It scans a project for error-code **throw sites** in code (`throw new SomeError('CODE')`, `createError('CODE')`, `boom('CODE')`, `fail('CODE')`, object-literal `code: 'CODE'` near a throw), parses every **registry source** (`errors.json`, `error-codes.json`, `errors/registry.json`, and TS-literal registries in `errors*.ts` / `registry*.ts`), and reconciles the two sides into:

- a **registry view** — one row per code: message, HTTP status, severity, used-in-N locations, and a drift chip,
- **severity-scored findings** (A001–A006) with stable, diff-friendly ids,
- a **CI audit gate** with baseline files for incremental adoption,
- **typed `error-codes.ts` codegen** — a sorted `ERROR_CODES` map, `ErrorCode` union type, `AtlasError` class and `assertRegistered()` guard.

It ships as a CLI (`erroratlas scan | registry | explain | audit | baseline | codegen | demo`) and a small Express web UI with full CLI ⇄ UI parity. No test framework, no build step, regex-based and deterministic.

## 2. The problem

Error codes are a distributed, unversioned API. Throw sites and the registry live in different files, written months apart, and nothing connects them:

| Failure mode | Typical symptom |
| --- | --- |
| Code throws a code nobody registered | The failure is undocumented — support and clients have no message, no status, no runbook |
| Registered but never thrown | Dead entries accumulate; registries full of ghosts hide the real codes |
| Same code, different message per throw site | One code says two things; clients render whichever message they got first |
| Registry entry missing message / httpStatus | Clients can't map the failure to a response or a retry policy |
| Three naming conventions in one registry | Greps miss codes; `userNotFound`, `order-missing` and `USER_404` never sort together |
| `ERROR`, `FAIL`, `INTERNAL_ERROR` | Generic junk codes defeat the whole point of a registry |

Code review catches none of this reliably. ErrorAtlas makes the whole error surface visible in one registry and testable in one gate.

## 3. Features — CLI ⇄ UI

| Feature | CLI | Web UI |
| --- | --- | --- |
| Registry view (codes × drift chips) | `registry` | Registry tab |
| Severity-scored findings | `scan` | Findings tab (+ severity filters) |
| JSON report | `scan --json` / `--out` | `GET /api/report` |
| CI audit gate + baselines | `audit` / `baseline` | — (the gate belongs in CI) |
| Explain one code | `explain CODE` | Registry row + findings (same data) |
| Typed `error-codes.ts` codegen | `codegen` | Codegen tab + copy button |
| Full documentation | — | Docs tab (`GET /api/docs`) |
| Re-scan on demand | re-run the command | Re-scan button (`POST /api/scan`) |
| **Analyze any project (input)** | `scan /path/to/project` | **Analyze any project** card (Registry tab) + `POST /api/scan {"path": …}` |
| Scan history | re-run per target | Recent scans card (`GET /api/history`) |
| Report export | `scan --json --out <file>` | `⬇ JSON` / `⬇ MD` buttons (`GET /api/export`) |

## 4. Architecture

```
erroratlas/
├── bin/erroratlas.mjs          # node launcher (tsx register → CLI)
├── src/
│   ├── cli/index.ts            # Commander CLI: scan / registry / explain / audit / baseline / codegen / demo
│   ├── server/index.ts         # Express: /api/* + static UI (default port 3107)
│   ├── ui/                     # vanilla SPA: index.html, styles.css, app.js
│   ├── md.ts                   # dependency-free Markdown → HTML (Docs tab)
│   └── engine/
│       ├── walk.ts             # deterministic walker (skips junk dirs, >1MB files)
│       ├── scanners/
│       │   ├── sites.ts        # throw/usage sites: constructors, factories, code-prop literals
│       │   ├── registry.ts     # errors.json / error-codes.json / errors/registry.json + TS literals
│       │   └── text.ts         # shared line-lookup / unescape / regex helpers
│       ├── rules.ts            # A001–A006, code-likeness, naming conventions
│       ├── codegen.ts          # typed error-codes.ts generator
│       ├── reporter.ts         # version, JSON, ANSI tables, Markdown export
│       └── types.ts            # shared contracts (ThrowSite, RegistryEntry, Finding…)
├── fixtures/demo-app/          # deliberately broken demo repo (7 findings)
└── docs/DOCS.md                # this file
```

Data flow:

```
 ┌──────────────────── sources ────────────────────┐
 │ code (.ts/.tsx/.js/.jsx/.mjs/.cjs)              │
 │ errors.json  error-codes.json                   │
 │ errors/registry.json  errors*.ts  registry*.ts  │
 └──────────┬──────────────────────────┬──────────┘
            ▼                          ▼
    scanners/sites              scanners/registry
    (ThrowSite[])               (RegistryEntry[])
            │                          │
            └──────────┬───────────────┘
                       ▼
        rules.ts — A001–A006, code-likeness,
        dominant naming convention, drift chips
                       ▼
     ErrorAtlasReport { meta, registry[], findings[], stats }
                       ▼
        ┌──────────────┴──────────────┐
        ▼                             ▼
  CLI (tables / JSON / gate)    Express server → web UI
```

## 5. Quickstart (30 seconds)

```bash
bun install                                      # or npm install
bun run cli -- scan fixtures/demo-app            # human-readable report
bun run cli -- scan fixtures/demo-app --json     # machine-readable report
bun run demo                                     # golden gate — exit 1 on mismatch
PORT=3107 bun src/server/index.ts                # web UI on http://localhost:3107
```

The bundled fixture is deliberately broken: **7 findings — 0 critical, 2 high, 2 medium, 2 low, 1 info — across 10 tracked codes (9 registered · 1 unregistered · 1 dead · 1 drifted)**. It scans 8 files.

## 6. CLI reference

| Command | Flags | What it does | Exit codes |
| --- | --- | --- | --- |
| `erroratlas scan [dir]` | `--json`, `--out <file>` | Print summary + findings + registry table (optionally JSON / write JSON) | 0, 2 |
| `erroratlas registry [dir]` | `--json` | Print the reconciled registry table only (or rows as JSON) | 0, 2 |
| `erroratlas explain <CODE> [dir]` | — | Message, HTTP status, registration site and every throw site; unknown code → message + exit 1 | 0, 1, 2 |
| `erroratlas audit [dir]` | `--max-severity <level>` (default `high`), `--baseline <file>` | Exit 1 if any finding at severity ≥ max survives the baseline | 0, 1, 2 |
| `erroratlas baseline [dir]` | `--out <file>` (default `.erroratlas-baseline.json`) | Write current finding ids as `{"ids":[…]}` | 0, 2 |
| `erroratlas codegen [dir]` | `--out <file>` | Generate typed `error-codes.ts` (stdout or file) | 0, 2 |
| `erroratlas contract [dir]` | `--format <fmt>` (md\|openapi\|json, default md), `--out <file>` | The client-facing API error contract — markdown per HTTP status, OpenAPI `responses` map, unmapped-code warnings | 0, 2 |
| `erroratlas demo` | — | Scan the bundled fixture and verify the golden counts (exit 1 on mismatch) | 0, 1, 2 |

Exit codes: **0** clean / within gate / demo golden matched · **1** audit gate failed, unknown code (explain), or demo golden mismatch · **2** usage error (bad dir, bad baseline, unknown flag, demo scan failure).

A baseline is plain JSON — `{"ids": ["A001:WALLET_418:src/wallet.ts:6", …]}`. Commit one and the gate only fails on *new* drift. Ids embed the code and location, so they are stable for a given code at a given site; moving code changes the id, which deliberately re-flags it during refactors.

Paths: all tool-owned paths resolve via `import.meta.url` (never `process.cwd()`); relative arguments resolve against the ErrorAtlas package directory, absolute paths audit external repositories.

## 7. HTTP API (default port 3107)

| Method | Path | Response |
| --- | --- | --- |
| GET | `/api/health` | `{ok: true, name: "erroratlas", version, uptimeSec, codeCount}` |
| GET | `/api/report` | Full `ErrorAtlasReport` JSON (boot scan of `fixtures/demo-app`) |
| POST | `/api/scan` | Scan and return the fresh report — `{"path": "/any/project"}` audits any folder; omitting `path` rescans the demo fixture; bad dir → 400 with an actionable message |
| POST | `/api/scan/reset` | Restore the bundled demo fixture as the scan target |
| GET | `/api/codegen` | `{file: "error-codes.ts", content}` |
| GET | `/api/history` | Last 8 scans, newest first (`{entries: [{id, at, target, summary, report}]}`) |
| GET | `/api/contract` | `{meta, totals, byStatus, unmapped, openapi: {responses}, markdown}` — the client-facing API error contract built from the reconciled registry |
| GET | `/api/export?format=json\|md\|csv` | Download the current report as `erroratlas-report.json` / `erroratlas-report.md` / `erroratlas-registry.csv` (attachment) |
| GET | `/api/docs` | `{markdown, html}` — this document rendered |
| GET | `/` | The web UI (`__XT_PORT__` template placeholders replaced with the real port) |
| * | unknown `/api/*` | JSON 404 |

HTML and API responses carry `Cache-Control: no-store`. The port comes from `process.env.PORT` and defaults to 3107.

## 8. Web UI guide

Five tabs, vanilla JS, no build step, no CDN:

- **Registry** — four stat cards (Total codes / Unregistered / Dead / Drifted), a Re-scan button, `⬇ JSON` / `⬇ MD` / `⬇ CSV` export buttons, the **Analyze any project** card, the **Recent scans** card, and the full registry table: one row per code with message, HTTP status, severity, used-in-N locations and a drift chip (`✓ pass`, `unregistered`, `dead`, `drift`, or the worst attached finding's severity).
- **Findings** — severity filter chips (All / Critical / High / Medium / Low / Info) and one card per finding: severity-colored rule chip (A001–A006), title, message, mono `file:line`, and a `→ Fix:` action line. An empty state appears when a filter matches nothing.
- **Contract** — the client-facing API error contract: status distribution chips, one table per HTTP status (code / message / severity / status), unmapped-code warnings, and the full contract markdown in a copyable `<pre>`.
- **Codegen** — the generated `error-codes.ts` in a scrollable `<pre>` with a copy button (Clipboard API with a `textarea` fallback).
- **Docs** — `docs/DOCS.md`, rendered server-side by the dependency-free Markdown renderer.

Tab data is lazy-loaded on first open and cached in memory; skeletons show while loading; if the API is unreachable you get `⚠ API unreachable — is the ErrorAtlas server running?`. The layout is responsive: stat cards go 4 → 2 columns under 900px and 1 column under 560px, with custom scrollbars throughout.

## 9. CLI ⇄ UI parity

| Data | CLI surface | UI surface | Same source |
| --- | --- | --- | --- |
| Full report | `scan` output | Registry + Findings tabs | `scan()` |
| Registry view | `registry` | Registry table + stat cards | `registry[]` |
| Findings | findings table | Finding cards | `findings[]` |
| Explain one code | `explain CODE` | Registry row chip + attached findings | `registry[]` + `findings[]` |
| Codegen | `codegen` | Codegen tab | `generateErrorCodesModule()` |
| Error contract | `contract` | Contract tab | `buildContract()` |
| Docs | `docs/DOCS.md` | Docs tab | same file via `/api/docs` |

## 10. How it helps engineers — three concrete scenarios

### Scenario A — shipping a new failure mode

You add a wallet withdrawal path and throw `WALLET_418` on insufficient balance — but forget the registry. `erroratlas scan` surfaces **A001 (high): Unregistered error code: WALLET_418** before review: the frontend team would otherwise discover the code in production, with no message and no HTTP status to map it to. Ten seconds to register, one fewer "what is this code?" thread.

### Scenario B — pre-deploy CI gate

Add one step to CI:

```yaml
- run: bun run cli -- audit . --max-severity high
```

The first run fails with 2 high findings, so you generate a baseline once:

```bash
bun run cli -- baseline . --out .erroratlas-baseline.json
bun run cli -- audit . --baseline .erroratlas-baseline.json   # exit 0
```

Commit the baseline. From then on the gate is silent about known debt and turns red **only for new drift** — an unregistered code, or a code that suddenly drifts between two messages. That is exactly the diff you want a reviewer to look at.

### Scenario C — client-facing API contract review

A consumer asks "what can `ORDER_409` mean?" — `erroratlas explain ORDER_409 fixtures/demo-app` answers in one line: the registered message, the HTTP status, **and** the fact that it is thrown in two places with two different messages (**A003, high**). The registry view shows dead entries (A002) you can delete, incomplete entries (A004) missing statuses, and naming stragglers (A005) — the full hygiene picture before you publish the docs.

## 11. What it scans

| Source | Files | Extracts |
| --- | --- | --- |
| Throw/usage sites | `.ts` `.tsx` `.js` `.jsx` `.mjs` `.cjs` (≤1MB) | `throw new SomeError('CODE'`, `new AppError('CODE'`, `createError('CODE'`, `boom('CODE'`, `fail('CODE'`, and object-literal `code: 'CODE'` within ~300 chars of a `throw` / error constructor / factory call. Message = 2nd string arg or a `message:` property within ~300 chars after. |
| JSON registries | `errors.json`, `error-codes.json`, `errors/registry.json` | Map form `{"CODE": {"message", "httpStatus", "severity"}}` and array form `[{"code": "…", …}]`, parsed with `JSON.parse`; each entry keeps its file:line |
| TS registries | `errors*.ts`, `registry*.ts` | Object literals, both map (`USER_404: { message: "…", httpStatus: 404 }`) and array (`{ code: "USER_404", … }`) forms, parsed with regex (best-effort) |

A string literal counts as a code when it looks like one: `SCREAMING_SNAKE` (`USER_NOT_FOUND`), numeric-suffixed screaming snake (`USER_404`), lowerCamelCase with an internal capital (`userNotFound`), or dashed kebab-case (`order-missing`) — 3–64 chars. The walker skips `node_modules/`, `.git/`, `dist/`, `build/`, `.next/`, `coverage/`, `.erroratlas/` and any file larger than 1MB, and sorts deterministically so repeated scans produce identical output.

## 12. Rules reference

| Rule | Severity | Meaning |
| --- | --- | --- |
| A001 | high | Unregistered code — thrown/used in code, absent from every registry (`A001:<code>:<file>:<line>`) |
| A002 | medium | Dead entry — registered but never used in code (`A002:<code>`) |
| A003 | high | Duplicate drift — same code thrown in 2+ locations with DIFFERENT message strings (`A003:<code>`) |
| A004 | medium | Incomplete entry — missing message or httpStatus (or httpStatus not an int in 400–599) (`A004:<code>`) |
| A005 | low | Mixed naming — registry code fails the dominant convention (dominant = most common of `^[A-Z]+_[0-9]{3}$` vs camelCase vs kebab-case; ties broken in that order) (`A005:<code>`) |
| A006 | info | Generic code — matches `^(ERROR|FAIL|FAILED|UNKNOWN|GENERIC|INTERNAL_ERROR)$` case-insensitively (`A006:<code>`) |

Severity order: critical > high > medium > low > info (no critical rule in v0.1 — the enum is kept for parity). A005 deliberately skips codes owned by A006: generic codes are reported once, by the more specific rule.

## 13. Limitations & roadmap

**Known limitations**

- The throw-site scan is **regex-based**, not AST: codes built at runtime (`new AppError(prefix + suffix)`), destructured re-exports, and codes inside comments or strings are not tracked (or, in comments' case, may produce rare false positives).
- Message capture is heuristic: the 2nd string argument or a `message:` property within ~300 chars — templates, concatenation and i18n calls are not resolved.
- TS-literal registry parsing is **best-effort regex**: map-form entries must carry at least one known prop (`message`/`httpStatus`/`severity`/`code`), and exotic nesting or spreads are not understood. JSON registries are parsed exactly.
- There is **no i18n catalog yet** — one message per code, no locales.
- Naming conventions are exactly the three documented patterns; a plain `ALLCAPS` code without a numeric suffix fails the dominant-convention test by design (documented, deliberate).

**Roadmap**

- AST pass (ts-morph) for exact throw-site and message extraction.
- i18n catalogs: per-locale message tables checked against the registry.
- Registry adapters: `errors.yaml`, OpenAPI `x-error-codes`, gRPC status mapping.
- VS Code extension: inline warnings on unregistered code throws.

## 14. FAQ

**Why regex instead of an AST?** Zero dependencies, millisecond scans on large repos, deterministic ids. The documented dynamic-code misses are the trade-off; an AST pass is on the roadmap.

**Why does A005 skip generic codes?** `INTERNAL_ERROR` fails every naming convention, so it would be double-reported (A005 + A006). The more specific rule wins — one finding per problem, like the rest of the engine.

**Does the web server only audit the fixture?** No. It boots on the bundled `fixtures/demo-app` so the demo is self-contained, but the Registry tab's **Analyze any project** card (or `POST /api/scan {"path": …}`) points it at any folder on this machine — the same deterministic engine the CLI runs. `POST /api/scan/reset` returns to the demo fixture at any time.

**Does codegen include unregistered codes?** No — `error-codes.ts` is generated from *registered* codes only (sorted). Unregistered codes are listed in the header comment so you know what to register first; generating types for undocumented failures would freeze the drift in place.

**Windows?** Yes. All report paths are posix-normalized for stability across platforms.

## 15. Contributing

```bash
bun install
bunx tsc --noEmit                              # typecheck must stay clean
bun run cli -- scan fixtures/demo-app --json   # golden: 7 findings
bun run demo                                   # golden gate — exit 1 on mismatch
```

`fixtures/demo-app` is the golden test: it must always produce exactly **7 findings — 0 critical / 2 high / 2 medium / 2 low / 1 info — and 10 tracked codes (9 registered · 1 unregistered · 1 dead · 1 drifted)**, one planted instance per rule (A005 ×2). If you change the engine, make the fixture and the `GOLDEN` constant in `src/cli/index.ts` agree — and keep the no-build-step, no-test-framework, no-CDN philosophy intact. PRs welcome.

## 16. License

MIT © Anik Paul — see `LICENSE`.

## Analyze any project from the UI

The Registry tab has an **Analyze any project** card. Type any project folder path on this machine
(absolute, or relative to the ErrorAtlas root) and press **Analyze** — the same deterministic engine
the CLI runs will audit that project's error codes and render its registry, findings and codegen.
**Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan` with `{"path": "/path/to/project"}` (400 with an actionable message when the path is missing/not a directory); `POST /api/scan/reset` returns to the demo fixture.
- CLI parity: `erroratlas scan /path/to/project` does exactly the same scan.

## Pro features

### Scan history

Every scan — boot, demo restore or "analyze any project" — is recorded in an in-memory
ring buffer (last 8). The Registry tab's **Recent scans** card lists them (target, time,
finding summary); clicking an entry reopens that full report instantly.

- API: `GET /api/history` → `{ entries: [{ id, at, target, summary, report }] }` (newest first).

### Report export

Download the current report as a standalone file from the Registry tab toolbar.

- `⬇ JSON` → `erroratlas-report.json` — the full machine-readable report.
- `⬇ MD` → `erroratlas-report.md` — a GitHub-ready Markdown document (summary tables,
  findings table, registry table).
- `⬇ CSV` → `erroratlas-registry.csv` — the reconciled registry as a spreadsheet-friendly table
  (code, registered, message, HTTP status, severity, registered-in, used-in, status, findings).
- API: `GET /api/export?format=json`, `?format=md` or `?format=csv`
  (served with `Content-Disposition: attachment`).

### CLI additions

```bash
erroratlas explain ORDER_409 fixtures/demo-app   # one code: entry + every throw site
erroratlas registry fixtures/demo-app            # registry table only (or --json rows)
erroratlas codegen . --out src/error-codes.ts    # write the typed module next to your code
erroratlas contract fixtures/demo-app            # the client-facing API error contract (markdown)
```

## What's new in v0.2.0

**API error contract.** The registry was always machine-readable — but API consumers had nothing
to read. `erroratlas contract` publishes one deterministic, client-facing artifact from the
reconciled registry: a human **markdown document** (one table per HTTP status) and a machine
**OpenAPI `responses` map** with `x-error-codes` extensions — plus explicit warnings for
**unmapped codes** (unregistered, or registered without a valid HTTP status), i.e. the failure
modes a client could never learn about from the contract alone.

- CLI: `erroratlas contract [dir] --format md|openapi|json --out <file>`
- API: `GET /api/contract` → `{meta, totals, byStatus, unmapped, openapi, markdown}`
- UI: **Contract** tab — status distribution, per-status tables, unmapped warnings, copyable markdown
- **CSV export** — `⬇ CSV` / `GET /api/export?format=csv` → `erroratlas-registry.csv`
