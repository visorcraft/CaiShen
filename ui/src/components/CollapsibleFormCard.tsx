// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useLedgerReadOnly } from "./LedgerWriteControls";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";

export interface CollapsibleFormCardProps {
  title: string;
  toggleLabel: string;
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  badgeText?: string;
  subtitle?: string;
  showEscapeHint?: boolean;
  testId?: string;
  toggleTestId?: string;
  lockEpoch?: number;
  autoFocusFirstInput?: boolean;
  /** Bump above 0 to focus the first control. 0 never focuses. Lock ignores this. */
  focusRequestKey?: number;
  children: ReactNode;
}

/**
 * Reusable accessible collapsible card for inline Add / Edit forms.
 * - Supports aria-expanded / aria-controls and rotating chevron indicator.
 * - Optional badgeText pill (e.g. Editing or item count), subtitle, and subtle Esc collapse hint.
 * - Pressing Escape inside the open form collapses it and restores focus to the toggle button.
 * - Synchronously collapses whenever lockEpoch changes so partially typed inputs never linger.
 * - Optionally focuses the first enabled input/select/textarea when the user expands
 *   the card, or when focusRequestKey changes to a new positive value.
 *   Never focuses on initial mount, refresh, locale change, or lock.
 */
export function CollapsibleFormCard({
  title,
  toggleLabel,
  expanded,
  onExpandedChange,
  badgeText,
  subtitle,
  showEscapeHint = true,
  testId,
  toggleTestId,
  lockEpoch = 0,
  autoFocusFirstInput = false,
  focusRequestKey = 0,
  children,
}: CollapsibleFormCardProps) {
  const readOnly = useLedgerReadOnly();
  const panelId = useId();
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingUserExpandFocusRef = useRef(false);
  const prevLockEpochRef = useRef(lockEpoch);
  const lastFocusRequestKeyRef = useRef(0);

  const [lockState, setLockState] = useState<{
    epoch: number;
    forcedCollapsed: boolean;
    lastExpanded: boolean;
  }>({
    epoch: lockEpoch,
    forcedCollapsed: false,
    lastExpanded: expanded,
  });

  let nextState = lockState;
  if (lockEpoch !== lockState.epoch) {
    nextState = {
      epoch: lockEpoch,
      forcedCollapsed: true,
      lastExpanded: expanded,
    };
  } else if (expanded !== lockState.lastExpanded) {
    nextState = {
      epoch: lockEpoch,
      forcedCollapsed: false,
      lastExpanded: expanded,
    };
  }
  if (nextState !== lockState) {
    setLockState(nextState);
  }

  const effectiveExpanded = nextState.forcedCollapsed ? false : expanded;

  useEffect(() => {
    if (lockState.forcedCollapsed && expanded) {
      onExpandedChange(false);
    }
  }, [lockState.forcedCollapsed, expanded, onExpandedChange]);

  useEffect(() => {
    if (prevLockEpochRef.current !== lockEpoch) {
      prevLockEpochRef.current = lockEpoch;
      pendingUserExpandFocusRef.current = false;
      lastFocusRequestKeyRef.current = focusRequestKey;
      return;
    }
    if (focusRequestKey === 0) {
      lastFocusRequestKeyRef.current = 0;
    }
    const hasNewFocusRequest =
      focusRequestKey > 0 && focusRequestKey !== lastFocusRequestKeyRef.current;
    if (!effectiveExpanded) {
      return;
    }
    if ((autoFocusFirstInput && pendingUserExpandFocusRef.current) || hasNewFocusRequest) {
      pendingUserExpandFocusRef.current = false;
      if (hasNewFocusRequest) {
        lastFocusRequestKeyRef.current = focusRequestKey;
      }
      const firstControl = bodyRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
      );
      firstControl?.focus();
    }
  }, [effectiveExpanded, autoFocusFirstInput, focusRequestKey, lockEpoch]);

  const handleToggleClick = () => {
    const next = !effectiveExpanded;
    if (next && autoFocusFirstInput) {
      pendingUserExpandFocusRef.current = true;
    } else {
      pendingUserExpandFocusRef.current = false;
    }
    if (lockState.forcedCollapsed) {
      setLockState({
        epoch: lockEpoch,
        forcedCollapsed: false,
        lastExpanded: expanded,
      });
    }
    onExpandedChange(next);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.key === "Escape" && effectiveExpanded) {
      e.preventDefault();
      e.stopPropagation();
      pendingUserExpandFocusRef.current = false;
      onExpandedChange(false);
      toggleBtnRef.current?.focus();
    }
  };

  return (
    <section
      className={
        effectiveExpanded
          ? "collapsible-form-card collapsible-form-card--open"
          : "collapsible-form-card"
      }
      data-testid={testId}
      onKeyDown={handleKeyDown}
    >
      <div className="collapsible-form-card__header">
        <div className="collapsible-form-card__heading">
          <div className="collapsible-form-card__title-row">
            <strong className="collapsible-form-card__title">{title}</strong>
            {badgeText && (
              <span
                className="collapsible-form-card__badge"
                data-testid={testId ? `${testId}-badge` : "collapsible-form-badge"}
              >
                {badgeText}
              </span>
            )}
          </div>
          {subtitle && (
            <span
              className="collapsible-form-card__subtitle"
              data-testid={testId ? `${testId}-subtitle` : "collapsible-form-subtitle"}
            >
              {subtitle}
            </span>
          )}
        </div>
        <div className="collapsible-form-card__controls">
          {effectiveExpanded && showEscapeHint && (
            <kbd
              className="collapsible-esc-hint"
              aria-hidden="true"
              data-testid={testId ? `${testId}-esc-hint` : "collapsible-esc-hint"}
            >
              Esc
            </kbd>
          )}
          <button
            ref={toggleBtnRef}
            disabled={readOnly && !effectiveExpanded}
            type="button"
            className="btn-sm btn-subtle collapsible-form-card__toggle"
            aria-expanded={effectiveExpanded}
            aria-controls={panelId}
            data-testid={toggleTestId}
            onClick={handleToggleClick}
          >
            <svg
              className={
                effectiveExpanded
                  ? "collapsible-form-card__chevron collapsible-form-card__chevron--open"
                  : "collapsible-form-card__chevron"
              }
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M6 4L10 8L6 12"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>{toggleLabel}</span>
          </button>
        </div>
      </div>
      {effectiveExpanded && (
        <div ref={bodyRef} id={panelId} className="collapsible-form-card__body">
          {children}
        </div>
      )}
    </section>
  );
}
