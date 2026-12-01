import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatRelativeAge,
  localTodayIsoDate,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
  parseStrictBigInt,
} from "@/i18n/format";
import {
  createIdempotencyKey,
  isLockedIpcError,
  isStaleSessionError,
  normalizeIpcError,
  type CaiShenClient,
} from "@/ipc/client";
import type {
  AccountRowDto,
  BalanceObservationDto,
  SaveBalanceResponseDto,
  SecretFieldReq,
} from "@/ipc/types";
import { copyPlainText } from "./ContextMenu";
import { ScreenLoadingSkeleton } from "./LoadingSkeleton";
import { MaskedMoneyValue, MaskedValue, useNoPeekInputMask } from "./MaskedValue";
import { PasswordInput } from "./PasswordInput";
import { normalizeInvestmentAccountKind } from "./InvestmentsFilterBar";
import { SecretFieldControl } from "./SecretFieldControl";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { isClosedOnDate } from "./StatusFilterBar";
import { useToast } from "./ToastProvider";
import { formatShortcut } from "./shortcutFormat";
import { useDialogA11y } from "./useDialogA11y";
import { isHttpUrl } from "./formHelpers";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

const HISTORY_FETCH_LIMIT = 12;
const HISTORY_DEFAULT_VISIBLE = 6;
const COPY_FEEDBACK_MS = 1600;
const SPARKLINE_WIDTH = 240;
const SPARKLINE_HEIGHT = 48;
const SPARKLINE_PAD_X = 6;
const SPARKLINE_PAD_Y = 6;

type DrawerCopyField = "last4" | "username" | "url";

interface SparklineGeometry {
  polylinePoints: string;
  areaPath: string;
  lastX: string;
  lastY: string;
  pointCount: number;
}

function buildSparklineGeometry(
  observations: readonly BalanceObservationDto[],
): SparklineGeometry | null {
  // Observations arrive newest-first; plot chronologically oldest -> newest.
  const values: bigint[] = [];
  for (let i = observations.length - 1; i >= 0; i -= 1) {
    const raw = observations[i]?.amount_minor;
    if (raw === null || raw === undefined) {
      continue;
    }
    const parsed = parseStrictBigInt(raw);
    if (parsed !== null) {
      values.push(parsed);
    }
  }
  if (values.length < 2) {
    return null;
  }

  let min = values[0]!;
  let max = values[0]!;
  for (let i = 1; i < values.length; i += 1) {
    const v = values[i]!;
    if (v < min) min = v;
    if (v > max) max = v;
  }

  const range = max - min;
  const innerW = SPARKLINE_WIDTH - SPARKLINE_PAD_X * 2;
  const innerH = SPARKLINE_HEIGHT - SPARKLINE_PAD_Y * 2;
  const bottomY = SPARKLINE_HEIGHT - SPARKLINE_PAD_Y;
  const coords: Array<{ x: string; y: string }> = [];

  for (let i = 0; i < values.length; i += 1) {
    const xNum = SPARKLINE_PAD_X + (i * innerW) / (values.length - 1);
    const yNorm = range === 0n ? 500 : Number(((values[i]! - min) * 1000n) / range);
    const yNum = SPARKLINE_PAD_Y + innerH - (yNorm * innerH) / 1000;
    coords.push({ x: xNum.toFixed(2), y: yNum.toFixed(2) });
  }

  const first = coords[0]!;
  const last = coords[coords.length - 1]!;
  const polylinePoints = coords.map((p) => `${p.x},${p.y}`).join(" ");
  const lineSegments = coords.map((p) => `L ${p.x} ${p.y}`).join(" ");
  const areaPath = `M ${first.x} ${bottomY.toFixed(2)} ${lineSegments} L ${last.x} ${bottomY.toFixed(2)} Z`;

  return {
    polylinePoints,
    areaPath,
    lastX: last.x,
    lastY: last.y,
    pointCount: values.length,
  };
}

interface HistoryRowWithDelta {
  obs: BalanceObservationDto;
  deltaMinor: bigint | null;
}

function computeHistoryRowsWithDelta(
  observations: readonly BalanceObservationDto[],
): HistoryRowWithDelta[] {
  const parsed: Array<bigint | null> = observations.map((obs) =>
    obs.amount_minor !== null && obs.amount_minor !== undefined
      ? parseStrictBigInt(obs.amount_minor)
      : null,
  );
  return observations.map((obs, idx) => {
    const current = parsed[idx] ?? null;
    if (current === null) {
      return { obs, deltaMinor: null };
    }
    let prevKnown: bigint | null = null;
    for (let j = idx + 1; j < parsed.length; j += 1) {
      if (parsed[j] !== null) {
        prevKnown = parsed[j]!;
        break;
      }
    }
    return {
      obs,
      deltaMinor: prevKnown !== null ? current - prevKnown : null,
    };
  });
}

export interface RowDetailDrawerProps {
  client: CaiShenClient;
  row: AccountRowDto | null;
  today?: string;
  readOnly?: boolean;
  maskAmounts?: boolean;
  lockEpoch: number;
  manualRefreshVersion?: number;
  attachmentCount?: number;
  navPosition?: { index: number; total: number } | null;
  onNavigatePrev?: () => void;
  onNavigateNext?: () => void;
  onOpenAttachments?: (row: AccountRowDto) => void;
  onBalanceSaved?: (res: SaveBalanceResponseDto) => void;
  onDataUpdated?: () => Promise<void>;
  onRowUpdated?: (row: AccountRowDto) => void;
  onClose: () => void;
  onLockedError: () => void;
}

