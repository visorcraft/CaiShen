// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("QoL Iteration 110: Topbar Quick Language (EN / ไทย) Toggle Pill", () => {
  it("renders EN by default, switches live UI to Thai (ไทย) with toast and persistence, and toggles cleanly back to English (EN)", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    const toggleBtn = screen.getByTestId("topbar-locale-toggle");
    expect(toggleBtn).toHaveTextContent("EN");
    expect(toggleBtn).toHaveClass("topbar-locale-btn", "mono-num");
    expect(toggleBtn).toHaveAttribute(
      "aria-label",
      "Language: English. Click to switch to Thai (ไทย)",
    );
    expect(toggleBtn).toHaveAttribute(
      "title",
      "Language: English. Click to switch to Thai (ไทย)",
    );

    // 1. Click to switch from English -> Thai
    await user.click(toggleBtn);

    await waitFor(() => {
      expect(toggleBtn).toHaveTextContent("ไทย");
      expect(toggleBtn).toHaveAttribute(
        "aria-label",
        "ภาษา: ไทย คลิกเพื่อสลับเป็นภาษาอังกฤษ (EN)",
      );
      expect(toggleBtn).toHaveAttribute(
        "title",
        "ภาษา: ไทย คลิกเพื่อสลับเป็นภาษาอังกฤษ (EN)",
      );
      expect(screen.getByRole("heading", { name: "รายการที่ต้องตรวจสอบ" })).toBeInTheDocument();
    });

    expect(screen.getAllByText("Language switched to Thai (ไทย)").length).toBeGreaterThan(0);

    const saveCallsToTh = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    expect(saveCallsToTh.length).toBeGreaterThan(0);
    const lastToThArgs = saveCallsToTh[saveCallsToTh.length - 1]?.args as
      | { settings?: { language?: string } }
      | undefined;
    expect(lastToThArgs?.settings?.language).toBe("th");

    // 2. Click again to switch from Thai -> English
    await user.click(toggleBtn);

    await waitFor(() => {
      expect(toggleBtn).toHaveTextContent("EN");
      expect(toggleBtn).toHaveAttribute(
        "aria-label",
        "Language: English. Click to switch to Thai (ไทย)",
      );
      expect(toggleBtn).toHaveAttribute(
        "title",
        "Language: English. Click to switch to Thai (ไทย)",
      );
      expect(screen.getByRole("heading", { name: "Needs review" })).toBeInTheDocument();
    });

    expect(screen.getAllByText("เปลี่ยนภาษาเป็นภาษาอังกฤษแล้ว").length).toBeGreaterThan(0);

    const saveCallsToEn = backend.calls.filter(
      (call) => call.command === "save_device_settings",
    );
    expect(saveCallsToEn.length).toBeGreaterThan(saveCallsToTh.length);
    const lastToEnArgs = saveCallsToEn[saveCallsToEn.length - 1]?.args as
      | { settings?: { language?: string } }
      | undefined;
    expect(lastToEnArgs?.settings?.language).toBe("en");
  });
});
