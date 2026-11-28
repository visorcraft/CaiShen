// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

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
  testId?: string;
  toggleTestId?: string;
  lockEpoch?: number;
  autoFocusFirstInput?: boolean;
  children: ReactNode;
}

/**
 * Reusable accessible collapsible card for inline Add / Edit forms.
 * - Supports aria-expanded / aria-controls and rotating chevron indicator.
 * - Pressing Escape inside the open form collapses it and restores focus to the toggle button.
 * - Synchronously collapses whenever lockEpoch changes so partially typed inputs never linger.
 * - Optionally focuses the first enabled input/select/textarea when expanded by user interaction.
 */
export function CollapsibleFormCard({
  title,
  toggleLabel,
  expanded,
  onExpandedChange,
  testId,
  toggleTestId,
  lockEpoch = 0,
  autoFocusFirstInput = false,
  children,
}: CollapsibleFormCardProps) {
  const panelId = useId();
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const pendingUserExpandFocusRef = useRef(false);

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
    if (effectiveExpanded && autoFocusFirstInput && pendingUserExpandFocusRef.current) {
      pendingUserExpandFocusRef.current = false;
      const firstControl = bodyRef.current?.querySelector<HTMLElement>(
        'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])',
      );
      firstControl?.focus();
    }
  }, [effectiveExpanded, autoFocusFirstInput]);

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
        <strong className="collapsible-form-card__title">{title}</strong>
        <button
          ref={toggleBtnRef}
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
      {effectiveExpanded && (
        <div ref={bodyRef} id={panelId} className="collapsible-form-card__body">
          {children}
        </div>
      )}
    </section>
  );
}
