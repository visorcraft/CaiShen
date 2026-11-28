import { memo, useRef } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { useDialogA11y } from "./useDialogA11y";

export interface LockCurtainProps {
  reason: "idle" | "manual" | "background";
  idleMinutes: number;
  isMobile?: boolean;
  onProceedToUnlock: () => void;
}

export const LockCurtain = memo(function LockCurtain({
  reason,
  idleMinutes,
  isMobile = false,
  onProceedToUnlock,
}: LockCurtainProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useDialogA11y({
    open: true,
    containerRef: dialogRef,
    allowEscape: false,
  });

  const reasonText =
    reason === "idle"
      ? t("lock-curtain-idle-reason", { minutes: idleMinutes })
      : reason === "background"
        ? t("lock-curtain-background-reason")
        : null;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="lock-curtain"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-curtain-heading"
      data-testid="lock-privacy-curtain"
    >
      <div className="lock-curtain-card">
        <div className="lock-curtain-icon" aria-hidden="true">
          <svg
            width="42"
            height="42"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2.5 5 5.5v5.5c0 4.8 3 8.9 7 10.5 4-1.6 7-5.7 7-10.5V5.5l-7-3Z" />
            <rect x="9" y="11" width="6" height="5" rx="1" />
            <path d="M10.25 11V9.25a1.75 1.75 0 0 1 3.5 0V11" />
          </svg>
        </div>
        <h1 id="lock-curtain-heading" className="curtain-title">
          {t("lock-curtain-title")}
        </h1>
        <p className="curtain-subtitle">{t("lock-curtain-subtitle")}</p>
        {reasonText && <p className="curtain-detail">{reasonText}</p>}
        <button
          type="button"
          className="btn-primary"
          data-autofocus="true"
          onClick={onProceedToUnlock}
        >
          {isMobile ? t("lock-curtain-mobile-unlock-action") : t("lock-curtain-unlock-action")}
        </button>
        {!isMobile && (
          <p className="lock-curtain-hint" data-testid="lock-curtain-enter-hint">
            {t("lock-curtain-enter-hint")}
          </p>
        )}
      </div>
    </div>
  );
});
