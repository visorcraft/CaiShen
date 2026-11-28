// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsPage } from "@/components/SettingsPage";
import { ToastProvider } from "@/components/ToastProvider";
import { validateHostedServerUrl } from "@/components/hostedUrlValidation";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { BookStatusDto } from "@/ipc/types";
import { createMockBackend } from "./mockTransport";

function makeBookStatus(overrides: Partial<BookStatusDto> = {}): BookStatusDto {
  return {
    unlocked: true,
    path: "/qa-verify/household.caishen",
    time_zone: "UTC",
    idle_minutes: 5,
    reporting_currency: "USD",
    reporting_scale: 2,
    fresh_days: 14,
    aging_days: 30,
    include_entities: true,
    today: "2026-11-28",
    mode: "embedded",
    ...overrides,
  };
}

describe("QoL Iteration 175: Settings -> Hosted Server URL validation, TLS badge & Connection Diagnostics", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("validateHostedServerUrl (pure helper)", () => {
    it("accepts clean https:// URLs and normalizes origin", () => {
      const res = validateHostedServerUrl("  https://ledger.example.com  ");
      expect(res).toEqual({
        status: "valid-https",
        normalizedOrigin: "https://ledger.example.com",
        hostname: "ledger.example.com",
        isLoopback: false,
        hasTrailingPath: false,
        hasEmbeddedCredentials: false,
      });
    });

    it("strips accidental trailing slashes, paths, queries, and fragments into normalizedOrigin", () => {
      const withSlash = validateHostedServerUrl("https://ledger.example.com/");
      expect(withSlash.status).toBe("valid-https");
      expect(withSlash.normalizedOrigin).toBe("https://ledger.example.com");
      expect(withSlash.hasTrailingPath).toBe(true);

      const withPathAndQuery = validateHostedServerUrl(
        "https://ledger.example.com:8443/books/home?tab=1#section",
      );
      expect(withPathAndQuery).toEqual({
        status: "valid-https",
        normalizedOrigin: "https://ledger.example.com:8443",
        hostname: "ledger.example.com",
        isLoopback: false,
        hasTrailingPath: true,
        hasEmbeddedCredentials: false,
      });
    });

    it("detects loopback hostnames cleanly", () => {
      expect(validateHostedServerUrl("https://127.0.0.1:8443").isLoopback).toBe(true);
      expect(validateHostedServerUrl("https://localhost:8443").isLoopback).toBe(true);
      expect(validateHostedServerUrl("https://[::1]:8443").isLoopback).toBe(true);
      expect(validateHostedServerUrl("https://caishen.local").isLoopback).toBe(false);
    });

    it("explicitly flags plaintext http:// as insecure-http", () => {
      const res = validateHostedServerUrl("http://ledger.example.com:8443");
      expect(res.status).toBe("insecure-http");
      expect(res.normalizedOrigin).toBeNull();
      expect(res.hostname).toBe("ledger.example.com");
      expect(res.hasEmbeddedCredentials).toBe(false);
    });

    it("rejects embedded user:pass@ credentials as invalid-url for security", () => {
      const withCreds = validateHostedServerUrl("https://user:secretpass@ledger.example.com");
      expect(withCreds).toEqual({
        status: "invalid-url",
        normalizedOrigin: null,
        hostname: null,
        isLoopback: false,
        hasTrailingPath: false,
        hasEmbeddedCredentials: true,
      });

      const withBareAt = validateHostedServerUrl("https://@ledger.example.com");
      expect(withBareAt.status).toBe("invalid-url");
      expect(withBareAt.normalizedOrigin).toBeNull();
      expect(withBareAt.hasEmbeddedCredentials).toBe(true);
    });

    it("rejects non-HTTP(S) schemes such as javascript: and ftp: as invalid-scheme", () => {
      const jsUrl = validateHostedServerUrl("javascript:alert(1)");
      expect(jsUrl.status).toBe("invalid-scheme");
      expect(jsUrl.normalizedOrigin).toBeNull();

      const ftpUrl = validateHostedServerUrl("ftp://ledger.example.com");
      expect(ftpUrl.status).toBe("invalid-scheme");
      expect(ftpUrl.normalizedOrigin).toBeNull();
    });

    it("handles empty and malformed URLs cleanly", () => {
      expect(validateHostedServerUrl("").status).toBe("empty");
      expect(validateHostedServerUrl("   ").status).toBe("empty");

      const malformed = validateHostedServerUrl("not a valid url");
      expect(malformed.status).toBe("invalid-url");
      expect(malformed.normalizedOrigin).toBeNull();
      expect(malformed.hasEmbeddedCredentials).toBe(false);
    });
  });

  it("renders Connection Diagnostics summary card for local desktop vs hosted mode without leaking bearer tokens", () => {
    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            bookMode="embedded"
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({ mode: "embedded", host_url: null, keychain_has_token: false })}
            onBack={vi.fn()}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const card = screen.getByTestId("hosted-diagnostics-card");
    expect(within(card).getByTestId("hosted-diagnostics-mode")).toHaveTextContent(
      /Local desktop ledger/i,
    );
    expect(within(card).getByTestId("hosted-diagnostics-tls")).toHaveTextContent(
      /TLS 1\.2\+ HTTPS only/i,
    );
    expect(within(card).getByTestId("hosted-diagnostics-target")).toHaveTextContent(
      /Not configured/i,
    );
    expect(within(card).getByTestId("hosted-diagnostics-token")).toHaveTextContent(/Not set/i);
    expect(within(card).getByTestId("hosted-copy-url-btn")).toBeDisabled();

    rerender(
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            bookMode="hosted"
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({
              mode: "hosted",
              host_url: "https://ledger.example.com:8443",
              keychain_has_token: true,
            })}
            onBack={vi.fn()}
            lockEpoch={1}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(within(card).getByTestId("hosted-diagnostics-mode")).toHaveTextContent(/Hosted mode/i);
    expect(within(card).getByTestId("hosted-diagnostics-tls")).toHaveTextContent(
      /TLS 1\.2\+ HTTPS only/i,
    );
    expect(within(card).getByTestId("hosted-diagnostics-target")).toHaveTextContent(
      "ledger.example.com",
    );
    expect(within(card).getByTestId("hosted-diagnostics-token")).toHaveTextContent(/^Configured$/);
    expect(card.textContent).not.toContain("qa-verify-bearer-token");
    expect(within(card).getByTestId("hosted-copy-url-btn")).toBeEnabled();
  });

  it("updates live TLS validation badge while typing, copies only normalized Host URL with toast, and resets on lockEpoch", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const backend = createMockBackend({ unlocked: true, today: "2026-11-28" });
    const renderPage = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <SettingsPage
            client={backend.client}
            settings={DEFAULT_SETTINGS}
            onUpdateSettings={vi.fn()}
            unlocked={true}
            bookMode="embedded"
            initialBlade="ledger-security"
            bookStatus={makeBookStatus({ mode: "embedded", host_url: null })}
            onBack={vi.fn()}
            lockEpoch={lockEpoch}
          />
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderPage(1));
    const card = screen.getByTestId("hosted-diagnostics-card");
    const input = within(card).getByTestId("hosted-url-validator-input") as HTMLInputElement;
    const pill = within(card).getByTestId("hosted-url-validation-pill");
    const badge = within(card).getByTestId("hosted-url-validation-badge");
    const copyBtn = within(card).getByTestId("hosted-copy-url-btn");

    // 1. Plaintext HTTP -> explicitly blocked
    await user.type(input, "http://ledger.example.com");
    expect(pill).toHaveAttribute("data-validation-status", "insecure-http");
    expect(badge).toHaveTextContent(/Plaintext HTTP blocked/i);
    expect(badge.className).toContain("badge--stale");
    expect(within(card).getByTestId("hosted-url-validation-hint")).toHaveTextContent(
      /HTTPS required \(HTTP blocked\)/i,
    );
    expect(copyBtn).toBeDisabled();

    // 2. Embedded credentials -> rejected for security
    await user.clear(input);
    await user.type(input, "https://alice:topsecret@ledger.example.com");
    expect(pill).toHaveAttribute("data-validation-status", "invalid-url");
    expect(badge).toHaveTextContent(/Invalid URL/i);
    expect(within(card).getByTestId("hosted-url-validation-hint")).toHaveTextContent(
      /user:pass@/i,
    );
    expect(copyBtn).toBeDisabled();

    // 3. Valid HTTPS URL with trailing path -> verified + normalized origin preview + 1-click copy
    await user.clear(input);
    await user.type(input, "https://ledger.example.com:8443/books/family/");
    expect(pill).toHaveAttribute("data-validation-status", "valid-https");
    expect(badge).toHaveTextContent(/HTTPS \/ TLS verified/i);
    expect(badge.className).toContain("badge--fresh");
    expect(within(card).getByTestId("hosted-url-validation-hint")).toHaveTextContent(
      "https://ledger.example.com:8443",
    );
    expect(within(card).getByTestId("hosted-url-normalized-note")).toBeInTheDocument();
    expect(copyBtn).toBeEnabled();

    vi.useFakeTimers();
    await act(async () => {
      fireEvent.click(copyBtn);
      await Promise.resolve();
    });

    // Copies ONLY the normalized non-secret origin, never any token or path
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith("https://ledger.example.com:8443");
    expect(copyBtn).toHaveTextContent(/Copied/i);
    expect(screen.getByTestId("toast-stack")).toHaveTextContent(
      /Copied host URL https:\/\/ledger\.example\.com:8443 to clipboard\./,
    );

    // 4. Incrementing lockEpoch synchronously resets draft URL and transient copy state
    rerender(renderPage(2));
    expect(input.value).toBe("");
    expect(copyBtn).not.toHaveTextContent(/Copied/i);
    expect(copyBtn).toBeDisabled();
    expect(pill).toHaveAttribute("data-validation-status", "empty");
  });
});
