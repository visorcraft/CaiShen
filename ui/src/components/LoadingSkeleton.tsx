// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, type CSSProperties } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export type ScreenLoadingSkeletonVariant = "table" | "cards" | "drawer";

export interface SkeletonBlockProps {
  width?: string | number;
  height?: string | number;
  radius?: string;
  className?: string;
}

export const SkeletonBlock = memo(function SkeletonBlock({
  width,
  height,
  radius,
  className,
}: SkeletonBlockProps) {
  const style: CSSProperties = {};
  if (width !== undefined) {
    style.width = typeof width === "number" ? `${width}px` : width;
  }
  if (height !== undefined) {
    style.height = typeof height === "number" ? `${height}px` : height;
  }
  if (radius !== undefined) {
    style.borderRadius = radius;
  }
  const classes = className ? `skeleton-block ${className}` : "skeleton-block";
  return <span className={classes} style={style} aria-hidden="true" />;
});

export interface ScreenLoadingSkeletonProps {
  variant: ScreenLoadingSkeletonVariant;
  label?: string;
  testId?: string;
  className?: string;
}

const KPI_INDICES = [0, 1, 2] as const;
const TABLE_ROW_INDICES = [0, 1, 2, 3, 4] as const;
const CARD_INDICES = [0, 1, 2] as const;
const DRAWER_ROW_INDICES = [0, 1, 2] as const;

export const ScreenLoadingSkeleton = memo(function ScreenLoadingSkeleton({
  variant,
  label,
  testId,
  className,
}: ScreenLoadingSkeletonProps) {
  const { t } = useI18n();
  const resolvedLabel = label ?? t("loading-screen");
  const rootClass = [
    "skeleton-screen",
    `skeleton-screen--${variant}`,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClass}
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={resolvedLabel}
      data-testid={testId}
      data-skeleton-variant={variant}
    >
      <span className="sr-only">{resolvedLabel}</span>

      {variant === "table" && (
        <div className="skeleton-layout" aria-hidden="true">
          <div className="skeleton-kpi-row">
            {KPI_INDICES.map((idx) => (
              <div key={idx} className="skeleton-kpi-card">
                <SkeletonBlock width="42%" height={11} />
                <SkeletonBlock width="68%" height={22} />
                <SkeletonBlock width="54%" height={11} />
              </div>
            ))}
          </div>
          <div className="skeleton-header-bar">
            <SkeletonBlock width="28%" height={18} />
            <div className="skeleton-header-actions">
              <SkeletonBlock width={96} height={28} radius="var(--radius-button)" />
              <SkeletonBlock width={84} height={28} radius="var(--radius-button)" />
            </div>
          </div>
          <div className="skeleton-table">
            {TABLE_ROW_INDICES.map((idx) => (
              <div key={idx} className="skeleton-table-row">
                <SkeletonBlock width="26%" height={14} />
                <SkeletonBlock width="18%" height={14} />
                <SkeletonBlock width="16%" height={14} />
                <SkeletonBlock width="20%" height={14} />
                <SkeletonBlock width="12%" height={14} />
              </div>
            ))}
          </div>
        </div>
      )}

      {variant === "cards" && (
        <div className="skeleton-layout" aria-hidden="true">
          <div className="skeleton-kpi-row">
            {KPI_INDICES.map((idx) => (
              <div key={idx} className="skeleton-kpi-card">
                <SkeletonBlock width="44%" height={11} />
                <SkeletonBlock width="64%" height={22} />
                <SkeletonBlock width="50%" height={11} />
              </div>
            ))}
          </div>
          <div className="skeleton-cards-grid">
            {CARD_INDICES.map((idx) => (
              <div key={idx} className="skeleton-card">
                <SkeletonBlock width="48%" height={16} />
                <SkeletonBlock width="88%" height={12} />
                <SkeletonBlock width="72%" height={12} />
                <div className="skeleton-card-footer">
                  <SkeletonBlock width="32%" height={12} />
                  <SkeletonBlock width="24%" height={22} radius="var(--radius-pill)" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {variant === "drawer" && (
        <div className="skeleton-drawer-rows" aria-hidden="true">
          {DRAWER_ROW_INDICES.map((idx) => (
            <div key={idx} className="skeleton-drawer-row">
              <SkeletonBlock width="34%" height={12} />
              <SkeletonBlock width="28%" height={12} />
              <SkeletonBlock width="22%" height={12} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
