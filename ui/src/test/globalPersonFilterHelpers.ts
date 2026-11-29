// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

export async function openGlobalPersonFilter(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByTestId("global-person-filter-trigger");
  if (trigger.getAttribute("aria-expanded") === "false") await user.click(trigger);
  return screen.getByTestId("global-person-filter-popover");
}

export async function selectGlobalPerson(user: ReturnType<typeof userEvent.setup>, personId: number) {
  await openGlobalPersonFilter(user);
  await user.click(screen.getByTestId(`global-person-option-${personId}`));
}
