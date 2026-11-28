/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SecretFieldControl } from "@/components/SecretFieldControl";
import { REVEAL_AUTO_HIDE_SECONDS, useSecretActions } from "@/components/useSecretActions";
import type { BannerMessage } from "@/components/StatusBanner";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { SecretFieldReq } from "@/ipc/types";

const REQ_A: SecretFieldReq = {
  entity: "account",
  id: 201,
  field: "login_password",
};

const REQ_B: SecretFieldReq = {
  entity: "identity_document",
  id: 202,
  field: "document_number",
};

function makeStubClient(): CaiShenClient {
  return {
    copySecretToClipboard: vi.fn(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 30,
    })),
    revealSecret: vi.fn(async (req: SecretFieldReq) => ({
      value: req.field === "login_password" ? "qa-verify-pass-112" : "qa-verify-doc-112",
    })),
  } as unknown as CaiShenClient;
}

interface HarnessProps {
  client: CaiShenClient;
  lockEpoch: number;
  contextKey?: string | number | null;
  revealAutoHideSeconds?: number;
  onNotice?: (notice: BannerMessage) => void;
  onLockedError?: () => void;
}

function SecretAutoHideHarness({
  client,
  lockEpoch,
  contextKey = null,
  revealAutoHideSeconds,
  onNotice = () => {},
  onLockedError = () => {},
}: HarnessProps) {
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    contextKey,
    revealAutoHideSeconds,
    onLockedError,
    onNotice,
  });

  return (
    <div>
      <SecretFieldControl
        label="Login password"
        hasSecret={true}
        isRevealed={secretActions.isRevealed(REQ_A)}
        revealedValue={secretActions.getValue(REQ_A)}
        valueTestId="value-secret-a"
        revealTestId="reveal-secret-a"
        copyTestId="copy-secret-a"
        revealBusy={secretActions.isRevealBusy(REQ_A)}
        copyBusy={secretActions.isCopyBusy(REQ_A)}
        copiedSecondsLeft={secretActions.copiedSecondsLeftFor(REQ_A)}
        revealedSecondsLeft={secretActions.revealedSecondsLeftFor(REQ_A)}
        onToggleReveal={() => void secretActions.toggleReveal(REQ_A)}
        onCopy={() => void secretActions.copySecret(REQ_A)}
      />
      <SecretFieldControl
        label="Document number"
        hasSecret={true}
        isRevealed={secretActions.isRevealed(REQ_B)}
        revealedValue={secretActions.getValue(REQ_B)}
        valueTestId="value-secret-b"
        revealTestId="reveal-secret-b"
        copyTestId="copy-secret-b"
        revealBusy={secretActions.isRevealBusy(REQ_B)}
        copyBusy={secretActions.isCopyBusy(REQ_B)}
        copiedSecondsLeft={secretActions.copiedSecondsLeftFor(REQ_B)}
        revealedSecondsLeft={secretActions.revealedSecondsLeftFor(REQ_B)}
        onToggleReveal={() => void secretActions.toggleReveal(REQ_B)}
        onCopy={() => void secretActions.copySecret(REQ_B)}
      />
    </div>
  );
}

describe("SecretFieldControl & useSecretActions auto-hide revealed secret countdown", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("starts at REVEAL_AUTO_HIDE_SECONDS (30s), ticks down each second, and auto-hides plaintext at 0s", async () => {
    vi.useFakeTimers();
    const client = makeStubClient();

    expect(REVEAL_AUTO_HIDE_SECONDS).toBe(30);

    render(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness client={client} lockEpoch={0} />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });

    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("qa-verify-pass-112");
    const pill = screen.getByTestId("secret-reveal-countdown");
    expect(pill).toHaveAttribute("role", "status");
    expect(pill).toHaveAttribute("aria-live", "off");
    expect(pill).toHaveClass("secret-reveal-pill", "mono-num");
    expect(pill).toHaveTextContent("Hides in 30s");
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 29s");
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("qa-verify-pass-112");

    act(() => {
      vi.advanceTimersByTime(28_000);
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 1s");
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("qa-verify-pass-112");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("••••••••");
    expect(screen.getByTestId("value-secret-a")).not.toHaveTextContent("qa-verify-pass-112");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses a single shared interval for multiple revealed secrets and expires each independently", async () => {
    vi.useFakeTimers();
    const client = makeStubClient();

    render(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness client={client} lockEpoch={0} revealAutoHideSeconds={4} />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 2s");

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-b"));
      await Promise.resolve();
    });
    // Still a single shared interval for both revealed fields.
    expect(vi.getTimerCount()).toBe(1);
    const pills = screen.getAllByTestId("secret-reveal-countdown");
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveTextContent("Hides in 2s");
    expect(pills[1]).toHaveTextContent("Hides in 4s");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    // Secret A expired and re-masked; Secret B stays revealed with 2s left.
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("••••••••");
    expect(screen.getByTestId("value-secret-b")).toHaveTextContent("qa-verify-doc-112");
    expect(screen.getAllByTestId("secret-reveal-countdown")).toHaveLength(1);
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 2s");
    expect(vi.getTimerCount()).toBe(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByTestId("value-secret-b")).toHaveTextContent("••••••••");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels countdown immediately when Hide is clicked early", async () => {
    vi.useFakeTimers();
    const client = makeStubClient();

    render(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness client={client} lockEpoch={0} revealAutoHideSeconds={10} />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 10s");
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("••••••••");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears revealed secret and timer immediately on lockEpoch increment, contextKey change, and unmount", async () => {
    vi.useFakeTimers();
    const client = makeStubClient();

    const { rerender, unmount } = render(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness
          client={client}
          lockEpoch={1}
          contextKey="row-1"
          revealAutoHideSeconds={15}
        />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("qa-verify-pass-112");
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 15s");
    expect(vi.getTimerCount()).toBe(1);

    // 1. lockEpoch increment wipes revealed secret and stops timer.
    rerender(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness
          client={client}
          lockEpoch={2}
          contextKey="row-1"
          revealAutoHideSeconds={15}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("••••••••");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // 2. contextKey change wipes revealed secret and stops timer.
    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 15s");
    expect(vi.getTimerCount()).toBe(1);

    rerender(
      <I18nProvider initialLocale="en">
        <SecretAutoHideHarness
          client={client}
          lockEpoch={2}
          contextKey="row-2"
          revealAutoHideSeconds={15}
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("value-secret-a")).toHaveTextContent("••••••••");
    expect(screen.queryByTestId("secret-reveal-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // 3. Unmount stops timer cleanly with zero leaked intervals.
    await act(async () => {
      fireEvent.click(screen.getByTestId("reveal-secret-b"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-reveal-countdown")).toHaveTextContent("Hides in 15s");
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
