import { useLedgerReadOnly } from "../LedgerWriteControls";
import { useScreenChrome } from "../ScreenHeader";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ClipboardEvent,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  formatInteger,
  formatInvalidPasteForInput,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { normalizeIpcError } from "@/ipc/client";
import type { StaticMessageId } from "@/i18n/keys";
import type { MinorUnitsString, StalenessCode } from "@/ipc/types";
import { copyPlainText } from "../ContextMenu";
import { isValidIsoCivilDate } from "../DateInputWithToday";
import { MaskedMoneyValue, usePrivacyMask, type MaskedMoneyValueProps } from "../MaskedValue";
import { normalizeStaleness, StalenessShapeIcon } from "../StalenessBadge";
import { useToast } from "../ToastProvider";
import { isHttpUrl, parseOptionalInt, parseStrictPointsInteger } from "../formHelpers";

export type SortDirection = "asc" | "desc";

export interface SheetSortState<K extends string> {
  sortCol: K;
  sortDir: SortDirection;
  toggleSort: (col: K) => void;
}

export function useSheetSort<K extends string>(
  defaultCol: K,
  defaultDir: SortDirection = "asc",
): SheetSortState<K> {
  const [sortCol, setSortCol] = useState<K>(defaultCol);
  const [sortDir, setSortDir] = useState<SortDirection>(defaultDir);

  const toggleSort = useCallback(
    (col: K) => {
      if (col === sortCol) {
        setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setSortCol(col);
        setSortDir("asc");
      }
    },
    [sortCol],
  );

  return { sortCol, sortDir, toggleSort };
}

export function isZeroMinorUnits(value: MinorUnitsString | null | undefined): boolean {
  if (!value) {
    return false;
  }
  const parsed = parseStrictBigInt(value);
  return parsed !== null && parsed === 0n;
}

export function sumMinorUnits(
  values: Iterable<MinorUnitsString | null | undefined>,
): MinorUnitsString {
  let total = 0n;
  for (const raw of values) {
    if (!raw) {
      continue;
    }
    const parsed = parseStrictBigInt(raw);
    if (parsed !== null) {
      total += parsed;
    }
  }
  return total.toString();
}

export function sumPositiveMinorUnits(
  values: Iterable<MinorUnitsString | null | undefined>,
): bigint {
  let total = 0n;
  for (const raw of values) {
    if (!raw) {
      continue;
    }
    const parsed = parseStrictBigInt(raw);
    if (parsed !== null && parsed > 0n) {
      total += parsed;
    }
  }
  return total;
}

/**
 * Exact BigInt portfolio share in basis points (0..10000 for 0.0%..100.0%),
 * rounded half-up. Returns null when `partMinor` is unknown/null/negative
 * or when `totalPositiveMinor <= 0n`.
 */
export function computeShareBps(
  partMinor: MinorUnitsString | null | undefined,
  totalPositiveMinor: bigint,
): number | null {
  if (!partMinor || totalPositiveMinor <= 0n) {
    return null;
  }
  const part = parseStrictBigInt(partMinor);
  if (part === null || part < 0n) {
    return null;
  }
  return Number((part * 10000n + totalPositiveMinor / 2n) / totalPositiveMinor);
}

/**
 * Formats basis points (e.g. 4250 -> "42.5%", 10000 -> "100.0%") using exact
 * integer arithmetic rounded half-up to 1 decimal place.
 */
export function formatSharePercent(
  bps: number | null | undefined,
  dash: string,
): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps) || bps < 0) {
    return dash;
  }
  const tenths = Math.floor((Math.trunc(bps) + 5) / 10);
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return `${whole}.${frac}%`;
}

function compareNullsLast<T>(
  left: T | null,
  right: T | null,
  comparePresent: (left: T, right: T) => number,
): number {
  if (left === null && right === null) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return comparePresent(left, right);
}

export function compareMinorUnits(
  a: MinorUnitsString | null | undefined,
  b: MinorUnitsString | null | undefined,
): number {
  const pa = a ? parseStrictBigInt(a) : null;
  const pb = b ? parseStrictBigInt(b) : null;
  return compareNullsLast(pa, pb, (left, right) => {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
}

export function compareNullableNumbers(
  a: number | null | undefined,
  b: number | null | undefined,
): number {
  const na = typeof a === "number" && Number.isFinite(a) ? a : null;
  const nb = typeof b === "number" && Number.isFinite(b) ? b : null;
  return compareNullsLast(na, nb, (left, right) => left - right);
}

export function compareStrings(
  a: string | null | undefined,
  b: string | null | undefined,
  collator: Intl.Collator,
): number {
  const sa = (a ?? "").trim();
  const sb = (b ?? "").trim();
  return compareNullsLast(sa || null, sb || null, (left, right) => collator.compare(left, right));
}

export type SheetColumnJumpTarget = "first" | "last" | "page-up" | "page-down";

type SheetFocusMove = 0 | 1 | -1 | SheetColumnJumpTarget;
type SheetFocusMode = "edit" | "focus";
type InlineCommitSource = "keyboard" | "blur";

function activateSheetCell(target: HTMLElement): void {
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) {
    target.focus();
    if (target instanceof HTMLInputElement) {
      target.select();
    }
  } else if (target instanceof HTMLButtonElement && !target.disabled) {
    target.click();
  } else {
    target.focus();
  }
}

function placeSheetFocus(target: HTMLElement, mode: SheetFocusMode): void {
  if (mode === "edit") {
    activateSheetCell(target);
    return;
  }
  target.focus();
}

function enabledSheetColumnCells(tableEl: HTMLElement, sheetCol: string): HTMLElement[] {
  const escapedCol = sheetCol.replace(/"/g, '\\"');
  return Array.from(
    tableEl.querySelectorAll<HTMLElement>(`[data-sheet-col="${escapedCol}"]`),
  ).filter((el) => !isDisabledSheetControl(el));
}

/**
 * Maps power-user spreadsheet navigation shortcuts to a column jump target:
 * - `Ctrl+Home` / `Cmd+Home` -> `"first"`
 * - `Ctrl+End` / `Cmd+End` -> `"last"`
 * - `PageUp` -> `"page-up"`
 * - `PageDown` -> `"page-down"`
 * Plain `Home`/`End` (without Ctrl/Cmd) return `null` so normal text cursor movement is preserved.
 */
export function getSheetColumnJumpTarget(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): SheetColumnJumpTarget | null {
  if (e.altKey || e.shiftKey) {
    return null;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Home") {
    return "first";
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "End") {
    return "last";
  }
  if (!e.ctrlKey && !e.metaKey && e.key === "PageUp") {
    return "page-up";
  }
  if (!e.ctrlKey && !e.metaKey && e.key === "PageDown") {
    return "page-down";
  }
  return null;
}

/** Rows PageUp and PageDown move inside one spreadsheet column. */
const SHEET_PAGE_JUMP_ROWS = 10;

function resolveColumnJumpTarget(
  current: HTMLElement | null,
  target: SheetColumnJumpTarget,
  pageStep = SHEET_PAGE_JUMP_ROWS,
): HTMLElement | null {
  if (!current) {
    return null;
  }
  const tableEl = current.closest<HTMLElement>("[data-spreadsheet-table]");
  const sheetCol = current.dataset.sheetCol;
  if (!tableEl || !sheetCol) {
    return null;
  }

  const all = enabledSheetColumnCells(tableEl, sheetCol);
  if (all.length === 0) {
    return null;
  }

  const currentIdx = all.indexOf(current);
  const resolvedIdx =
    currentIdx !== -1
      ? currentIdx
      : current.dataset.sheetRow !== undefined
        ? all.findIndex((el) => el.dataset.sheetRow === current.dataset.sheetRow)
        : -1;

  const step = Math.max(1, Math.trunc(pageStep));
  let nextIdx: number;
  if (target === "first") {
    nextIdx = 0;
  } else if (target === "last") {
    nextIdx = all.length - 1;
  } else if (target === "page-up") {
    const base = resolvedIdx !== -1 ? resolvedIdx : 0;
    nextIdx = Math.max(0, base - step);
  } else {
    const base = resolvedIdx !== -1 ? resolvedIdx : 0;
    nextIdx = Math.min(all.length - 1, base + step);
  }

  return all[nextIdx] ?? null;
}

function columnJumpStaysPut(currentEl: HTMLElement | null, move: SheetFocusMove): boolean {
  if (typeof move !== "string" || !currentEl) {
    return false;
  }
  return resolveColumnJumpTarget(currentEl, move) === currentEl;
}

/**
 * Jumps keyboard focus within the same `data-sheet-col` column inside the
 * enclosing `[data-spreadsheet-table]` container:
 * - `"first"`: first row's matching cell
 * - `"last"`: last row's matching cell
 * - `"page-up"` / `"page-down"`: up or down by `pageStep` rows (default SHEET_PAGE_JUMP_ROWS), clamped
 */
export function focusCellInColumn(
  current: HTMLElement | null,
  target: SheetColumnJumpTarget,
  pageStep = SHEET_PAGE_JUMP_ROWS,
  mode: SheetFocusMode = "edit",
): HTMLElement | null {
  const dest = resolveColumnJumpTarget(current, target, pageStep);
  if (!dest) {
    return null;
  }
  // The editing input is about to unmount when the jump lands on itself.
  if (dest === current) {
    if (mode === "focus") {
      dest.focus();
      return dest;
    }
    return null;
  }
  placeSheetFocus(dest, mode);
  return dest;
}

function isDisabledSheetControl(el: HTMLElement): boolean {
  return (
    (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) && el.disabled
  );
}

function resolveVerticalTarget(
  tableEl: HTMLElement | null,
  sheetCol: string,
  fromRowIndex: number | undefined,
  direction: 1 | -1,
): HTMLElement | null {
  if (!tableEl || typeof fromRowIndex !== "number") {
    return null;
  }
  const all = enabledSheetColumnCells(tableEl, sheetCol);
  const idx = all.findIndex((el) => Number(el.dataset.sheetRow) === fromRowIndex);
  return idx === -1 ? null : (all[idx + direction] ?? null);
}

/** Resolve before the editor input is disabled by an in-flight save. */
function resolveSheetFocusTarget(
  tableEl: HTMLElement | null,
  currentEl: HTMLElement | null,
  sheetCol: string,
  rowIndex: number | undefined,
  move: SheetFocusMove,
): HTMLElement | null {
  if (move === 0) {
    return null;
  }
  if (move === 1 || move === -1) {
    return resolveVerticalTarget(tableEl, sheetCol, rowIndex, move);
  }
  const dest = resolveColumnJumpTarget(currentEl, move);
  if (!dest || dest === currentEl) {
    return null;
  }
  return dest;
}

function exitInlineEdit(args: {
  source: InlineCommitSource;
  cell: HTMLElement | null;
  setEditing: (next: boolean) => void;
  armTriggerRestore: () => void;
  destination: HTMLElement | null;
}): void {
  args.setEditing(false);
  if (args.source !== "keyboard" || !args.cell?.isConnected) {
    return;
  }
  const active = document.activeElement;
  if (active && active !== document.body && !args.cell.contains(active)) {
    return;
  }
  const destination = args.destination;
  if (!destination?.isConnected || isDisabledSheetControl(destination)) {
    args.armTriggerRestore();
    return;
  }
  placeSheetFocus(destination, "edit");
}

function handleInlineCellKeyDown(
  e: KeyboardEvent<HTMLInputElement>,
  options: {
    enterAdvancesRow: boolean;
    skipNextBlurRef: { current: boolean };
    commit: (move: SheetFocusMove, source: InlineCommitSource) => Promise<void>;
    cancelEdit: () => void;
  },
): void {
  const jumpTarget = getSheetColumnJumpTarget(e);
  if (jumpTarget) {
    e.preventDefault();
    options.skipNextBlurRef.current = true;
    void options.commit(jumpTarget, "keyboard");
    return;
  }
  if (e.key === "Enter") {
    e.preventDefault();
    options.skipNextBlurRef.current = true;
    const move = options.enterAdvancesRow ? (e.shiftKey ? -1 : 1) : 0;
    void options.commit(move, "keyboard");
  } else if (e.key === "Escape") {
    e.preventDefault();
    options.skipNextBlurRef.current = true;
    options.cancelEdit();
  } else if (e.key === "ArrowDown" && options.enterAdvancesRow) {
    e.preventDefault();
    options.skipNextBlurRef.current = true;
    void options.commit(1, "keyboard");
  } else if (e.key === "ArrowUp" && options.enterAdvancesRow) {
    e.preventDefault();
    options.skipNextBlurRef.current = true;
    void options.commit(-1, "keyboard");
  }
}

function handleTriggerCellKeyDown(
  e: KeyboardEvent<HTMLButtonElement>,
  startEdit: () => void,
): void {
  if (e.key === "F2" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    e.preventDefault();
    startEdit();
    return;
  }
  if (
    (e.key === "ArrowDown" || e.key === "ArrowUp") &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey
  ) {
    e.preventDefault();
    const sheetCol = e.currentTarget.dataset.sheetCol;
    if (!sheetCol) {
      return;
    }
    const rowRaw = e.currentTarget.dataset.sheetRow;
    advanceSheetFocus(
      e.currentTarget.closest<HTMLElement>("[data-spreadsheet-table]"),
      sheetCol,
      rowRaw === undefined ? undefined : Number(rowRaw),
      e.key === "ArrowDown" ? 1 : -1,
      "focus",
    );
    return;
  }
  const jumpTarget = getSheetColumnJumpTarget(e);
  if (jumpTarget) {
    e.preventDefault();
    focusCellInColumn(e.currentTarget, jumpTarget, SHEET_PAGE_JUMP_ROWS, "focus");
  }
}

/**
 * Advances keyboard focus vertically down (or up) to the next row's cell
 * with the same `data-sheet-col` inside the enclosing spreadsheet table.
 */
export function advanceSheetFocus(
  tableEl: HTMLElement | null,
  sheetCol: string,
  fromRowIndex: number | undefined,
  direction: 1 | -1 = 1,
  mode: SheetFocusMode = "edit",
): boolean {
  const target = resolveVerticalTarget(tableEl, sheetCol, fromRowIndex, direction);
  if (!target) {
    return false;
  }
  placeSheetFocus(target, mode);
  return true;
}

export { MaskedMoneyValue, type MaskedMoneyValueProps };

type CellSaveState = "idle" | "saving" | "error";

export interface CellSaveFlashState {
  saved: boolean;
  triggerSaved: () => void;
  clearSaved: () => void;
}

/**
 * Reusable micro-flash hook for inline spreadsheet cells.
 * Marks a cell as saved for `durationMs` (default 900ms) with clean timer
 * teardown on unmount and safe re-triggering.
 */
export function useCellSaveFlash(durationMs = 900): CellSaveFlashState {
  const [saved, setSaved] = useState(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const clearSaved = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (mountedRef.current) {
      setSaved(false);
    }
  }, []);

  const triggerSaved = useCallback(() => {
    if (!mountedRef.current) {
      return;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setSaved(true);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      if (mountedRef.current) {
        setSaved(false);
      }
    }, durationMs);
  }, [durationMs]);

  return { saved, triggerSaved, clearSaved };
}

