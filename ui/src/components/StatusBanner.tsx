import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export type BannerKind = "success" | "warning" | "error" | "info";

export interface BannerMessage {
  kind: BannerKind;
  text: string;
}

export interface StatusBannerProps {
  banner: BannerMessage | null;
  onDismiss?: () => void;
  testId?: string;
  /** Override ARIA role; defaults to `alert` for error banners and `status` otherwise. */
  role?: "alert" | "status" | "note";
}

export const StatusBanner = memo(function StatusBanner({
  banner,
  onDismiss,
  testId,
  role,
}: StatusBannerProps) {
  const { t } = useI18n();

  if (!banner) {
    return null;
  }

  const effectiveRole = role ?? (banner.kind === "error" ? "alert" : "status");
  const ariaLive =
    effectiveRole === "alert" ? "assertive" : effectiveRole === "status" ? "polite" : undefined;

  return (
    <div
      className={`banner banner--${banner.kind}`}
      role={effectiveRole}
      aria-live={ariaLive}
      data-testid={testId}
    >
      <span>{banner.text}</span>
      {onDismiss && (
        <button type="button" className="btn-sm btn-subtle" onClick={onDismiss}>
          {t("settings-close")}
        </button>
      )}
    </div>
  );
});
