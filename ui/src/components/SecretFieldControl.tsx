import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface SecretFieldControlProps {
  /** Optional localized field label rendered inline or stacked above the value. */
  label?: string;
  /** Optional non-secret hint displayed beside the label (e.g. last4 or VIN tail). */
  metaHint?: string;
  /** Whether a secret value is stored on the backend. */
  hasSecret: boolean;
  /** Whether the plaintext value is currently revealed in memory. */
  isRevealed: boolean;
  /** Plaintext value returned by `reveal_secret` when `isRevealed` is true. */
  revealedValue: string | null | undefined;
  /** Optional plaintext value displayed directly (e.g., full account number when Privacy Mode is off). */
  unmaskedValue?: string | null;
  /** Optional masked placeholder shown when hidden (e.g., `••••1234` in Privacy Mode). */
  maskedDisplay?: string;
  /** Fallback text when `hasSecret` is false or the revealed value is null. */
  emptyText?: string;
  /** Visual arrangement of label and secret value. */
  layout?: "inline" | "stacked";
  /** Renders a top separator border above the secret row. */
  borderedTop?: boolean;
  /** Wraps the row inside a `.secret-box` container. */
  boxed?: boolean;
  valueTestId?: string;
  revealTestId?: string;
  copyTestId?: string;
  /** Accessible names for the Reveal/Hide and Copy buttons (e.g. "Reveal CVV - Card A"). */
  revealAriaLabel?: string;
  copyAriaLabel?: string;
  /**
   * Marks the Copy button as the cell's managed copy target, so spreadsheet Ctrl+C routes
   * through the clipboard worker (timed wipe) instead of copying the cell text directly.
   */
  managedCopy?: boolean;
  revealBusy?: boolean;
  copyBusy?: boolean;
  /** Live countdown in seconds until the OS clipboard auto-clears this secret, if active. */
  copiedSecondsLeft?: number | null;
  /** Live countdown in seconds until a revealed secret auto-hides, if active. */
  revealedSecondsLeft?: number | null;
  onToggleReveal: () => void;
  onCopy: () => void;
}

export const SecretFieldControl = memo(function SecretFieldControl({
  label,
  metaHint,
  hasSecret,
  isRevealed,
  revealedValue,
  unmaskedValue,
  maskedDisplay,
  emptyText,
  layout = "inline",
  borderedTop = false,
  boxed = false,
  valueTestId,
  revealTestId,
  copyTestId,
  revealAriaLabel,
  copyAriaLabel,
  managedCopy = false,
  revealBusy = false,
  copyBusy = false,
  copiedSecondsLeft = null,
  revealedSecondsLeft = null,
  onToggleReveal,
  onCopy,
}: SecretFieldControlProps) {
  const { t } = useI18n();
  const fallbackEmpty = emptyText ?? t("detail-notes-empty");
  const cleanedUnmasked = unmaskedValue?.trim() ?? "";
  const effectiveHasSecret = hasSecret || cleanedUnmasked.length > 0;
  const showDirectUnmasked = cleanedUnmasked.length > 0;
  const displayValue = !effectiveHasSecret
    ? fallbackEmpty
    : showDirectUnmasked
      ? cleanedUnmasked
      : isRevealed
        ? (revealedValue ?? fallbackEmpty)
        : (maskedDisplay || t("secret-masked"));

  const rowClassName = borderedTop ? "secret-row secret-row--bordered" : "secret-row";

  const row = (
    <div className={rowClassName}>
      {layout === "stacked" ? (
        <div>
          {label && <span className="field-label">{label}</span>}
          {metaHint && (
            <span className="field-hint secret-meta-hint">
              {metaHint}
            </span>
          )}
          <div className="secret-value" data-testid={valueTestId}>
            {displayValue}
          </div>
        </div>
      ) : (
        <span>
          {label && (
            <>
              <strong>{label}:</strong>{" "}
            </>
          )}
          {metaHint && <span className="field-hint secret-meta-hint">{metaHint} </span>}
          <span className="secret-value" data-testid={valueTestId}>
            {displayValue}
          </span>
        </span>
      )}

      {effectiveHasSecret && (
        <div className="secret-actions">
          {!showDirectUnmasked && (
            <button
              type="button"
              className="btn-sm"
              aria-expanded={isRevealed}
              aria-label={revealAriaLabel}
              aria-busy={revealBusy || undefined}
              disabled={revealBusy}
              data-testid={revealTestId}
              onClick={onToggleReveal}
            >
              {isRevealed ? t("secret-hide") : t("secret-reveal")}
            </button>
          )}
          <button
            type="button"
            className="btn-sm"
            aria-busy={copyBusy || undefined}
            aria-label={copyAriaLabel}
            disabled={copyBusy}
            data-testid={copyTestId}
            data-sheet-managed-copy={managedCopy ? "true" : undefined}
            onClick={onCopy}
          >
            {t("secret-copy")}
          </button>
          {!showDirectUnmasked && isRevealed && revealedSecondsLeft !== null && revealedSecondsLeft > 0 && (
            <span
              className="secret-reveal-pill mono-num"
              role="status"
              aria-live="off"
              data-testid="secret-reveal-countdown"
            >
              {t("secret-reveal-hides-in", { seconds: revealedSecondsLeft })}
            </span>
          )}
          {copiedSecondsLeft !== null && copiedSecondsLeft > 0 && (
            <span
              className="secret-wipe-pill mono-num"
              role="status"
              aria-live="off"
              data-testid="secret-wipe-countdown"
            >
              {t("secret-clipboard-clears-in", { seconds: copiedSecondsLeft })}
            </span>
          )}
        </div>
      )}
    </div>
  );

  if (boxed) {
    return <div className="secret-box">{row}</div>;
  }

  return row;
});
