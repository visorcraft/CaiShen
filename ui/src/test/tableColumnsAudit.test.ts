// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Static guard for the per-table column show/hide wiring.
 *
 * A table that renders a column it never declared (or declares a hideable column it never
 * gates) drifts silently: the Columns panel omits it, and the empty-row / totals-row colSpans
 * computed from `visibleCount` stop matching the rendered header count.
 */

function resolveComponentsDir(): string {
  let dir = process.cwd();
  for (let depth = 0; depth < 4; depth += 1) {
    for (const candidate of [
      join(dir, "src", "components"),
      join(dir, "ui", "src", "components"),
    ]) {
      if (existsSync(candidate)) {
        return candidate;
      }
    }
    dir = join(dir, "..");
  }
  throw new Error("could not locate src/components");
}

const COMPONENTS_DIR = resolveComponentsDir();

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return tsxFiles(path);
    }
    return path.endsWith(".tsx") ? [path] : [];
  });
}

/**
 * Column defs are written as one-line objects (`{ id: "x", label: t("...") }`); context-menu
 * entries put `id` and `label` on separate lines, so requiring them on one line keeps this
 * from picking up menu entries that share ids like "copy" or "edit".
 */
const COLUMN_DEF = /\{[ \t]*id:[ \t]*"([^"]+)",[ \t]*label:/g;

function declaredColumns(source: string): Map<string, { locked: boolean; defaultHidden: boolean }> {
  const declared = new Map<string, { locked: boolean; defaultHidden: boolean }>();
  for (const match of source.matchAll(COLUMN_DEF)) {
    const id = match[1] as string;
    const lineEnd = source.indexOf("\n", match.index ?? 0);
    const objectText = source.slice(match.index, lineEnd === -1 ? undefined : lineEnd);
    declared.set(id, {
      locked: objectText.includes("locked: true"),
      defaultHidden: objectText.includes("defaultHidden: true"),
    });
  }
  return declared;
}

function gateCounts(source: string): Map<string, number> {
  const gates = new Map<string, number>();
  for (const match of source.matchAll(/isVisible\("([^"]+)"\)/g)) {
    const id = match[1] as string;
    gates.set(id, (gates.get(id) ?? 0) + 1);
  }
  return gates;
}

function tsvColumnIds(source: string): Set<string> {
  const ids = new Set<string>();
  for (const match of source.matchAll(/TSV_COLUMN_IDS[^=]*=\s*\[([\s\S]*?)\]/g)) {
    for (const id of (match[1] ?? "").matchAll(/"([^"]+)"/g)) {
      ids.add(id[1] as string);
    }
  }
  return ids;
}

describe("table column visibility wiring", () => {
  const files = tsxFiles(COMPONENTS_DIR).filter((path) => {
    const source = readFileSync(path, "utf8");
    return source.includes("useTableColumns(") && !path.endsWith("TableColumns.tsx");
  });

  it("finds every wired table", () => {
    expect(files.length).toBeGreaterThanOrEqual(15);
  });

  it("uses a unique tableId per table", () => {
    const seen = new Map<string, string>();
    for (const path of files) {
      for (const match of readFileSync(path, "utf8").matchAll(/useTableColumns\("([^"]+)"/g)) {
        const tableId = match[1] as string;
        expect(seen.has(tableId), `duplicate tableId ${tableId}`).toBe(false);
        seen.set(tableId, path);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(23);
  });

  it("gates every declared hideable column and declares every gated column", () => {
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      const declared = declaredColumns(source);
      const gates = gateCounts(source);

      expect(declared.size, `${path}: no column defs parsed`).toBeGreaterThan(0);

      for (const [id, def] of declared) {
        if (def.locked) {
          continue;
        }
        // At least a header gate and a body-cell gate; two-row-variant tables gate more.
        expect(gates.get(id) ?? 0, `${path}: ${id} is declared but not gated`).toBeGreaterThanOrEqual(2);
      }
      for (const id of gates.keys()) {
        expect(declared.has(id), `${path}: ${id} is gated but never declared`).toBe(true);
      }
    }
  });

  it("keeps secret-backed columns opt-in and out of sort and export paths", () => {
    let secretColumns = 0;
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      const exported = tsvColumnIds(source);
      for (const [id, def] of declaredColumns(source)) {
        if (!def.defaultHidden) {
          continue;
        }
        secretColumns += 1;
        // `<SortableHeader` and its `column` prop may sit on different lines.
        expect(source).not.toMatch(new RegExp(`<SortableHeader[\\s\\S]{0,240}?column="${id}"`));
        expect(exported.has(id), `${path}: ${id} must not be exported to TSV`).toBe(false);
      }
    }
    expect(secretColumns).toBe(2);
  });
});
