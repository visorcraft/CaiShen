// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { PasswordInput } from "@/components/PasswordInput";
import { UnlockScreen } from "@/components/UnlockScreen";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { CURATED_TIME_ZONES } from "@/i18n/format";
import { I18nProvider, translateMessage } from "@/i18n/I18nProvider";
import type { DeviceSettingsDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function PasswordHarness({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState("");
  const [revealed, setRevealed] = useState(false);
  return (
    <I18nProvider initialLocale="en">
      <PasswordInput
        id="test-password"
        value={value}
        revealed={revealed}
        disabled={disabled}
        onChange={setValue}
        onToggleReveal={() => setRevealed((prev) => !prev)}
        inputTestId="test-password-input"
        toggleTestId="test-password-toggle"
      />
    </I18nProvider>
  );
}

describe("Iteration 010: Unlock Screen Polish & Caps Lock Warning", () => {
  it("shows Caps Lock warning when getModifierState('CapsLock') is true and hides on Caps Lock off or blur", () => {
    render(<PasswordHarness />);

    const input = screen.getByTestId("test-password-input") as HTMLInputElement;
    expect(screen.queryByTestId("caps-lock-warning")).not.toBeInTheDocument();

    // KeyDown with CapsLock active shows the warning pill and wires aria-describedby
    fireEvent.keyDown(input, { key: "A", modifierCapsLock: true });
    const warning = screen.getByTestId("caps-lock-warning");
    expect(warning).toBeInTheDocument();
    expect(warning).toHaveTextContent("Caps Lock is on");
    expect(warning).toHaveAttribute("role", "status");
    expect(input.getAttribute("aria-describedby")).toContain("test-password-caps-lock");

    // KeyUp with CapsLock turned off hides the warning
    fireEvent.keyUp(input, { key: "CapsLock", modifierCapsLock: false });
    expect(screen.queryByTestId("caps-lock-warning")).not.toBeInTheDocument();

    // Re-trigger via keyUp with CapsLock on, then verify blur clears it
    fireEvent.keyUp(input, { key: "CapsLock", modifierCapsLock: true });
    expect(screen.getByTestId("caps-lock-warning")).toBeInTheDocument();

    fireEvent.blur(input);
    expect(screen.queryByTestId("caps-lock-warning")).not.toBeInTheDocument();

    // Verify EN and TH localization parity with zero U+2014 em-dashes
    for (const key of ["auth-caps-lock-on", "auth-recent-remove"] as const) {
      const en = translateMessage("en", key);
      const th = translateMessage("th", key);
      expect(en).not.toBe(key);
      expect(th).not.toBe(key);
      expect(en).not.toContain("\u2014");
      expect(th).not.toContain("\u2014");
    }
  });

  it("auto-focuses the passphrase input on Open-book mode when a book path is prefilled on mount", () => {
    const backend = createMockBackend({ unlocked: false });
    const settings: DeviceSettingsDto = {
      ...DEFAULT_SETTINGS,
      recent_books: ["/tmp/qa-verify-household/CaiShen"],
    };

    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <UnlockScreen
          client={backend.client}
          initialPath="/tmp/qa-verify-household/CaiShen"
          settings={settings}
          onUpdateSettings={vi.fn()}
          onOpenSettings={vi.fn()}
          onUnlocked={vi.fn()}
        />
      </I18nProvider>,
    );

    const passphraseInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    expect(document.activeElement).toBe(passphraseInput);
    unmount();

    // Also auto-focuses when initialPath is absent but recent_books[0] prefills the path
    const { unmount: unmountRecent } = render(
      <I18nProvider initialLocale="en">
        <UnlockScreen
          client={backend.client}
          settings={settings}
          onUpdateSettings={vi.fn()}
          onOpenSettings={vi.fn()}
          onUnlocked={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Passphrase"));
    unmountRecent();

    // Does NOT auto-focus passphrase when no path is prefilled
    render(
      <I18nProvider initialLocale="en">
        <UnlockScreen
          client={backend.client}
          settings={DEFAULT_SETTINGS}
          onUpdateSettings={vi.fn()}
          onOpenSettings={vi.fn()}
          onUnlocked={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(document.activeElement).not.toBe(screen.getByLabelText("Passphrase"));
  });

  it("auto-focuses passphrase when waking from LockCurtain in App", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-26",
      bookPath: "/tmp/qa-verify-wake/CaiShen",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByRole("button", { name: "Lock book" }));
    await screen.findByTestId("lock-privacy-curtain");
    await user.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));

    const unlockPathInput = (await screen.findByTestId("unlock-path-input")) as HTMLInputElement;
    expect(unlockPathInput.value).toBe("/tmp/qa-verify-wake/CaiShen");
    expect(document.activeElement).toBe(screen.getByLabelText("Passphrase"));
  });

  it("displays folder basename + muted path on Recent Ledgers and removes entries cleanly via onRemoveRecentBook and App settings persistence", async () => {
    const user = userEvent.setup();
    const onRemoveRecentBook = vi.fn();
    const backend = createMockBackend({
      unlocked: false,
      settings: {
        recent_books: [
          "/tmp/qa-verify-primary/CaiShen",
          "/tmp/qa-verify-secondary/retirement.caishen",
        ],
      },
    });

    // 1. Direct UnlockScreen callback wiring
    const { unmount } = render(
      <I18nProvider initialLocale="en">
        <UnlockScreen
          client={backend.client}
          settings={{
            ...DEFAULT_SETTINGS,
            recent_books: [
              "/tmp/qa-verify-primary/CaiShen",
              "/tmp/qa-verify-secondary/retirement.caishen",
            ],
          }}
          onUpdateSettings={vi.fn()}
          onRemoveRecentBook={onRemoveRecentBook}
          onOpenSettings={vi.fn()}
          onUnlocked={vi.fn()}
        />
      </I18nProvider>,
    );

    const item0 = screen.getByTestId("recent-book-item-0");
    expect(within(item0).getByText("CaiShen")).toBeInTheDocument();
    const pathEl0 = within(item0).getByText("/tmp/qa-verify-primary/CaiShen");
    expect(pathEl0).toHaveAttribute("title", "/tmp/qa-verify-primary/CaiShen");

    const removeBtn0 = screen.getByTestId("recent-book-remove-0");
    expect(removeBtn0).toHaveAttribute("aria-label", "Remove CaiShen from recent ledgers");
    expect(removeBtn0).toHaveAttribute("title", "Remove from recent ledgers");
    await user.click(removeBtn0);
    expect(onRemoveRecentBook).toHaveBeenCalledWith("/tmp/qa-verify-primary/CaiShen");
    unmount();

    // 2. Full App integration: clicking remove updates recent_books and saves device settings
    render(<App client={backend.client} />);
    const appSection = await screen.findByTestId("recent-books-section");
    expect(within(appSection).getByText("CaiShen")).toBeInTheDocument();
    expect(within(appSection).getByText("retirement.caishen")).toBeInTheDocument();

    await user.click(within(appSection).getByTestId("recent-book-remove-0"));
    await waitFor(() => {
      expect(screen.queryByText("/tmp/qa-verify-primary/CaiShen")).not.toBeInTheDocument();
    });
    expect(within(appSection).getByText("retirement.caishen")).toBeInTheDocument();

    const saveCalls = backend.calls.filter((c) => c.command === "save_device_settings");
    expect(saveCalls.length).toBeGreaterThanOrEqual(1);
    const saved = saveCalls[saveCalls.length - 1]?.args?.settings as DeviceSettingsDto;
    expect(saved.recent_books).toEqual(["/tmp/qa-verify-secondary/retirement.caishen"]);
  });

  it("lists deduplicated Intl time zones on Create, keeps UTC, and preserves a detected zone ICU omits", async () => {
    const user = userEvent.setup();
    const detected = "qa-verify/Custom_Zone";
    const OriginalDateTimeFormat = Intl.DateTimeFormat;
    const dateTimeSpy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(((
      locales?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ) => {
      const formatter = new OriginalDateTimeFormat(locales, options);
      const resolved = formatter.resolvedOptions.bind(formatter);
      formatter.resolvedOptions = () => ({ ...resolved(), timeZone: detected });
      return formatter;
    }) as typeof Intl.DateTimeFormat);

    const originalSupported = Intl.supportedValuesOf.bind(Intl);
    const supportedDescriptor = Object.getOwnPropertyDescriptor(Intl, "supportedValuesOf");
    Object.defineProperty(Intl, "supportedValuesOf", {
      configurable: true,
      writable: true,
      value: (key: string) => {
        const list = originalSupported(key as "timeZone");
        if (key !== "timeZone") {
          return list;
        }
        const first = list[0] ?? "UTC";
        return [first, first, ...list];
      },
    });

    try {
      const backend = createMockBackend({ unlocked: false });
      render(
        <I18nProvider initialLocale="en">
          <UnlockScreen
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            onOpenSettings={vi.fn()}
            onUnlocked={vi.fn()}
          />
        </I18nProvider>,
      );

      await user.click(screen.getByRole("tab", { name: "Create new book" }));
      const select = screen.getByLabelText("Book time zone") as HTMLSelectElement;
      const values = Array.from(select.options).map((option) => option.value);
      const supported = originalSupported("timeZone");

      expect(new Set(values).size).toBe(values.length);
      expect(values).toContain("UTC");
      expect(values[0]).toBe(detected);
      expect(supported).not.toContain(detected);
      for (const zone of supported) {
        expect(values).toContain(zone);
      }
      for (const zone of CURATED_TIME_ZONES) {
        expect(values).toContain(zone);
      }
      expect(select.value).toBe(detected);
    } finally {
      dateTimeSpy.mockRestore();
      if (supportedDescriptor) {
        Object.defineProperty(Intl, "supportedValuesOf", supportedDescriptor);
      }
    }
  });

  it("falls back to curated time zones when Intl.supportedValuesOf is missing or throws", async () => {
    const user = userEvent.setup();
    const detected = "qa-verify/Custom_Zone";
    const OriginalDateTimeFormat = Intl.DateTimeFormat;
    const supportedDescriptor = Object.getOwnPropertyDescriptor(Intl, "supportedValuesOf");

    const renderZones = async () => {
      const backend = createMockBackend({ unlocked: false });
      const view = render(
        <I18nProvider initialLocale="en">
          <UnlockScreen
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            onOpenSettings={vi.fn()}
            onUnlocked={vi.fn()}
          />
        </I18nProvider>,
      );
      await user.click(screen.getByRole("tab", { name: "Create new book" }));
      const select = screen.getByLabelText("Book time zone") as HTMLSelectElement;
      const values = Array.from(select.options).map((option) => option.value);
      view.unmount();
      return values;
    };

    const dateTimeSpy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(((
      locales?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ) => {
      const formatter = new OriginalDateTimeFormat(locales, options);
      const resolved = formatter.resolvedOptions.bind(formatter);
      formatter.resolvedOptions = () => ({ ...resolved(), timeZone: detected });
      return formatter;
    }) as typeof Intl.DateTimeFormat);

    try {
      Object.defineProperty(Intl, "supportedValuesOf", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      const missingValues = await renderZones();
      expect(missingValues).toEqual([detected, ...CURATED_TIME_ZONES]);
      expect(missingValues.filter((zone) => zone === "UTC")).toHaveLength(1);

      Object.defineProperty(Intl, "supportedValuesOf", {
        configurable: true,
        writable: true,
        value: () => {
          throw new Error("qa-verify-icu-unavailable");
        },
      });
      const thrownValues = await renderZones();
      expect(thrownValues).toEqual([detected, ...CURATED_TIME_ZONES]);
      expect(thrownValues.filter((zone) => zone === "UTC")).toHaveLength(1);
    } finally {
      dateTimeSpy.mockRestore();
      if (supportedDescriptor) {
        Object.defineProperty(Intl, "supportedValuesOf", supportedDescriptor);
      }
    }
  });
});
