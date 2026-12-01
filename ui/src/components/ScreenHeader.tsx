// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { createContext, memo, useContext, useState, type ComponentType, type ReactNode } from "react";
import { useI18n } from "@/i18n/I18nProvider";

interface ScreenChrome {
  manualRefreshVersion?: number;
  onAddAccount?: () => void;
  maskAmounts?: boolean;
  headerCollapsed: boolean;
  toggleHeaderCollapsed: () => void;
  setHeaderCollapsed: (next: boolean) => void;
}

const ScreenChromeContext = createContext<ScreenChrome | null>(null);
export const ScreenChromeProvider = ScreenChromeContext.Provider;

export function useScreenChrome(): ScreenChrome {
  const chrome = useContext(ScreenChromeContext);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  return chrome ?? {
    headerCollapsed,
    setHeaderCollapsed,
    toggleHeaderCollapsed: () => setHeaderCollapsed((prev) => !prev),
  };
}

export function withScreenChrome<Props extends object>(Screen: ComponentType<Props>) {
  return memo(function ScreenWithChrome(props: Props) {
    const chrome = useScreenChrome();
    return (
      <ScreenChromeProvider value={chrome}>
        <Screen {...props} />
      </ScreenChromeProvider>
    );
  });
}

export function CollapsibleHeaderSection({ children }: { children: ReactNode }) {
  return useScreenChrome().headerCollapsed ? null : children;
}

export function HeaderCollapseButton() {
  const { t } = useI18n();
  const { headerCollapsed, toggleHeaderCollapsed } = useScreenChrome();
  const shortcut = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac")
    ? "Cmd+Shift+H"
    : "Ctrl+Shift+H";
  const label = t(headerCollapsed ? "screen-header-expand" : "screen-header-collapse", { shortcut });
  return (
    <button
      type="button"
      className="btn-sm btn-subtle screen-header-collapse-btn"
      data-testid="screen-header-collapse-btn"
      aria-expanded={!headerCollapsed}
      aria-keyshortcuts="Control+Shift+H Meta+Shift+H"
      aria-label={label}
      title={label}
      onClick={toggleHeaderCollapsed}
    >
      <span aria-hidden="true">{headerCollapsed ? "⌄" : "⌃"}</span>
    </button>
  );
}

export function HeaderSummaryAmount({
  label,
  getMinor,
  currency,
  scale,
  maskAmounts,
}: {
  label: string;
  getMinor: () => string | null;
  currency: string;
  scale: number;
  maskAmounts: boolean;
}) {
  const { t, formatMoney } = useI18n();
  const minor = getMinor();
  return (
    <span className="tag-badge screen-header-summary-amount">
      {label}{" "}
      <span
        className={maskAmounts ? "mono-num amount-masked" : "mono-num"}
        aria-hidden={maskAmounts || undefined}
      >
        {minor === null ? t("balance-unknown-dash") : formatMoney(minor, currency, scale)}
      </span>
    </span>
  );
}

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  titleAction?: ReactNode;
  actions?: ReactNode;
  collapsible?: boolean;
  compactSummary?: ReactNode;
}

export const ScreenHeader = withScreenChrome(function ScreenHeader({
  title,
  subtitle,
  titleAction,
  actions,
  collapsible = false,
  compactSummary,
}: ScreenHeaderProps) {
  const { headerCollapsed } = useScreenChrome();
  const collapsed = collapsible && headerCollapsed;
  const summary = collapsed ? compactSummary : null;
  return (
    <div className={collapsed ? "screen-header screen-header--collapsed" : "screen-header"}>
      <div>
        {titleAction || summary ? (
          <div className="screen-title-row">
            <h2 className="screen-title">{title}</h2>
            {titleAction}
            {summary && <div className="screen-header-summary">{summary}</div>}
          </div>
        ) : (
          <h2 className="screen-title">{title}</h2>
        )}
        {!collapsed && subtitle && <p className="screen-subtitle">{subtitle}</p>}
      </div>
      {collapsible ? (
        <div className="screen-header-actions">
          {actions}
          <HeaderCollapseButton />
        </div>
      ) : actions}
    </div>
  );
});
