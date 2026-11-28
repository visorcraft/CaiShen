// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { BookMode, BookStatusDto } from "@/ipc/types";
import { copyPlainText } from "./ContextMenu";
import { useToast } from "./ToastProvider";
import { validateHostedServerUrl } from "./hostedUrlValidation";

export interface SettingsHostedDiagnosticsCardProps {
  bookMode: BookMode;
  bookStatus?: BookStatusDto | null;
  lockEpoch?: number;
}

export const SettingsHostedDiagnosticsCard = memo(
  function SettingsHostedDiagnosticsCard({
    bookMode,
    bookStatus,
    lockEpoch = 0,
  }: SettingsHostedDiagnosticsCardProps) {
    const { t } = useI18n();
    const { pushToast } = useToast();
    const activeHostUrl = bookStatus?.host_url ?? "";
    const [urlDraft, setUrlDraft] = useState(activeHostUrl);
    const [copiedUrl, setCopiedUrl] = useState(false);
    const mountedRef = useRef(true);
    const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current);
          copyTimerRef.current = null;
        }
      };
    }, []);

    // Keep draft aligned when active hosted URL changes.
    useEffect(() => {
      setUrlDraft(activeHostUrl);
    }, [activeHostUrl]);

    // Synchronously reset transient copy feedback and draft edits on lockEpoch.
    useLayoutEffect(() => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
      setCopiedUrl(false);
      setUrlDraft(activeHostUrl);
    }, [lockEpoch, activeHostUrl]);

    const validation = useMemo(() => validateHostedServerUrl(urlDraft), [urlDraft]);
    const activeValidation = useMemo(
      () => validateHostedServerUrl(activeHostUrl),
      [activeHostUrl],
    );

    const copyableUrl = validation.normalizedOrigin ?? activeValidation.normalizedOrigin;
    const displayTargetHost =
      validation.hostname ?? activeValidation.hostname ?? null;
    const tokenConfigured =
      bookMode === "hosted" || Boolean(bookStatus?.keychain_has_token);

    const handleCopyHostUrl = async () => {
      if (!copyableUrl) {
        return;
      }
      const ok = await copyPlainText(copyableUrl);
      if (!ok || !mountedRef.current) {
        return;
      }
      setCopiedUrl(true);
      pushToast({
        kind: "success",
        text: t("settings-hosted-copy-toast", { url: copyableUrl }),
      });
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) {
          setCopiedUrl(false);
        }
      }, 1600);
    };

    const badgeClassName =
      validation.status === "valid-https"
        ? "badge badge--fresh settings-hosted-status-badge"
        : validation.status === "insecure-http"
          ? "badge badge--stale settings-hosted-status-badge"
          : validation.status === "empty"
            ? "badge settings-hosted-status-badge"
            : "badge badge--aging settings-hosted-status-badge";

    const badgeLabel =
      validation.status === "valid-https"
        ? t("settings-hosted-url-badge-https")
        : validation.status === "insecure-http"
          ? t("settings-hosted-url-badge-http")
          : validation.status === "empty"
            ? t("settings-hosted-url-badge-empty")
            : t("settings-hosted-url-badge-invalid");

    const validationHint =
      validation.status === "valid-https" && validation.normalizedOrigin
        ? t("settings-hosted-url-hint-valid", { origin: validation.normalizedOrigin })
        : validation.status === "insecure-http"
          ? t("settings-hosted-url-hint-http")
          : validation.status === "invalid-scheme"
            ? t("settings-hosted-url-hint-scheme")
            : validation.status === "invalid-url"
              ? validation.hasEmbeddedCredentials
                ? t("settings-hosted-url-hint-credentials")
                : t("settings-hosted-url-hint-invalid")
              : t("settings-hosted-url-hint-empty");

    const isErrorState =
      validation.status === "insecure-http" ||
      validation.status === "invalid-scheme" ||
      validation.status === "invalid-url";

    return (
      <section
        className="settings-card settings-hosted-diagnostics"
        data-testid="hosted-diagnostics-card"
      >
        <div className="settings-card-head">
          <h3>{t("settings-hosted-diagnostics-title")}</h3>
          <p className="field-hint">{t("settings-hosted-diagnostics-desc")}</p>
        </div>

        <div
          className="settings-hosted-posture-badges"
          data-testid="hosted-diagnostics-badges"
        >
          <span
            className={
              bookMode === "hosted"
                ? "badge badge--info settings-hosted-status-badge"
                : "badge settings-hosted-status-badge"
            }
            data-testid="hosted-diagnostics-mode"
          >
            {bookMode === "hosted"
              ? t("settings-hosted-mode-hosted")
              : t("settings-hosted-mode-local")}
          </span>

          <span
            className="badge badge--fresh settings-hosted-status-badge"
            data-testid="hosted-diagnostics-tls"
          >
            {t("settings-hosted-tls-posture")}
          </span>
        </div>

        <div className="secret-box">
          <div className="secret-row">
            <span className="field-label">{t("settings-hosted-mode-label")}</span>
            <span className="mono-num">
              {bookMode === "hosted"
                ? t("settings-hosted-mode-hosted")
                : t("settings-hosted-mode-local")}
            </span>
          </div>

          <div className="secret-row secret-row--bordered">
            <span className="field-label">{t("settings-hosted-tls-label")}</span>
            <span className="mono-num">{t("settings-hosted-tls-posture")}</span>
          </div>

          <div className="secret-row secret-row--bordered">
            <span className="field-label">{t("settings-hosted-target-label")}</span>
            <span className="mono-num" data-testid="hosted-diagnostics-target">
              {displayTargetHost ?? t("settings-hosted-not-configured")}
            </span>
          </div>

          <div className="secret-row secret-row--bordered">
            <span className="field-label">{t("settings-hosted-token-label")}</span>
            <span className="mono-num" data-testid="hosted-diagnostics-token">
              {tokenConfigured
                ? t("settings-hosted-token-configured")
                : t("settings-hosted-token-not-set")}
            </span>
          </div>
        </div>

        <div className="field settings-hosted-url-field">
          <label className="field-label" htmlFor="settings-hosted-url-input">
            {t("settings-hosted-url-label")}
          </label>
          <div className="settings-hosted-url-row">
            <input
              id="settings-hosted-url-input"
              type="url"
              className="mono"
              data-testid="hosted-url-validator-input"
              value={urlDraft}
              aria-invalid={isErrorState || undefined}
              aria-describedby="settings-hosted-url-validation-pill"
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder={t("settings-hosted-url-placeholder")}
              autoComplete="url"
            />
            <button
              type="button"
              className={
                copiedUrl
                  ? "btn-sm mcp-copy-btn mcp-copy-btn--copied"
                  : "btn-sm mcp-copy-btn"
              }
              data-testid="hosted-copy-url-btn"
              disabled={!copyableUrl}
              onClick={() => void handleCopyHostUrl()}
            >
              {copiedUrl ? t("settings-mcp-copied") : t("settings-hosted-copy-url")}
            </button>
          </div>

          <div
            id="settings-hosted-url-validation-pill"
            className="settings-hosted-validation-bar"
            data-testid="hosted-url-validation-pill"
            data-validation-status={validation.status}
            role={isErrorState ? "alert" : "status"}
          >
            <span className={badgeClassName} data-testid="hosted-url-validation-badge">
              {badgeLabel}
            </span>
            <span
              className={isErrorState ? "field-hint field-error" : "field-hint"}
              data-testid="hosted-url-validation-hint"
            >
              {validationHint}
            </span>
          </div>

          {validation.status === "valid-https" && validation.hasTrailingPath && (
            <p className="field-hint settings-hosted-extra-hint" data-testid="hosted-url-normalized-note">
              {t("settings-hosted-url-hint-normalized")}
            </p>
          )}

          {validation.status === "valid-https" && validation.isLoopback && (
            <p className="field-hint settings-hosted-extra-hint" data-testid="hosted-url-loopback-note">
              {t("settings-hosted-url-hint-loopback")}
            </p>
          )}
        </div>
      </section>
    );
  },
);
