import { readFileSync } from "node:fs";
import type { SiteKind, ThrowSite } from "../types";
import { isCodeLike } from "../rules";
import { makeLineOf, unescapeString } from "./text";
import type { WalkFile } from "../walk";

const SCAN_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

// ── throw/usage-site patterns ────────────────────────────────────────────────
// The first argument must be a string literal that looks like an error code.
// g1 = constructor/factory name, g2 = quote, g3 = code, g4 = quote, g5 = message
const RE_NEW =
  /\bnew\s+([A-Z][A-Za-z0-9_]*)\s*\(\s*(['"])([A-Za-z0-9_.\-/]+)\2(?:\s*,\s*(['"])((?:\\.|(?!\4).)*?)\4)?/g;
const RE_FACTORY =
  /\b(createError|boom|fail)\s*\(\s*(['"])([A-Za-z0-9_.\-/]+)\2(?:\s*,\s*(['"])((?:\\.|(?!\4).)*?)\4)?/g;
// Object-literal form: code: 'X' — only counted near a throw / error constructor.
const RE_CODE_PROP = /\bcode\s*:\s*(['"])([A-Za-z0-9_.\-/]+)\1/g;

const RE_THROW = /\bthrow\b/;
const RE_ERROR_CTOR = /\bnew\s+[A-Z][A-Za-z0-9_]*\s*\(/;
const RE_FACTORY_CALL = /\b(createError|boom|fail)\s*\(/;
const RE_MESSAGE_PROP = /\bmessage\s*:\s*(['"])((?:\\.|(?!\1).)*?)\1/;

/** How far (chars) a `message:` property may sit from the code literal. */
const PROXIMITY = 300;

export interface SitesScanResult {
  sites: Map<string, ThrowSite[]>;
  filesRead: Set<string>;
}

export function isSiteFile(rel: string): boolean {
  const dot = rel.lastIndexOf(".");
  if (dot <= rel.lastIndexOf("/")) return false; // no extension
  return SCAN_EXTS.has(rel.slice(dot).toLowerCase());
}

/** `message:` property within PROXIMITY chars after `fromIdx`. */
function messagePropAfter(text: string, fromIdx: number): string | undefined {
  const window = text.slice(fromIdx, fromIdx + PROXIMITY);
  const prop = RE_MESSAGE_PROP.exec(window);
  return prop && prop[2] !== undefined ? unescapeString(prop[2]) : undefined;
}

/**
 * Object-literal `code: 'X'` only counts when it sits within ~300 chars of a
 * `throw`, an error-constructor call or a factory call (before OR after).
 */
function codePropIsNearThrow(text: string, idx: number, len: number): boolean {
  const before = text.slice(Math.max(0, idx - PROXIMITY), idx);
  const after = text.slice(idx + len, idx + len + PROXIMITY);
  return (
    RE_THROW.test(before) ||
    RE_ERROR_CTOR.test(before) ||
    RE_FACTORY_CALL.test(before) ||
    RE_THROW.test(after)
  );
}

/**
 * Extract error-code THROW/USAGE sites from code files.
 * Regex-based (not AST): fast, dependency-free, deterministic. See docs/DOCS.md
 * §13 for the known limitations (comments, computed keys, dynamic codes).
 */
export function scanSites(files: WalkFile[]): SitesScanResult {
  const sites = new Map<string, ThrowSite[]>();
  const filesRead = new Set<string>();

  for (const f of files) {
    if (!isSiteFile(f.rel)) continue;
    let text: string;
    try {
      text = readFileSync(f.abs, "utf8");
    } catch {
      continue;
    }
    filesRead.add(f.rel);
    const lineOf = makeLineOf(text);
    const seen = new Set<string>();

    const add = (code: string, kind: SiteKind, idx: number, message?: string): void => {
      if (!isCodeLike(code)) return;
      const line = lineOf(idx);
      const dedupe = `${kind}|${code}|${f.rel}|${line}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      const arr = sites.get(code) ?? [];
      arr.push({ code, file: f.rel, line, message, kind });
      sites.set(code, arr);
    };

    for (const m of text.matchAll(RE_NEW)) {
      const code = m[3];
      if (!code) continue;
      const message = m[5] !== undefined && m[5] !== "" ? unescapeString(m[5]) : messagePropAfter(text, m.index ?? 0);
      add(code, "constructor", m.index ?? 0, message);
    }
    for (const m of text.matchAll(RE_FACTORY)) {
      const code = m[3];
      if (!code) continue;
      const message = m[5] !== undefined && m[5] !== "" ? unescapeString(m[5]) : messagePropAfter(text, m.index ?? 0);
      add(code, "factory", m.index ?? 0, message);
    }
    for (const m of text.matchAll(RE_CODE_PROP)) {
      const code = m[2];
      const idx = m.index ?? 0;
      if (!code) continue;
      if (!codePropIsNearThrow(text, idx, m[0].length)) continue;
      add(code, "code-prop", idx, messagePropAfter(text, idx + m[0].length));
    }
  }

  // deterministic site order within each code: file → line → kind
  for (const arr of sites.values()) {
    arr.sort((a, b) =>
      a.file === b.file
        ? a.line === b.line
          ? a.kind < b.kind
            ? -1
            : a.kind > b.kind
              ? 1
              : 0
          : a.line - b.line
        : a.file < b.file
          ? -1
          : 1,
    );
  }
  return { sites, filesRead };
}
