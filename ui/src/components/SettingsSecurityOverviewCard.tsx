// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { normalizeClipboardClearSeconds } from "@/hooks/appDefaults";
import { useI18n } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { FALLBACK_ABOUT_INFO } from "./AboutPages";
import {
  MIN_PASSPHRASE_CHARS,
  PassphraseStrengthMeter,
} from "./PassphraseStrengthMeter";

export const DEFAULT_AUTO_LOCK_MINUTES = 5;
export const SECURITY_CIPHER_LABEL = "Argon2id + AES-256-GCM";

export interface SecurityPostureMetaInput {
  idle_minutes?: number | null;
  schema_version?: number | null;
}

export interface SecurityPostureSummary {
  cipherLabel: string;
  autoLockMinutes: number;
  autoLockDisabled: boolean;
  autoLockTone: "fresh" | "aging";
  clipboardClearSeconds: number;
  schemaVersion: number;
  minPassphraseChars: number;
}

/**
 * Pure helper computing live security posture badges from device settings and
 * book metadata. Strictly treats `idle_minutes === 0` as Never auto-lock
 * (never coercing `0` to `5`), falling back to `5` only when `null`/`undefined`
 * or invalid.
 */
export function computeSecurityPostureSummary(
  settings?: Partial<Pick<DeviceSettingsDto, "clipboard_clear_seconds">> | null,
  meta?: SecurityPostureMetaInput | null,
): SecurityPostureSummary {
  const rawIdle = meta?.idle_minutes;
  const autoLockMinutes =
    typeof rawIdle === "number" && Number.isFinite(rawIdle) && rawIdle >= 0
      ? Math.floor(rawIdle)
      : DEFAULT_AUTO_LOCK_MINUTES;

  const autoLockDisabled = autoLockMinutes === 0;
  const rawSchema = meta?.schema_version;
  const schemaVersion =
    typeof rawSchema === "number" && Number.isFinite(rawSchema) && rawSchema > 0
      ? Math.floor(rawSchema)
      : FALLBACK_ABOUT_INFO.schema_version;

  return {
    cipherLabel: SECURITY_CIPHER_LABEL,
    autoLockMinutes,
    autoLockDisabled,
    autoLockTone: autoLockDisabled ? "aging" : "fresh",
    clipboardClearSeconds: normalizeClipboardClearSeconds(
      settings?.clipboard_clear_seconds,
    ),
    schemaVersion,
    minPassphraseChars: MIN_PASSPHRASE_CHARS,
  };
}

export interface SettingsSecurityOverviewCardProps {
  settings: DeviceSettingsDto;
  idleMinutes?: number | null;
  schemaVersion?: number | null;
  lockEpoch?: number;
}