function useInlineCellFocus<Input extends HTMLInputElement | HTMLSelectElement = HTMLInputElement>() {
  const inputRef = useRef<Input | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const cellRef = useRef<HTMLDivElement | null>(null);
  const skipNextBlurRef = useRef(false);
  const restoreTriggerFocusRef = useRef(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (editing) {
      restoreTriggerFocusRef.current = false;
      const input = inputRef.current;
      if (input) {
        input.focus();
        if (input instanceof HTMLInputElement) input.select();
      }
      return;
    }
    if (!restoreTriggerFocusRef.current) {
      return;
    }
    restoreTriggerFocusRef.current = false;
    const cell = cellRef.current;
    const trigger = triggerRef.current;
    if (!cell?.isConnected || !trigger?.isConnected || trigger.disabled) {
      return;
    }
    const active = document.activeElement;
    if (active && active !== document.body && !cell.contains(active)) {
      return;
    }
    trigger.focus();
  }, [editing]);

  const armTriggerRestore = useCallback(() => {
    restoreTriggerFocusRef.current = true;
  }, []);

  const disarmTriggerRestore = useCallback(() => {
    restoreTriggerFocusRef.current = false;
  }, []);

  return {
    editing,
    setEditing,
    inputRef,
    triggerRef,
    cellRef,
    skipNextBlurRef,
    armTriggerRestore,
    disarmTriggerRestore,
  };
}

const SHEET_PASTE = "caishen:sheet-paste";
const INLINE_TRIGGER_SELECTOR = ".spreadsheet-inline-trigger:not(:disabled)";
const SHEET_INPUT_SELECTOR = "input, textarea, select, [contenteditable='true']";

function useSheetPaste(
  cellRef: RefObject<HTMLDivElement | null>,
  onPaste: (text: string) => void,
) {
  useEffect(() => {
    const cell = cellRef.current;
    const handlePaste = (event: Event) => {
      const text = (event as CustomEvent<{ text: string }>).detail?.text;
      if (typeof text === "string") {
        onPaste(text);
      }
    };
    cell?.addEventListener(SHEET_PASTE, handlePaste);
    return () => cell?.removeEventListener(SHEET_PASTE, handlePaste);
  }, [cellRef, onPaste]);
}

export interface InlineMoneyCellProps {
  valueMinor: MinorUnitsString | null | undefined;
  currency: string;
  scale: number;
  ariaLabel: string;
  onSave: (nextMinor: MinorUnitsString | null, expectedVersion?: number) => Promise<void | boolean>;
  allowEmpty?: boolean;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  sheetCol?: string;
  rowIndex?: number;
  testId?: string;
  disabled?: boolean;
  placeholder?: string;
}

/**
 * High-speed Excel-style inline currency cell:
 * - Renders formatted money (or `••••` when masked, revealing on hover/focus)
 * - Click / Enter opens a right-aligned monospace `<input>`
 * - Sanitizes pasted amounts (rejects multi-cell pastes cleanly)
 * - Enter saves and advances down; Shift+Enter saves and advances up
 * - F2 or click edits; arrow and page jumps from the trigger only move focus
 * - Blur saves if dirty; Escape reverts cleanly
 */