export const RowDetailDrawer = memo(function RowDetailDrawer({
  client,
  row,
  today,
  readOnly = false,
  maskAmounts = false,
  lockEpoch,
  manualRefreshVersion,
  attachmentCount = 0,
  navPosition = null,
  onNavigatePrev,
  onNavigateNext,
  onOpenAttachments,
  onBalanceSaved,
  onDataUpdated,
  onRowUpdated,
  onClose,
  onLockedError,
}: RowDetailDrawerProps) {
  const { t, locale, formatMoney, formatDate, formatError } = useI18n();
  const { pushToast, getToastEpoch } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const notesTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mountedRef = useRef(true);
  const nextRowId = row?.id ?? null;
  const scopeRef = useRef<{ lockEpoch: number; rowId: number | null }>({
    lockEpoch,
    rowId: nextRowId,
  });
  const lifecycleInFlightRef = useRef(false);
  const lifecycleReqGenRef = useRef(0);
  const balanceInFlightRef = useRef(false);
  const balanceReqGenRef = useRef(0);
  const notesInFlightRef = useRef(false);
  const notesReqGenRef = useRef(0);
  const historyReqGenRef = useRef(0);
  const copyReqGenRef = useRef(0);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedField, setCopiedField] = useState<DrawerCopyField | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<BannerMessage | null>(null);
  const [lifecycleNotice, setLifecycleNotice] = useState<BannerMessage | null>(null);
  const [loginDraft, setLoginDraft] = useState<{
    url: string;
    username: string;
    version: number;
  } | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [numberDraft, setNumberDraft] = useState<{ value: string; version: number } | null>(null);
  const [numberBusy, setNumberBusy] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [balanceBusy, setBalanceBusy] = useState(false);
  const [quickBalanceError, setQuickBalanceError] = useState<string | null>(null);
  const [localRowOverride, setLocalRowOverride] = useState<AccountRowDto | null>(null);
  const [historyRows, setHistoryRows] = useState<BalanceObservationDto[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [historyReloadNonce, setHistoryReloadNonce] = useState(0);

  const effectiveRow =
    row &&
    localRowOverride &&
    localRowOverride.id === row.id &&
    localRowOverride.version >= row.version
      ? localRowOverride
      : row;
  const effectiveRowId = effectiveRow?.id ?? null;
  const effectiveRowVersion = effectiveRow?.version ?? null;
  const effectiveRowBalanceMinor = effectiveRow?.balance_minor ?? null;
  const effectiveRowLastChecked = effectiveRow?.last_checked ?? null;
  const effectiveRowNotes = effectiveRow?.notes ?? "";
  const effectiveRowScale = effectiveRow
    ? (effectiveRow.currency_scale ?? defaultCurrencyScale(effectiveRow.currency))
    : 2;
  const currentEditableBalance = minorUnitsToEditableString(
    effectiveRowBalanceMinor,
    effectiveRowScale,
  );
  const [balanceDraft, setBalanceDraft] = useState<string>(currentEditableBalance);
  const balanceEditBaseRef = useRef<AccountRowDto | null>(null);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState<string>(effectiveRowNotes);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  const { handleError, openExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
    onConflict: onDataUpdated,
  });
  const noPeekInput = useNoPeekInputMask(maskAmounts, lockEpoch);
  const quickBalanceMaskKey = `quick-bal:${nextRowId ?? "none"}`;
  const quickBalanceHidden = noPeekInput.isHidden(quickBalanceMaskKey);

  const secretActions = useSecretActions({
    client,
    lockEpoch,
    contextKey: nextRowId,
    onLockedError,
    onNotice: setClipboardNotice,
    onError: setErrorText,
  });

  const handleCancelNotesEdit = () => {
    setEditingNotes(false);
    setNotesDraft(effectiveRowNotes);
    setNotesError(null);
  };

  const handleDialogEscape = () => {
    if (editingNotes) {
      handleCancelNotesEdit();
      return;
    }
    if (
      typeof document !== "undefined" &&
      quickInputRef.current &&
      document.activeElement === quickInputRef.current
    ) {
      balanceEditBaseRef.current = null;
      setBalanceDraft(currentEditableBalance);
      setQuickBalanceError(null);
      quickInputRef.current.blur();
      return;
    }
    onClose();
  };

  useDialogA11y({
    open: Boolean(row),
    containerRef: dialogRef,
    onClose: handleDialogEscape,
    autoFocusInput: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lifecycleInFlightRef.current = false;
      lifecycleReqGenRef.current += 1;
      balanceInFlightRef.current = false;
      balanceReqGenRef.current += 1;
      notesInFlightRef.current = false;
      notesReqGenRef.current += 1;
      historyReqGenRef.current += 1;
      copyReqGenRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (editingNotes && notesTextareaRef.current) {
      notesTextareaRef.current.focus();
      const len = notesTextareaRef.current.value.length;
      notesTextareaRef.current.setSelectionRange(len, len);
    }
  }, [editingNotes]);

  // Immediately clear transient notices and fence in-flight lifecycle, balance,
  // and notes mutations whenever the active row changes or the book locks.
  useLayoutEffect(() => {
    const prevScope = scopeRef.current;
    if (prevScope.lockEpoch !== lockEpoch || prevScope.rowId !== nextRowId) {
      scopeRef.current = { lockEpoch, rowId: nextRowId };
      lifecycleReqGenRef.current += 1;
      lifecycleInFlightRef.current = false;
      balanceReqGenRef.current += 1;
      balanceInFlightRef.current = false;
      notesReqGenRef.current += 1;
      notesInFlightRef.current = false;
      historyReqGenRef.current += 1;
      copyReqGenRef.current += 1;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopiedField(null);
      setClipboardNotice(null);
      setLifecycleNotice(null);
      setErrorText(null);
      setLifecycleBusy(false);
      setBalanceBusy(false);
      balanceEditBaseRef.current = null;
      setQuickBalanceError(null);
      setEditingNotes(false);
      setLoginDraft(null);
      setLoginBusy(false);
      setNumberDraft(null);
      setNumberBusy(false);
      setNotesBusy(false);
      setNotesError(null);
      setLocalRowOverride(null);
      setHistoryRows([]);
      setHistoryLoading(false);
      setHistoryError(null);
      setHistoryExpanded(false);
    }
  }, [nextRowId, lockEpoch]);

  // Preserve typed input when the active record refreshes during editing.
  useLayoutEffect(() => {
    if (balanceEditBaseRef.current) return;
    setBalanceDraft(currentEditableBalance);
    setQuickBalanceError(null);
  }, [
    lockEpoch,
    effectiveRowId,
    effectiveRowVersion,
    effectiveRowBalanceMinor,
    currentEditableBalance,
  ]);

  // Reset inline ordinary notes editor whenever row, version, notes, or lockEpoch changes.
  useLayoutEffect(() => {
    notesReqGenRef.current += 1;
    notesInFlightRef.current = false;
    setEditingNotes(false);
    setNotesDraft(effectiveRowNotes);
    setNotesBusy(false);
    setNotesError(null);
  }, [lockEpoch, effectiveRowId, effectiveRowVersion, effectiveRowNotes]);

  // Fetch recent balance observations whenever the active row opens or updates,
  // strictly fenced against unmount, row switches, and lockEpoch increments.
  useEffect(() => {
    if (effectiveRowId === null || typeof client.listBalanceObservations !== "function") {
      historyReqGenRef.current += 1;
      setHistoryRows([]);
      setHistoryLoading(false);
      setHistoryError(null);
      return;
    }
    const targetEpoch = lockEpoch;
    const targetRowId = effectiveRowId;
    const reqGen = historyReqGenRef.current + 1;
    historyReqGenRef.current = reqGen;
    setHistoryLoading(true);
    setHistoryError(null);

    const isHistoryScopeActive = (): boolean =>
      mountedRef.current &&
      scopeRef.current.lockEpoch === targetEpoch &&
      scopeRef.current.rowId === targetRowId &&
      historyReqGenRef.current === reqGen;

    void client
      .listBalanceObservations(targetRowId, HISTORY_FETCH_LIMIT)
      .then((rows) => {
        if (!isHistoryScopeActive()) {
          return;
        }
        setHistoryRows(rows.slice(0, HISTORY_FETCH_LIMIT));
      })
      .catch((err) => {
        if (!isHistoryScopeActive()) {
          return;
        }
        if (isLockedIpcError(err)) {
          onLockedError();
          return;
        }
        setHistoryRows([]);
        setHistoryError(t("drawer-history-error"));
      })
      .finally(() => {
        if (isHistoryScopeActive()) {
          setHistoryLoading(false);
        }
      });
  }, [
    client,
    effectiveRowId,
    effectiveRowVersion,
    effectiveRowBalanceMinor,
    effectiveRowLastChecked,
    lockEpoch,
    historyReloadNonce,
    onLockedError,
    t,
  ]);

  const sparkline = useMemo(() => buildSparklineGeometry(historyRows), [historyRows]);
  const historyWithDelta = useMemo(
    () => computeHistoryRowsWithDelta(historyRows),
    [historyRows],
  );

  const hasRowNav = Boolean(navPosition && navPosition.total > 1);
  const canNavigatePrev = Boolean(
    hasRowNav && navPosition && navPosition.index > 0 && onNavigatePrev,
  );
  const canNavigateNext = Boolean(
    hasRowNav && navPosition && navPosition.index < navPosition.total - 1 && onNavigateNext,
  );

  // Support Alt+ArrowUp / Alt+ArrowDown to step through accounts while the drawer is open,
  // unless an inline notes edit is active.
  useEffect(() => {
    if (!row || !hasRowNav || typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || editingNotes) {
        return;
      }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
        return;
      }
      if (e.key === "ArrowUp") {
        if (canNavigatePrev) {
          e.preventDefault();
          onNavigatePrev?.();
        }
      } else if (e.key === "ArrowDown") {
        if (canNavigateNext) {
          e.preventDefault();
          onNavigateNext?.();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    row,
    hasRowNav,
    editingNotes,
    canNavigatePrev,
    canNavigateNext,
    onNavigatePrev,
    onNavigateNext,
  ]);

  if (!row || !effectiveRow) {
    return null;
  }

  const effectiveToday = today || localTodayIsoDate();
  const isClosed = isClosedOnDate(effectiveRow.closed_on, effectiveToday);
  const scale = effectiveRowScale;
  const lastCheckedFormatted = effectiveRow.last_checked
    ? formatDate(effectiveRow.last_checked)
    : t("sheet-never");
  const lastCheckedRelativeAge =
    today && effectiveRow.last_checked
      ? formatRelativeAge(effectiveRow.last_checked, today, t)
      : null;

  const handleCopy = (req: SecretFieldReq) => {
    setClipboardNotice(null);
    void secretActions.copySecret(req);
  };

  const handleCopyHandle = async (field: DrawerCopyField, rawText: string) => {
    const targetEpoch = lockEpoch;
    const targetRowId = effectiveRow.id;
    const reqGen = copyReqGenRef.current + 1;
    copyReqGenRef.current = reqGen;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }

    const ok = await copyPlainText(rawText);
    if (
      !mountedRef.current ||
      scopeRef.current.lockEpoch !== targetEpoch ||
      scopeRef.current.rowId !== targetRowId ||
      copyReqGenRef.current !== reqGen
    ) {
      return;
    }

    if (!ok) {
      setCopiedField(null);
      pushToast({ kind: "error", text: t("drawer-copy-failed") });
      return;
    }

    setCopiedField(field);
    const hasFullNumber = Boolean(effectiveRow.account_number?.trim());
    const toastKey =
      field === "last4"
        ? hasFullNumber
          ? "drawer-copied-account-number"
          : "drawer-copied-last4"
        : field === "username"
          ? "drawer-copied-username"
          : "drawer-copied-url";
    pushToast({ kind: "success", text: t(toastKey) });

    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      if (
        mountedRef.current &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId &&
        copyReqGenRef.current === reqGen
      ) {
        setCopiedField(null);
      }
    }, COPY_FEEDBACK_MS);
  };

  const handleOpenLogin = (url: string) => openExternalUrl(url);

  const handleSaveNumber = async () => {
    if (readOnly || !numberDraft || numberBusy) return;
    const scope = scopeRef.current;
    const isActive = () => mountedRef.current && scopeRef.current === scope;
    setNumberBusy(true);
    setErrorText(null);
    try {
      const updated = await client.updateAccount(effectiveRow.id, {
        expected_version: numberDraft.version,
        account_number: numberDraft.value.trim() || null,
      });
      if (!isActive()) return;
      setLocalRowOverride(updated);
      setNumberDraft(null);
      onRowUpdated?.(updated);
      await onDataUpdated?.();
    } catch (err) {
      if (isActive()) handleError(err);
    } finally {
      if (isActive()) setNumberBusy(false);
    }
  };

  const handleSaveLogin = async () => {
    if (readOnly || !loginDraft || loginBusy) return;
    const url = loginDraft.url.trim();
    if (url && !isHttpUrl(url)) {
      setErrorText(formatError("invalid_url"));
      return;
    }
    const scope = scopeRef.current;
    const isActive = () => mountedRef.current && scopeRef.current === scope;
    setLoginBusy(true);
    setErrorText(null);
    try {
      const updated = await client.updateAccount(effectiveRow.id, {
        expected_version: loginDraft.version,
        login_url: url || null,
        login_username: loginDraft.username.trim() || null,
      });
      if (!isActive()) return;
      setLocalRowOverride(updated);
      setLoginDraft(null);
      onRowUpdated?.(updated);
      await onDataUpdated?.();
    } catch (err) {
      if (isActive()) handleError(err);
    } finally {
      if (isActive()) setLoginBusy(false);
    }
  };

  const isLifecycleScopeActive = (
    targetEpoch: number,
    targetRowId: number,
    reqGen: number,
  ): boolean =>
    mountedRef.current &&
    scopeRef.current.lockEpoch === targetEpoch &&
    scopeRef.current.rowId === targetRowId &&
    lifecycleReqGenRef.current === reqGen;

  const isBalanceScopeActive = (
    targetEpoch: number,
    targetRowId: number,
    reqGen: number,
  ): boolean =>
    mountedRef.current &&
    scopeRef.current.lockEpoch === targetEpoch &&
    scopeRef.current.rowId === targetRowId &&
    balanceReqGenRef.current === reqGen;

  const isNotesScopeActive = (
    targetEpoch: number,
    targetRowId: number,
    reqGen: number,
  ): boolean =>
    mountedRef.current &&
    scopeRef.current.lockEpoch === targetEpoch &&
    scopeRef.current.rowId === targetRowId &&
    notesReqGenRef.current === reqGen;

  const hasOrdinaryNotes = effectiveRowNotes.trim().length > 0;
  const isNotesDirty = notesDraft !== effectiveRowNotes;

  const handleStartNotesEdit = () => {
    if (readOnly || notesBusy || lifecycleBusy) {
      return;
    }
    setNotesDraft(effectiveRowNotes);
    setNotesError(null);
    setEditingNotes(true);
  };

  const handleSaveNotes = async () => {
    if (readOnly || !isNotesDirty || notesInFlightRef.current || lifecycleInFlightRef.current) {
      return;
    }
    const activeRow = effectiveRow;
    const cleaned = notesDraft.trim() || null;
    const targetEpoch = lockEpoch;
    const targetRowId = activeRow.id;
    const reqGen = notesReqGenRef.current + 1;
    notesReqGenRef.current = reqGen;
    notesInFlightRef.current = true;
    setNotesBusy(true);
    setNotesError(null);
    setErrorText(null);
    try {
      const updated = await client.updateAccountNotes(activeRow.id, cleaned, activeRow.version);
      if (!isNotesScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(updated);
      setEditingNotes(false);
      setNotesDraft(updated.notes ?? "");
      onRowUpdated?.(updated);
      pushToast({
        kind: "success",
        text: t("drawer-notes-saved", { name: updated.name }),
      });
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      if (!isNotesScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      handleError(err);
    } finally {
      if (
        notesReqGenRef.current === reqGen &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId
      ) {
        notesInFlightRef.current = false;
        if (mountedRef.current) {
          setNotesBusy(false);
        }
      }
    }
  };

  const handleQuickBalanceSave = async () => {
    if (readOnly || isClosed || balanceInFlightRef.current || lifecycleInFlightRef.current) {
      return;
    }
    if (quickBalanceHidden) {
      return;
    }
    const activeRow = effectiveRow;
    const baseline = balanceEditBaseRef.current ?? activeRow;
    const activeScale = baseline.currency_scale ?? scale;
    const rawValue = balanceDraft;
    const trimmed = rawValue.trim();
    let amountMinor: string | null = null;

    if (rawValue.length > 0 && trimmed.length > 0) {
      const parsed = parseBalanceExpressionToMinor(rawValue, activeScale, locale);
      if (!parsed.ok) {
        setQuickBalanceError(
          parsed.multiCell
            ? t("register-invalid-money-multicell")
            : t("drawer-balance-invalid"),
        );
        return;
      }
      amountMinor = parsed.minor.toString();
    } else if (rawValue.includes("\t") || rawValue.includes("\r") || rawValue.includes("\n")) {
      setQuickBalanceError(t("register-invalid-money-multicell"));
      return;
    }

    const targetEpoch = lockEpoch;
    const targetRowId = activeRow.id;
    const reqGen = balanceReqGenRef.current + 1;
    balanceReqGenRef.current = reqGen;
    balanceInFlightRef.current = true;
    setBalanceBusy(true);
    setQuickBalanceError(null);
    setErrorText(null);
    try {
      const res = await client.saveBalance({
        account_id: activeRow.id,
        expected_version: baseline.version,
        idempotency_key: createIdempotencyKey(),
        edit: {
          kind: "set",
          amount_minor: amountMinor,
          as_of: effectiveToday,
        },
      }, baseline);
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(res.row);
      onRowUpdated?.(res.row);
      onBalanceSaved?.(res);
      setHistoryReloadNonce((n) => n + 1);
      const nextScale = res.row.currency_scale ?? defaultCurrencyScale(res.row.currency);
      const scaleOrCurrencyChanged =
        res.row.currency !== baseline.currency || nextScale !== scale;
      if (res.outcome !== "conflict") {
        balanceEditBaseRef.current = null;
        setBalanceDraft(minorUnitsToEditableString(res.row.balance_minor, nextScale));
        pushToast({
          kind: "success",
          text:
            amountMinor === null
              ? t("review-saved-cleared", { name: res.row.name })
              : t("drawer-balance-updated", { name: res.row.name }),
        });
      } else if (scaleOrCurrencyChanged) {
        balanceEditBaseRef.current = null;
        setBalanceDraft(minorUnitsToEditableString(res.row.balance_minor, nextScale));
      } else {
        // Preserve the user's draft with the refreshed baseline version so a quick retry succeeds.
        balanceEditBaseRef.current = res.row;
      }
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      handleError(err);
    } finally {
      if (
        balanceReqGenRef.current === reqGen &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId
      ) {
        balanceInFlightRef.current = false;
        if (mountedRef.current) {
          setBalanceBusy(false);
        }
      }
    }
  };

  const handleQuickConfirmUnchanged = async () => {
    if (readOnly || isClosed || balanceInFlightRef.current || lifecycleInFlightRef.current) {
      return;
    }
    const activeRow = effectiveRow;
    const targetEpoch = lockEpoch;
    const targetRowId = activeRow.id;
    const reqGen = balanceReqGenRef.current + 1;
    balanceReqGenRef.current = reqGen;
    balanceInFlightRef.current = true;
    setBalanceBusy(true);
    setQuickBalanceError(null);
    setErrorText(null);
    try {
      const res = await client.saveBalance({
        account_id: activeRow.id,
        expected_version: activeRow.version,
        idempotency_key: createIdempotencyKey(),
        edit: { kind: "confirm_unchanged" },
      }, activeRow);
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(res.row);
      onRowUpdated?.(res.row);
      onBalanceSaved?.(res);
      setHistoryReloadNonce((n) => n + 1);
      if (res.outcome !== "conflict") {
        pushToast({
          kind: "success",
          text: t("drawer-balance-confirmed", { name: res.row.name }),
        });
      }
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      handleError(err);
    } finally {
      if (
        balanceReqGenRef.current === reqGen &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId
      ) {
        balanceInFlightRef.current = false;
        if (mountedRef.current) {
          setBalanceBusy(false);
        }
      }
    }
  };

  const handleCloseAccount = async () => {
    if (readOnly || lifecycleInFlightRef.current) {
      return;
    }
    const activeRow = effectiveRow;
    const targetEpoch = lockEpoch;
    const targetRowId = activeRow.id;
    const reqGen = lifecycleReqGenRef.current + 1;
    lifecycleReqGenRef.current = reqGen;
    lifecycleInFlightRef.current = true;
    setLifecycleBusy(true);
    setErrorText(null);
    setLifecycleNotice(null);
    try {
      const updated = await client.closeAccount(
        activeRow.id,
        effectiveToday,
        activeRow.version,
      );
      if (!isLifecycleScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(updated);
      onRowUpdated?.(updated);
      const closedMsg = t("detail-closed-success", { name: updated.name });
      setLifecycleNotice({
        kind: "success",
        text: closedMsg,
      });
      let closeUndone = false;
      const startToastEpoch = getToastEpoch();
      pushToast({
        kind: "success",
        text: closedMsg,
        durationMs: 6000,
        expectedEpoch: startToastEpoch,
        actionLabel: t("register-undo-btn"),
        onAction: () => {
          if (
            closeUndone ||
            getToastEpoch() !== startToastEpoch ||
            scopeRef.current.lockEpoch !== targetEpoch
          ) {
            return;
          }
          closeUndone = true;
          void (async () => {
            try {
              const reopened = await client.reopenAccount(updated.id, updated.version);
              if (getToastEpoch() !== startToastEpoch || scopeRef.current.lockEpoch !== targetEpoch) {
                return;
              }
              if (mountedRef.current && scopeRef.current.rowId === reopened.id) {
                setLocalRowOverride(reopened);
                setLifecycleNotice(null);
              }
              onRowUpdated?.(reopened);
              await onDataUpdated?.();
            } catch (err) {
              if (
                isStaleSessionError(err) ||
                getToastEpoch() !== startToastEpoch ||
                scopeRef.current.lockEpoch !== targetEpoch
              ) {
                return;
              }
              const ipcErr = normalizeIpcError(err);
              if (ipcErr.code === "locked") {
                onLockedError();
                return;
              }
              if (mountedRef.current && scopeRef.current.rowId === updated.id) {
                handleError(err);
              } else {
                pushToast({
                  kind: "error",
                  text: formatError(ipcErr.code, ipcErr.details),
                  expectedEpoch: startToastEpoch,
                });
              }
            }
          })();
        },
      });
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      if (!isLifecycleScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      handleError(err);
    } finally {
      if (
        lifecycleReqGenRef.current === reqGen &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId
      ) {
        lifecycleInFlightRef.current = false;
        if (mountedRef.current) {
          setLifecycleBusy(false);
        }
      }
    }
  };

  const handleReopenAccount = async () => {
    if (readOnly || lifecycleInFlightRef.current) {
      return;
    }
    const activeRow = effectiveRow;
    const targetEpoch = lockEpoch;
    const targetRowId = activeRow.id;
    const reqGen = lifecycleReqGenRef.current + 1;
    lifecycleReqGenRef.current = reqGen;
    lifecycleInFlightRef.current = true;
    setLifecycleBusy(true);
    setErrorText(null);
    setLifecycleNotice(null);
    try {
      const updated = await client.reopenAccount(activeRow.id, activeRow.version);
      if (!isLifecycleScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(updated);
      onRowUpdated?.(updated);
      setLifecycleNotice({
        kind: "success",
        text: t("detail-reopened-success", { name: updated.name }),
      });
      if (onDataUpdated) {
        await onDataUpdated();
      }
    } catch (err) {
      if (!isLifecycleScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      handleError(err);
    } finally {
      if (
        lifecycleReqGenRef.current === reqGen &&
        scopeRef.current.lockEpoch === targetEpoch &&
        scopeRef.current.rowId === targetRowId
      ) {
        lifecycleInFlightRef.current = false;
        if (mountedRef.current) {
          setLifecycleBusy(false);
        }
      }
    }
  };

  const loginPasswordReq: SecretFieldReq | null =
    effectiveRow.login_id !== null && effectiveRow.login_id !== undefined
      ? { entity: "login", id: effectiveRow.login_id, field: "password" }
      : null;

  const secretNoteReq: SecretFieldReq = {
    entity: "account",
    id: effectiveRow.id,
    field: "secret_note",
  };

  const fullNumberValue = effectiveRow.account_number?.trim() ?? "";
  const canEditNumber = !readOnly && normalizeInvestmentAccountKind(effectiveRow.kind) !== null;
  const last4Value =
    effectiveRow.last4?.trim() ||
    (fullNumberValue.length > 4 ? fullNumberValue.slice(-4) : fullNumberValue);
  const copyNumberValue = fullNumberValue || last4Value;
  const copyCardNumber = fullNumberValue &&
    (effectiveRow.kind === "credit_card" || effectiveRow.kind === "debit_card");
  const copyNumberLabel = t(copyCardNumber ? "copy-full-card-number"
    : fullNumberValue ? "drawer-copy-account-number" : "drawer-copy-last4");
  const displayNumberValue =
    !maskAmounts && fullNumberValue
      ? fullNumberValue
      : last4Value
        ? `••••${last4Value}`
        : "";
  const loginUrlValue = effectiveRow.login_url?.trim() ?? "";
  const loginUsernameValue = effectiveRow.login_username?.trim() ?? "";
  const kindLabel = localizeKind(effectiveRow.kind, t);
  const subtypeLabel = effectiveRow.subtype?.trim() ?? "";
  const kindChipLabel = subtypeLabel ? `${kindLabel} · ${subtypeLabel}` : kindLabel;
  const ownerDotColor = effectiveRow.is_joint
    ? "var(--color-joint-accent)"
    : (effectiveRow.primary_owner_color?.trim() || null);

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-drawer-title"
      data-testid="row-detail-drawer"
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          !balanceBusy &&
          !notesBusy &&
          !numberBusy &&
          !loginBusy &&
          !lifecycleBusy &&
          !numberDraft &&
          !loginDraft &&
          !editingNotes &&
          balanceDraft.trim() === currentEditableBalance.trim()
        ) {
          onClose();
        }
      }}
    >
      <aside className="drawer-panel">
        <div className="modal-header drawer-header">
          <div className="drawer-header-title">
            <h2 id="detail-drawer-title">{effectiveRow.name}</h2>
            <div className="field-hint">
              {t("detail-title")} · {localizeKind(effectiveRow.kind, t)} ·{" "}
              {localizeBucket(effectiveRow.bucket, t)}
            </div>
          </div>
          <div className="drawer-header-controls">
            {hasRowNav && navPosition && (
              <div
                className="drawer-row-nav"
                data-testid="drawer-row-nav"
                role="group"
                aria-label={t("drawer-nav-position", {
                  current: navPosition.index + 1,
                  total: navPosition.total,
                })}
              >
                <button
                  type="button"
                  className="drawer-nav-btn"
                  data-testid="drawer-nav-prev"
                  disabled={!canNavigatePrev}
                  aria-label={t("drawer-nav-prev")}
                  title={t("drawer-nav-prev-tooltip")}
                  onClick={() => onNavigatePrev?.()}
                >
                  <span aria-hidden="true">↑</span>
                </button>
                <span className="drawer-nav-pos mono-num" data-testid="drawer-nav-position">
                  {t("drawer-nav-position", {
                    current: navPosition.index + 1,
                    total: navPosition.total,
                  })}
                </span>
                <button
                  type="button"
                  className="drawer-nav-btn"
                  data-testid="drawer-nav-next"
                  disabled={!canNavigateNext}
                  aria-label={t("drawer-nav-next")}
                  title={t("drawer-nav-next-tooltip")}
                  onClick={() => onNavigateNext?.()}
                >
                  <span aria-hidden="true">↓</span>
                </button>
              </div>
            )}
            <button type="button" onClick={onClose}>
              {t("detail-close")}
            </button>
          </div>
        </div>

        <div className="drawer-meta-strip" data-testid="drawer-meta-strip">
          <span
            className={
              isClosed
                ? "drawer-meta-chip badge badge--aging"
                : "drawer-meta-chip badge badge--fresh"
            }
            data-testid="drawer-status-chip"
          >
            {isClosed
              ? effectiveRow.closed_on
                ? t("drawer-status-closed-on", { date: formatDate(effectiveRow.closed_on) })
                : t("badge-closed")
              : t("drawer-status-open")}
          </span>
          <span className="drawer-meta-chip" data-testid="drawer-kind-chip">
            {kindChipLabel}
          </span>
          <span className="drawer-meta-chip mono-num" data-testid="drawer-currency-chip">
            {effectiveRow.currency}
          </span>
          {effectiveRow.owner_names.length > 0 && (
            <span className="drawer-meta-chip" data-testid="drawer-owners-chip">
              {ownerDotColor && (
                <span
                  className="owner-dot"
                  style={{ backgroundColor: ownerDotColor }}
                  aria-hidden="true"
                />
              )}
              <span>{effectiveRow.owner_names.join(", ")}</span>
            </span>
          )}
          {effectiveRow.counts_toward_net_worth === false && (
            <span
              className="drawer-meta-chip badge badge--aging"
              data-testid="drawer-excluded-chip"
            >
              {t("drawer-excluded-nw-badge")}
            </span>
          )}
          {onOpenAttachments && (
            <button
              type="button"
              className="drawer-meta-chip drawer-meta-chip--action mono-num"
              data-testid="drawer-attachments-shortcut"
              onClick={() => onOpenAttachments(effectiveRow)}
            >
              <svg
                className="drawer-meta-chip-icon"
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M13.5 7.5 7.8 13.2a3.2 3.2 0 0 1-4.5-4.5L9.5 2.5a2.1 2.1 0 0 1 3 3L6.3 11.7a1 1 0 0 1-1.4-1.4l5.2-5.2" />
              </svg>
              <span>{t("drawer-files-chip", { count: attachmentCount })}</span>
            </button>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <StalenessBadge staleness={effectiveRow.staleness} />
          {effectiveRow.is_joint && (
            <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>
          )}
          {effectiveRow.business && <span className="tag-badge">{t("badge-business")}</span>}
          {isClosed && (
            <span className="tag-badge tag-badge--closed" data-testid="detail-closed-badge">
              {effectiveRow.closed_on
                ? t("badge-closed-on", { date: formatDate(effectiveRow.closed_on) })
                : t("badge-closed")}
            </span>
          )}
          <div
            style={{
              marginLeft: "auto",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              flexWrap: "wrap",
            }}
          >
            {isClosed ? (
              <button
                type="button"
                className="btn-sm"
                disabled={lifecycleBusy || readOnly}
                data-testid="detail-reopen-account-btn"
                onClick={() => void handleReopenAccount()}
              >
                {t("detail-reopen-account")}
              </button>
            ) : (
              <button
                type="button"
                className="btn-sm btn-danger"
                disabled={lifecycleBusy || readOnly}
                data-testid="detail-close-account-btn"
                onClick={() => void handleCloseAccount()}
              >
                {t("detail-mark-closed")}
              </button>
            )}
            {onOpenAttachments && (
              <button
                type="button"
                className="btn-sm"
                data-testid="detail-open-attachments-btn"
                onClick={() => onOpenAttachments(effectiveRow)}
              >
                {attachmentCount > 0
                  ? t("att-open-button-count", { count: attachmentCount })
                  : t("att-open-button")}
              </button>
            )}
          </div>
        </div>

        <div className="secret-box">
          <div className="secret-row">
            <span className="field-label">{t("col-balance")}</span>
            <MaskedMoneyValue
              as="strong"
              valueMinor={effectiveRow.balance_minor}
              currency={effectiveRow.currency}
              scale={scale}
              maskAmounts={maskAmounts}
            />
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-owners")}</span>
            <span>{effectiveRow.owner_names.join(", ")}</span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-currency")}</span>
            <span className="mono-num">{effectiveRow.currency}</span>
          </div>
          {(copyNumberValue || canEditNumber) && (
            <div className="secret-row" data-testid="detail-last4-row">
              <span className="field-label">{t(fullNumberValue || canEditNumber ? "sheet-col-account-number" : "col-last4")}</span>
              <span className="drawer-copy-inline">
                <span className="mono-num" data-testid="detail-last4-value">
                  {displayNumberValue}
                </span>
                <button
                  type="button"
                  className={
                    copiedField === "last4"
                      ? "drawer-copy-btn drawer-copy-btn--copied"
                      : "drawer-copy-btn"
                  }
                  data-testid="drawer-copy-last4-btn"
                  data-copied={copiedField === "last4" ? "true" : "false"}
                  aria-label={copyNumberLabel}
                  title={copyNumberLabel}
                  onClick={() => {
                    if (copyCardNumber) {
                      handleCopy({ entity: "card_extras", id: effectiveRow.id, field: "full_number" });
                    } else {
                      void handleCopyHandle("last4", copyNumberValue);
                    }
                  }}
                  hidden={!copyNumberValue}
                >
                  {copiedField === "last4" ? (
                    <>
                      <span aria-hidden="true">✓</span> {t("drawer-copied-inline")}
                    </>
                  ) : (
                    t("secret-copy")
                  )}
                </button>
                {canEditNumber && !numberDraft && (
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() => setNumberDraft({ value: fullNumberValue, version: effectiveRow.version })}
                  >
                    {t("detail-edit-account-number")}
                  </button>
                )}
              </span>
            </div>
          )}
          {numberDraft && canEditNumber && (
            <form
              aria-label={t("detail-edit-account-number")}
              className="inline-edit-form-highlight"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSaveNumber();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !numberBusy) {
                  event.preventDefault();
                  event.stopPropagation();
                  setNumberDraft(null);
                }
              }}
            >
              <div className="field">
                <label className="field-label" htmlFor={`drawer-acct-num-${effectiveRow.id}`}>
                  {t("detail-edit-account-number")}
                </label>
                <PasswordInput
                  id={`drawer-acct-num-${effectiveRow.id}`}
                  showCapsLock={false}
                  inputClassName="mono-num"
                  autoFocus
                  autoComplete="off"
                  maxLength={256}
                  disabled={numberBusy}
                  lockEpoch={lockEpoch}
                  value={numberDraft.value}
                  onChange={(next) => setNumberDraft({ ...numberDraft, value: next })}
                />
              </div>
              <div className="btn-row">
                <button type="button" className="btn-sm btn-subtle" disabled={numberBusy}
                  onClick={() => setNumberDraft(null)}>
                  {t("dialog-cancel")}
                </button>
                <button type="submit" className="btn-primary btn-sm" disabled={numberBusy} aria-busy={numberBusy || undefined}>
                  {t("dialog-save")}
                </button>
              </div>
            </form>
          )}
          <div className="secret-row">
            <span className="field-label">{t("col-last-checked")}</span>
            <span
              className="mono-num"
              data-testid="detail-last-checked"
              title={
                effectiveRow.last_checked && lastCheckedRelativeAge
                  ? `${lastCheckedFormatted} (${lastCheckedRelativeAge})`
                  : lastCheckedFormatted
              }
            >
              {lastCheckedFormatted}
              {lastCheckedRelativeAge && (
                <span className="checked-age-hint">({lastCheckedRelativeAge})</span>
              )}
            </span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-version")}</span>
            <span className="mono-num">v{effectiveRow.version}</span>
          </div>
        </div>

        <section className="drawer-quick-balance" data-testid="drawer-quick-balance">
          <div className="drawer-quick-balance-header">
            <label className="field-label" htmlFor="drawer-quick-balance-input">
              {t("drawer-quick-balance-heading")}
            </label>
            <span className="field-hint mono-num">{effectiveRow.currency}</span>
          </div>
          <div className="drawer-quick-balance-controls">
            <input
              id="drawer-quick-balance-input"
              ref={quickInputRef}
              type="text"
              inputMode="decimal"
              data-testid="drawer-quick-balance-input"
              className={
                maskAmounts && !quickBalanceHidden ? "input mono-num amount-masked" : "input mono-num"
              }
              aria-invalid={Boolean(quickBalanceError)}
              placeholder={quickBalanceHidden ? "••••" : t("drawer-quick-balance-placeholder")}
              title={t("balance-expression-hint")}
              value={quickBalanceHidden ? "" : balanceDraft}
              disabled={balanceBusy || lifecycleBusy || readOnly || isClosed}
              onChange={(e) => {
                noPeekInput.markEdited(quickBalanceMaskKey);
                balanceEditBaseRef.current ??= effectiveRow;
                setBalanceDraft(e.target.value);
                if (quickBalanceError) {
                  setQuickBalanceError(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !readOnly && !isClosed && !balanceBusy && !lifecycleBusy) {
                  e.preventDefault();
                  void handleQuickBalanceSave();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  balanceEditBaseRef.current = null;
                  setBalanceDraft(currentEditableBalance);
                  setQuickBalanceError(null);
                  quickInputRef.current?.blur();
                }
              }}
            />
            <div className="drawer-quick-balance-actions">
              <button
                type="button"
                className="btn-primary btn-sm"
                data-testid="drawer-quick-balance-save"
                disabled={balanceBusy || lifecycleBusy || readOnly || isClosed}
                onClick={() => void handleQuickBalanceSave()}
              >
                {t("review-save")}
              </button>
              <button
                type="button"
                className="btn-sm"
                data-testid="drawer-quick-confirm-btn"
                disabled={balanceBusy || lifecycleBusy || readOnly || isClosed}
                onClick={() => void handleQuickConfirmUnchanged()}
              >
                {t("review-confirm-unchanged")}
              </button>
            </div>
          </div>
          {!maskAmounts && !isClosed && (() => {
            const parsed = parseBalanceExpressionToMinor(balanceDraft, scale, locale);
            if (!parsed.ok || !parsed.isExpression) {
              return null;
            }
            return (
              <div
                className="balance-expr-preview mono-num"
                data-testid="drawer-quick-balance-preview"
                aria-live="polite"
              >
                {t("balance-expression-preview", {
                  value: formatMoney(parsed.minor.toString(), effectiveRow.currency, scale),
                })}
              </div>
            );
          })()}
          {quickBalanceError && (
            <div className="field-error" role="alert" data-testid="drawer-quick-balance-error">
              {quickBalanceError}
            </div>
          )}
          {isClosed && (
            <div className="field-hint" data-testid="drawer-quick-balance-closed-hint">
              {t("drawer-quick-balance-closed")}
            </div>
          )}
        </section>

        {/* Recent Balance Observations History & Sparkline */}
        <section className="drawer-history-section" data-testid="drawer-balance-history">
          <div className="drawer-history-header">
            <strong>{t("drawer-history-heading")}</strong>
            {historyRows.length > 0 && (
              <span className="field-hint mono-num">{historyRows.length}</span>
            )}
          </div>

          {historyLoading && historyRows.length === 0 && !historyError && (
            <ScreenLoadingSkeleton
              variant="drawer"
              label={t("drawer-history-loading")}
              testId="drawer-history-skeleton"
            />
          )}

          {historyError && (
            <div className="field-error" role="status" data-testid="drawer-history-error">
              {historyError}
            </div>
          )}

          {!historyLoading && !historyError && historyRows.length === 0 && (
            <div className="field-hint" data-testid="drawer-history-empty">
              {t("drawer-history-empty")}
            </div>
          )}

          {historyRows.length > 0 && (
            <>
              {maskAmounts ? (
                <div
                  className="drawer-sparkline-masked"
                  data-testid="drawer-balance-sparkline-masked"
                >
                  {t("drawer-history-masked")}
                </div>
              ) : (
                sparkline && (
                  <div className="drawer-sparkline-wrap">
                    <svg
                      className="drawer-sparkline"
                      viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
                      preserveAspectRatio="none"
                      role="img"
                      aria-label={t("drawer-history-sparkline-label", {
                        count: sparkline.pointCount,
                      })}
                      data-testid="drawer-balance-sparkline"
                    >
                      <path className="drawer-sparkline-area" d={sparkline.areaPath} />
                      <polyline
                        className="drawer-sparkline-line"
                        points={sparkline.polylinePoints}
                      />
                      <circle
                        className="drawer-sparkline-dot"
                        cx={sparkline.lastX}
                        cy={sparkline.lastY}
                        r={3}
                      />
                    </svg>
                  </div>
                )
              )}

              <table className="drawer-history-table">
                <thead>
                  <tr>
                    <th scope="col">{t("drawer-history-col-date")}</th>
                    <th scope="col">{t("drawer-history-col-balance")}</th>
                    <th scope="col">{t("drawer-history-col-change")}</th>
                  </tr>
                </thead>
                <tbody>
                  {(historyExpanded
                    ? historyWithDelta
                    : historyWithDelta.slice(0, HISTORY_DEFAULT_VISIBLE)
                  ).map(({ obs, deltaMinor }) => {
                    const obsCurrency = obs.currency_code || effectiveRow.currency;
                    const obsScale =
                      obsCurrency === effectiveRow.currency
                        ? scale
                        : defaultCurrencyScale(obsCurrency);
                    let deltaText = "-";
                    let deltaClass = "mono-num drawer-history-delta--flat";
                    if (deltaMinor !== null) {
                      if (deltaMinor > 0n) {
                        deltaText = `+${formatMoney(deltaMinor.toString(), obsCurrency, obsScale)}`;
                        deltaClass = maskAmounts
                          ? "mono-num"
                          : "mono-num drawer-history-delta--up";
                      } else if (deltaMinor < 0n) {
                        deltaText = `-${formatMoney((-deltaMinor).toString(), obsCurrency, obsScale)}`;
                        deltaClass = maskAmounts
                          ? "mono-num"
                          : "mono-num drawer-history-delta--down";
                      } else {
                        deltaText = formatMoney("0", obsCurrency, obsScale);
                        deltaClass = maskAmounts
                          ? "mono-num"
                          : "mono-num drawer-history-delta--flat";
                      }
                    }

                    return (
                      <tr key={obs.id} data-testid={`drawer-history-row-${obs.id}`}>
                        <td className="mono-num">{formatDate(obs.as_of)}</td>
                        <td className="mono-num">
                          <MaskedMoneyValue
                            valueMinor={obs.amount_minor ?? null}
                            currency={obsCurrency}
                            scale={obsScale}
                            maskAmounts={maskAmounts}
                          />
                        </td>
                        <td className={deltaClass}>
                          {deltaMinor === null ? (
                            "-"
                          ) : (
                            <MaskedValue
                              value={deltaText}
                              masked={maskAmounts}
                              className={deltaClass}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {historyWithDelta.length > HISTORY_DEFAULT_VISIBLE && (
                <button
                  type="button"
                  className="btn-sm drawer-history-toggle"
                  data-testid="drawer-history-toggle"
                  onClick={() => setHistoryExpanded((prev) => !prev)}
                >
                  {historyExpanded
                    ? t("drawer-history-show-less")
                    : t("drawer-history-show-more", {
                        count: historyWithDelta.length - HISTORY_DEFAULT_VISIBLE,
                      })}
                </button>
              )}
            </>
          )}
        </section>

        <StatusBanner
          banner={errorText ? { kind: "error", text: errorText } : null}
          onDismiss={() => setErrorText(null)}
          manualRefreshVersion={manualRefreshVersion}
        />

        <StatusBanner
          banner={lifecycleNotice}
          onDismiss={() => setLifecycleNotice(null)}
          testId="detail-lifecycle-notice"
          role="status"
        />

        <StatusBanner
          banner={clipboardNotice}
          testId="clipboard-notice"
          role="status"
        />

        {/* Login & Password */}
        <section className="secret-box">
          <strong>{t("detail-login-section")}</strong>
          {loginDraft && !readOnly ? (
            <form
              className="inline-edit-form-highlight"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSaveLogin();
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && !loginBusy) {
                  e.preventDefault();
                  e.stopPropagation();
                  setLoginDraft(null);
                  setErrorText(null);
                }
              }}
            >
              <label className="field">
                <span className="field-label">{t("detail-login-url")}</span>
                <input
                  type="url"
                  placeholder="https://..."
                  data-testid="drawer-login-url-input"
                  autoFocus
                  disabled={loginBusy}
                  value={loginDraft.url}
                  onChange={(e) => setLoginDraft({ ...loginDraft, url: e.target.value })}
                />
              </label>
              <label className="field">
                <span className="field-label">{t("detail-login-username")}</span>
                <input
                  type="text"
                  data-testid="drawer-login-username-input"
                  disabled={loginBusy}
                  value={loginDraft.username}
                  onChange={(e) => setLoginDraft({ ...loginDraft, username: e.target.value })}
                />
              </label>
              <div className="btn-row">
                <button type="button" className="btn-sm btn-subtle" disabled={loginBusy} onClick={() => {
                  setLoginDraft(null);
                  setErrorText(null);
                }}>
                  {t("dialog-cancel")}
                </button>
                <button type="submit" className="btn-primary btn-sm" disabled={loginBusy} aria-busy={loginBusy || undefined}>
                  {t("dialog-save")}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="secret-row">
                <span className="field-label">{t("detail-login-url")}</span>
                {loginUrlValue ? (
                  <span className="drawer-copy-inline">
                    <span className="drawer-login-url-value">{loginUrlValue}</span>
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => void handleOpenLogin(loginUrlValue)}
                    >
                      {t("register-open-login")}
                    </button>
                    <button
                      type="button"
                      className={
                        copiedField === "url"
                          ? "drawer-copy-btn drawer-copy-btn--copied"
                          : "drawer-copy-btn"
                      }
                      data-testid="drawer-copy-url-btn"
                      data-copied={copiedField === "url" ? "true" : "false"}
                      aria-label={t("drawer-copy-url")}
                      title={t("drawer-copy-url")}
                      onClick={() => void handleCopyHandle("url", loginUrlValue)}
                    >
                      {copiedField === "url" ? (
                        <>
                          <span aria-hidden="true">✓</span> {t("drawer-copied-inline")}
                        </>
                      ) : (
                        t("secret-copy")
                      )}
                    </button>
                  </span>
                ) : (
                  <span>{t("balance-unknown-dash")}</span>
                )}
              </div>
              <div className="secret-row">
                <span className="field-label">{t("detail-login-username")}</span>
                {loginUsernameValue ? (
                  <span className="drawer-copy-inline">
                    <span className="mono-num" data-testid="detail-login-username-value">
                      {effectiveRow.login_username}
                    </span>
                    <button
                      type="button"
                      className={
                        copiedField === "username"
                          ? "drawer-copy-btn drawer-copy-btn--copied"
                          : "drawer-copy-btn"
                      }
                      data-testid="drawer-copy-username-btn"
                      data-copied={copiedField === "username" ? "true" : "false"}
                      aria-label={t("drawer-copy-username")}
                      title={t("drawer-copy-username")}
                      onClick={() => void handleCopyHandle("username", effectiveRow.login_username!)}
                    >
                      {copiedField === "username" ? (
                        <>
                          <span aria-hidden="true">✓</span> {t("drawer-copied-inline")}
                        </>
                      ) : (
                        t("secret-copy")
                      )}
                    </button>
                  </span>
                ) : (
                  <span className="mono-num">{t("balance-unknown-dash")}</span>
                )}
              </div>
              {!readOnly && (
                <button
                  type="button"
                  className="btn-sm btn-subtle"
                  disabled={loginBusy}
                  onClick={() => {
                    setErrorText(null);
                    setLoginDraft({
                      url: loginUrlValue,
                      username: loginUsernameValue,
                      version: effectiveRow.version,
                    });
                  }}
                >
                  {loginUrlValue ? t("ctx-edit") : t("drawer-add-login-url")}
                </button>
              )}
            </>
          )}
          {loginPasswordReq && (
            <SecretFieldControl
              layout="stacked"
              label={t("detail-login-password")}
              hasSecret={true}
              isRevealed={secretActions.isRevealed(loginPasswordReq)}
              revealedValue={secretActions.getValue(loginPasswordReq)}
              emptyText={t("balance-unknown-dash")}
              valueTestId="secret-login-password"
              revealBusy={secretActions.isRevealBusy(loginPasswordReq)}
              copyBusy={secretActions.isCopyBusy(loginPasswordReq)}
              copiedSecondsLeft={secretActions.copiedSecondsLeftFor(loginPasswordReq)}
              revealedSecondsLeft={secretActions.revealedSecondsLeftFor(loginPasswordReq)}
              onToggleReveal={() => void secretActions.toggleReveal(loginPasswordReq)}
              onCopy={() => handleCopy(loginPasswordReq)}
            />
          )}
        </section>

        {/* Ordinary Notes */}
        <section className="secret-box" data-testid="drawer-notes-section">
          <div className="drawer-notes-header">
            <div className="drawer-notes-header-meta">
              <strong>{t("detail-notes-section")}</strong>
              {editingNotes && isNotesDirty && (
                <span className="drawer-notes-dirty-pill" data-testid="drawer-notes-dirty">
                  {t("drawer-notes-unsaved")}
                </span>
              )}
            </div>
            {!editingNotes && (
              <button
                type="button"
                className="btn-sm"
                data-testid="drawer-notes-edit-btn"
                disabled={readOnly || notesBusy || lifecycleBusy}
                onClick={handleStartNotesEdit}
              >
                {hasOrdinaryNotes ? t("drawer-notes-edit") : t("drawer-notes-add")}
              </button>
            )}
          </div>
          {editingNotes ? (
            <div className="drawer-notes-editor">
              <textarea
                ref={notesTextareaRef}
                rows={3}
                className="drawer-notes-textarea"
                data-testid="drawer-notes-textarea"
                aria-label={t("detail-notes-section")}
                placeholder={t("drawer-notes-placeholder")}
                value={notesDraft}
                disabled={notesBusy || readOnly}
                onChange={(e) => {
                  setNotesDraft(e.target.value);
                  if (notesError) {
                    setNotesError(null);
                  }
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                    e.preventDefault();
                    if (isNotesDirty && !notesBusy && !readOnly) {
                      void handleSaveNotes();
                    }
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    handleCancelNotesEdit();
                  }
                }}
              />
              {notesError && (
                <div className="field-error" role="alert" data-testid="drawer-notes-error">
                  {notesError}
                </div>
              )}
              <div className="drawer-notes-actions">
                <span className="field-hint">
                  {t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
                </span>
                <div className="drawer-notes-action-buttons">
                  <button
                    type="button"
                    className="btn-sm"
                    data-testid="drawer-notes-cancel-btn"
                    disabled={notesBusy}
                    onClick={handleCancelNotesEdit}
                  >
                    {t("dialog-cancel")}
                  </button>
                  <button
                    type="button"
                    className="btn-sm btn-primary"
                    data-testid="drawer-notes-save-btn"
                    disabled={!isNotesDirty || notesBusy || readOnly}
                    onClick={() => void handleSaveNotes()}
                  >
                    {t("dialog-save")}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ whiteSpace: "pre-wrap" }} data-testid="drawer-notes-display">
              {hasOrdinaryNotes ? effectiveRow.notes : t("detail-notes-empty")}
            </div>
          )}
        </section>

        {/* Secret Note */}
        <section className="secret-box">
          <strong>{t("detail-secret-note-section")}</strong>
          {effectiveRow.has_secret_note ? (
            <>
              <div className="field-hint">{t("detail-secret-note-present")}</div>
              <SecretFieldControl
                layout="stacked"
                hasSecret={true}
                isRevealed={secretActions.isRevealed(secretNoteReq)}
                revealedValue={secretActions.getValue(secretNoteReq)}
                emptyText={t("balance-unknown-dash")}
                valueTestId="secret-account-note"
                revealBusy={secretActions.isRevealBusy(secretNoteReq)}
                copyBusy={secretActions.isCopyBusy(secretNoteReq)}
                copiedSecondsLeft={secretActions.copiedSecondsLeftFor(secretNoteReq)}
                revealedSecondsLeft={secretActions.revealedSecondsLeftFor(secretNoteReq)}
                onToggleReveal={() => void secretActions.toggleReveal(secretNoteReq)}
                onCopy={() => handleCopy(secretNoteReq)}
              />
            </>
          ) : (
            <div className="field-hint">{t("detail-secret-note-empty")}</div>
          )}
        </section>
      </aside>
    </div>
  );
});
