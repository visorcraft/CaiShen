// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useRef, type KeyboardEvent, type ReactElement } from "react";

export interface TabOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
  readonly testId?: string;
  readonly disabled?: boolean;
}

export interface TabBarProps<T extends string> {
  tabs: readonly TabOption<T>[];
  activeTab: T;
  ariaLabel?: string;
  variant?: "pill" | "chip" | "auth";
  onSelect: (tab: T) => void;
}

function findNextEnabledIndex<T extends string>(
  tabs: readonly TabOption<T>[],
  startIndex: number,
  step: 1 | -1,
): number | null {
  const len = tabs.length;
  for (let offset = 1; offset <= len; offset += 1) {
    const candidate = (startIndex + offset * step + len * offset) % len;
    if (!tabs[candidate]?.disabled) {
      return candidate;
    }
  }
  return null;
}

function TabBarInner<T extends string>({
  tabs,
  activeTab,
  ariaLabel,
  variant = "pill",
  onSelect,
}: TabBarProps<T>): ReactElement {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  buttonRefs.current.length = tabs.length;

  const containerClass =
    variant === "chip" ? "chip-group" : variant === "auth" ? "auth-tabs" : "tab-row";
  const buttonClass =
    variant === "chip" ? "chip" : variant === "auth" ? "auth-tab" : "tab-btn";

  const activeEnabledIndex = tabs.findIndex((tab) => tab.id === activeTab && !tab.disabled);
  const firstEnabledIndex = tabs.findIndex((tab) => !tab.disabled);
  const focusableIndex = activeEnabledIndex >= 0 ? activeEnabledIndex : firstEnabledIndex;

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    if (tabs.length === 0) {
      return;
    }
    const isRtl = e.currentTarget.closest("[dir]")?.getAttribute("dir") === "rtl";
    let nextIndex: number | null = null;

    if (e.key === "ArrowRight") {
      nextIndex = findNextEnabledIndex(tabs, index, isRtl ? -1 : 1);
    } else if (e.key === "ArrowLeft") {
      nextIndex = findNextEnabledIndex(tabs, index, isRtl ? 1 : -1);
    } else if (e.key === "Home") {
      nextIndex = firstEnabledIndex >= 0 ? firstEnabledIndex : null;
    } else if (e.key === "End") {
      for (let i = tabs.length - 1; i >= 0; i -= 1) {
        if (!tabs[i]?.disabled) {
          nextIndex = i;
          break;
        }
      }
    } else {
      return;
    }

    e.preventDefault();
    if (nextIndex === null) {
      return;
    }

    const target = tabs[nextIndex];
    if (target && !target.disabled) {
      if (target.id !== activeTab) {
        onSelect(target.id);
      }
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className={containerClass} role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab, index) => {
        const isSelected = tab.id === activeTab;
        const isFocusable = !tab.disabled && index === focusableIndex;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={isFocusable ? 0 : -1}
            disabled={tab.disabled}
            className={buttonClass}
            data-testid={tab.testId}
            onClick={() => {
              if (!tab.disabled) {
                onSelect(tab.id);
              }
            }}
            onKeyDown={(e) => handleKeyDown(index, e)}
          >
            {tab.count !== undefined ? `${tab.label} (${tab.count})` : tab.label}
          </button>
        );
      })}
    </div>
  );
}

export const TabBar = memo(TabBarInner) as typeof TabBarInner;
