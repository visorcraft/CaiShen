import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { AccountRowDto, SecretFieldReq } from "@/ipc/types";
import { StalenessBadge, localizeBucket, localizeKind } from "./StalenessBadge";
import { useDialogA11y } from "./useDialogA11y";

export interface RowDetailDrawerProps {
  client: CaiShenClient;
  row: AccountRowDto | null;
  lockEpoch: number;
  attachmentCount?: number;
  onOpenAttachments?: (row: AccountRowDto) => void;
  onClose: () => void;
  onLockedError: () => void;
}

export function RowDetailDrawer({
  client,
  row,
  lockEpoch,
  attachmentCount = 0,
  onOpenAttachments,
  onClose,
  onLockedError,
}: RowDetailDrawerProps) {
  const { t, formatMoney, formatDate, formatError } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const contextGenRef = useRef(0);
  const keyGenRef = useRef<Record<string, number>>({});
  const revealInFlightRef = useRef<Set<string>>(new Set());
  const copyInFlightRef = useRef<Set<string>>(new Set());
  const activeRowIdRef = useRef<number | null>(row?.id ?? null);
  const lockEpochRef = useRef(lockEpoch);
  const mountedRef = useRef(true);

  if (activeRowIdRef.current !== (row?.id ?? null) || lockEpochRef.current !== lockEpoch) {
    contextGenRef.current += 1;
    keyGenRef.current = {};
    revealInFlightRef.current.clear();
    copyInFlightRef.current.clear();
    activeRowIdRef.current = row?.id ?? null;
    lockEpochRef.current = lockEpoch;
  }

  const [revealed, setRevealed] = useState<Record<string, string | null>>({});
  const [clipboardNotice, setClipboardNotice] = useState<{
    kind: "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      contextGenRef.current += 1;
    };
  }, []);

  useDialogA11y({
    open: Boolean(row),
    containerRef: dialogRef,
    onClose,
  });

  // Immediately clear revealed secrets whenever row changes or book locks.
  useEffect(() => {
    setRevealed({});
    setClipboardNotice(null);
    setErrorText(null);
  }, [row?.id, lockEpoch]);

  if (!row) {
    return null;
  }

  const scale = row.currency_scale ?? defaultCurrencyScale(row.currency);

  const toggleReveal = async (key: string, req: SecretFieldReq) => {
    const targetRowId = row.id;
    const ctxGen = contextGenRef.current;

    if (key in revealed) {
      const nextKeyGen = (keyGenRef.current[key] ?? 0) + 1;
      keyGenRef.current[key] = nextKeyGen;
      revealInFlightRef.current.delete(key);
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      return;
    }
    if (revealInFlightRef.current.has(key)) {
      return;
    }
    const nextKeyGen = (keyGenRef.current[key] ?? 0) + 1;
    keyGenRef.current[key] = nextKeyGen;
    revealInFlightRef.current.add(key);
    setErrorText(null);
    try {
      const res = await client.revealSecret(req);
      if (
        !mountedRef.current ||
        contextGenRef.current !== ctxGen ||
        activeRowIdRef.current !== targetRowId ||
        keyGenRef.current[key] !== nextKeyGen
      ) {
        return;
      }
      setRevealed((prev) => ({ ...prev, [key]: res.value }));
    } catch (err) {
      if (
        !mountedRef.current ||
        contextGenRef.current !== ctxGen ||
        activeRowIdRef.current !== targetRowId ||
        keyGenRef.current[key] !== nextKeyGen
      ) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setErrorText(formatError(ipcErr.code));
    } finally {
      if (contextGenRef.current === ctxGen && keyGenRef.current[key] === nextKeyGen) {
        revealInFlightRef.current.delete(key);
      }
    }
  };

  const handleCopy = async (req: SecretFieldReq) => {
    const copyKey = `${req.entity}:${req.id}:${req.field}`;
    if (copyInFlightRef.current.has(copyKey)) {
      return;
    }
    const targetRowId = row.id;
    const ctxGen = contextGenRef.current;
    copyInFlightRef.current.add(copyKey);
    setErrorText(null);
    setClipboardNotice(null);
    try {
      const res = await client.copySecretToClipboard(req);
      if (
        !mountedRef.current ||
        contextGenRef.current !== ctxGen ||
        activeRowIdRef.current !== targetRowId
      ) {
        return;
      }
      if (!res.copied) {
        setClipboardNotice({ kind: "error", text: t("secret-copy-failed") });
      } else if (res.auto_clear_supported) {
        setClipboardNotice({
          kind: "success",
          text: t("secret-copied-auto-clear", { seconds: res.clear_after_seconds }),
        });
      } else {
        setClipboardNotice({
          kind: "warning",
          text: t("secret-copied-manual-clear", { seconds: res.clear_after_seconds }),
        });
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        contextGenRef.current !== ctxGen ||
        activeRowIdRef.current !== targetRowId
      ) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError();
        return;
      }
      setClipboardNotice({ kind: "error", text: formatError(ipcErr.code) });
    } finally {
      if (contextGenRef.current === ctxGen) {
        copyInFlightRef.current.delete(copyKey);
      }
    }
  };

  const handleOpenLogin = async (url: string) => {
    try {
      await client.openLoginUrl(url);
    } catch (err) {
      const ipcErr = normalizeIpcError(err);
      setErrorText(formatError(ipcErr.code));
    }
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
          <div className="banner banner--error" role="alert">
            <span>{errorText}</span>
          </div>
        )}

        {clipboardNotice && (
          <div
            className={`banner banner--${clipboardNotice.kind}`}
            role="status"
            data-testid="clipboard-notice"
          >
            <span>{clipboardNotice.text}</span>
          </div>
        )}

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
          {row.login_id !== null && row.login_id !== undefined && (
            <div className="secret-row">
              <div>
                <div className="field-label">{t("detail-login-password")}</div>
                <div className="secret-value" data-testid="secret-login-password">
                  {"login:password" in revealed
                    ? (revealed["login:password"] ?? t("balance-unknown-dash"))
                    : t("secret-masked")}
                </div>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() =>
                    void toggleReveal("login:password", {
                      entity: "login",
                      id: row.login_id!,
                      field: "password",
                    })
                  }
                >
                  {"login:password" in revealed ? t("secret-hide") : t("secret-reveal")}
                </button>
                <button
                  type="button"
                  className="btn-sm"
                  onClick={() =>
                    void handleCopy({
                      entity: "login",
                      id: row.login_id!,
                      field: "password",
                    })
                  }
                >
                  {t("secret-copy")}
                </button>
              </div>
            </div>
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
              <div className="secret-row">
                <div className="secret-value" data-testid="secret-account-note">
                  {"account:secret_note" in revealed
                    ? (revealed["account:secret_note"] ?? t("balance-unknown-dash"))
                    : t("secret-masked")}
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() =>
                      void toggleReveal("account:secret_note", {
                        entity: "account",
                        id: row.id,
                        field: "secret_note",
                      })
                    }
                  >
                    {"account:secret_note" in revealed ? t("secret-hide") : t("secret-reveal")}
                  </button>
                  <button
                    type="button"
                    className="btn-sm"
                    onClick={() =>
                      void handleCopy({
                        entity: "account",
                        id: row.id,
                        field: "secret_note",
                      })
                    }
                  >
                    {t("secret-copy")}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="field-hint">{t("detail-secret-note-empty")}</div>
          )}
        </section>
      </aside>
    </div>
  );
}