export const InlineMoneyCell = memo(function InlineMoneyCell({
  valueMinor,
  currency,
  scale,
  ariaLabel,
  onSave,
  allowEmpty = true,
  maskAmounts = false,
  enterAdvancesRow = true,
  sheetCol = "balance",
  rowIndex,
  testId,
  disabled: disabledProp = false,
  placeholder,
}: InlineMoneyCellProps) {
  const readOnly = useLedgerReadOnly();
  const disabled = readOnly || disabledProp;
  const { locale, t, formatMoney, formatError } = useI18n();
  const { allowPeek } = usePrivacyMask();
  const errorId = useId();
  const [draft, setDraft] = useState("");
  const [saveState, setSaveState] = useState<CellSaveState>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const editBaselineRef = useRef<{ valueMinor: typeof valueMinor; scale: number; onSave: typeof onSave } | null>(null);
  const savingRef = useRef(false);
  const { saved, triggerSaved, clearSaved } = useCellSaveFlash();
  const {
    editing,
    setEditing,
    inputRef,
    triggerRef,
    cellRef,
    skipNextBlurRef,
    armTriggerRestore,
    disarmTriggerRestore,
  } = useInlineCellFocus();

  const baselineEditable = minorUnitsToEditableString(valueMinor, scale);
  const formattedDisplay = formatMoney(valueMinor, currency, scale);
  const strictNoPeek = maskAmounts && !allowPeek;
  const [draftEdited, setDraftEdited] = useState(false);

  const maskKey = `${maskAmounts}:${allowPeek}:${editing}`;
  const [prevMaskKey, setPrevMaskKey] = useState(maskKey);
  if (prevMaskKey !== maskKey) {
    setPrevMaskKey(maskKey);
    if (revealed) {
      setRevealed(false);
    }
    if (editing && strictNoPeek && !draftEdited && draft !== "") {
      setDraft("");
    }
  }
  const effectiveRevealed = maskAmounts && allowPeek && !editing && revealed && prevMaskKey === maskKey;
  const displayedDraft = editing && strictNoPeek && !draftEdited ? "" : draft;

  const startEdit = useCallback((text?: string) => {
    if (disabled || editing || saveState === "saving") {
      return;
    }
    setRevealed(false);
    skipNextBlurRef.current = false;
    editBaselineRef.current = { valueMinor, scale, onSave };
    clearSaved();
    setErrorText(null);
    setSaveState("idle");
    if (text !== undefined) {
      setDraft(text);
      setDraftEdited(true);
    } else if (strictNoPeek) {
      setDraft("");
      setDraftEdited(false);
    } else {
      setDraft(baselineEditable);
      setDraftEdited(false);
    }
    setEditing(true);
  }, [baselineEditable, clearSaved, disabled, editing, onSave, saveState, scale, strictNoPeek, valueMinor]);

  const cancelEdit = useCallback(() => {
    editBaselineRef.current = null;
    armTriggerRestore();
    clearSaved();
    setEditing(false);
    setDraft(strictNoPeek ? "" : baselineEditable);
    setDraftEdited(false);
    setErrorText(null);
    setSaveState("idle");
  }, [armTriggerRestore, baselineEditable, clearSaved, strictNoPeek]);

  const commit = useCallback(
    async (move: SheetFocusMove, source: InlineCommitSource) => {
      if (savingRef.current) return;
      if (source === "blur") {
        disarmTriggerRestore();
      }
      const tableEl = cellRef.current?.closest<HTMLElement>("[data-spreadsheet-table]") ?? null;
      const currentEl = inputRef.current;
      const keyboardDestination =
        source === "keyboard"
          ? resolveSheetFocusTarget(tableEl, currentEl, sheetCol, rowIndex, move)
          : null;
      const finish = (advance: boolean) => {
        editBaselineRef.current = null;
        setDraftEdited(false);
        setErrorText(null);
        setSaveState("idle");
        exitInlineEdit({
          source,
          cell: cellRef.current,
          setEditing,
          armTriggerRestore,
          destination: advance ? keyboardDestination : null,
        });
      };
      const trimmed = displayedDraft.trim();
      const baseline = editBaselineRef.current ?? { valueMinor, scale, onSave };

      // Untouched replacement editor in strict no_peek mode preserves saved value cleanly
      if (strictNoPeek && !draftEdited && trimmed === "") {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }

      // Determine target minor units
      let nextMinor: MinorUnitsString | null;
      if (!trimmed) {
        if (!allowEmpty) {
          setSaveState("error");
          setErrorText(t("register-invalid-money"));
          return;
        }
        nextMinor = null;
      } else {
        const parsed = parseBalanceExpressionToMinor(displayedDraft, baseline.scale, locale);
        if (!parsed.ok) {
          setSaveState("error");
          setErrorText(
            parsed.multiCell
              ? t("register-invalid-money-multicell")
              : parsed.error === "overflow"
                ? formatError("money_overflow")
                : t("register-invalid-money"),
          );
          return;
        }
        nextMinor = parsed.minor.toString();
      }

      const originalMinor = baseline.valueMinor;
      const currentCanonical =
        originalMinor === null || originalMinor === undefined || originalMinor.trim() === ""
          ? null
          : (parseStrictBigInt(originalMinor)?.toString() ?? originalMinor.trim());

      if (nextMinor === currentCanonical) {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }

      savingRef.current = true;
      setSaveState("saving");
      setErrorText(null);
      try {
        const result = await baseline.onSave(nextMinor);
        if (result === false) {
          finish(false);
          return;
        }
        triggerSaved();
        finish(true);
      } catch (err) {
        clearSaved();
        const normalized = normalizeIpcError(err);
        if (normalized.code === "conflict") {
          finish(false);
          return;
        }
        setSaveState("error");
        setErrorText(formatError(normalized.code));
      } finally {
        savingRef.current = false;
      }
    },
    [
      allowEmpty,
      armTriggerRestore,
      clearSaved,
      disarmTriggerRestore,
      displayedDraft,
      draftEdited,
      formatError,
      locale,
      onSave,
      rowIndex,
      scale,
      sheetCol,
      strictNoPeek,
      t,
      triggerSaved,
      valueMinor,
    ],
  );

  const applyPaste = useCallback((pasted: string, openEditor: boolean) => {
    const sanitized = trySanitizeMoneyInput(pasted, locale);
    const validExpression =
      !sanitized.ok &&
      sanitized.reason !== "multi_cell" &&
      parseBalanceExpressionToMinor(pasted, scale, locale).ok;
    const valid = sanitized.ok || validExpression || pasted === "";
    if (openEditor) {
      const draft = sanitized.ok ? sanitized.value : valid ? pasted.trim() : formatInvalidPasteForInput(pasted);
      startEdit(draft);
    }
    if (valid) {
      return false;
    }
    setDraft(formatInvalidPasteForInput(pasted));
    setDraftEdited(true);
    setSaveState("error");
    setErrorText(t(sanitized.reason === "multi_cell"
      ? "register-invalid-money-multicell"
      : "register-invalid-money"));
    return true;
  }, [locale, scale, startEdit, t]);

  useSheetPaste(cellRef, (pasted) => {
    if (!disabled && !editing && saveState !== "saving") {
      applyPaste(pasted, true);
    }
  });

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData?.getData("text/plain") || e.clipboardData?.getData("text");
    if (pasted && applyPaste(pasted, false)) {
      e.preventDefault();
    }
  };

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      handleInlineCellKeyDown(e, {
        enterAdvancesRow,
        skipNextBlurRef,
        commit,
        cancelEdit,
      });
    },
    [cancelEdit, commit, enterAdvancesRow],
  );

  const handleBlur = useCallback(() => {
    if (skipNextBlurRef.current) {
      skipNextBlurRef.current = false;
      return;
    }
    void commit(0, "blur");
  }, [commit]);

  const hasMoneyValue =
    valueMinor !== null && valueMinor !== undefined && valueMinor.trim() !== "";
  const showMaskedDots =
    maskAmounts &&
    (!allowPeek || !effectiveRevealed) &&
    hasMoneyValue;

  return (
    <div
      ref={cellRef}
      className={
        saveState === "error"
          ? "spreadsheet-cell--inline spreadsheet-cell--error"
          : saveState === "saving"
            ? "spreadsheet-cell--inline spreadsheet-cell--saving"
            : saved
              ? "spreadsheet-cell--inline spreadsheet-cell--saved"
              : "spreadsheet-cell--inline"
      }
      data-cell-saved={saved ? "true" : undefined}
      title={errorText ?? undefined}
    >
      {editing && !readOnly ? (
        <>
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            className="spreadsheet-inline-input spreadsheet-inline-input--num mono-num"
            aria-label={ariaLabel}
            aria-invalid={saveState === "error" ? true : undefined}
            aria-describedby={errorText ? errorId : undefined}
            placeholder={
              strictNoPeek && !draftEdited
                ? "••••"
                : (placeholder ?? (scale <= 0 ? "0" : `0.${"0".repeat(Math.min(scale, 2))}`))
            }
            title={t("balance-expression-hint")}
            value={displayedDraft}
            disabled={saveState === "saving"}
            data-sheet-col={sheetCol}
            data-sheet-row={rowIndex}
            data-testid={testId ? `${testId}-input` : undefined}
            onChange={(e) => {
              setDraft(e.target.value);
              setDraftEdited(true);
              if (saveState === "error") {
                setSaveState("idle");
                setErrorText(null);
              }
            }}
            onPaste={handlePaste}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={handleKeyDown}
            onBlur={handleBlur}
          />
          {!maskAmounts && (() => {
            const exprRes = parseBalanceExpressionToMinor(displayedDraft, scale, locale);
            if (!exprRes.ok || !exprRes.isExpression) {
              return null;
            }
            return (
              <span
                className="balance-expr-preview mono-num"
                data-testid={testId ? `${testId}-preview` : undefined}
                aria-live="polite"
              >
                {t("balance-expression-preview", {
                  value: formatMoney(exprRes.minor.toString(), currency, scale),
                })}
              </span>
            );
          })()}
        </>
      ) : (
        <button
          type="button"
          className={
            maskAmounts && hasMoneyValue
              ? "spreadsheet-inline-trigger spreadsheet-inline-trigger--num mono-num amount-masked"
              : "spreadsheet-inline-trigger spreadsheet-inline-trigger--num mono-num"
          }
          aria-label={ariaLabel}
          disabled={disabled}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-masked={maskAmounts ? "true" : undefined}
          data-mask-dots={showMaskedDots ? "true" : undefined}
          data-mask-no-peek={maskAmounts && !allowPeek ? "true" : undefined}
          data-testid={testId}
          ref={triggerRef}
          onClick={() => startEdit()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          onKeyDown={(e) => handleTriggerCellKeyDown(e, startEdit)}
          onMouseEnter={maskAmounts && allowPeek ? () => setRevealed(true) : undefined}
          onMouseLeave={() => setRevealed(false)}
          onFocus={maskAmounts && allowPeek ? () => setRevealed(true) : undefined}
          onBlur={() => setRevealed(false)}
        >
          <span>{showMaskedDots ? "••••" : formattedDisplay}</span>
          {saveState === "saving" && (
            <span className="spreadsheet-cell-indicator" aria-live="polite">
              {t("sheet-saving")}
            </span>
          )}
        </button>
      )}
      {saved && !editing && (
        <span className="spreadsheet-saved-mark spreadsheet-saved-mark--left" aria-hidden="true">
          ✓
        </span>
      )}
      {errorText && (
        <span id={errorId} className="spreadsheet-cell-error-msg" role="alert">
          {errorText}
        </span>
      )}
    </div>
  );
});

