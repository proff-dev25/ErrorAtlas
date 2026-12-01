import { Command, CommanderError } from "commander";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scan } from "../engine/index";
import { buildContract } from "../engine/contract";
import {
  findingsTable,
  getVersion,
  registryTable,
  reportToJson,
  summaryLines,
} from "../engine/reporter";
import { generateErrorCodesModule } from "../engine/codegen";
import { isSeverity, severityRank } from "../engine/types";
import type { ErrorAtlasReport, RegistryRow } from "../engine/types";

class UsageError extends Error {}

function failUsage(message: string): never {
  throw new UsageError(message);
}

/**
 * PATH RULE (hard requirement): every path ErrorAtlas resolves — scan targets,
 * --out and --baseline files — is anchored to the package root via
 * import.meta.url, NEVER process.cwd(), so the CLI behaves identically no
 * matter where it is invoked from. Relative arguments resolve against the
 * ErrorAtlas package directory; pass absolute paths to audit external repos.
 */
const PACKAGE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function resolveUserPath(input: string): string {
  return resolve(PACKAGE_ROOT, input);
}

function resolveScanDir(input: string): string {
  const abs = resolveUserPath(input);
  if (!existsSync(abs)) failUsage(`scan target does not exist: ${input}`);
  if (!statSync(abs).isDirectory()) failUsage(`scan target is not a directory: ${input}`);
  return abs;
}

function resolveOutFile(file: string): string {
  return resolveUserPath(file);
}

function loadBaselineIds(file: string): string[] {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolveUserPath(file), "utf8"));
  } catch {
    failUsage(`cannot read baseline file (expected a JSON array of ids or {"ids":[...]}): ${file}`);
  }
  if (Array.isArray(raw)) return raw.map((id) => String(id));
  if (raw && typeof raw === "object" && Array.isArray((raw as { ids?: unknown }).ids)) {
    return (raw as { ids: unknown[] }).ids.map((id) => String(id));
  }
  failUsage(`baseline file format invalid (expected array of ids or {"ids":[...]}): ${file}`);
}

/** Golden counts for the bundled demo fixture — verified by `erroratlas demo`. */
const GOLDEN = {
  total: 7,
  critical: 0,
  high: 2,
  medium: 2,
  low: 2,
  info: 1,
  codesTotal: 10,
  registered: 9,
  unregistered: 1,
  dead: 1,
  drifted: 1,
};

const VERSION = getVersion();

const program = new Command();

program
  .name("erroratlas")
  .description(
    "A versioned error-code registry with codegen & drift gates — throw sites vs registries, severity-scored findings, CI gate, typed error module.",
  )
  .version(VERSION, "-V, --version", "output the version number")
  .exitOverride();

program.addHelpText(
  "after",
  `
Examples:
  $ erroratlas scan fixtures/demo-app
  $ erroratlas scan /path/to/project --json
  $ erroratlas scan . --out report.json
  $ erroratlas registry fixtures/demo-app
  $ erroratlas explain ORDER_409 fixtures/demo-app
  $ erroratlas audit . --max-severity high
  $ erroratlas audit . --baseline .erroratlas-baseline.json
  $ erroratlas baseline fixtures/demo-app --out /tmp/ea-baseline.json
  $ erroratlas codegen fixtures/demo-app --out src/error-codes.ts
  $ erroratlas contract fixtures/demo-app --format md
  $ erroratlas contract fixtures/demo-app --format openapi --out api/error-contract.openapi.json
  $ erroratlas demo

Exit codes:
  0  clean / within gate / demo golden matched
  1  audit gate failed / unknown code (explain) / demo golden mismatch
  2  usage error
`,
);

program
  .command("scan")
  .description("scan a directory and print the drift report (always exits 0)")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the full report as JSON instead of tables")
  .option("--out <file>", "write the report JSON to this file")
  .action((dir: string, opts: { json?: boolean; out?: string }) => {
    const report = scan(resolveScanDir(dir));
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, reportToJson(report));
    }
    if (opts.json) {
      process.stdout.write(reportToJson(report));
      return;
    }
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log("Findings");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log("Registry");
    console.log(registryTable(report).join("\n"));
    if (opts.out) console.log(`\nreport written to ${resolveOutFile(opts.out)}`);
  });

