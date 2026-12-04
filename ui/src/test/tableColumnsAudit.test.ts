// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Static guard for the per-table column show/hide/reorder wiring.
 *
 * Every table renders its header, body, and footer cells by mapping the controller's
 * `visibleIds`, so a column the table never declares, a declared column with no `case`, or a
 * totals row that forgets a total drifts silently: the Columns panel omits it, the user's saved
 * order is ignored for it, and the totals-row colSpans stop matching the rendered header count.
 *
 * Tables are resolved one `useTableColumns` call at a time, so a cell dropped from one table of
 * a multi-table file (or a multi-component file that reuses the name `cols`) cannot hide behind
 * the other tables' cases.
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
const MEMO_DECL = /const (\w+)[^=\n]*=\s*useMemo/g;
const HOOK_DECL = /const (\w+)\s*=\s*useTableColumns\(\s*"([^"]+)",\s*(\w+)/g;

interface ColumnDef {
  readonly id: string;
  readonly locked: boolean;
  readonly secret: boolean;
}

interface HookDecl {
  readonly controllerVar: string;
  readonly tableId: string;
  readonly columnsVar: string;
  readonly index: number;
}

interface MapBlock {
  readonly controller: string;
  readonly section: "thead" | "tbody" | "tfoot";
  readonly ids: string[];
  /** Ids compared with `colId === "…"`, which some footers use instead of `case`. */
  readonly comparedIds: string[];
  readonly index: number;
}

interface TableWiring {
  readonly tableId: string;
  readonly controllerVar: string;
  readonly index: number;
  readonly end: number;
  readonly declared: ColumnDef[];
  readonly blocks: MapBlock[];
}

/** Every `const cols = useTableColumns("id", columns, …)` call, in source order. */
function hookDecls(source: string): HookDecl[] {
  return [...source.matchAll(HOOK_DECL)].map((match) => ({
    controllerVar: match[1] as string,
    tableId: match[2] as string,
    columnsVar: match[3] as string,
    index: match.index ?? 0,
  }));
}

/**
 * Every `<controller>.visibleIds.map((colId) => { switch (colId) … })` block with the column
 * ids it renders and the table section it sits in. Scoped to the map's own parentheses so
 * unrelated `switch` statements in the same file are not mistaken for column cases.
 */