export const SettingsSecurityOverviewCard = memo(
  function SettingsSecurityOverviewCard({
    settings,
    idleMinutes,
    schemaVersion,
    lockEpoch = 0,
  }: SettingsSecurityOverviewCardProps) {
    const { t } = useI18n();
    const [testerOpen, setTesterOpen] = useState(false);
    const [candidatePassphrase, setCandidatePassphrase] = useState("");
    const [confirmPassphrase, setConfirmPassphrase] = useState("");
    const [showCandidate, setShowCandidate] = useState(false);
    const toggleBtnRef = useRef<HTMLButtonElement | null>(null);

    const summary = useMemo(
      () =>
        computeSecurityPostureSummary(settings, {
          idle_minutes: idleMinutes,
          schema_version: schemaVersion,
        }),
      [settings, idleMinutes, schemaVersion],
    );

    const wipeTesterState = useCallback(() => {
      setCandidatePassphrase("");
      setConfirmPassphrase("");
      setShowCandidate(false);
    }, []);

    const collapseAndWipe = useCallback(
      (returnFocus = false) => {
        wipeTesterState();
        setTesterOpen(false);
        if (returnFocus) {
          toggleBtnRef.current?.focus();
        }
      },
      [wipeTesterState],
    );

    // Synchronously wipe candidate passphrase and collapse tester on lockEpoch change.
    useLayoutEffect(() => {
      setCandidatePassphrase("");
      setConfirmPassphrase("");
      setShowCandidate(false);
      setTesterOpen(false);
    }, [lockEpoch]);

    // Escape key collapses and wipes the in-memory passphrase tester.
    useEffect(() => {
      if (!testerOpen || typeof window === "undefined") {
        return;
      }
      const handleKeyDown = (e: globalThis.KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          collapseAndWipe(true);
        }
      };
      window.addEventListener("keydown", handleKeyDown, true);
      return () => {
        window.removeEventListener("keydown", handleKeyDown, true);
      };
    }, [testerOpen, collapseAndWipe]);

    const handleToggleTester = () => {
      if (testerOpen) {
        collapseAndWipe(false);
      } else {
        wipeTesterState();
        setTesterOpen(true);
      }
    };

    return (
      <section
        className="settings-card settings-security-overview"
        data-testid="settings-security-overview-card"
      >
        <div className="settings-card-head">
          <h3>{t("settings-security-overview-title")}</h3>
          <p className="field-hint">{t("settings-security-overview-desc")}</p>
        </div>

        <div
          className="settings-security-posture-badges"
          data-testid="settings-security-posture-badges"
        >
          <span
            className="badge badge--fresh settings-security-pill"
            data-testid="settings-security-badge-cipher"
          >
            {t("settings-security-badge-cipher")}
          </span>

          <span
            className={
              summary.autoLockTone === "aging"
                ? "badge badge--aging settings-security-pill"
                : "badge badge--fresh settings-security-pill"
            }
            data-testid="settings-security-badge-autolock"
          >
            {summary.autoLockDisabled
              ? t("settings-security-badge-autolock-off")
              : t("settings-security-badge-autolock-on", {
                  minutes: summary.autoLockMinutes,
                })}
          </span>

          <span
            className="badge badge--info settings-security-pill mono-num"
            data-testid="settings-security-badge-clipboard"
          >
            {t("settings-security-badge-clipboard", {
              seconds: summary.clipboardClearSeconds,
            })}
          </span>

          <span
            className="badge settings-security-pill mono-num"
            data-testid="settings-security-badge-schema"
          >
            {t("settings-security-badge-schema", {
              version: summary.schemaVersion,
            })}
          </span>

          <span
            className="badge settings-security-pill"
            data-testid="settings-security-badge-policy"
          >
            {t("settings-security-badge-policy", {
              min: summary.minPassphraseChars,
            })}
          </span>
        </div>

        {summary.autoLockDisabled && (
          <p
            className="settings-security-advisory"
            role="note"
            data-testid="settings-security-autolock-advisory"
          >
            {t("settings-security-autolock-advisory")}
          </p>
        )}

        <div className="settings-security-tester">
          <button
            ref={toggleBtnRef}
            type="button"
            className="settings-security-tester-toggle"
            aria-expanded={testerOpen}
            aria-controls="settings-passphrase-tester-panel"
            data-testid="settings-passphrase-tester-toggle"
            onClick={handleToggleTester}
          >
            <span className="settings-security-tester-caret" aria-hidden="true">
              {testerOpen ? "▾" : "▸"}
            </span>
            <span>{t("settings-security-tester-toggle")}</span>
          </button>

          {testerOpen && (
            <div
              id="settings-passphrase-tester-panel"
              className="settings-security-tester-panel"
              data-testid="settings-passphrase-tester-panel"
            >
              <div className="settings-security-tester-fields">
                <label className="field">
                  <span className="field-label">
                    {t("settings-security-tester-input-label")}
                  </span>
                  <div className="settings-security-tester-input-row">
                    <input
                      id="settings-passphrase-tester-input"
                      data-testid="settings-passphrase-tester-input"
                      data-password-input="true"
                      type={showCandidate ? "text" : "password"}
                      autoComplete="new-password"
                      spellCheck={false}
                      value={candidatePassphrase}
                      placeholder={t(
                        "settings-security-tester-input-placeholder",
                      )}
                      onChange={(e) => setCandidatePassphrase(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn-sm"
                      data-testid="settings-passphrase-tester-reveal"
                      aria-pressed={showCandidate}
                      onClick={() => setShowCandidate((prev) => !prev)}
                    >
                      {showCandidate
                        ? t("settings-security-tester-hide")
                        : t("settings-security-tester-show")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm"
                      data-testid="settings-passphrase-tester-clear"
                      disabled={
                        candidatePassphrase.length === 0 &&
                        confirmPassphrase.length === 0
                      }
                      onClick={wipeTesterState}
                    >
                      {t("settings-security-tester-clear")}
                    </button>
                  </div>
                </label>

                <label className="field">
                  <span className="field-label">
                    {t("settings-security-tester-confirm-label")}
                  </span>
                  <input
                    id="settings-passphrase-tester-confirm"
                    data-testid="settings-passphrase-tester-confirm"
                    data-password-input="true"
                    type={showCandidate ? "text" : "password"}
                    autoComplete="new-password"
                    spellCheck={false}
                    value={confirmPassphrase}
                    placeholder={t(
                      "settings-security-tester-confirm-placeholder",
                    )}
                    onChange={(e) => setConfirmPassphrase(e.target.value)}
                  />
                </label>
              </div>

              <PassphraseStrengthMeter
                passphrase={candidatePassphrase}
                confirmPassphrase={confirmPassphrase}
                showMatchCheck={confirmPassphrase.length > 0}
                testId="settings-passphrase-tester-meter"
              />

              <p
                className="field-hint settings-security-memory-note"
                data-testid="settings-security-memory-note"
              >
                {t("settings-security-tester-memory-note")}
              </p>

              <div
                className="settings-security-rekey-guidance"
                data-testid="settings-security-rekey-guidance"
              >
                <div className="settings-security-rekey-guidance-title">
                  {t("settings-security-rekey-guidance-title")}
                </div>
                <p className="field-hint">
                  {t("settings-security-rekey-guidance-body")}
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  },
);