program
  .command("registry")
  .description("print the reconciled error-code registry table")
  .argument("[dir]", "directory to scan", ".")
  .option("--json", "print the registry rows as JSON instead of a table")
  .action((dir: string, opts: { json?: boolean }) => {
    const report = scan(resolveScanDir(dir));
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report.registry, null, 2)}\n`);
      return;
    }
    console.log(registryTable(report).join("\n"));
  });

program
  .command("explain")
  .description("explain one error code: registry entry, HTTP status and every throw site")
  .argument("<code>", "error code to explain, e.g. ORDER_409")
  .argument("[dir]", "directory to scan", ".")
  .action((code: string, dir: string) => {
    const report = scan(resolveScanDir(dir));
    const row = findRow(report, code);
    if (!row) {
      console.error(
        `erroratlas: no registry entry and no throw sites for code "${code}" in ${report.meta.dir}`,
      );
      process.exitCode = 1;
      return;
    }
    console.log(`${row.code} — ${row.message ?? "(no message)"}`);
    console.log(
      `  httpStatus: ${row.httpStatus !== undefined ? row.httpStatus : "—"} · severity: ${row.severity ?? "—"} · status: ${row.status}`,
    );
    if (row.registeredIn) {
      console.log(
        `  registered at: ${row.registeredIn.file}:${row.registeredIn.line} (${row.registeredIn.source})`,
      );
    } else {
      console.log("  registered at: — (unregistered)");
    }
    console.log(`  throw sites (${row.usedIn.length}):`);
    for (const loc of row.usedIn) console.log(`    - ${loc}`);
    const attached = report.findings.filter((f) => f.key === row.code);
    if (attached.length === 0) {
      console.log("  findings: (none)");
    } else {
      console.log("  findings:");
      for (const f of attached) console.log(`    - ${f.id} [${f.severity}] ${f.title}`);
    }
  });

function findRow(report: ErrorAtlasReport, code: string): RegistryRow | undefined {
  const exact = report.registry.find((r) => r.code === code);
  if (exact) return exact;
  // case-insensitive fallback — only when it is unambiguous
  const lower = code.toLowerCase();
  const matches = report.registry.filter((r) => r.code.toLowerCase() === lower);
  return matches.length === 1 ? matches[0] : undefined;
}

program
  .command("audit")
  .description("scan, then exit 1 if any finding at severity >= --max-severity survives the baseline")
  .argument("[dir]", "directory to scan", ".")
  .option("--max-severity <level>", "severity that fails the gate: critical|high|medium|low|info", "high")
  .option("--baseline <file>", "baseline JSON (array of ids or {ids:[...]}) to exclude")
  .action((dir: string, opts: { maxSeverity?: string; baseline?: string }) => {
    const level = opts.maxSeverity ?? "high";
    if (!isSeverity(level)) failUsage(`invalid --max-severity "${level}" (use critical|high|medium|low|info)`);
    const gate = severityRank(level);
    const report = scan(resolveScanDir(dir));
    const baselineIds = new Set<string>(opts.baseline ? loadBaselineIds(opts.baseline) : []);
    const failing = report.findings.filter((f) => severityRank(f.severity) <= gate && !baselineIds.has(f.id));
    if (failing.length > 0) {
      console.log(findingsTable(report, failing).join("\n"));
      console.error(`\n✗ audit gate failed: ${failing.length} finding(s) at severity >= ${level}`);
      process.exitCode = 1;
      return;
    }
    const excluded = report.findings.filter((f) => severityRank(f.severity) <= gate && baselineIds.has(f.id)).length;
    const note = excluded > 0 ? ` (${excluded} excluded by baseline)` : "";
    console.log(
      `✓ audit passed: 0 finding(s) at severity >= ${level}${note} · ${report.stats.total} total finding(s) in report`,
    );
  });

program
  .command("baseline")
  .description("write the current finding ids as a baseline file")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "baseline output path", ".erroratlas-baseline.json")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const ids = report.findings.map((f) => f.id).sort();
    const outPath = resolveOutFile(opts.out ?? ".erroratlas-baseline.json");
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify({ ids }, null, 2)}\n`);
    console.log(`baseline written: ${outPath} (${ids.length} finding id(s))`);
  });

program
  .command("codegen")
  .description("generate a typed error-codes.ts module from the reconciled registry")
  .argument("[dir]", "directory to scan", ".")
  .option("--out <file>", "write error-codes.ts to this file instead of stdout")
  .action((dir: string, opts: { out?: string }) => {
    const report = scan(resolveScanDir(dir));
    const module = generateErrorCodesModule(report);
    if (opts.out) {
      const outPath = resolveOutFile(opts.out);
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, module);
      console.log(`error-codes.ts written: ${outPath}`);
    } else {
      process.stdout.write(module);
    }
  });

