// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import { createMockBackend } from "./mockTransport";

describe("Language settings after topbar cleanup", () => {
  it("switches languages in Settings and persists the selected preference", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: true });
    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    await user.click(screen.getByTestId("topbar-settings-btn"));
    await user.click(await screen.findByTestId("settings-blade-language"));
    const select = screen.getByRole("combobox", { name: "Language" });
    await user.selectOptions(select, "th");
    await waitFor(() => expect(document.documentElement.lang).toBe("th"));
    expect((await backend.client.getDeviceSettings()).language).toBe("th");

    await user.selectOptions(select, "en");
    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
    expect((await backend.client.getDeviceSettings()).language).toBe("en");
  });
});
