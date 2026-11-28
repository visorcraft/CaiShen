// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StatusBanner, type BannerKind } from "@/components/StatusBanner";
import { I18nProvider } from "@/i18n/I18nProvider";

function renderBanner(ui: React.ReactElement) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("StatusBanner inline semantic icons and alignment polish", () => {
  const toneCases: Array<{
    kind: BannerKind;
    expectedRole: "alert" | "status";
    expectedAriaLive: "assertive" | "polite";
    text: string;
  }> = [
    {
      kind: "success",
      expectedRole: "status",
      expectedAriaLive: "polite",
      text: "Saved account balance.",
    },
    {
      kind: "warning",
      expectedRole: "status",
      expectedAriaLive: "polite",
      text: "FX quote is older than 7 days.",
    },
    {
      kind: "error",
      expectedRole: "alert",
      expectedAriaLive: "assertive",
      text: "Could not save changes because the book is locked.",
    },
    {
      kind: "info",
      expectedRole: "status",
      expectedAriaLive: "polite",
      text: "Archived accounts stay excluded from net worth.",
    },
  ];

  it.each(toneCases)(
    "renders dedicated inline SVG icon and ARIA attributes for $kind tone",
    ({ kind, expectedRole, expectedAriaLive, text }) => {
      renderBanner(<StatusBanner banner={{ kind, text }} testId={`banner-${kind}`} />);

      const root = screen.getByTestId(`banner-${kind}`);
      expect(root).toHaveClass("banner", "status-banner", `banner--${kind}`);
      expect(root).toHaveAttribute("role", expectedRole);
      expect(root).toHaveAttribute("aria-live", expectedAriaLive);
      expect(root).toHaveAttribute("data-banner-tone", kind);

      const body = root.querySelector(".status-banner-body");
      expect(body).not.toBeNull();

      const icon = within(root).getByTestId("status-banner-icon");
      expect(icon.tagName.toLowerCase()).toBe("svg");
      expect(icon).toHaveClass("status-banner-icon");
      expect(icon).toHaveAttribute("aria-hidden", "true");
      expect(icon).toHaveAttribute("data-banner-tone", kind);

      const textEl = root.querySelector(".status-banner-text");
      expect(textEl).not.toBeNull();
      expect(textEl).toHaveTextContent(text);
    },
  );

  it("renders distinct SVG paths for each semantic tone", () => {
    const markups = new Set<string>();
    for (const kind of ["success", "warning", "error", "info"] as const) {
      const { unmount } = renderBanner(
        <StatusBanner banner={{ kind, text: `Tone ${kind}` }} testId="tone-check" />,
      );
      const icon = screen.getByTestId("status-banner-icon");
      markups.add(icon.innerHTML);
      unmount();
    }
    expect(markups.size).toBe(4);
  });

  it("renders dismiss action inside status-banner-actions and invokes onDismiss", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();

    renderBanner(
      <StatusBanner
        banner={{ kind: "warning", text: "Check pending reminders." }}
        onDismiss={onDismiss}
        testId="dismissible-banner"
      />,
    );

    const root = screen.getByTestId("dismissible-banner");
    const actions = root.querySelector(".status-banner-actions");
    expect(actions).not.toBeNull();

    const closeBtn = within(root).getByRole("button");
    await user.click(closeBtn);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("respects explicit role override", () => {
    renderBanner(
      <StatusBanner
        banner={{ kind: "warning", text: "Informational note." }}
        role="note"
        testId="note-banner"
      />,
    );

    const root = screen.getByTestId("note-banner");
    expect(root).toHaveAttribute("role", "note");
    expect(root).not.toHaveAttribute("aria-live");
  });

  it("does not render when banner is null or text is empty/whitespace", () => {
    const { container, rerender } = renderBanner(
      <StatusBanner banner={null} testId="empty-banner" />,
    );
    expect(screen.queryByTestId("empty-banner")).not.toBeInTheDocument();
    expect(container.firstChild).toBeNull();

    rerender(
      <I18nProvider>
        <StatusBanner banner={{ kind: "info", text: "" }} testId="empty-banner" />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("empty-banner")).not.toBeInTheDocument();

    rerender(
      <I18nProvider>
        <StatusBanner banner={{ kind: "error", text: "   " }} testId="empty-banner" />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("empty-banner")).not.toBeInTheDocument();
  });
});