export interface InlineIntegerCellProps {
  value: string | number | null | undefined;
  ariaLabel: string;
  onSave: (nextValue: string | null) => Promise<void | boolean>;
  /** `"points"` uses signed i64 strict points parser; `"nonneg-int"` uses non-negative JS safe int (e.g. odometer). */
  mode?: "points" | "nonneg-int";
  allowEmpty?: boolean;
  suffix?: string;
  maskAmounts?: boolean;
  enterAdvancesRow?: boolean;
  sheetCol?: string;
  rowIndex?: number;
  testId?: string;
  disabled?: boolean;
  placeholder?: string;
}

/**
 * High-speed Excel-style inline integer cell (for Loyalty points & Vehicle odometer).
 */
export const InlineIntegerCell = memo(function InlineIntegerCell({
  value,
  ariaLabel,
  onSave,
  mode = "points",
  allowEmpty = true,
  suffix,
  maskAmounts = false,
  enterAdvancesRow = true,
  sheetCol = "balance",
  rowIndex,
  testId,
  disabled: disabledProp = false,
  placeholder,
}: InlineIntegerCellProps) {
  const readOnly = useLedgerReadOnly();
  const disabled = readOnly || disabledProp;
  const { locale, t, formatError } = useI18n();
  const { allowPeek } = usePrivacyMask();
  const errorId = useId();
  const [draft, setDraft] = useState("");
  const [saveState, setSaveState] = useState<CellSaveState>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const { saved, triggerSaved, clearSaved } = useCellSaveFlash();
  const {
    editing,
    setEditing,
    inputRef,
    triggerRef,
    cellRef,
    skipNextBlurRef,
    armTriggerRestore,
    disarmTriggerRestore,
  } = useInlineCellFocus();

  const baselineStr =
    value === null || value === undefined ? "" : String(value).trim();
  const formattedDisplay = baselineStr
    ? `${formatInteger(locale, baselineStr)}${suffix ? ` ${suffix}` : ""}`
    : t("balance-unknown-dash");
  const strictNoPeek = maskAmounts && !allowPeek;
  const [draftEdited, setDraftEdited] = useState(false);

  const maskKey = `${maskAmounts}:${allowPeek}:${editing}`;
  const [prevMaskKey, setPrevMaskKey] = useState(maskKey);
  if (prevMaskKey !== maskKey) {
    setPrevMaskKey(maskKey);
    if (revealed) {
      setRevealed(false);
    }
    if (editing && strictNoPeek && !draftEdited && draft !== "") {
      setDraft("");
    }
  }
  const effectiveRevealed = maskAmounts && allowPeek && !editing && revealed && prevMaskKey === maskKey;
  const displayedDraft = editing && strictNoPeek && !draftEdited ? "" : draft;

  const startEdit = useCallback((text?: string) => {
    if (disabled || editing || saveState === "saving") {
      return;
    }
    setRevealed(false);
    skipNextBlurRef.current = false;
    clearSaved();
    setErrorText(null);
    setSaveState("idle");
    if (text !== undefined) {
      setDraft(text);
      setDraftEdited(true);
    } else if (strictNoPeek) {
      setDraft("");
      setDraftEdited(false);
    } else {
      setDraft(baselineStr);
      setDraftEdited(false);
    }
    setEditing(true);
  }, [baselineStr, clearSaved, disabled, editing, saveState, strictNoPeek]);
  useSheetPaste(cellRef, startEdit);

  const cancelEdit = useCallback(() => {
    armTriggerRestore();
    clearSaved();
    setEditing(false);
    setDraft(strictNoPeek ? "" : baselineStr);
    setDraftEdited(false);
    setErrorText(null);
    setSaveState("idle");
  }, [armTriggerRestore, baselineStr, clearSaved, strictNoPeek]);

  const commit = useCallback(
    async (move: SheetFocusMove, source: InlineCommitSource) => {
      if (source === "blur") {
        disarmTriggerRestore();
      }
      const tableEl = cellRef.current?.closest<HTMLElement>("[data-spreadsheet-table]") ?? null;
      const currentEl = inputRef.current;
      const keyboardDestination =
        source === "keyboard"
          ? resolveSheetFocusTarget(tableEl, currentEl, sheetCol, rowIndex, move)
          : null;
      const finish = (advance: boolean) => {
        setDraftEdited(false);
        setErrorText(null);
        setSaveState("idle");
        exitInlineEdit({
          source,
          cell: cellRef.current,
          setEditing,
          armTriggerRestore,
          destination: advance ? keyboardDestination : null,
        });
      };
      const trimmed = displayedDraft.trim();
      if (strictNoPeek && !draftEdited && trimmed === "") {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }
      let nextCanonical: string | null;

      if (!trimmed) {
        if (!allowEmpty) {
          setSaveState("error");
          setErrorText(t("sheet-invalid-whole-number"));
          return;
        }
        nextCanonical = null;
      } else if (mode === "points") {
        const parsed = parseStrictPointsInteger(trimmed);
        if (parsed === "INVALID") {
          setSaveState("error");
          setErrorText(t("sheet-invalid-whole-number"));
          return;
        }
        nextCanonical = parsed;
      } else {
        const cleaned = trimmed.replaceAll(",", "");
        const parsed = parseOptionalInt(cleaned, 0, 9_999_999);
        if (parsed === "INVALID" || parsed === null) {
          setSaveState("error");
          setErrorText(t("sheet-invalid-whole-number"));
          return;
        }
        nextCanonical = String(parsed);
      }

      const currentCanonical = baselineStr || null;
      if (nextCanonical === currentCanonical) {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }

      setSaveState("saving");
      setErrorText(null);
      try {
        const result = await onSave(nextCanonical);
        if (result === false) {
          finish(false);
          return;
        }
        triggerSaved();
        finish(true);
      } catch (err) {
        clearSaved();
        const normalized = normalizeIpcError(err);
        if (normalized.code === "conflict") {
          finish(false);
          return;
        }
        setSaveState("error");
        setErrorText(formatError(normalized.code));
      }
    },
    [
      allowEmpty,
      armTriggerRestore,
      baselineStr,
      clearSaved,
      disarmTriggerRestore,
      displayedDraft,
      draftEdited,
      formatError,
      mode,
      onSave,
      rowIndex,
      sheetCol,
      strictNoPeek,
      t,
      triggerSaved,
    ],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      handleInlineCellKeyDown(e, {
        enterAdvancesRow,
        skipNextBlurRef,
        commit,
        cancelEdit,
      });
    },
    [cancelEdit, commit, enterAdvancesRow],
  );

  const handleBlur = useCallback(() => {
    if (skipNextBlurRef.current) {
      skipNextBlurRef.current = false;
      return;
    }
    void commit(0, "blur");
  }, [commit]);

  const showMaskedDots = maskAmounts && (!allowPeek || !effectiveRevealed) && baselineStr !== "";

  return (
    <div
      ref={cellRef}
      className={
        saveState === "error"
          ? "spreadsheet-cell--inline spreadsheet-cell--error"
          : saveState === "saving"
            ? "spreadsheet-cell--inline spreadsheet-cell--saving"
            : saved
              ? "spreadsheet-cell--inline spreadsheet-cell--saved"
              : "spreadsheet-cell--inline"
      }
      data-cell-saved={saved ? "true" : undefined}
      title={errorText ?? undefined}
    >
      {editing && !readOnly ? (
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          className="spreadsheet-inline-input spreadsheet-inline-input--num mono-num"
          aria-label={ariaLabel}
          aria-invalid={saveState === "error" ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
          placeholder={strictNoPeek && !draftEdited ? "••••" : (placeholder ?? "0")}
          value={displayedDraft}
          disabled={saveState === "saving"}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-testid={testId ? `${testId}-input` : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setDraftEdited(true);
            if (saveState === "error") {
              setSaveState("idle");
              setErrorText(null);
            }
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
      ) : (
        <button
          type="button"
          className={
            maskAmounts && baselineStr !== ""
              ? "spreadsheet-inline-trigger spreadsheet-inline-trigger--num mono-num amount-masked"
              : "spreadsheet-inline-trigger spreadsheet-inline-trigger--num mono-num"
          }
          aria-label={ariaLabel}
          disabled={disabled}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-masked={maskAmounts ? "true" : undefined}
          data-mask-dots={showMaskedDots ? "true" : undefined}
          data-mask-no-peek={maskAmounts && !allowPeek ? "true" : undefined}
          data-testid={testId}
          ref={triggerRef}
          onClick={() => startEdit()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          onKeyDown={(e) => handleTriggerCellKeyDown(e, startEdit)}
          onMouseEnter={maskAmounts && allowPeek ? () => setRevealed(true) : undefined}
          onMouseLeave={() => setRevealed(false)}
          onFocus={maskAmounts && allowPeek ? () => setRevealed(true) : undefined}
          onBlur={() => setRevealed(false)}
        >
          <span>{showMaskedDots ? "••••" : formattedDisplay}</span>
          {saveState === "saving" && (
            <span className="spreadsheet-cell-indicator" aria-live="polite">
              {t("sheet-saving")}
            </span>
          )}
        </button>
      )}
      {saved && !editing && (
        <span className="spreadsheet-saved-mark spreadsheet-saved-mark--left" aria-hidden="true">
          ✓
        </span>
      )}
      {errorText && (
        <span id={errorId} className="spreadsheet-cell-error-msg" role="alert">
          {errorText}
        </span>
      )}
    </div>
  );
});

export interface InlineNotesCellProps {
  value: string | null | undefined;
  ariaLabel: string;
  onSave: (nextNotes: string | null) => Promise<void | boolean>;
  enterAdvancesRow?: boolean;
  sheetCol?: string;
  rowIndex?: number;
  testId?: string;
  disabled?: boolean;
  placeholder?: string;
  required?: boolean;
  maskValue?: boolean;
}

/**
 * Compact truncated text cell that clicks/focuses into an inline `<input>`,
 * saving via `onSave` on Enter or blur if dirty, and reverting on Escape.
 */
export const InlineNotesCell = memo(function InlineNotesCell(props: InlineNotesCellProps) {
  return <InlineTextCell sheetCol="notes" {...props} />;
});

export interface InlineDateCellProps extends Omit<InlineNotesCellProps, "onSave"> {
  onSave: (nextIsoDate: string | null) => Promise<void | boolean>;
  allowEmpty?: boolean;
  trailing?: ReactNode;
}

export const InlineDateCell = memo(function InlineDateCell({
  allowEmpty = false,
  ...props
}: InlineDateCellProps) {
  return <InlineTextCell sheetCol="date" {...props} dateAllowEmpty={allowEmpty} />;
});

export interface InlineUrlCellProps extends Omit<InlineNotesCellProps, "onSave"> {
  onSave?: InlineNotesCellProps["onSave"];
  allowEmpty?: boolean;
  onOpenUrl?: (url: string) => void;
}

export const InlineUrlCell = memo(function InlineUrlCell({
  value,
  allowEmpty = false,
  onOpenUrl,
  onSave,
  ...props
}: InlineUrlCellProps) {
  const { t } = useI18n();
  const url = value?.trim() ?? "";
  const openButton = url && onOpenUrl && isHttpUrl(url) ? (
    <button
      type="button"
      className="spreadsheet-link-btn spreadsheet-notes-truncate spreadsheet-login-open"
      aria-label={t("register-open-login")}
      title={url}
      onClick={() => onOpenUrl(url)}
    >
      {new URL(url).host}
    </button>
  ) : null;
  return (
    <InlineTextCell
      sheetCol="login"
      {...props}
      value={value}
      disabled={props.disabled || !onSave}
      onSave={onSave ?? (async () => false)}
      urlAllowEmpty={allowEmpty}
      leading={openButton}
      displayValue={openButton ? t("ctx-edit") : undefined}
    />
  );
});

function InlineTextCell({
  value,
  ariaLabel,
  onSave,
  enterAdvancesRow = true,
  sheetCol = "notes",
  rowIndex,
  testId,
  disabled: disabledProp = false,
  placeholder,
  required = false,
  maskValue = false,
  dateAllowEmpty,
  urlAllowEmpty,
  leading,
  trailing,
  displayValue,
}: InlineNotesCellProps & {
  dateAllowEmpty?: boolean;
  urlAllowEmpty?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  displayValue?: string;
}) {
  const isDate = dateAllowEmpty !== undefined;
  const readOnly = useLedgerReadOnly();
  const disabled = readOnly || disabledProp;
  const { t, formatDate, formatError } = useI18n();
  const { allowPeek } = usePrivacyMask();
  const errorId = useId();
  const [draft, setDraft] = useState("");
  const [saveState, setSaveState] = useState<CellSaveState>("idle");
  const [errorText, setErrorText] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const { saved, triggerSaved, clearSaved } = useCellSaveFlash();
  const {
    editing,
    setEditing,
    inputRef,
    triggerRef,
    cellRef,
    skipNextBlurRef,
    armTriggerRestore,
    disarmTriggerRestore,
  } = useInlineCellFocus();

  const baseline = (value ?? "").trim();
  const strictNoPeek = maskValue && !allowPeek;
  const [draftEdited, setDraftEdited] = useState(false);

  const maskKey = `${maskValue}:${allowPeek}:${editing}`;
  const [prevMaskKey, setPrevMaskKey] = useState(maskKey);
  if (prevMaskKey !== maskKey) {
    setPrevMaskKey(maskKey);
    if (revealed) {
      setRevealed(false);
    }
    if (editing && strictNoPeek && !draftEdited && draft !== "") {
      setDraft("");
    }
  }
  const effectiveRevealed = maskValue && allowPeek && !editing && revealed && prevMaskKey === maskKey;
  const displayedDraft = editing && strictNoPeek && !draftEdited ? "" : draft;

  const startEdit = useCallback((text?: string) => {
    if (disabled || editing || saveState === "saving") {
      return;
    }
    setRevealed(false);
    skipNextBlurRef.current = false;
    clearSaved();
    setErrorText(null);
    setSaveState("idle");
    if (text !== undefined) {
      setDraft(text);
      setDraftEdited(true);
    } else if (strictNoPeek) {
      setDraft("");
      setDraftEdited(false);
    } else {
      setDraft(value ?? "");
      setDraftEdited(false);
    }
    setEditing(true);
  }, [clearSaved, disabled, editing, saveState, strictNoPeek, value]);
  useSheetPaste(cellRef, startEdit);

  const cancelEdit = useCallback(() => {
    armTriggerRestore();
    clearSaved();
    setEditing(false);
    setDraft(strictNoPeek ? "" : (value ?? ""));
    setDraftEdited(false);
    setErrorText(null);
    setSaveState("idle");
  }, [armTriggerRestore, clearSaved, strictNoPeek, value]);

  const commit = useCallback(
    async (move: SheetFocusMove, source: InlineCommitSource) => {
      if (source === "blur") {
        disarmTriggerRestore();
      }
      const tableEl = cellRef.current?.closest<HTMLElement>("[data-spreadsheet-table]") ?? null;
      const currentEl = inputRef.current;
      const keyboardDestination =
        source === "keyboard"
          ? resolveSheetFocusTarget(tableEl, currentEl, sheetCol, rowIndex, move)
          : null;
      const finish = (advance: boolean) => {
        setDraftEdited(false);
        setErrorText(null);
        setSaveState("idle");
        exitInlineEdit({
          source,
          cell: cellRef.current,
          setEditing,
          armTriggerRestore,
          destination: advance ? keyboardDestination : null,
        });
      };
      const cleaned = displayedDraft.trim() || null;
      if (strictNoPeek && !draftEdited && cleaned === null) {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }
      if (required && cleaned === null) {
        setSaveState("error");
        setErrorText(formatError("invalid_constraint"));
        return;
      }
      if (isDate && (displayedDraft ? !isValidIsoCivilDate(displayedDraft) : !dateAllowEmpty)) {
        setSaveState("error");
        setErrorText(formatError("invalid_date"));
        return;
      }
      if (urlAllowEmpty !== undefined && (cleaned ? !isHttpUrl(cleaned) : !urlAllowEmpty)) {
        setSaveState("error");
        setErrorText(formatError("invalid_url"));
        return;
      }
      const currentCleaned = baseline || null;

      if (cleaned === currentCleaned) {
        if (columnJumpStaysPut(currentEl, move)) {
          setErrorText(null);
          setSaveState("idle");
          return;
        }
        finish(true);
        return;
      }

      setSaveState("saving");
      setErrorText(null);
      try {
        const result = await onSave(cleaned);
        if (result === false) {
          finish(false);
          return;
        }
        triggerSaved();
        finish(true);
      } catch (err) {
        clearSaved();
        const normalized = normalizeIpcError(err);
        if (normalized.code === "conflict") {
          finish(false);
          return;
        }
        setSaveState("error");
        setErrorText(formatError(normalized.code));
      }
    },
    [
      armTriggerRestore,
      baseline,
      clearSaved,
      dateAllowEmpty,
      urlAllowEmpty,
      disarmTriggerRestore,
      displayedDraft,
      draftEdited,
      formatError,
      isDate,
      onSave,
      required,
      rowIndex,
      sheetCol,
      strictNoPeek,
      triggerSaved,
    ],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      handleInlineCellKeyDown(e, {
        enterAdvancesRow,
        skipNextBlurRef,
        commit,
        cancelEdit,
      });
    },
    [cancelEdit, commit, enterAdvancesRow],
  );

  const handleBlur = useCallback(() => {
    if (skipNextBlurRef.current) {
      skipNextBlurRef.current = false;
      return;
    }
    void commit(0, "blur");
  }, [commit]);

  return (
    <div
      ref={cellRef}
      className={[
        "spreadsheet-cell--inline",
        isDate && "spreadsheet-cell--date",
        urlAllowEmpty !== undefined && "spreadsheet-cell--url",
        !isDate && urlAllowEmpty === undefined && "spreadsheet-cell--notes",
        saveState === "error" && "spreadsheet-cell--error",
        saveState === "saving" && "spreadsheet-cell--saving",
        saved && "spreadsheet-cell--saved",
      ].filter(Boolean).join(" ")}
      data-cell-saved={saved ? "true" : undefined}
      title={errorText ?? (!maskValue && baseline ? baseline : undefined)}
    >
      {!editing && leading}
      {editing && !readOnly ? (
        <input
          ref={inputRef}
          type={urlAllowEmpty === undefined ? "text" : "url"}
          className="spreadsheet-inline-input"
          aria-label={ariaLabel}
          required={required}
          aria-invalid={saveState === "error" ? true : undefined}
          aria-describedby={errorText ? errorId : undefined}
          placeholder={
            strictNoPeek && !draftEdited
              ? "••••"
              : (placeholder ?? (isDate ? "YYYY-MM-DD" : urlAllowEmpty !== undefined ? "https://..." : t("acct-notes-placeholder")))
          }
          value={displayedDraft}
          disabled={saveState === "saving"}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-testid={testId ? `${testId}-input` : undefined}
          onChange={(e) => {
            setDraft(e.target.value);
            setDraftEdited(true);
            if (saveState === "error") {
              skipNextBlurRef.current = false;
              setSaveState("idle");
              setErrorText(null);
            }
          }}
          onPaste={isDate ? (e) => {
            const pasted = e.clipboardData?.getData("text/plain");
            if (pasted && /[\t\r\n]/.test(pasted)) {
              e.preventDefault();
              setDraft(formatInvalidPasteForInput(pasted));
              setDraftEdited(true);
              setSaveState("error");
              setErrorText(formatError("invalid_date"));
            }
          } : undefined}
          onDoubleClick={(e) => e.stopPropagation()}
          onKeyDown={handleKeyDown}
          onBlur={handleBlur}
        />
      ) : (
        <button
          type="button"
          className={
            baseline
              ? `spreadsheet-inline-trigger spreadsheet-inline-trigger--text${maskValue ? " amount-masked" : ""}`
              : "spreadsheet-inline-trigger spreadsheet-inline-trigger--text spreadsheet-inline-trigger--empty"
          }
          aria-label={ariaLabel}
          disabled={disabled}
          data-masked={maskValue && baseline ? "true" : undefined}
          data-mask-dots={maskValue && baseline && (!allowPeek || !effectiveRevealed) ? "true" : undefined}
          data-mask-no-peek={maskValue && baseline && !allowPeek ? "true" : undefined}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-testid={testId}
          ref={triggerRef}
          onClick={() => startEdit()}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          onKeyDown={(e) => handleTriggerCellKeyDown(e, startEdit)}
          onMouseEnter={maskValue && allowPeek ? () => setRevealed(true) : undefined}
          onMouseLeave={() => setRevealed(false)}
          onFocus={maskValue && allowPeek ? () => setRevealed(true) : undefined}
          onBlur={() => setRevealed(false)}
        >
          <span className="spreadsheet-notes-truncate">
            {maskValue && baseline && (!allowPeek || !effectiveRevealed) ? "••••"
              : displayValue ?? (baseline ? (isDate ? formatDate(baseline) : baseline) : t("balance-unknown-dash"))}
          </span>
        </button>
      )}
      {!editing && trailing}
      {saved && !editing && (
        <span className="spreadsheet-saved-mark" aria-hidden="true">
          ✓
        </span>
      )}
      {errorText && (
        <span id={errorId} className="spreadsheet-cell-error-msg" role="alert">
          {errorText}
        </span>
      )}
    </div>
  );
}

export interface InlineSelectCellProps {
  value: string;
  options: readonly { value: string; label: string }[];
  ariaLabel: string;
  onSave: (nextValue: string) => Promise<void | boolean>;
  enterAdvancesRow?: boolean;
  sheetCol?: string;
  rowIndex?: number;
  testId?: string;
  disabled?: boolean;
  emptyLabel?: string;
}

export const InlineSelectCell = memo(function InlineSelectCell({
  value,
  options,
  ariaLabel,
  onSave,
  enterAdvancesRow = true,
  sheetCol,
  rowIndex,
  testId,
  disabled: disabledProp,
  emptyLabel,
}: InlineSelectCellProps) {
  const readOnly = useLedgerReadOnly();
  const disabled = readOnly || disabledProp;
  const { t, formatError } = useI18n();
  const errorId = useId();
  const { editing, setEditing, inputRef, triggerRef, cellRef, armTriggerRestore } =
    useInlineCellFocus<HTMLSelectElement>();
  const { saved, triggerSaved, clearSaved } = useCellSaveFlash();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = options.find((option) => option.value === value);
  const label = selected?.label ?? (value || emptyLabel || t("balance-unknown-dash"));

  const startEdit = () => {
    if (disabled) return;
    clearSaved();
    setError(null);
    setEditing(true);
  };

  const close = (restoreFocus: boolean) => {
    if (restoreFocus) armTriggerRestore();
    setEditing(false);
    setError(null);
  };

  const save = async (next: string) => {
    if (saving || next === value) return;
    setSaving(true);
    setError(null);
    try {
      if (await onSave(next) !== false) triggerSaved();
      close(true);
    } catch (err) {
      const normalized = normalizeIpcError(err);
      if (normalized.code === "conflict") {
        close(true);
        return;
      }
      setError(formatError(normalized.code));
      inputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      ref={cellRef}
      className={`spreadsheet-cell--inline ${saved ? "spreadsheet-cell--saved" : ""}`}
      data-cell-saved={saved ? "true" : undefined}
    >
      {editing && !readOnly ? (
        <select
          ref={inputRef}
          className="spreadsheet-inline-input"
          aria-label={ariaLabel}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          aria-busy={saving}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-testid={testId ? `${testId}-input` : undefined}
          value={value}
          onChange={(e) => void save(e.target.value)}
          onBlur={() => { if (!saving && !error) close(false); }}
          onKeyDown={(e) => {
            if (e.key !== "Escape" && e.key !== "Enter") return;
            e.preventDefault();
            e.stopPropagation();
            if (saving) return;
            const move = enterAdvancesRow ? (e.shiftKey ? -1 : 1) : 0;
            const destination =
              e.key === "Enter" && move !== 0
                ? resolveSheetFocusTarget(
                    cellRef.current?.closest<HTMLElement>("[data-spreadsheet-table]") ?? null,
                    inputRef.current,
                    sheetCol ?? "",
                    rowIndex,
                    move,
                  )
                : null;
            close(!destination);
            if (destination) placeSheetFocus(destination, "focus");
          }}
        >
          {!selected && <option value={value} disabled={value !== ""}>{label}</option>}
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="spreadsheet-inline-trigger spreadsheet-inline-trigger--text"
          aria-label={ariaLabel}
          data-sheet-col={sheetCol}
          data-sheet-row={rowIndex}
          data-testid={testId}
          disabled={disabled}
          onClick={startEdit}
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
          onKeyDown={(e) => handleTriggerCellKeyDown(e, startEdit)}
        >
          <span className="spreadsheet-notes-truncate">{label}</span>
        </button>
      )}
      {saved && !editing && <span className="spreadsheet-saved-mark" aria-hidden="true">✓</span>}
      {error && <span id={errorId} className="spreadsheet-cell-error-msg" role="alert">{error}</span>}
    </div>
  );
});

export interface QuickConfirmCellProps {
  lastChecked: string | null | undefined;
  staleness: StalenessCode | string;
  itemLabel: string;
  onConfirm: () => Promise<void | boolean>;
  disabled?: boolean;
  testId?: string;
}

/**
 * Displays staleness indicator dot + formatted `last_checked` date (or "Never")
 * + 1-click checkmark button to confirm unchanged and stamp today.
 */
export const QuickConfirmCell = memo(function QuickConfirmCell({
  lastChecked,
  staleness,
  itemLabel,
  onConfirm,
  disabled = false,
  testId,
}: QuickConfirmCellProps) {
  const { t, formatDate } = useI18n();
  const readOnly = useLedgerReadOnly();
  const effectiveDisabled = disabled || readOnly;
  const [busy, setBusy] = useState(false);
  const { saved, triggerSaved } = useCellSaveFlash();
  const code = normalizeStaleness(staleness);
  const stalenessLabelKey: StaticMessageId =
    code === "fresh"
      ? "staleness-fresh"
      : code === "aging"
        ? "staleness-aging"
        : code === "stale"
          ? "staleness-stale"
          : "staleness-unknown";

  const handleClick = useCallback(async () => {
    if (busy || effectiveDisabled) {
      return;
    }
    setBusy(true);
    try {
      const result = await onConfirm();
      if (result !== false) {
        triggerSaved();
      }
    } catch {
      // Caller handles error banners / lock state.
    } finally {
      setBusy(false);
    }
  }, [busy, effectiveDisabled, onConfirm, triggerSaved]);

  const confirmText = t("sheet-confirm-unchanged");

  return (
    <div
      className={
        saved
          ? "spreadsheet-confirm-cell spreadsheet-cell--saved"
          : "spreadsheet-confirm-cell"
      }
      data-staleness={code}
      data-cell-saved={saved ? "true" : undefined}
    >
      <span
        className={`spreadsheet-staleness-dot spreadsheet-staleness-dot--${code}`}
        aria-hidden="true"
      >
        <StalenessShapeIcon code={code} size={9} />
      </span>
      <span className="spreadsheet-staleness-label">{t(stalenessLabelKey)}</span>
      <span className="spreadsheet-checked-date">
        {lastChecked ? formatDate(lastChecked) : t("sheet-never")}
      </span>
      <button
        type="button"
        className={
          saved
            ? "spreadsheet-confirm-btn spreadsheet-confirm-btn--done"
            : "spreadsheet-confirm-btn"
        }
        title={confirmText}
        aria-label={`${itemLabel}: ${confirmText}`}
        disabled={effectiveDisabled || busy}
        data-testid={testId}
        onClick={() => void handleClick()}
      >
        {busy ? "…" : "✓"}
      </button>
      {saved && (
        <span className="spreadsheet-saved-mark spreadsheet-saved-mark--corner" aria-hidden="true">
          ✓
        </span>
      )}
    </div>
  );
});

export interface SortableHeaderProps<K extends string> {
  column: K;
  label: string;
  activeCol: K;
  direction: SortDirection;
  onSort: (col: K) => void;
  numeric?: boolean;
  className?: string;
}

export function SortableHeader<K extends string>({
  column,
  label,
  activeCol,
  direction,
  onSort,
  numeric = false,
  className,
}: SortableHeaderProps<K>) {
  const isSorted = activeCol === column;
  const ariaSort = isSorted ? (direction === "asc" ? "ascending" : "descending") : "none";
  const thClass = [
    numeric ? "spreadsheet-th--num" : "",
    isSorted ? "spreadsheet-th--sorted" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <th scope="col" className={thClass || undefined} aria-sort={ariaSort}>
      <button
        type="button"
        className={
          numeric
            ? "spreadsheet-sort-btn spreadsheet-sort-btn--num"
            : "spreadsheet-sort-btn"
        }
        onClick={() => onSort(column)}
      >
        <span>{label}</span>
        {isSorted && (
          <span
            className="spreadsheet-sort-glyph spreadsheet-sort-arrow--active"
            aria-hidden="true"
          >
            {direction === "asc" ? "▲" : "▼"}
          </span>
        )}
      </button>
    </th>
  );
}

export interface TsvExportData {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

const SAFE_SIGNED_NUMERIC_RE =
  /^[+-]\s*(?:[A-Z]{3}\s+|\p{Sc}{1,3}\s*)?\d[\d,.\u00A0\s]*(?:%)?$/u;

function sanitizeTsvCell(raw: string): string {
  const flat = raw.replace(/\r\n|[\t\r\n]/g, " ");
  const trimmed = flat.trimStart();
  if (!trimmed) {
    return flat;
  }
  const first = trimmed[0];
  if (first === "=" || first === "@") {
    return `'${flat}`;
  }
  if (first === "+" || first === "-") {
    if (trimmed === "-" || SAFE_SIGNED_NUMERIC_RE.test(trimmed)) {
      return flat;
    }
    return `'${flat}`;
  }
  return flat;
}

/**
 * Serializes a spreadsheet table to tab-separated values (TSV):
 * - Replaces embedded tabs and line breaks in cells with single spaces.
 * - Neutralizes spreadsheet formula injection (`=`, `@`, or non-numeric `+`/`-` prefixes)
 *   while preserving legitimate signed currency and numeric values (e.g. `-$125.00`, `-125.00`).
 */
export function serializeTableToTsv(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): string {
  const lines: string[] = [headers.map(sanitizeTsvCell).join("\t")];
  for (const row of rows) {
    lines.push(row.map(sanitizeTsvCell).join("\t"));
  }
  return lines.join("\n");
}

export interface SpreadsheetToolbarProps {
  query?: string;
  onQueryChange?: (next: string) => void;
  rowCount: number;
  totalCount?: number;
  hideZeroActive?: boolean;
  hiddenZeroCount?: number;
  onCopyTsv?: () => TsvExportData;
  maskAmounts?: boolean;
  testId?: string;
  children?: ReactNode;
}

export const SpreadsheetToolbar = memo(function SpreadsheetToolbar({
  query = "",
  onQueryChange,
  rowCount,
  totalCount,
  hideZeroActive = false,
  hiddenZeroCount = 0,
  onCopyTsv,
  maskAmounts = false,
  testId,
  children,
}: SpreadsheetToolbarProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasQuery = query.length > 0;
  const showFilteredCount = typeof totalCount === "number" && totalCount !== rowCount;
  const showCopyTsv = typeof onCopyTsv === "function" && rowCount > 0;

  const handleClear = useCallback(() => {
    onQueryChange?.("");
    inputRef.current?.focus();
  }, [onQueryChange]);

  const handleCopyTsv = useCallback(async () => {
    if (!onCopyTsv || maskAmounts || rowCount <= 0) {
      return;
    }
    const { headers, rows } = onCopyTsv();
    const tsv = serializeTableToTsv(headers, rows);
    let ok = false;
    try {
      ok = await copyPlainText(tsv);
    } catch {
      ok = false;
    }
    if (ok) {
      pushToast({
        kind: "success",
        text: t("sheet-copy-tsv-success", { count: rows.length }),
      });
      return;
    }
    pushToast({ kind: "error", text: t("drawer-copy-failed") });
  }, [maskAmounts, onCopyTsv, pushToast, rowCount, t]);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Escape" && query.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        onQueryChange?.("");
      }
    },
    [onQueryChange, query],
  );

  return (
    <div className="spreadsheet-toolbar" data-testid={testId ?? "spreadsheet-toolbar"}>
      <div className="spreadsheet-toolbar-left">
        {onQueryChange && (
          <div className="spreadsheet-filter-wrap">
            <input
              ref={inputRef}
              type="search"
              className={
                hasQuery
                  ? "spreadsheet-search-input spreadsheet-search-input--has-clear"
                  : "spreadsheet-search-input"
              }
              placeholder={t("sheet-search-placeholder")}
              aria-label={t("sheet-search-placeholder")}
              value={query}
              data-testid={testId ? `${testId}-search` : "spreadsheet-search"}
              data-screen-filter-input="true"
              onChange={(e) => onQueryChange(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            {hasQuery && (
              <button
                type="button"
                className="spreadsheet-filter-clear"
                data-testid="sheet-filter-clear-btn"
                aria-label={t("sheet-filter-clear")}
                title={t("sheet-filter-clear")}
                onClick={handleClear}
              >
                ×
              </button>
            )}
          </div>
        )}
        <span
          className="spreadsheet-row-count mono-num"
          data-testid={testId ? `${testId}-count` : "spreadsheet-row-count"}
        >
          {showFilteredCount
            ? t("sheet-rows-filtered-count", { shown: rowCount, total: totalCount })
            : t("sheet-rows-count", { count: rowCount })}
        </span>
        {hideZeroActive && (
          <span
            className="spreadsheet-pill-indicator"
            data-testid="spreadsheet-hide-zero-pill"
          >
            {t("sheet-hide-zero-active")}
            {hiddenZeroCount > 0 ? ` (${hiddenZeroCount})` : ""}
          </span>
        )}
      </div>
      {(showCopyTsv || children) && (
        <div className="spreadsheet-toolbar-right">
          {showCopyTsv && (
            <button
              type="button"
              className="spreadsheet-action-btn"
              data-testid="sheet-copy-tsv-btn"
              disabled={maskAmounts}
              title={
                maskAmounts
                  ? t("sheet-copy-tsv-disabled-masked")
                  : t("sheet-copy-tsv")
              }
              aria-label={
                maskAmounts
                  ? t("sheet-copy-tsv-disabled-masked")
                  : t("sheet-copy-tsv")
              }
              onClick={() => void handleCopyTsv()}
            >
              {t("sheet-copy-tsv")}
            </button>
          )}
          {children}
        </div>
      )}
    </div>
  );
});

export interface SpreadsheetScrollShadowState<T extends HTMLElement = HTMLDivElement> {
  ref: RefObject<T | null>;
  scrolledX: boolean;
  scrolledY: boolean;
  hasMoreX: boolean;
}

/** Pixels of scroll before sticky-edge shadows appear. */
const SCROLL_SHADOW_EDGE_PX = 1;
/** Remaining horizontal overflow, in pixels, that still counts as more to scroll. */
const SCROLL_MORE_X_PX = 2;

/**
 * Passively tracks horizontal (`scrollLeft > SCROLL_SHADOW_EDGE_PX`), vertical
 * (`scrollTop > SCROLL_SHADOW_EDGE_PX`), and right-edge horizontal overflow
 * (`scrollWidth - clientWidth - scrollLeft > SCROLL_MORE_X_PX`)
 * on a spreadsheet scroll container so sticky columns, sticky headers, and
 * right-edge scroll cues update cleanly via `data-scrolled-x`, `data-scrolled-y`,
 * and `data-has-more-x`.
 */
export function useSpreadsheetScrollShadow<
  T extends HTMLElement = HTMLDivElement,
>(): SpreadsheetScrollShadowState<T> {
  const ref = useRef<T | null>(null);
  const [scrolledX, setScrolledX] = useState(false);
  const [scrolledY, setScrolledY] = useState(false);
  const [hasMoreX, setHasMoreX] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }

    let lastX = false;
    let lastY = false;
    let lastHasMoreX = false;

    const sync = () => {
      const nextX = el.scrollLeft > SCROLL_SHADOW_EDGE_PX;
      const nextY = el.scrollTop > SCROLL_SHADOW_EDGE_PX;
      const nextHasMoreX = el.scrollWidth - el.clientWidth - el.scrollLeft > SCROLL_MORE_X_PX;
      if (nextX !== lastX) {
        lastX = nextX;
        setScrolledX(nextX);
      }
      if (nextY !== lastY) {
        lastY = nextY;
        setScrolledY(nextY);
      }
      if (nextHasMoreX !== lastHasMoreX) {
        lastHasMoreX = nextHasMoreX;
        setHasMoreX(nextHasMoreX);
      }
    };

    sync();
    el.addEventListener("scroll", sync, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(sync);
      resizeObserver.observe(el);
      if (el.firstElementChild) {
        resizeObserver.observe(el.firstElementChild);
      }
    }

    return () => {
      el.removeEventListener("scroll", sync);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
    };
  }, []);

  return { ref, scrolledX, scrolledY, hasMoreX };
}

