# ErrorAtlas

![license](https://img.shields.io/badge/license-MIT-84cc16)
![status](https://img.shields.io/badge/status-beta-orange)
![node](https://img.shields.io/badge/node-%3E%3D20-blue)
![bun](https://img.shields.io/badge/bun-tested-f472b6)
![golden](https://img.shields.io/badge/golden-7%20findings-84cc16)

**A versioned error-code registry with codegen & drift gates.**

ErrorAtlas scans a project for error-code **throw sites** (`throw new SomeError('CODE')`, `createError('CODE')`, `boom('CODE')`, object-literal `code: 'CODE'` near a throw) and every **registry source** (`errors.json`, `error-codes.json`, `errors/registry.json`, TS-literal registries), then reconciles the two sides into a registry view, severity-scored findings, a CI audit gate with baselines, and a typed `error-codes.ts` module — from one CLI and one web UI with full parity.

## Why

Throw sites and the registry live in different files, written months apart:

- code throws a code nobody registered → an undocumented failure mode
- a registered code is never thrown → dead entries hide the real ones
- the same code carries two different messages → duplicate drift
- an entry is missing `message`/`httpStatus` → clients can't map the failure
- three naming conventions in one registry → greps and sorts miss codes
- `ERROR` / `FAIL` / `INTERNAL_ERROR` → generic junk defeats the registry

ErrorAtlas makes the whole error surface visible and testable.

## 30-second quickstart

```bash
bun install
bun run cli -- scan fixtures/demo-app     # 7 findings: 0 critical / 2 high / 2 medium / 2 low / 1 info
bun run cli -- registry fixtures/demo-app # the reconciled registry table
bun run cli -- explain ORDER_409 fixtures/demo-app
bun run cli -- audit fixtures/demo-app    # exit 1 — gate works
bun run cli -- baseline fixtures/demo-app --out /tmp/ea.json
bun run cli -- audit fixtures/demo-app --baseline /tmp/ea.json   # exit 0 — within baseline
bun run cli -- codegen fixtures/demo-app  # typed error-codes.ts on stdout
bun run cli -- contract fixtures/demo-app # the client-facing API error contract (markdown)
bun run demo                              # golden gate — exit 1 on mismatch
PORT=3107 bun src/server/index.ts         # web UI → http://localhost:3107
```

## What you get

- **Registry view** — one row per code: message, httpStatus, severity, used-in-N locations, drift chip (`unregistered` / `dead` / `drift` / worst severity / `✓ pass`)
- **Findings A001–A006** — stable ids (`A001:CODE:file:line`), severity-scored (critical → info enum)
- **CI audit gate** — `audit` exits 1 on any finding ≥ `--max-severity` that isn't excluded by a committed baseline
- **Typed codegen** — sorted `ERROR_CODES` map, `ErrorCode` union, `AtlasError` class with `code`/`httpStatus`, and an `assertRegistered()` guard
- **API error contract** — one deterministic, client-facing artifact: a markdown contract doc, an OpenAPI `responses` map with `x-error-codes`, and unmapped-code warnings (`contract` CLI / `GET /api/contract` / Contract tab)
- **CSV export** — the reconciled registry as `erroratlas-registry.csv` (`GET /api/export?format=csv` or the `⬇ CSV` button)
- **Web UI** — Registry (stats + analyze-any-project + history), Findings (severity filters), Contract (status tables + copyable markdown), Codegen (copy button), Docs — no build step, no CDNs

## CLI

| Command | Flags | Exit codes |
| --- | --- | --- |
| `scan [dir]` | `--json`, `--out <file>` | 0 / 2 |
| `registry [dir]` | `--json` | 0 / 2 |
| `explain <CODE> [dir]` | — | 0 / 1 / 2 |
| `audit [dir]` | `--max-severity <level>` (default high), `--baseline <file>` | 0 / 1 / 2 |
| `baseline [dir]` | `--out <file>` (default `.erroratlas-baseline.json`) | 0 / 2 |
| `codegen [dir]` | `--out <file>` | 0 / 2 |
| `contract [dir]` | `--format md\|openapi\|json` (default md), `--out <file>` | 0 / 2 |
| `demo` | — | 0 / 1 |

## Analyze any project

The web UI's Registry tab has an **Analyze any project** card: type any project folder path on this machine and press **Analyze** — the same deterministic engine the CLI runs audits that project's error codes and re-renders the registry, findings and codegen. **Demo fixture** restores the bundled example at any time.

- API: `POST /api/scan {"path": "/path/to/project"}` · `POST /api/scan/reset`
- CLI parity: `erroratlas scan /path/to/project` runs the identical scan

## Pro features

- **Scan history** — the last 8 scans (boot, demo, custom targets) with one-click reopen (`GET /api/history`)
- **Report export** — `⬇ JSON` / `⬇ MD` / `⬇ CSV` downloads from the Registry tab (`GET /api/export?format=json|md|csv`)
- **API error contract** — markdown + OpenAPI responses map via `erroratlas contract` / `GET /api/contract` (Contract tab)
- **CLI additions** — `explain`, `registry`, `contract`, `demo` golden verification

## Learn more

- Full documentation: [`docs/DOCS.md`](docs/DOCS.md) (also served in the UI's Docs tab via `/api/docs`)
- Architecture, the three engineer scenarios (new failure modes, CI gate, API contract review), HTTP API tables and limitations live there.

## Rules reference

| Rule | Severity | Meaning |
| --- | --- | --- |
| A001 | high | Unregistered code — thrown in code, absent from every registry |
| A002 | medium | Dead entry — registered but never thrown |
| A003 | high | Duplicate drift — same code, 2+ throw sites, different messages |
| A004 | medium | Incomplete entry — missing message or httpStatus (int 400–599) |
| A005 | low | Mixed naming — fails the dominant convention (`^[A-Z]+_[0-9]{3}$` vs camelCase vs kebab-case) |
| A006 | info | Generic junk code (`ERROR`, `FAIL`, `INTERNAL_ERROR`, …) |

## Design notes

- **Deterministic** — same input directory ⇒ identical registry, findings, ids and ordering (sorted everywhere), within the regex scanner's documented limits.
- **Regex-based scan** — throw-site and TS-literal registry detection are pattern-based, not AST; dynamic codes and exotic registry shapes are missed (JSON registries parse exactly). See [`docs/DOCS.md`](docs/DOCS.md) § Limitations.
- **No build step** — TypeScript runs via tsx; the UI is vanilla HTML/CSS/JS; docs render with a tiny dependency-free Markdown engine.
- **cwd-independent** — every tool-owned path anchors to `import.meta.url`; the CLI behaves identically from any working directory.
- **Golden fixture** — `fixtures/demo-app` plants exactly one instance of every rule (A005 ×2): 7 findings across 10 tracked codes; `erroratlas demo` verifies it (exit 1 on mismatch).

## License

MIT © Anik Paul — see [LICENSE](LICENSE).
