import { memo, useRef, type KeyboardEvent, type ReactElement } from "react";

export interface TabOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly count?: number;
  readonly testId?: string;
}

export interface TabBarProps<T extends string> {
  tabs: readonly TabOption<T>[];
  activeTab: T;
  ariaLabel?: string;
  variant?: "pill" | "chip" | "auth";
  onSelect: (tab: T) => void;
}

function TabBarInner<T extends string>({
  tabs,
  activeTab,
  ariaLabel,
  variant = "pill",
  onSelect,
}: TabBarProps<T>): ReactElement {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const containerClass =
    variant === "chip" ? "chip-group" : variant === "auth" ? "auth-tabs" : "tab-row";
  const buttonClass =
    variant === "chip" ? "chip" : variant === "auth" ? "auth-tab" : "tab-btn";

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    if (tabs.length <= 1) {
      return;
    }
    const isRtl = e.currentTarget.closest("[dir]")?.getAttribute("dir") === "rtl";
    let nextIndex: number | null = null;

    if (e.key === "ArrowRight") {
      nextIndex = isRtl
        ? (index - 1 + tabs.length) % tabs.length
        : (index + 1) % tabs.length;
    } else if (e.key === "ArrowLeft") {
      nextIndex = isRtl
        ? (index + 1) % tabs.length
        : (index - 1 + tabs.length) % tabs.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    e.preventDefault();
    const target = tabs[nextIndex];
    if (target) {
      onSelect(target.id);
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className={containerClass} role="tablist" aria-label={ariaLabel}>
      {tabs.map((tab, index) => {
        const isSelected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              buttonRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            className={buttonClass}
            data-testid={tab.testId}
            onClick={() => onSelect(tab.id)}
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
