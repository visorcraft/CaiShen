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
        : t("lock-curtain-manual-reason");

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
        <div aria-hidden="true" style={{ fontSize: "32px" }}>
          <svg
            width="42"
            height="42"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <rect x="4" y="11" width="16" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
        </div>
        <h1 id="lock-curtain-heading" style={{ margin: 0 }}>
          {t("lock-curtain-title")}
        </h1>
        <p style={{ margin: 0, color: "var(--text-secondary)" }}>
          {t("lock-curtain-subtitle")}
        </p>
        <p style={{ margin: 0, fontSize: "12px", color: "var(--text-muted)" }}>
          {reasonText}
        </p>
        <button type="button" className="btn-primary" onClick={onProceedToUnlock}>
          {isMobile ? t("lock-curtain-mobile-unlock-action") : t("lock-curtain-unlock-action")}
        </button>
      </div>
    </div>
  );
});
