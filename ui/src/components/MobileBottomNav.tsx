// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActiveScreen } from "@/hooks/appDefaults";
import { NAV_GROUP_LABEL_KEY, type NavGroupId, type NavItem } from "@/hooks/appNav";
import { useI18n } from "@/i18n/I18nProvider";
import { NavScreenIcon } from "./NavIcons";
import { useDialogA11y } from "./useDialogA11y";

export const MOBILE_PRIMARY_SCREENS: readonly ActiveScreen[] = [
  "needs-review",
  "net-worth",
  "register",
  "agenda",
] as const;

export const MOBILE_PRIMARY_SCREEN_SET: ReadonlySet<ActiveScreen> = new Set<ActiveScreen>(
  MOBILE_PRIMARY_SCREENS,
);

export interface MobileNavSection {
  readonly id: NavGroupId;
  readonly items: readonly NavItem[];
}

export interface MobileBottomNavProps {
  activeScreen: ActiveScreen;
  navSections: readonly MobileNavSection[];
  customOrder?: boolean;
  onCustomize?: () => void;
  showCounts?: boolean;
  overdueAgendaCount?: number;
  urgentOverflowCount?: number;
  lockEpoch: number;
  onNavigate: (screen: ActiveScreen) => void;
}

function MoreScreensIcon() {
  return (
    <svg
      className="mobile-bottom-nav-icon"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export const MobileBottomNav = memo(function MobileBottomNav({
  activeScreen,
  navSections,
  customOrder = false,
  onCustomize,
  showCounts = true,
  overdueAgendaCount = 0,
  urgentOverflowCount = 0,
  lockEpoch,
  onNavigate,
}: MobileBottomNavProps) {
  const { t, formatInt } = useI18n();
  const [sheetOpen, setSheetOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);

  // Security invariant: synchronously dismiss the touch sheet whenever lockEpoch advances.
  useLayoutEffect(() => {
    setSheetOpen(false);
  }, [lockEpoch]);

  const itemById = useMemo(() => {
    const map = new Map<ActiveScreen, NavItem>();
    for (const section of navSections) {
      for (const item of section.items) {
        map.set(item.id, item);
      }
    }
    return map;
  }, [navSections]);

  const primaryItems = useMemo(() => {
    const items: NavItem[] = [];
    const order = customOrder
      ? [...itemById.keys()].filter((id) => MOBILE_PRIMARY_SCREEN_SET.has(id))
      : MOBILE_PRIMARY_SCREENS;
    for (const id of order) {
      const item = itemById.get(id);
      if (item) {
        items.push(item);
      }
    }
    return items;
  }, [customOrder, itemById]);

  const overflowSections = useMemo(
    () =>
      navSections
        .map((section) => ({
          id: section.id,
          items: section.items.filter((item) => !MOBILE_PRIMARY_SCREEN_SET.has(item.id)),
        }))
        .filter((section) => section.items.length > 0),
    [navSections],
  );

  const isOverflowActive = !MOBILE_PRIMARY_SCREEN_SET.has(activeScreen);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
  }, []);

  const handleToggleSheet = useCallback(() => {
    setSheetOpen((prev) => !prev);
  }, []);

  const handleSelectScreen = useCallback(
    (target: ActiveScreen) => {
      setSheetOpen(false);
      onNavigate(target);
    },
    [onNavigate],
  );

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) {
        closeSheet();
      }
    },
    [closeSheet],
  );

  useDialogA11y({
    open: sheetOpen,
    containerRef: sheetRef,
    onClose: closeSheet,
    autoFocusInput: false,
    enableModEnterSubmit: false,
  });

  useLayoutEffect(() => {
    if (!sheetOpen) {
      return;
    }
    const activeBtn = sheetRef.current?.querySelector<HTMLButtonElement>(
      'button[aria-current="page"]',
    );
    (activeBtn ?? closeBtnRef.current)?.focus();
  }, [sheetOpen]);

  const formatBadgeCount = (count: number): string => (count > 99 ? "99+" : formatInt(count));

  return (
    <>
      <nav
        className="mobile-bottom-nav"
        data-testid="mobile-bottom-nav"
        aria-label={t("mobile-nav-label")}
      >
        {primaryItems.map((item) => {
          const isActive = activeScreen === item.id;
          const label = t(item.labelKey);
          const count = item.count ?? 0;
          const showBadge = showCounts && item.count !== undefined && count > 0;
          const isOverdueAgenda = item.id === "agenda" && overdueAgendaCount > 0;
          const isNeedsReviewAlert = item.id === "needs-review" && count > 0;

          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-bottom-nav-tab${isActive ? " mobile-bottom-nav-tab--active" : ""}`}
              data-testid={`mobile-nav-tab-${item.id}`}
              aria-current={isActive ? "page" : undefined}
              onClick={() => handleSelectScreen(item.id)}
            >
              <span className="mobile-bottom-nav-icon-wrap">
                <NavScreenIcon
                  screen={item.icon}
                  size={20}
                  className="mobile-bottom-nav-icon"
                />
              </span>
              <span className="mobile-bottom-nav-label">{label}</span>
              {showBadge && (
                <span
                  className={[
                    "mobile-bottom-nav-badge",
                    isOverdueAgenda ? "mobile-bottom-nav-badge--urgent" : "",
                    !isOverdueAgenda && isNeedsReviewAlert
                      ? "mobile-bottom-nav-badge--warn"
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  data-testid={`mobile-nav-badge-${item.id}`}
                  data-urgent={isOverdueAgenda ? "true" : "false"}
                  aria-label={
                    isOverdueAgenda
                      ? t("mobile-nav-overdue-aria", { count: overdueAgendaCount })
                      : undefined
                  }
                >
                  {formatBadgeCount(count)}
                </span>
              )}
            </button>
          );
        })}

        <button
          ref={moreBtnRef}
          type="button"
          className={`mobile-bottom-nav-tab${
            isOverflowActive || sheetOpen ? " mobile-bottom-nav-tab--active" : ""
          }`}
          data-testid="mobile-nav-more-btn"
          data-active-overflow={isOverflowActive ? "true" : "false"}
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-controls="mobile-more-sheet"
          aria-label={t("mobile-nav-more-aria")}
          onClick={handleToggleSheet}
        >
          <span className="mobile-bottom-nav-icon-wrap">
            <MoreScreensIcon />
          </span>
          <span className="mobile-bottom-nav-label">{t("mobile-nav-more")}</span>
          {urgentOverflowCount > 0 ? (
            <span
              className="mobile-bottom-nav-badge mobile-bottom-nav-badge--urgent"
              data-testid="mobile-nav-more-badge"
              data-urgent="true"
            >
              {formatBadgeCount(urgentOverflowCount)}
            </span>
          ) : isOverflowActive ? (
            <span
              className="mobile-bottom-nav-active-dot"
              data-testid="mobile-nav-more-active-dot"
              aria-hidden="true"
            />
          ) : null}
        </button>
      </nav>

      {sheetOpen && (
        <div
          className="mobile-more-backdrop"
          data-testid="mobile-more-backdrop"
          onClick={handleBackdropClick}
        >
          <div
            ref={sheetRef}
            id="mobile-more-sheet"
            className="mobile-more-sheet"
            data-testid="mobile-more-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-sheet-title"
            tabIndex={-1}
          >
            <div className="mobile-more-handle" aria-hidden="true" />
            <div className="mobile-more-header">
              <div className="mobile-more-header-copy">
                <h2 id="mobile-more-sheet-title" className="mobile-more-title">
                  {t("mobile-more-sheet-title")}
                </h2>
                <p className="mobile-more-subtitle">{t("mobile-more-sheet-subtitle")}</p>
              </div>
              <button
                ref={closeBtnRef}
                type="button"
                className="mobile-more-close-btn"
                data-testid="mobile-more-sheet-close"
                data-autofocus={isOverflowActive ? undefined : "true"}
                aria-label={t("mobile-more-sheet-close")}
                onClick={closeSheet}
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div className="mobile-more-body">
              {onCustomize && (
                <button
                  type="button"
                  className="mobile-more-item mobile-more-customize-btn"
                  data-testid="mobile-more-customize-btn"
                  onClick={() => {
                    closeSheet();
                    onCustomize();
                  }}
                >
                  <span className="mobile-more-item-label">{t("nav-customize")}</span>
                </button>
              )}
              {overflowSections.map((section) => {
                const sectionLabel = t(NAV_GROUP_LABEL_KEY[section.id]);
                return (
                  <section
                    key={section.id}
                    className="mobile-more-section"
                    data-testid={`mobile-more-section-${section.id}`}
                    aria-label={sectionLabel}
                  >
                    <h3 className="mobile-more-section-title">{sectionLabel}</h3>
                    <div className="mobile-more-grid">
                      {section.items.map((item) => {
                        const isActive = activeScreen === item.id;
                        const hasCount = showCounts && item.count !== undefined;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className={`mobile-more-item${
                              isActive ? " mobile-more-item--active" : ""
                            }`}
                            data-testid={`mobile-more-item-${item.id}`}
                            data-autofocus={isActive ? "true" : undefined}
                            aria-current={isActive ? "page" : undefined}
                            onClick={() => handleSelectScreen(item.id)}
                          >
                            <NavScreenIcon
                              screen={item.icon}
                              size={18}
                              className="mobile-more-item-icon"
                            />
                            <span className="mobile-more-item-label">{t(item.labelKey)}</span>
                            {hasCount && (
                              <span
                                className={`nav-count-pill${
                                  item.count === 0 ? " nav-count-pill--zero" : ""
                                }`}
                                data-testid={`mobile-more-count-${item.id}`}
                              >
                                {formatInt(item.count!)}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
});
