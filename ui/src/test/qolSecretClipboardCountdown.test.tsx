/*
 * SPDX-FileCopyrightText: 2026 VisorCraft LLC
 * SPDX-License-Identifier: GPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SecretFieldControl } from "@/components/SecretFieldControl";
import { useSecretActions } from "@/components/useSecretActions";
import type { BannerMessage } from "@/components/StatusBanner";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { CopySecretDto, SecretFieldReq } from "@/ipc/types";

const REQ_A: SecretFieldReq = {
  entity: "account",
  id: 101,
  field: "login_password",
};

const REQ_B: SecretFieldReq = {
  entity: "account",
  id: 101,
  field: "secret_note",
};

function makeStubClient(copyImpl: (req: SecretFieldReq) => Promise<CopySecretDto>): CaiShenClient {
  return {
    copySecretToClipboard: vi.fn(copyImpl),
    revealSecret: vi.fn(async () => ({ value: "qa-verify-secret-val" })),
  } as unknown as CaiShenClient;
}

interface HarnessProps {
  client: CaiShenClient;
  lockEpoch: number;
  contextKey?: string | number | null;
  onNotice?: (notice: BannerMessage) => void;
  onLockedError?: () => void;
}

function SecretCountdownHarness({
  client,
  lockEpoch,
  contextKey = null,
  onNotice = () => {},
  onLockedError = () => {},
}: HarnessProps) {
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    contextKey,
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
        copyTestId="copy-secret-a"
        revealBusy={secretActions.isRevealBusy(REQ_A)}
        copyBusy={secretActions.isCopyBusy(REQ_A)}
        copiedSecondsLeft={secretActions.copiedSecondsLeftFor(REQ_A)}
        onToggleReveal={() => void secretActions.toggleReveal(REQ_A)}
        onCopy={() => void secretActions.copySecret(REQ_A)}
      />
      <SecretFieldControl
        label="Secret note"
        hasSecret={true}
        isRevealed={secretActions.isRevealed(REQ_B)}
        revealedValue={secretActions.getValue(REQ_B)}
        copyTestId="copy-secret-b"
        revealBusy={secretActions.isRevealBusy(REQ_B)}
        copyBusy={secretActions.isCopyBusy(REQ_B)}
        copiedSecondsLeft={secretActions.copiedSecondsLeftFor(REQ_B)}
        onToggleReveal={() => void secretActions.toggleReveal(REQ_B)}
        onCopy={() => void secretActions.copySecret(REQ_B)}
      />
    </div>
  );
}

describe("SecretFieldControl & useSecretActions live clipboard countdown pill", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("starts from clear_after_seconds, ticks down each second, and clears cleanly at 0", async () => {
    vi.useFakeTimers();
    const notices: BannerMessage[] = [];
    const client = makeStubClient(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 3,
    }));

    render(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness
          client={client}
          lockEpoch={0}
          onNotice={(msg) => notices.push(msg)}
        />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-a"));
      await Promise.resolve();
    });

    const pill = screen.getByTestId("secret-wipe-countdown");
    expect(pill).toHaveAttribute("role", "status");
    expect(pill).toHaveAttribute("aria-live", "off");
    expect(pill).toHaveClass("secret-wipe-pill", "mono-num");
    expect(pill).toHaveTextContent("Clears in 3s");
    expect(notices.some((n) => n.kind === "success")).toBe(true);

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 2s");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 1s");

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the timer and hides the countdown pill immediately when lockEpoch increments", async () => {
    vi.useFakeTimers();
    const client = makeStubClient(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 30,
    }));

    const { rerender } = render(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness client={client} lockEpoch={1} />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-a"));
      await Promise.resolve();
    });

    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 30s");
    expect(vi.getTimerCount()).toBe(1);

    rerender(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness client={client} lockEpoch={2} />
      </I18nProvider>,
    );

    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels the timer and hides the countdown pill on contextKey change and on unmount", async () => {
    vi.useFakeTimers();
    const client = makeStubClient(async () => ({
      copied: true,
      auto_clear_supported: true,
      clear_after_seconds: 20,
    }));

    const { rerender, unmount } = render(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness client={client} lockEpoch={0} contextKey="row-1" />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 20s");

    // Switching row/context immediately wipes the countdown and timer.
    rerender(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness client={client} lockEpoch={0} contextKey="row-2" />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // Start again, then unmount and confirm zero leaked timers.
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-b"));
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 20s");
    expect(vi.getTimerCount()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not render a countdown pill when auto_clear_supported is false and replaces prior countdown on second copy", async () => {
    vi.useFakeTimers();
    let callCount = 0;
    const client = makeStubClient(async () => {
      callCount += 1;
      if (callCount === 1) {
        return { copied: true, auto_clear_supported: true, clear_after_seconds: 15 };
      }
      if (callCount === 2) {
        return { copied: true, auto_clear_supported: true, clear_after_seconds: 10 };
      }
      return { copied: true, auto_clear_supported: false, clear_after_seconds: 30 };
    });

    render(
      <I18nProvider initialLocale="en">
        <SecretCountdownHarness client={client} lockEpoch={0} />
      </I18nProvider>,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-a"));
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("secret-wipe-countdown")).toHaveLength(1);
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 15s");

    // Copy a second secret: only the new field shows the updated countdown.
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-b"));
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("secret-wipe-countdown")).toHaveLength(1);
    expect(screen.getByTestId("secret-wipe-countdown")).toHaveTextContent("Clears in 10s");

    // Manual-clear response clears any previous countdown pill.
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-secret-a"));
      await Promise.resolve();
    });
    expect(screen.queryByTestId("secret-wipe-countdown")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
