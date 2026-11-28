// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, type ReactNode } from "react";

export type EmptyStateVariant = "default" | "filtered" | "success";

export interface EmptyStateProps {
  message: string;
  testId?: string;
  compact?: boolean;
  variant?: EmptyStateVariant;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  actionTestId?: string;
  actionVariant?: "primary" | "secondary" | "subtle";
  className?: string;
}

function renderVariantIcon(variant: EmptyStateVariant) {
  if (variant === "filtered") {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 5h18l-7 8v5l-4 2v-7L3 5z" />
      </svg>
    );
  }
  if (variant === "success") {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.5l2.2 2.2 4.8-5.2" />
      </svg>
    );
  }
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8 9h8" />
      <path d="M8 13h8" />
      <path d="M8 17h5" />
    </svg>
  );
}

export const EmptyState = memo(function EmptyState({
  message,
  testId,
  compact = false,
  variant = "default",
  action,
  secondaryAction,
  actionLabel,
  onAction,
  actionTestId,
  actionVariant,
  className,
}: EmptyStateProps) {
  const resolvedActionVariant =
    actionVariant ?? (variant === "default" ? "primary" : "subtle");
  const actionBtnClass =
    resolvedActionVariant === "primary"
      ? "btn-primary btn-sm"
      : resolvedActionVariant === "secondary"
        ? "btn-sm"
        : "btn-sm btn-subtle";

  const hasBuiltInAction = Boolean(actionLabel && onAction);
  const hasActions = Boolean(action || hasBuiltInAction || secondaryAction);

  const rootClassName = [
    "empty-state",
    compact ? "empty-state--compact" : "",
    variant === "filtered" ? "empty-state--filtered" : "",
    variant === "success" ? "empty-state--success" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={rootClassName}
      data-testid={testId}
      data-variant={variant}
    >
      <span className="empty-state-icon" aria-hidden="true">
        {renderVariantIcon(variant)}
      </span>
      <p className="empty-state-message">{message}</p>
      {hasActions && (
        <div className="empty-state-actions">
          {action}
          {hasBuiltInAction && (
            <button
              type="button"
              className={actionBtnClass}
              data-testid={actionTestId}
              onClick={onAction}
            >
              {actionLabel}
            </button>
          )}
          {secondaryAction}
        </div>
      )}
    </div>
  );
});
