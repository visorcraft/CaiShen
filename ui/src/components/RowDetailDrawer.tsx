import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale, formatRelativeAge, localTodayIsoDate } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, SecretFieldReq } from "@/ipc/types";
import { SecretFieldControl } from "./SecretFieldControl";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { isClosedOnDate } from "./StatusFilterBar";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

export interface RowDetailDrawerProps {
  client: CaiShenClient;
  row: AccountRowDto | null;
  today?: string;
  readOnly?: boolean;
  lockEpoch: number;
  attachmentCount?: number;
  onOpenAttachments?: (row: AccountRowDto) => void;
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
  lockEpoch,
  attachmentCount = 0,
  onOpenAttachments,
  onDataUpdated,
  onRowUpdated,
  onClose,
  onLockedError,
}: RowDetailDrawerProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const nextRowId = row?.id ?? null;
  const scopeRef = useRef<{ lockEpoch: number; rowId: number | null }>({
    lockEpoch,
    rowId: nextRowId,
  });
  const lifecycleInFlightRef = useRef(false);
  const lifecycleReqGenRef = useRef(0);
  const [clipboardNotice, setClipboardNotice] = useState<BannerMessage | null>(null);
  const [lifecycleNotice, setLifecycleNotice] = useState<BannerMessage | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [localRowOverride, setLocalRowOverride] = useState<AccountRowDto | null>(null);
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

  useDialogA11y({
    open: Boolean(row),
    containerRef: dialogRef,
    onClose,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      lifecycleInFlightRef.current = false;
      lifecycleReqGenRef.current += 1;
    };
  }, []);

  // Immediately clear transient notices and fence in-flight lifecycle mutations
  // whenever the active row changes or the book locks.
  useLayoutEffect(() => {
    const prevScope = scopeRef.current;
    if (prevScope.lockEpoch !== lockEpoch || prevScope.rowId !== nextRowId) {
      scopeRef.current = { lockEpoch, rowId: nextRowId };
      lifecycleReqGenRef.current += 1;
      lifecycleInFlightRef.current = false;
      setClipboardNotice(null);
      setLifecycleNotice(null);
      setErrorText(null);
      setLifecycleBusy(false);
      setLocalRowOverride(null);
    }
  }, [nextRowId, lockEpoch]);

  if (!row) {
    return null;
  }

  const effectiveRow =
    localRowOverride &&
    localRowOverride.id === row.id &&
    localRowOverride.version >= row.version
      ? localRowOverride
      : row;
  const effectiveToday = today || localTodayIsoDate();
  const isClosed = isClosedOnDate(effectiveRow.closed_on, effectiveToday);
  const scale = effectiveRow.currency_scale ?? defaultCurrencyScale(effectiveRow.currency);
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
            <strong className="mono-num">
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
        <section className="secret-box">
          <strong>{t("detail-notes-section")}</strong>
          <div style={{ whiteSpace: "pre-wrap" }}>
            {effectiveRow.notes && effectiveRow.notes.trim().length > 0
              ? effectiveRow.notes
              : t("detail-notes-empty")}
          </div>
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
