// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError, type CaiShenClient } from "@/ipc/client";
import type { PersonDto } from "@/ipc/types";
import { OWNER_COLOR_SWATCHES } from "./AddPersonDialog";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";

const DEFAULT_SWATCH = OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9";

export interface PersonRequiredGateProps {
  screenTitle: string;
  onAddPerson: () => void;
  readOnly?: boolean;
  client?: CaiShenClient;
  onPersonCreated?: (person: PersonDto) => void;
  onLockedError?: () => void;
  lockEpoch?: number;
}

export const PersonRequiredGate = memo(function PersonRequiredGate({
  screenTitle,
  onAddPerson,
  readOnly = false,
  client,
  onPersonCreated,
  onLockedError,
  lockEpoch = 0,
}: PersonRequiredGateProps) {
  const { t, formatError } = useI18n();
  const { pushToast } = useToast();
  const canQuickAdd = Boolean(client && onPersonCreated);

  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(DEFAULT_SWATCH);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const swatchRowRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const submittingRef = useRef(false);

  // Synchronous reset of all draft state whenever the book locks or switches.
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    submittingRef.current = false;
    setName("");
    setColor(DEFAULT_SWATCH);
    setValidationError(null);
    setSubmitError(null);
    setSubmitting(false);
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (canQuickAdd && !readOnly) {
      nameInputRef.current?.focus();
    }
  }, [canQuickAdd, readOnly, lockEpoch]);

  const handleQuickSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!client || !onPersonCreated || readOnly || submittingRef.current || submitting) {
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      setValidationError(t("person-gate-name-required"));
      nameInputRef.current?.focus();
      return;
    }

    setValidationError(null);
    setSubmitError(null);
    submittingRef.current = true;
    setSubmitting(true);
    const requestEpoch = lockEpochRef.current;

    try {
      const created = await client.createPerson({
        legal_name: trimmed,
        preferred_name: trimmed,
        kind: "adult",
        color,
        relationship: null,
      });
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) {
        return;
      }
      setName("");
      setColor(DEFAULT_SWATCH);
      setValidationError(null);
      setSubmitError(null);
      pushToast({
        kind: "success",
        text: t("person-created-toast", {
          name: created.preferred_name || created.legal_name,
        }),
      });
      onPersonCreated(created);
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== requestEpoch) {
        return;
      }
      const ipcErr = normalizeIpcError(err);
      if (ipcErr.code === "locked") {
        onLockedError?.();
      } else {
        setSubmitError(formatError(ipcErr.code));
      }
    } finally {
      if (mountedRef.current && lockEpochRef.current === requestEpoch) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleSwatchKeyDown = (
    index: number,
    e: KeyboardEvent<HTMLButtonElement>,
  ) => {
    const total = OWNER_COLOR_SWATCHES.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    const nextColor = OWNER_COLOR_SWATCHES[nextIndex];
    if (nextColor) {
      setColor(nextColor);
    }
    const buttons =
      swatchRowRef.current?.querySelectorAll<HTMLButtonElement>(
        ".owner-color-swatch",
      );
    buttons?.[nextIndex]?.focus();
  };

  const selectedSwatchIndex = OWNER_COLOR_SWATCHES.indexOf(color);
  const previewName = name.trim() || t("person-gate-name-placeholder");

  return (
    <section
      className="screen-shell person-gate-shell"
      data-testid="person-required-gate"
      aria-labelledby="person-gate-heading"
    >
      <div className="person-gate-card">
        <div className="person-gate-icon" aria-hidden="true">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <line x1="19" y1="8" x2="19" y2="14" />
            <line x1="22" y1="11" x2="16" y2="11" />
          </svg>
        </div>
        <h2 id="person-gate-heading" className="person-gate-title">
          {screenTitle}
        </h2>
        <p className="person-gate-subtitle">{t("person-gate-title")}</p>
        <p className="person-gate-why" data-testid="person-gate-why">
          {t("person-gate-why")}
        </p>

        {canQuickAdd ? (
          <form
            className="person-gate-quick-form"
            data-testid="person-gate-quick-form"
            noValidate
            aria-busy={submitting || undefined}
            onSubmit={(e) => void handleQuickSubmit(e)}
          >
            <StatusBanner
              banner={submitError ? { kind: "error", text: submitError } : null}
            />

            <div className="field person-gate-field">
              <label className="field-label" htmlFor="person-gate-name">
                {t("person-gate-name-label")}
              </label>
              <input
                ref={nameInputRef}
                id="person-gate-name"
                type="text"
                autoComplete="name"
                data-testid="person-gate-name-input"
                placeholder={t("person-gate-name-placeholder")}
                value={name}
                disabled={readOnly || submitting}
                aria-invalid={Boolean(validationError) || undefined}
                aria-describedby={
                  validationError ? "person-gate-name-error" : undefined
                }
                onChange={(e) => {
                  setName(e.target.value);
                  if (validationError) {
                    setValidationError(null);
                  }
                  if (submitError) {
                    setSubmitError(null);
                  }
                }}
              />
              {validationError && (
                <p
                  id="person-gate-name-error"
                  className="person-gate-field-error"
                  role="alert"
                  data-testid="person-gate-name-error"
                >
                  {validationError}
                </p>
              )}
            </div>

            <div className="field person-gate-field">
              <span className="field-label">{t("person-gate-color-label")}</span>
              <div
                ref={swatchRowRef}
                className="owner-color-swatches person-gate-swatches"
                role="radiogroup"
                aria-label={t("person-color-presets-aria")}
                data-testid="person-gate-color-swatches"
              >
                {OWNER_COLOR_SWATCHES.map((swatch, index) => {
                  const isSelected = color === swatch;
                  const isTabStop =
                    isSelected || (selectedSwatchIndex === -1 && index === 0);
                  return (
                    <button
                      key={swatch}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      aria-label={swatch}
                      title={swatch}
                      data-swatch={swatch}
                      tabIndex={isTabStop ? 0 : -1}
                      disabled={readOnly || submitting}
                      className={
                        isSelected
                          ? "owner-color-swatch owner-color-swatch--selected"
                          : "owner-color-swatch"
                      }
                      style={{ background: swatch }}
                      onClick={() => setColor(swatch)}
                      onKeyDown={(e) => handleSwatchKeyDown(index, e)}
                    >
                      {isSelected && (
                        <svg
                          className="owner-color-swatch-check"
                          viewBox="0 0 16 16"
                          width="14"
                          height="14"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <polyline points="3.5 8.5 6.5 11.5 12.5 5" />
                        </svg>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="person-chip-preview-row">
                <span className="person-chip-preview-label">
                  {t("person-chip-preview-label")}
                </span>
                <span
                  className="chip person-chip person-chip-preview"
                  data-testid="person-gate-chip-preview"
                >
                  <span
                    className="owner-dot person-chip-dot"
                    style={{ background: color }}
                    aria-hidden="true"
                  />
                  <span>{previewName}</span>
                </span>
              </div>
            </div>

            <div className="person-gate-actions person-gate-actions--quick">
              <button
                type="submit"
                className="btn-primary"
                disabled={readOnly || submitting}
                data-testid="person-gate-quick-submit"
              >
                {submitting
                  ? t("person-gate-quick-submitting")
                  : t("person-gate-quick-submit")}
              </button>
              <button
                type="button"
                className="btn-subtle person-gate-full-dialog-btn"
                disabled={readOnly || submitting}
                data-testid="person-required-add-btn"
                onClick={onAddPerson}
              >
                {t("person-gate-full-dialog-btn")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="person-gate-message">{t("person-gate-message")}</p>
            <div className="person-gate-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={readOnly}
                data-testid="person-required-add-btn"
                onClick={onAddPerson}
              >
                {t("person-gate-add-btn")}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
});
