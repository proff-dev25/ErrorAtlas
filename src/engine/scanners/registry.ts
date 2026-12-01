import { readFileSync } from "node:fs";
import type { RegistryEntry } from "../types";
import { isCodeLike } from "../rules";
import { escapeRe, findLine, makeLineOf, unescapeString } from "./text";
import type { WalkFile } from "../walk";

// ── which files count as registry sources ────────────────────────────────────
// JSON: errors.json, error-codes.json, errors/registry.json (exact names).
const RE_JSON_BASE = /^(?:errors|error-codes)\.json$/;
const RE_JSON_ERRORS_DIR = /(?:^|\/)errors\/registry\.json$/;
// TS: object-literal registries in files named errors*.ts / registry*.ts.
const RE_TS_BASE = /^(?:errors|registry)[A-Za-z0-9_.\-]*\.ts$/;

export function isRegistryFile(rel: string): boolean {
  const base = rel.slice(rel.lastIndexOf("/") + 1);
  return RE_JSON_BASE.test(base) || RE_JSON_ERRORS_DIR.test(rel) || RE_TS_BASE.test(base);
}

const RE_KNOWN_PROP = /\b(message|httpStatus|severity|code)\s*[:=]/;

interface EntryProps {
  message?: string;
  httpStatus?: number;
  severity?: string;
}

function propsFromBlock(block: string): EntryProps {
  const out: EntryProps = {};
  const msg = /\bmessage\s*:\s*(['"])((?:\\.|(?!\1).)*?)\1/.exec(block);
  if (msg && msg[2] !== undefined) out.message = unescapeString(msg[2]);
  const status = /\bhttpStatus\s*:\s*(\d{3})/.exec(block);
  if (status) out.httpStatus = Number(status[1]);
  const sev = /\bseverity\s*:\s*(['"])([A-Za-z]+)\1/.exec(block);
  if (sev && sev[2] !== undefined) out.severity = sev[2];
  return out;
}

function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}
function asNumber(v: unknown): number | undefined {
  return typeof v === "number" ? v : undefined;
}

/** JSON registries — parsed with JSON.parse; entry line found in the raw text. */
function scanJsonRegistry(f: WalkFile, text: string, out: RegistryEntry[]): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return; // unparseable registry — skip silently
  }
  const lineOf = makeLineOf(text);

  if (Array.isArray(parsed)) {
    // array form: [{ "code": "X", "message": "…", "httpStatus": 404 }, …]
    for (const item of parsed) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const code = rec.code;
      if (typeof code !== "string" || code === "") continue;
      out.push({
        code,
        message: asString(rec.message),
        httpStatus: asNumber(rec.httpStatus),
        severity: asString(rec.severity),
        file: f.rel,
        line: findLine(text, new RegExp(`"code"\\s*:\\s*"${escapeRe(code)}"`), lineOf),
        source: "json",
      });
    }
    return;
  }
  if (parsed && typeof parsed === "object") {
    // map form: { "CODE": { "message": "…", "httpStatus": 404 }, … }
    for (const [code, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const rec = val as Record<string, unknown>;
      out.push({
        code,
        message: asString(rec.message),
        httpStatus: asNumber(rec.httpStatus),
        severity: asString(rec.severity),
        file: f.rel,
        line: findLine(text, new RegExp(`"${escapeRe(code)}"\\s*:`), lineOf),
        source: "json",
      });
    }
  }
}

/**
 * TS-literal registries (errors*.ts / registry*.ts) — parsed with regex,
 * best-effort (see docs/DOCS.md §13). Two forms:
 *   map:   export const ERRORS = { USER_404: { message: "…", httpStatus: 404 } };
 *   array: export const ERRORS = [{ code: "USER_404", message: "…", httpStatus: 404 }];
 */
function scanTsRegistry(f: WalkFile, text: string, out: RegistryEntry[]): void {
  const lineOf = makeLineOf(text);
  const seen = new Set<string>();
  const push = (e: RegistryEntry): void => {
    const dedupe = `${e.code}|${e.line}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push(e);
  };

  // map form: KEY: { … } or "KEY": { … } — key must look like an error code and
  // the block must carry at least one known registry prop (kills switch/case noise).
  const mapRe = /(?:"([^"\\\n]+)"|([A-Za-z_$][A-Za-z0-9_$]*))\s*:\s*\{([^{}]*)\}/g;
  for (const m of text.matchAll(mapRe)) {
    const key = m[1] ?? m[2];
    const block = m[3] ?? "";
    if (!key || !isCodeLike(key)) continue;
    if (!RE_KNOWN_PROP.test(block)) continue;
    push({
      code: key,
      ...propsFromBlock(block),
      file: f.rel,
      line: lineOf(m.index ?? 0),
      source: "ts-literal",
    });
  }

  // array form: { code: "X", … } — flat object blocks carrying a code prop.
  const arrRe = /\{([^{}]*)\}/g;
  for (const m of text.matchAll(arrRe)) {
    const block = m[1] ?? "";
    const cm = /\bcode\s*:\s*(['"])([A-Za-z0-9_.\-/]+)\1/.exec(block);
    if (!cm || !cm[2]) continue;
    if (!isCodeLike(cm[2])) continue;
    push({
      code: cm[2],
      ...propsFromBlock(block),
      file: f.rel,
      line: lineOf(m.index ?? 0),
      source: "ts-literal",
    });
  }
}

export interface RegistryScanResult {
  entries: Map<string, RegistryEntry[]>;
  filesRead: Set<string>;
}

/**
 * Extract registry ENTRIES from the scanned files.
 * Deterministic: entries sorted per code by file → line.
 */
export function scanRegistries(files: WalkFile[]): RegistryScanResult {
  const entries = new Map<string, RegistryEntry[]>();
  const filesRead = new Set<string>();
  const found: RegistryEntry[] = [];

  for (const f of files) {
    if (!isRegistryFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    filesRead.add(f.rel);
    const base = f.rel.slice(f.rel.lastIndexOf("/") + 1);
    if (RE_TS_BASE.test(base)) scanTsRegistry(f, text, found);
    else scanJsonRegistry(f, text, found);
  }

  for (const e of found) {
    const arr = entries.get(e.code) ?? [];
    arr.push(e);
    entries.set(e.code, arr);
  }
  for (const arr of entries.values()) {
    arr.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  }
  return { entries, filesRead };
}