program
  .command("contract")
  .description(
    "build the client-facing API error contract (markdown doc / OpenAPI responses map / full JSON)",
  )
  .argument("[dir]", "directory to scan", ".")
  .option("--format <format>", "output format: md|openapi|json", "md")
  .option("--out <file>", "write the contract to this file instead of stdout")
  .action((dir: string, opts: { format?: string; out?: string }) => {
    const format = opts.format ?? "md";
    if (format !== "md" && format !== "openapi" && format !== "json") {
      failUsage(`invalid --format "${format}" (use md|openapi|json)`);
    }
    const report = scan(resolveScanDir(dir));
    const contract = buildContract(report);
    let artifact: string;
    let defaultName: string;
    if (format === "openapi") {
      artifact = `${JSON.stringify(contract.openapi, null, 2)}\n`;
      defaultName = "error-contract.openapi.json";
    } else if (format === "json") {
      artifact = `${JSON.stringify(contract, null, 2)}\n`;
      defaultName = "error-contract.json";
    } else {
      artifact = contract.markdown;
      defaultName = "error-contract.md";
    }
    if (opts.out) {
      let outPath = resolveOutFile(opts.out);
      try {
        if (statSync(outPath).isDirectory()) outPath = join(outPath, defaultName);
      } catch {
        // not an existing directory — use the path as given
      }
      mkdirSync(dirname(outPath), { recursive: true });
      writeFileSync(outPath, artifact);
      console.log(`error contract written: ${outPath}`);
    } else {
      process.stdout.write(artifact);
    }
  });

program
  .command("demo")
  .description("scan the bundled demo fixture and verify the golden counts (exit 1 on mismatch)")
  .action(() => {
    const fixture = resolveUserPath("fixtures/demo-app");
    let report: ErrorAtlasReport;
    try {
      report = scan(fixture);
    } catch (err) {
      console.error(`erroratlas demo: fixture scan failed — ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = 2;
      return;
    }
    for (const line of summaryLines(report)) console.log(line);
    console.log("");
    console.log(findingsTable(report).join("\n"));
    console.log("");
    console.log(registryTable(report).join("\n"));
    console.log("");

    const s = report.stats;
    const ok =
      s.total === GOLDEN.total &&
      s.bySeverity.critical === GOLDEN.critical &&
      s.bySeverity.high === GOLDEN.high &&
      s.bySeverity.medium === GOLDEN.medium &&
      s.bySeverity.low === GOLDEN.low &&
      s.bySeverity.info === GOLDEN.info &&
      s.codes.total === GOLDEN.codesTotal &&
      s.codes.registered === GOLDEN.registered &&
      s.codes.unregistered === GOLDEN.unregistered &&
      s.codes.dead === GOLDEN.dead &&
      s.codes.drifted === GOLDEN.drifted;

    if (ok) {
      console.log(
        `✓ golden counts verified — ${GOLDEN.total} findings (${GOLDEN.critical} critical / ${GOLDEN.high} high / ${GOLDEN.medium} medium / ${GOLDEN.low} low / ${GOLDEN.info} info) · ${GOLDEN.codesTotal} codes (${GOLDEN.registered} registered / ${GOLDEN.unregistered} unregistered / ${GOLDEN.dead} dead / ${GOLDEN.drifted} drifted)`,
      );
      process.exitCode = 0;
    } else {
      console.log(
        `✗ GOLDEN MISMATCH — expected ${GOLDEN.total} findings (${GOLDEN.critical}/${GOLDEN.high}/${GOLDEN.medium}/${GOLDEN.low}/${GOLDEN.info}) and ${GOLDEN.codesTotal} codes, ` +
          `got ${s.total} findings (${s.bySeverity.critical}/${s.bySeverity.high}/${s.bySeverity.medium}/${s.bySeverity.low}/${s.bySeverity.info}) and ${s.codes.total} codes. ` +
          `If you changed the engine, make fixtures/demo-app and the GOLDEN constant agree.`,
      );
      process.exitCode = 1;
    }
  });

async function main(): Promise<void> {
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    if (err instanceof CommanderError) {
      process.exitCode = err.code === "commander.helpDisplayed" || err.code === "commander.version" ? 0 : 2;
      return;
    }
    const message = err instanceof UsageError ? err.message : err instanceof Error ? err.message : String(err);
    console.error(`erroratlas: ${message}`);
    process.exitCode = 2;
  }
}

void main();