function mapBlocks(source: string): MapBlock[] {
  const blocks: MapBlock[] = [];
  for (const map of source.matchAll(/(\w+)\.visibleIds\.map\(/g)) {
    const index = map.index ?? 0;
    const start = index + map[0].length;
    let depth = 1;
    let quote: string | null = null;
    let end = start;
    for (; end < source.length && depth > 0; end += 1) {
      const char = source[end];
      if (quote) {
        if (char === "\\") {
          end += 1;
        } else if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === '"' || char === "'" || char === "`") {
        quote = char;
      } else if (char === "(") {
        depth += 1;
      } else if (char === ")") {
        depth -= 1;
      }
    }
    const before = source.slice(0, index);
    const sectionStart = (tag: string) => before.lastIndexOf(`<${tag}`);
    const section = (["thead", "tfoot", "tbody"] as const).reduce((best, tag) =>
      sectionStart(tag) > sectionStart(best) ? tag : best,
    );
    const text = source.slice(index, end);
    blocks.push({
      controller: map[1] as string,
      section,
      ids: [...text.matchAll(/case "([^"]+)":/g)].map((match) => match[1] as string),
      comparedIds: [...text.matchAll(/colId === "([^"]+)"/g)].map((match) => match[1] as string),
      index,
    });
  }
  return blocks;
}

/**
 * Per table: its declared columns and its render blocks. A column def belongs to the nearest
 * preceding `const <var> = useMemo` and then to the first `useTableColumns` call after it that
 * takes that array; a render block belongs to the most recent hook call before it that owns
 * the controller variable.
 */
function tableWirings(source: string): TableWiring[] {
  const hooks = hookDecls(source);
  const blocks = mapBlocks(source);
  const memos = [...source.matchAll(MEMO_DECL)].map((match) => ({
    name: match[1] as string,
    index: match.index ?? 0,
  }));

  const declared = new Map<number, ColumnDef[]>();
  for (const match of source.matchAll(COLUMN_DEF)) {
    const index = match.index ?? 0;
    const owner = memos.filter((memo) => memo.index < index).pop();
    if (!owner) {
      continue;
    }
    const hook = hooks.find(
      (candidate) => candidate.columnsVar === owner.name && candidate.index > index,
    );
    if (!hook) {
      continue;
    }
    const lineEnd = source.indexOf("\n", index);
    const objectText = source.slice(index, lineEnd === -1 ? undefined : lineEnd);
    const defs = declared.get(hook.index) ?? [];
    defs.push({
      id: match[1] as string,
      locked: objectText.includes("locked: true"),
      secret: objectText.includes("secret: true"),
    });
    declared.set(hook.index, defs);
  }

  return hooks.map((hook) => {
    // A file can hold several components that all name their controller `cols`; a block belongs
    // to the last hook call before it that owns that controller variable.
    const next = hooks.find(
      (candidate) => candidate.controllerVar === hook.controllerVar && candidate.index > hook.index,
    );
    return {
      tableId: hook.tableId,
      controllerVar: hook.controllerVar,
      index: hook.index,
      end: next?.index ?? source.length,
      declared: declared.get(hook.index) ?? [],
      blocks: blocks.filter(
        (block) =>
          block.controller === hook.controllerVar &&
          block.index > hook.index &&
          block.index < (next?.index ?? Number.MAX_SAFE_INTEGER),
      ),
    };
  });
}

/** Column ids one table's footer renders a total for (`case` or `if (colId === …)`). */
function footerTotalIds(table: TableWiring): string[] {
  const ids = new Set<string>();
  for (const block of table.blocks) {
    if (block.section !== "tfoot") {
      continue;
    }
    for (const id of [...block.ids, ...block.comparedIds]) {
      ids.add(id);
    }
  }
  return [...ids];
}

/** Column ids this table passes to `leadingSpan`, or null when it makes no such call. */
function leadingSpanIds(source: string, table: TableWiring): string[] | null {
  const pattern = new RegExp(
    `leadingSpan\\(\\s*${table.controllerVar}\\.visibleIds,\\s*\\[([^\\]]*)\\]`,
  );
  const match = pattern.exec(source.slice(table.index, table.end));
  if (!match) {
    return null;
  }
  return [...(match[1] ?? "").matchAll(/"([^"]+)"/g)].map((id) => id[1] as string);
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

const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

describe("table column visibility and order wiring", () => {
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

  it("renders every declared column from the ordered visibleIds map, per table", () => {
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      const tables = tableWirings(source);
      expect(tables.length, `${path}: no useTableColumns calls parsed`).toBeGreaterThan(0);

      for (const table of tables) {
        const label = `${path}: ${table.tableId}`;
        const declaredIds = sorted(table.declared.map((def) => def.id));
        const header = table.blocks.filter((block) => block.section === "thead");
        const body = table.blocks.filter((block) => block.section === "tbody");

        expect(declaredIds.length, `${label}: no column defs parsed`).toBeGreaterThan(0);
        expect(header, `${label} needs exactly one header map`).toHaveLength(1);
        expect(body.length, `${label} needs a body map`).toBeGreaterThan(0);
        // The header must offer every declared column, and nothing else.
        expect(sorted(header[0]?.ids ?? []), `${label} header columns`).toEqual(declaredIds);
        // Every body row variant must render every declared column, and nothing else.
        for (const block of body) {
          expect(sorted(block.ids), `${label} body columns`).toEqual(declaredIds);
        }
        for (const block of table.blocks.filter((entry) => entry.section === "tfoot")) {
          for (const id of block.ids) {
            expect(declaredIds, `${label} footer renders ${id}`).toContain(id);
          }
        }
      }
    }
  });

  it("wires every table header to its own Manage Columns menu", () => {
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      for (const table of tableWirings(source)) {
        const header = table.blocks.find((block) => block.section === "thead");
        const label = `${path}: ${table.tableId}`;
        expect(header, `${label} needs a header map`).toBeDefined();
        // The handler must belong to this table's controller and sit on its header row.
        const pattern = new RegExp(
          `onContextMenu=\\{\\s*${table.controllerVar}\\.onHeaderContextMenu\\s*\\}`,
        );
        expect(
          pattern.test(source.slice(table.index, header?.index ?? table.end)),
          `${label} header row is missing its own Manage Columns menu`,
        ).toBe(true);
      }
    }
  });

  it("keeps secret-backed columns out of sort and export paths", () => {
    let secretColumns = 0;
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      const exported = tsvColumnIds(source);
      for (const table of tableWirings(source)) {
        for (const def of table.declared) {
          if (!def.secret) {
            continue;
          }
          secretColumns += 1;
          // `<SortableHeader` and its `column` prop may sit on different lines.
          expect(source).not.toMatch(
            new RegExp(`<SortableHeader[\\s\\S]{0,240}?column="${def.id}"`),
          );
          expect(exported.has(def.id), `${path}: ${def.id} must not be exported to TSV`).toBe(
            false,
          );
        }
      }
    }
    expect(secretColumns).toBe(2);
  });

  it("spans the totals label up to the first total in the user's order", () => {
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      for (const table of tableWirings(source)) {
        const totals = footerTotalIds(table);
        if (totals.length === 0) {
          continue;
        }
        const label = `${path}: ${table.tableId} totals label span`;
        expect(leadingSpanIds(source, table), `${label} has no leadingSpan call`).not.toBeNull();
        expect(sorted(leadingSpanIds(source, table) ?? []), label).toEqual(sorted(totals));
      }
    }
  });
});
