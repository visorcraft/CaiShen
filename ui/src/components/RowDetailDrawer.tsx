import { memo, useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, SecretFieldReq } from "@/ipc/types";
import { SecretFieldControl } from "./SecretFieldControl";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";

export interface RowDetailDrawerProps {
  client: CaiShenClient;
  row: AccountRowDto | null;
  lockEpoch: number;
  attachmentCount?: number;
  onOpenAttachments?: (row: AccountRowDto) => void;
  onClose: () => void;
  onLockedError: () => void;
}

export const RowDetailDrawer = memo(function RowDetailDrawer({
  client,
  row,
  lockEpoch,
  attachmentCount = 0,
  onOpenAttachments,
  onClose,
  onLockedError,
}: RowDetailDrawerProps) {
  const { t, formatMoney, formatDate } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<BannerMessage | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const { openExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
  });

  const secretActions = useSecretActions({
    client,
    lockEpoch,
    contextKey: row?.id ?? null,
    onLockedError,
    onNotice: setClipboardNotice,
    onError: setErrorText,
  });

  useDialogA11y({
    open: Boolean(row),
    containerRef: dialogRef,
    onClose,
  });

  // Immediately clear transient notices whenever row changes or book locks.
  useEffect(() => {
    setClipboardNotice(null);
    setErrorText(null);
  }, [row?.id, lockEpoch]);

  if (!row) {
    return null;
  }

  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);

  const handleCopy = (req: SecretFieldReq) => {
    setClipboardNotice(null);
    void secretActions.copySecret(req);
  };

  const handleOpenLogin = (url: string) => openExternalUrl(url);

  const loginPasswordReq: SecretFieldReq | null =
    row.login_id !== null && row.login_id !== undefined
      ? { entity: "login", id: row.login_id, field: "password" }
      : null;

  const secretNoteReq: SecretFieldReq = {
    entity: "account",
    id: row.id,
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
            <h2 id="detail-drawer-title">{row.name}</h2>
            <div className="field-hint">
              {t("detail-title")} · {localizeKind(row.kind, t)} · {localizeBucket(row.bucket, t)}
            </div>
          </div>
          <button type="button" onClick={onClose}>
            {t("detail-close")}
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <StalenessBadge staleness={row.staleness} />
          {row.is_joint && <span className="tag-badge tag-badge--joint">{t("badge-joint")}</span>}
          {row.business && <span className="tag-badge">{t("badge-business")}</span>}
          {row.closed_on && <span className="tag-badge">{t("badge-closed")}</span>}
          {onOpenAttachments && (
            <button
              type="button"
              className="btn-sm"
              style={{ marginLeft: "auto" }}
              data-testid="detail-open-attachments-btn"
              onClick={() => onOpenAttachments(row)}
            >
              {attachmentCount > 0
                ? t("att-open-button-count", { count: attachmentCount })
                : t("att-open-button")}
            </button>
          )}
        </div>

        <div className="secret-box">
          <div className="secret-row">
            <span className="field-label">{t("col-balance")}</span>
            <strong className="mono-num">
              {formatMoney(row.balance_minor, row.currency, scale)}
            </strong>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-owners")}</span>
            <span>{row.owner_names.join(", ")}</span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-currency")}</span>
            <span className="mono-num">{row.currency}</span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("col-last-checked")}</span>
            <span className="mono-num">{formatDate(row.last_checked)}</span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-version")}</span>
            <span className="mono-num">v{row.version}</span>
          </div>
        </div>

        {errorText && (
          <StatusBanner banner={{ kind: "error", text: errorText }} />
        )}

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
            {row.login_url ? (
              <button
                type="button"
                className="btn-sm"
                onClick={() => void handleOpenLogin(row.login_url!)}
              >
                {t("register-open-login")}
              </button>
            ) : (
              <span>{t("balance-unknown-dash")}</span>
            )}
          </div>
          <div className="secret-row">
            <span className="field-label">{t("detail-login-username")}</span>
            <span className="mono-num">{row.login_username ?? t("balance-unknown-dash")}</span>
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
            {row.notes && row.notes.trim().length > 0 ? row.notes : t("detail-notes-empty")}
          </div>
        </section>

        {/* Secret Note */}
        <section className="secret-box">
          <strong>{t("detail-secret-note-section")}</strong>
          {row.has_secret_note ? (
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
