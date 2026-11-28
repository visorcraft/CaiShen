import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  formatRelativeAge,
  localTodayIsoDate,
  minorUnitsToEditableString,
  parseSanitizedDecimalToMinor,
  trySanitizeMoneyInput,
} from "@/i18n/format";
import { createIdempotencyKey, type CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, SaveBalanceResponseDto, SecretFieldReq } from "@/ipc/types";
import { SecretFieldControl } from "./SecretFieldControl";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { isClosedOnDate } from "./StatusFilterBar";
import { useToast } from "./ToastProvider";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

export interface RowDetailDrawerProps {
  client: CaiShenClient;
  row: AccountRowDto | null;
  today?: string;
  readOnly?: boolean;
  maskAmounts?: boolean;
  lockEpoch: number;
  attachmentCount?: number;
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
  attachmentCount = 0,
  onOpenAttachments,
  onBalanceSaved,
  onDataUpdated,
  onRowUpdated,
  onClose,
  onLockedError,
}: RowDetailDrawerProps) {
  const { t, locale, formatMoney, formatDate } = useI18n();
  const { pushToast } = useToast();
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
  const [clipboardNotice, setClipboardNotice] = useState<BannerMessage | null>(null);
  const [lifecycleNotice, setLifecycleNotice] = useState<BannerMessage | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [balanceBusy, setBalanceBusy] = useState(false);
  const [quickBalanceError, setQuickBalanceError] = useState<string | null>(null);
  const [localRowOverride, setLocalRowOverride] = useState<AccountRowDto | null>(null);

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
  const effectiveRowNotes = effectiveRow?.notes ?? "";
  const effectiveRowScale = effectiveRow
    ? (effectiveRow.currency_scale ?? defaultCurrencyScale(effectiveRow.currency))
    : 2;
  const currentEditableBalance = minorUnitsToEditableString(
    effectiveRowBalanceMinor,
    effectiveRowScale,
  );
  const [balanceDraft, setBalanceDraft] = useState<string>(currentEditableBalance);
  const [editingNotes, setEditingNotes] = useState(false);
  const [notesDraft, setNotesDraft] = useState<string>(effectiveRowNotes);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  const { handleError, openExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
  });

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
      setClipboardNotice(null);
      setLifecycleNotice(null);
      setErrorText(null);
      setLifecycleBusy(false);
      setBalanceBusy(false);
      setQuickBalanceError(null);
      setEditingNotes(false);
      setNotesBusy(false);
      setNotesError(null);
      setLocalRowOverride(null);
    }
  }, [nextRowId, lockEpoch]);

  // Reset quick-balance draft and inline validation error whenever the row,
  // version, balance, or lockEpoch changes.
  useLayoutEffect(() => {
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

  const handleOpenLogin = (url: string) => openExternalUrl(url);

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
    const activeRow = effectiveRow;
    const activeScale = scale;
    const rawValue = balanceDraft;
    const trimmed = rawValue.trim();
    let amountMinor: string | null = null;

    if (rawValue.length > 0 && trimmed.length > 0) {
      const sanitizedRes = trySanitizeMoneyInput(rawValue, locale);
      if (!sanitizedRes.ok) {
        setQuickBalanceError(
          sanitizedRes.reason === "multi_cell"
            ? t("register-invalid-money-multicell")
            : t("drawer-balance-invalid"),
        );
        return;
      }
      const parsed = parseSanitizedDecimalToMinor(sanitizedRes.value, activeScale);
      if (!parsed.ok) {
        setQuickBalanceError(t("drawer-balance-invalid"));
        return;
      }
      amountMinor = parsed.minorUnits;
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
        expected_version: activeRow.version,
        idempotency_key: createIdempotencyKey(),
        edit: {
          kind: "set",
          amount_minor: amountMinor,
          as_of: effectiveToday,
        },
      });
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(res.row);
      onRowUpdated?.(res.row);
      onBalanceSaved?.(res);
      if (res.outcome === "conflict") {
        const refreshedVersion = res.current_version ?? res.row.version;
        setErrorText(
          t("register-conflict-banner", {
            name: activeRow.name,
            version: refreshedVersion,
          }),
        );
      } else {
        const nextScale = res.row.currency_scale ?? defaultCurrencyScale(res.row.currency);
        setBalanceDraft(minorUnitsToEditableString(res.row.balance_minor, nextScale));
        pushToast({
          kind: "success",
          text:
            amountMinor === null
              ? t("review-saved-cleared", { name: res.row.name })
              : t("drawer-balance-updated", { name: res.row.name }),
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
      });
      if (!isBalanceScopeActive(targetEpoch, targetRowId, reqGen)) {
        return;
      }
      setLocalRowOverride(res.row);
      onRowUpdated?.(res.row);
      onBalanceSaved?.(res);
      if (res.outcome === "conflict") {
        const refreshedVersion = res.current_version ?? res.row.version;
        setErrorText(
          t("register-conflict-banner", {
            name: activeRow.name,
            version: refreshedVersion,
          }),
        );
      } else {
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
      setLifecycleNotice({
        kind: "success",
        text: t("detail-closed-success", { name: updated.name }),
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
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="drawer-panel">
        <div className="modal-header">
          <div>
            <h2 id="detail-drawer-title">{effectiveRow.name}</h2>
            <div className="field-hint">
              {t("detail-title")} · {localizeKind(effectiveRow.kind, t)} ·{" "}
              {localizeBucket(effectiveRow.bucket, t)}
            </div>
          </div>
          <button type="button" onClick={onClose}>
            {t("detail-close")}
          </button>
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
            <strong className={maskAmounts ? "mono-num amount-masked" : "mono-num"}>
              {formatMoney(effectiveRow.balance_minor, effectiveRow.currency, scale)}
            </strong>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-owners")}</span>
            <span>{effectiveRow.owner_names.join(", ")}</span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-currency")}</span>
            <span className="mono-num">{effectiveRow.currency}</span>
          </div>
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
              className={maskAmounts ? "input mono-num amount-masked" : "input mono-num"}
              aria-invalid={Boolean(quickBalanceError)}
              placeholder={t("drawer-quick-balance-placeholder")}
              value={balanceDraft}
              disabled={balanceBusy || lifecycleBusy || readOnly || isClosed}
              onChange={(e) => {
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

        {errorText && (
          <StatusBanner banner={{ kind: "error", text: errorText }} />
        )}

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
          <div className="secret-row">
            <span className="field-label">{t("detail-login-url")}</span>
            {effectiveRow.login_url ? (
              <button
                type="button"
                className="btn-sm"
                onClick={() => void handleOpenLogin(effectiveRow.login_url!)}
              >
                {t("register-open-login")}
              </button>
            ) : (
              <span>{t("balance-unknown-dash")}</span>
            )}
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-login-username")}</span>
            <span className="mono-num">{effectiveRow.login_username ?? t("balance-unknown-dash")}</span>
          </div>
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
                <span className="field-hint">{t("drawer-notes-shortcut-hint")}</span>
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
