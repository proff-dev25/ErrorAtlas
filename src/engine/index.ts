import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { walk } from "./walk";
import { isSiteFile, scanSites } from "./scanners/sites";
import { isRegistryFile, scanRegistries } from "./scanners/registry";
import { applyRules } from "./rules";
import { getVersion } from "./reporter";
import { severityRank } from "./types";
import type {
  ErrorAtlasReport,
  Finding,
  RegistryEntry,
  RegistryRow,
  RegistryStatus,
  Severity,
  ThrowSite,
} from "./types";

function rowStatus(
  registered: boolean,
  siteList: ThrowSite[],
  findingIds: string[],
  byId: Map<string, Finding>,
): RegistryStatus {
  if (!registered) return "unregistered";
  if (siteList.length === 0) return "dead";
  const messages = new Set(siteList.map((s) => s.message ?? ""));
  if (siteList.length >= 2 && messages.size >= 2) return "drift";
  let worst: Severity | null = null;
  for (const id of findingIds) {
    const f = byId.get(id);
    if (f && (worst === null || severityRank(f.severity) < severityRank(worst))) worst = f.severity;
  }
  return worst ?? "pass";
}

function buildRegistryRows(
  sites: Map<string, ThrowSite[]>,
  entries: Map<string, RegistryEntry[]>,
  findings: Finding[],
): RegistryRow[] {
  const byId = new Map(findings.map((f) => [f.id, f]));
  const codes = [...new Set([...sites.keys(), ...entries.keys()])].sort();
  return codes.map((code) => {
    const entryList = [...(entries.get(code) ?? [])].sort((a, b) =>
      a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
    );
    const first = entryList[0];
    const siteList = sites.get(code) ?? [];
    const usedIn = [...new Set(siteList.map((s) => `${s.file}:${s.line}`))].sort();
    const findingIds = findings.filter((f) => f.key === code).map((f) => f.id);
    return {
      code,
      registered: first !== undefined,
      message: first ? first.message : siteList.find((s) => s.message)?.message,
      httpStatus: first?.httpStatus,
      severity: first?.severity,
      usedIn,
      registeredIn: first ? { file: first.file, line: first.line, source: first.source } : undefined,
      status: rowStatus(first !== undefined, siteList, findingIds, byId),
      findings: findingIds,
    };
  });
}

/**
 * scan(dir) → ErrorAtlasReport
 * Orchestrates: walk → scanners (sites + registries) → rules → registry rows → stats.
 * Deterministic: same input directory ⇒ same registry, findings, ids and order.
 * (meta.generatedAt is the only wall-clock field, by design.)
 */
export function scan(dirInput: string): ErrorAtlasReport {
  const dir = resolve(dirInput);
  if (!existsSync(dir)) throw new Error(`scan target does not exist: ${dir}`);
  const st = statSync(dir);
  if (!st.isDirectory()) throw new Error(`scan target is not a directory: ${dir}`);

  const files = walk(dir);

  const siteScan = scanSites(files);
  const registryScan = scanRegistries(files);

  const { findings } = applyRules({ sites: siteScan.sites, entries: registryScan.entries });
  const registry = buildRegistryRows(siteScan.sites, registryScan.entries, findings);

  const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  const byCode: Record<string, number> = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCode[f.code] = (byCode[f.code] ?? 0) + 1;
  }

  const registered = registry.filter((r) => r.registered).length;
  const dead = registry.filter((r) => r.status === "dead").length;
  const drifted = registry.filter((r) => r.status === "drift").length;

  return {
    meta: {
      tool: "erroratlas",
      version: getVersion(),
      generatedAt: new Date().toISOString(),
      dir,
      filesScanned: new Set([...siteScan.filesRead, ...registryScan.filesRead]).size,
    },
    registry,
    findings,
    stats: {
      total: findings.length,
      bySeverity,
      byCode,
      codes: {
        total: registry.length,
        registered,
        unregistered: registry.length - registered,
        dead,
        drifted,
      },
    },
  };
}

export { isSiteFile, isRegistryFile };
