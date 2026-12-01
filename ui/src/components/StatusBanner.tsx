// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useRef, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { useScreenChrome } from "./ScreenHeader";

export type BannerKind = "success" | "warning" | "error" | "info";

export interface BannerMessage {
  kind: BannerKind;
  text: string;
  maskedText?: string;
}

export interface StatusBannerProps {
  banner: BannerMessage | null;
  onDismiss?: () => void;
  manualRefreshVersion?: number;
  testId?: string;
  /** Override ARIA role; defaults to `alert` for error banners and `status` otherwise. */
  role?: "alert" | "status" | "note";
  /** Optional extra CSS class appended to the root banner element. */
  className?: string;
  /** Optional rich content rendered instead of or after `banner.text`. */
  children?: ReactNode;
  /** Optional inline action controls rendered on the right alongside any dismiss button. */
  actions?: ReactNode;
}

export function BannerToneIcon({
  kind,
  className = "status-banner-icon",
  testId = "status-banner-icon",
  size = 18,
}: {
  kind: BannerKind;
  className?: string;
  testId?: string;
  size?: number;
}) {
  const sharedProps = {
    className,
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    focusable: "false" as const,
    "data-banner-tone": kind,
    "data-testid": testId,
  };

  if (kind === "success") {
    return (
      <svg {...sharedProps}>
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.5l2.2 2.2 4.8-5.2" />
      </svg>
    );
  }

  if (kind === "warning") {
    return (
      <svg {...sharedProps}>
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    );
  }

  if (kind === "error") {
    return (
      <svg {...sharedProps}>
        <circle cx="12" cy="12" r="9" />
        <path d="M9 9l6 6" />
        <path d="M15 9l-6 6" />
      </svg>
    );
  }

  return (
    <svg {...sharedProps}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

export const StatusBanner = memo(function StatusBanner({
  banner,
  onDismiss,
  manualRefreshVersion,
  testId,
  role,
  className,
  children,
  actions,
}: StatusBannerProps) {
  const { t } = useI18n();
  const chrome = useScreenChrome();
  const refreshVersion = manualRefreshVersion ?? chrome.manualRefreshVersion;
  const lastRefreshVersion = useRef(refreshVersion);

  useEffect(() => {
    if (lastRefreshVersion.current !== refreshVersion) {
      lastRefreshVersion.current = refreshVersion;
      onDismiss?.();
    }
  }, [onDismiss, refreshVersion]);

  if (!banner || (!banner.text.trim() && !children)) {
    return null;
  }

  const effectiveRole = role ?? (banner.kind === "error" ? "alert" : "status");
  const ariaLive =
    effectiveRole === "alert" ? "assertive" : effectiveRole === "status" ? "polite" : undefined;
  const rootClassName = className
    ? `banner status-banner banner--${banner.kind} ${className}`
    : `banner status-banner banner--${banner.kind}`;

  return (
    <div
      className={rootClassName}
      role={effectiveRole}
      aria-live={ariaLive}
      data-testid={testId}
      data-banner-tone={banner.kind}
    >
      <div className="status-banner-body">
        <BannerToneIcon kind={banner.kind} />
        {children ?? (
          <span className="status-banner-text">
            {chrome.maskAmounts ? (banner.maskedText ?? banner.text) : banner.text}
          </span>
        )}
      </div>
      {(actions || onDismiss) && (
        <div className="status-banner-actions">
          {actions}
          {onDismiss && (
            <button type="button" className="btn-sm btn-subtle" onClick={onDismiss}>
              {t("toast-dismiss")}
            </button>
          )}
        </div>
      )}
    </div>
  );
});