export function SpreadsheetAccountEmpty({ message }: { message?: string }) {
  const { t } = useI18n();
  const { onAddAccount } = useScreenChrome();
  return message ? (
    <div className="spreadsheet-empty-content">
      <span>{message}</span>
      {onAddAccount && <button type="button" className="btn-sm" onClick={onAddAccount}>{t("nav-add-account")}</button>}
    </div>
  ) : t("sheet-empty");
}

export type SpreadsheetScrollFrameProps = ComponentPropsWithoutRef<"div">;

export function sheetCellCopyText(cell: HTMLElement): string | null {
  const masked = '[data-masked="true"], [data-mask-dots="true"], .amount-masked';
  if (
    cell.matches(masked) ||
    cell.querySelector(masked) ||
    cell.textContent?.includes("••••")
  ) {
    return null;
  }
  // Secret values are never copied as cell text; the cell's managed Copy button owns that path.
  if (cell.querySelector(".secret-value")) {
    return null;
  }
  if (cell.dataset.copyValue !== undefined) {
    return cell.dataset.copyValue;
  }
  const clone = cell.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(
    ".spreadsheet-saved-mark, .spreadsheet-cell-indicator, .spreadsheet-cell-error-msg, .sr-only, [data-sheet-copy-ignore]",
  ).forEach((el) => el.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function getBodyCell(target: EventTarget, frame: HTMLElement): HTMLTableCellElement | null {
  const cell = target instanceof Element
    ? target.closest<HTMLTableCellElement>("tbody td:not(.spreadsheet-empty-cell)")
    : null;
  return cell && frame.contains(cell) ? cell : null;
}

function openSheetCell(cell: HTMLTableCellElement) {
  if (cell.matches(".spreadsheet-td--actions") || cell.querySelector(SHEET_INPUT_SELECTOR)) {
    return false;
  }
  const editor = cell.querySelector<HTMLButtonElement>(INLINE_TRIGGER_SELECTOR);
  if (!editor || editor.disabled) return false;
  editor.click();
  return true;
}

/**
 * Reusable `.spreadsheet-wrap.spreadsheet-scroll-frame` scroll container that
 * exposes `data-scrolled-x`, `data-scrolled-y`, and `data-has-more-x` for
 * sticky column/header shadows and right-edge horizontal scroll cues.
 */
export function SpreadsheetScrollFrame({
  className,
  children,
  onClick,
  onClickCapture,
  onDoubleClick,
  onFocus,
  onKeyDown,
  onCopy,
  onPaste,
  ...rest
}: SpreadsheetScrollFrameProps) {
  const { ref, scrolledX, scrolledY, hasMoreX } = useSpreadsheetScrollShadow<HTMLDivElement>();
  const selectedRef = useRef<HTMLTableCellElement | null>(null);
  const copyFlash = useCellSaveFlash(650);
  const copiedRef = useRef<HTMLTableCellElement | null>(null);
  const combinedClass = className
    ? `spreadsheet-wrap spreadsheet-scroll-frame ${className}`
    : "spreadsheet-wrap spreadsheet-scroll-frame";

  useEffect(() => {
    if (!copyFlash.saved) {
      copiedRef.current?.removeAttribute("data-cell-copied");
    }
  }, [copyFlash.saved]);

  function selectCell(cell: HTMLTableCellElement, focus = true) {
    selectedRef.current?.removeAttribute("data-sheet-cell-selected");
    selectedRef.current = cell;
    cell.dataset.sheetCellSelected = "true";
    cell.tabIndex = -1;
    if (focus) {
      cell.focus({ preventScroll: true });
    }
  }

  function flashCopied(cell: HTMLTableCellElement) {
    copiedRef.current?.removeAttribute("data-cell-copied");
    copiedRef.current = cell;
    cell.dataset.cellCopied = "true";
    copyFlash.triggerSaved();
  }

  return (
    <div
      ref={ref}
      className={combinedClass}
      data-scrolled-x={scrolledX ? "true" : "false"}
      data-scrolled-y={scrolledY ? "true" : "false"}
      data-has-more-x={hasMoreX ? "true" : "false"}
      {...rest}
      onClickCapture={(e) => {
        onClickCapture?.(e);
        if (e.detail > 1 && e.target instanceof Element &&
          e.target.closest("button:not(.spreadsheet-inline-trigger)") &&
          getBodyCell(e.target, e.currentTarget)) {
          e.stopPropagation();
        }
      }}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || !(e.target instanceof Element) ||
          e.target.closest(`${SHEET_INPUT_SELECTOR}, a, button:not(.spreadsheet-inline-trigger)`)) {
          return;
        }
        const cell = getBodyCell(e.target, e.currentTarget);
        if (cell) {
          selectCell(cell, window.getSelection()?.isCollapsed !== false);
        }
      }}
      onFocus={(e) => {
        onFocus?.(e);
        const cell = getBodyCell(e.target, e.currentTarget);
        if (cell && (e.target === cell || e.target.matches(INLINE_TRIGGER_SELECTOR))) {
          selectCell(cell, false);
        }
      }}
      onDoubleClick={(e) => {
        onDoubleClick?.(e);
        if (e.defaultPrevented || !(e.target instanceof Element) ||
          e.target.closest(`${SHEET_INPUT_SELECTOR}, button:not(.spreadsheet-inline-trigger):not(.spreadsheet-link-btn)`) ||
          (e.detail > 1 && e.target.closest("button.spreadsheet-link-btn"))) {
          return;
        }
        const cell = getBodyCell(e.target, e.currentTarget);
        if (cell && openSheetCell(cell)) {
          e.stopPropagation();
        }
      }}
      onCopy={(e) => {
        onCopy?.(e);
        const cell = selectedRef.current;
        if (e.defaultPrevented || !cell || !e.currentTarget.contains(cell) ||
          !(e.target instanceof Element) || !cell.contains(e.target) || e.target.closest(SHEET_INPUT_SELECTOR) ||
          window.getSelection()?.isCollapsed === false) {
          return;
        }
        e.preventDefault();
        const managed = cell.querySelector<HTMLButtonElement>('button[data-sheet-managed-copy="true"]');
        if (managed) {
          managed.click();
          return;
        }
        const value = sheetCellCopyText(cell);
        if (value !== null && e.clipboardData) {
          e.clipboardData.setData("text/plain", value);
          flashCopied(cell);
        }
      }}
      onPaste={(e) => {
        onPaste?.(e);
        const cell = selectedRef.current;
        if (e.defaultPrevented || !cell || !e.currentTarget.contains(cell) || !e.clipboardData ||
          !(e.target instanceof Element) || !cell.contains(e.target) || e.target.closest(SHEET_INPUT_SELECTOR)) {
          return;
        }
        const editor = cell.querySelector(INLINE_TRIGGER_SELECTOR)?.closest(".spreadsheet-cell--inline");
        if (editor) {
          e.preventDefault();
          editor.dispatchEvent(new CustomEvent(SHEET_PASTE, {
            detail: { text: e.clipboardData.getData("text/plain") },
          }));
        }
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        const cell = getBodyCell(e.target, e.currentTarget);
        if (e.defaultPrevented || !cell || cell !== selectedRef.current ||
          !(e.target instanceof Element) ||
          (e.target !== cell && !e.target.matches(INLINE_TRIGGER_SELECTOR))) {
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" &&
          window.getSelection()?.isCollapsed !== false) {
          e.preventDefault();
          const managed = cell.querySelector<HTMLButtonElement>('button[data-sheet-managed-copy="true"]');
          if (managed) {
            managed.click();
            return;
          }
          const value = sheetCellCopyText(cell);
          if (value !== null) {
            void copyPlainText(value);
            flashCopied(cell);
          }
          return;
        }
        // Ctrl+V and Cmd+V use the native paste event with its clipboard payload.
        if (e.target !== cell || e.altKey || e.ctrlKey || e.metaKey) {
          return;
        }
        if (e.key === "Enter" || e.key === "F2") {
          if (openSheetCell(cell)) {
            e.preventDefault();
          }
          return;
        }
        if (e.shiftKey || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
          return;
        }
        e.preventDefault();
        const row = cell.parentElement as HTMLTableRowElement;
        const rows = Array.from((row.parentElement as HTMLTableSectionElement).rows).filter(
          (candidate) => candidate.cells.length > 0 && !candidate.querySelector(".spreadsheet-empty-cell"),
        );
        const rowIndex = rows.indexOf(row);
        const nextRow = rows[rowIndex + (e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0)] ?? row;
        const column = cell.cellIndex + (e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0);
        const nextCell = nextRow.cells[Math.max(0, Math.min(column, nextRow.cells.length - 1))];
        if (nextCell) {
          selectCell(nextCell, false);
          nextCell.focus();
        }
      }}
    >
      {children}
    </div>
  );
}
