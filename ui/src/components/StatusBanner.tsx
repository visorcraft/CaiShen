// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useRef } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { useScreenChrome } from "./ScreenHeader";
import type { AccountRowDto } from "@/ipc/types";

export type BannerKind = "success" | "warning" | "error" | "info";

export interface BannerMessage {
  kind: BannerKind;
  text: string;
  maskedText?: string;
}

export function balanceConflictBanner(
  t: ReturnType<typeof useI18n>["t"],
  formatMoney: ReturnType<typeof useI18n>["formatMoney"],
  row: AccountRowDto,
): BannerMessage & { kind: "warning" } {
  const balance = formatMoney(row.balance_minor, row.currency, row.currency_scale);
  return {
    kind: "warning",
    text: t("balance-conflict-review", { name: row.name, balance }),
    maskedText: t("balance-conflict-review", {
      name: row.name,
      balance: row.balance_minor == null ? balance : "••••",
    }),
  };
}

export interface StatusBannerProps {
  banner: BannerMessage | null;
  onDismiss?: () => void;
  manualRefreshVersion?: number;
  testId?: string;
  /** Override ARIA role; defaults to `alert` for error banners and `status` otherwise. */
  role?: "alert" | "status" | "note";
}

function BannerToneIcon({ kind }: { kind: BannerKind }) {
  const sharedProps = {
    className: "status-banner-icon",
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.9,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
    focusable: "false" as const,
    "data-banner-tone": kind,
    "data-testid": "status-banner-icon",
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
}: StatusBannerProps) {
  const { t } = useI18n();
  const chrome = useScreenChrome();
  const refreshVersion = manualRefreshVersion ?? chrome.manualRefreshVersion;
  const lastRefreshVersion = useRef(refreshVersion);

  useEffect(() => {
    if (lastRefreshVersion.current !== refreshVersion) {
      lastRefreshVersion.current = refreshVersion;
      if (manualRefreshVersion !== undefined || banner?.kind === "warning") onDismiss?.();
    }
  }, [banner?.kind, manualRefreshVersion, onDismiss, refreshVersion]);

  if (!banner || !banner.text.trim()) {
    return null;
  }

  const effectiveRole = role ?? (banner.kind === "error" ? "alert" : "status");
  const ariaLive =
    effectiveRole === "alert" ? "assertive" : effectiveRole === "status" ? "polite" : undefined;

  return (
    <div
      className={`banner status-banner banner--${banner.kind}`}
      role={effectiveRole}
      aria-live={ariaLive}
      data-testid={testId}
      data-banner-tone={banner.kind}
    >
      <div className="status-banner-body">
        <BannerToneIcon kind={banner.kind} />
        <span className="status-banner-text">
          {chrome.maskAmounts ? (banner.maskedText ?? banner.text) : banner.text}
        </span>
      </div>
      {onDismiss && (
        <div className="status-banner-actions">
          <button type="button" className="btn-sm btn-subtle" onClick={onDismiss}>
            {t("settings-close")}
          </button>
        </div>
      )}
    </div>
  );
});
