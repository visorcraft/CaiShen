// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { readFileSync } from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BackToTopButton } from "@/components/BackToTopButton";
import { I18nProvider } from "@/i18n/I18nProvider";

const APP_CSS_PATH = path.resolve(__dirname, "../styles/app.css");

interface HarnessProps {
  activeScreen: string;
  lockEpoch: number;
  reducedMotion?: boolean;
  thresholdPx?: number;
  locale?: string;
}

function BackToTopHarness({
  activeScreen,
  lockEpoch,
  reducedMotion = false,
  thresholdPx,
  locale = "en",
}: HarnessProps) {
  const mainRef = useRef<HTMLElement | null>(null);
  return (
    <I18nProvider initialLocale={locale}>
      <main ref={mainRef} className="content-area" data-testid="scroll-main">
        <div className="inner-scroll" data-testid="inner-scroll" />
      </main>
      <BackToTopButton
        scrollContainerRef={mainRef}
        activeScreen={activeScreen}
        lockEpoch={lockEpoch}
        reducedMotion={reducedMotion}
        thresholdPx={thresholdPx}
      />
    </I18nProvider>
  );
}

function setScrollTop(el: HTMLElement, value: number): void {
  Object.defineProperty(el, "scrollTop", {
    value,
    writable: true,
    configurable: true,
  });
}

function attachScrollToSpy(el: HTMLElement) {
  const spy = vi.fn();
  Object.defineProperty(el, "scrollTo", {
    value: spy,
    writable: true,
    configurable: true,
  });
  return spy;
}

describe("BackToTopButton (Wave 19)", () => {
  it("stays hidden at or below 320px scrollTop and appears once scrolled past 320px", () => {
    render(<BackToTopHarness activeScreen="register" lockEpoch={1} />);
    const main = screen.getByTestId("scroll-main");

    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();

    setScrollTop(main, 320);
    fireEvent.scroll(main);
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();

    setScrollTop(main, 321);
    fireEvent.scroll(main);
    const btn = screen.getByTestId("back-to-top-btn");
    expect(btn).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-label", "Scroll back to top");
    expect(btn).toHaveTextContent("Back to top");

    setScrollTop(main, 120);
    fireEvent.scroll(main);
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();
  });

  it("scrolls smoothly on click normally and uses auto behavior when reducedMotion is enabled", () => {
    const { rerender } = render(
      <BackToTopHarness activeScreen="register" lockEpoch={1} reducedMotion={false} />,
    );
    const main = screen.getByTestId("scroll-main");
    const scrollToSpy = attachScrollToSpy(main);

    setScrollTop(main, 480);
    fireEvent.scroll(main);

    const btn = screen.getByTestId("back-to-top-btn");
    fireEvent.click(btn, { detail: 1 });
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    scrollToSpy.mockClear();
    rerender(<BackToTopHarness activeScreen="register" lockEpoch={1} reducedMotion={true} />);

    setScrollTop(main, 520);
    fireEvent.scroll(main);
    fireEvent.click(screen.getByTestId("back-to-top-btn"), { detail: 1 });
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
  });

  it("respects documentElement data-motion='reduced' and moves focus to main on keyboard activation", () => {
    const prevMotion = document.documentElement.getAttribute("data-motion");
    try {
      document.documentElement.setAttribute("data-motion", "reduced");
      render(<BackToTopHarness activeScreen="register" lockEpoch={1} reducedMotion={false} />);
      const main = screen.getByTestId("scroll-main");
      const scrollToSpy = attachScrollToSpy(main);

      setScrollTop(main, 400);
      fireEvent.scroll(main);

      // detail: 0 simulates keyboard activation (Enter / Space)
      fireEvent.click(screen.getByTestId("back-to-top-btn"), { detail: 0 });
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
      expect(document.activeElement).toBe(main);
    } finally {
      if (prevMotion === null) {
        document.documentElement.removeAttribute("data-motion");
      } else {
        document.documentElement.setAttribute("data-motion", prevMotion);
      }
    }
  });

  it("detects and scrolls inner scrollable regions inside main.content-area", () => {
    render(<BackToTopHarness activeScreen="net-worth" lockEpoch={1} />);
    const inner = screen.getByTestId("inner-scroll");
    const innerScrollToSpy = attachScrollToSpy(inner);

    setScrollTop(inner, 600);
    fireEvent.scroll(inner);

    const btn = screen.getByTestId("back-to-top-btn");
    expect(btn).toBeInTheDocument();

    fireEvent.click(btn, { detail: 1 });
    expect(innerScrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("hides synchronously on activeScreen change and on lockEpoch change", () => {
    const { rerender } = render(<BackToTopHarness activeScreen="register" lockEpoch={1} />);
    const main = screen.getByTestId("scroll-main");

    setScrollTop(main, 500);
    fireEvent.scroll(main);
    expect(screen.getByTestId("back-to-top-btn")).toBeInTheDocument();

    // Switching screen hides synchronously.
    rerender(<BackToTopHarness activeScreen="budget" lockEpoch={1} />);
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();

    // Scroll again on new screen, then advance lockEpoch -> hides synchronously.
    setScrollTop(main, 450);
    fireEvent.scroll(main);
    expect(screen.getByTestId("back-to-top-btn")).toBeInTheDocument();

    rerender(<BackToTopHarness activeScreen="budget" lockEpoch={2} />);
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();
  });

  it("renders localized Thai label and aria-label cleanly", () => {
    render(<BackToTopHarness activeScreen="register" lockEpoch={1} locale="th" />);
    const main = screen.getByTestId("scroll-main");

    setScrollTop(main, 420);
    fireEvent.scroll(main);

    const btn = screen.getByTestId("back-to-top-btn");
    expect(btn).toHaveTextContent("กลับขึ้นด้านบน");
    expect(btn).toHaveAttribute("aria-label", "เลื่อนกลับขึ้นด้านบน");
  });

  it("enforces z-index < 180, mobile bottom-nav clearance, and @media print hiding in app.css", () => {
    const css = readFileSync(APP_CSS_PATH, "utf-8");

    const zMatch = css.match(/\.back-to-top-btn\s*\{[^}]*z-index:\s*(\d+)\s*;/);
    expect(zMatch, "Expected z-index declaration on .back-to-top-btn").not.toBeNull();
    const zIndex = Number(zMatch?.[1]);
    expect(zIndex).toBeGreaterThan(0);
    expect(zIndex).toBeLessThan(180);

    // Mobile bottom-nav clearance
    expect(css).toMatch(
      /\.back-to-top-btn\s*\{[^}]*bottom:\s*calc\(4\.75rem \+ env\(safe-area-inset-bottom,\s*0px\)\)/,
    );

    // Hidden inside the final @media print block
    const lastPrintIdx = css.lastIndexOf("@media print");
    expect(lastPrintIdx).toBeGreaterThan(-1);
    const finalPrintBlock = css.slice(lastPrintIdx);
    expect(finalPrintBlock).toContain(".back-to-top-btn");
    expect(finalPrintBlock).toMatch(/display:\s*none\s*!important;/);
  });
});
