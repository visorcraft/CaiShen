// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";

export const DEFAULT_BACK_TO_TOP_THRESHOLD_PX = 320;

export interface BackToTopButtonProps {
  scrollContainerRef: RefObject<HTMLElement | null>;
  activeScreen: string;
  lockEpoch: number;
  reducedMotion?: boolean;
  thresholdPx?: number;
}

function isReducedMotionPreferred(reducedMotionProp?: boolean): boolean {
  if (reducedMotionProp) {
    return true;
  }
  if (typeof document !== "undefined") {
    if (document.documentElement.getAttribute("data-motion") === "reduced") {
      return true;
    }
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    try {
      return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  }
  return false;
}

function getWindowScrollTop(): number {
  if (typeof window === "undefined") {
    return 0;
  }
  const winY = typeof window.scrollY === "number" ? window.scrollY : 0;
  const docTop =
    typeof document !== "undefined"
      ? (document.documentElement?.scrollTop ?? document.body?.scrollTop ?? 0)
      : 0;
  return Math.max(winY, docTop);
}

function scrollElementToTop(element: HTMLElement, behavior: ScrollBehavior): void {
  if (typeof element.scrollTo === "function") {
    element.scrollTo({ top: 0, behavior });
  } else {
    element.scrollTop = 0;
  }
}

export const BackToTopButton = memo(function BackToTopButton({
  scrollContainerRef,
  activeScreen,
  lockEpoch,
  reducedMotion = false,
  thresholdPx = DEFAULT_BACK_TO_TOP_THRESHOLD_PX,
}: BackToTopButtonProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const activeScrollTargetRef = useRef<HTMLElement | null>(null);

  // Synchronously hide on screen switch or lock transition before paint.
  useLayoutEffect(() => {
    visibleRef.current = false;
    activeScrollTargetRef.current = null;
    setVisible(false);
  }, [activeScreen, lockEpoch]);

  useEffect(() => {
    const container = scrollContainerRef.current;

    const updateVisibility = (eventTarget?: EventTarget | null) => {
      const containerTop = container ? container.scrollTop : 0;
      let descendantTop = 0;

      if (
        container &&
        typeof HTMLElement !== "undefined" &&
        eventTarget instanceof HTMLElement &&
        eventTarget !== container &&
        container.contains(eventTarget)
      ) {
        if (eventTarget.scrollTop > 0) {
          activeScrollTargetRef.current = eventTarget;
          descendantTop = eventTarget.scrollTop;
        } else if (activeScrollTargetRef.current === eventTarget) {
          activeScrollTargetRef.current = null;
        }
      } else if (
        activeScrollTargetRef.current &&
        container?.contains(activeScrollTargetRef.current)
      ) {
        descendantTop = activeScrollTargetRef.current.scrollTop;
      }

      const effectiveTop = Math.max(
        containerTop,
        descendantTop,
        containerTop > 0 || descendantTop > 0 ? 0 : getWindowScrollTop(),
      );
      const nextVisible = effectiveTop > thresholdPx;
      if (nextVisible !== visibleRef.current) {
        visibleRef.current = nextVisible;
        setVisible(nextVisible);
      }
    };

    const handleScroll = (event: Event) => {
      updateVisibility(event.target);
    };

    // Capture phase on container detects both container scroll and inner scrollable regions.
    if (container) {
      container.addEventListener("scroll", handleScroll, {
        passive: true,
        capture: true,
      });
    }
    if (typeof window !== "undefined") {
      window.addEventListener("scroll", handleScroll, { passive: true });
    }

    return () => {
      if (container) {
        container.removeEventListener("scroll", handleScroll, { capture: true });
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("scroll", handleScroll);
      }
    };
  }, [scrollContainerRef, activeScreen, lockEpoch, thresholdPx]);

  const handleClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const behavior: ScrollBehavior = isReducedMotionPreferred(reducedMotion)
        ? "auto"
        : "smooth";
      const container = scrollContainerRef.current;
      const descendant = activeScrollTargetRef.current;
      let scrolledContainer = false;

      if (container && container.scrollTop > 0) {
        scrollElementToTop(container, behavior);
        scrolledContainer = true;
      }
      if (
        descendant &&
        descendant !== container &&
        container?.contains(descendant) &&
        descendant.scrollTop > 0
      ) {
        scrollElementToTop(descendant, behavior);
        scrolledContainer = true;
      }
      if (!scrolledContainer) {
        if (container && typeof container.scrollTo === "function" && getWindowScrollTop() === 0) {
          scrollElementToTop(container, behavior);
        } else if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
          window.scrollTo({ top: 0, behavior });
        }
      }

      // Move focus to the main container when activated via keyboard (detail === 0)
      // so keyboard users do not lose focus when the button hides at top.
      if (event.detail === 0 && container) {
        const hadTabIndex = container.hasAttribute("tabindex");
        if (!hadTabIndex) {
          container.setAttribute("tabindex", "-1");
          container.addEventListener(
            "blur",
            () => {
              container.removeAttribute("tabindex");
            },
            { once: true },
          );
        }
        container.focus({ preventScroll: true });
      }
    },
    [reducedMotion, scrollContainerRef],
  );

  if (!visible) {
    return null;
  }

  return (
    <button
      type="button"
      className="back-to-top-btn"
      data-testid="back-to-top-btn"
      aria-label={t("back-to-top-aria")}
      title={t("back-to-top-aria")}
      onClick={handleClick}
    >
      <svg
        className="back-to-top-btn-icon"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <line x1="12" y1="19" x2="12" y2="5" />
        <polyline points="5 12 12 5 19 12" />
      </svg>
      <span className="back-to-top-btn-label">{t("back-to-top-label")}</span>
    </button>
  );
});
