// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Shared OS-aware keyboard shortcut formatting helper.
 * Renders Apple modifier labels (`Cmd+...`, `Option+...`) on macOS/iOS/iPadOS
 * and standard `Ctrl+...`, `Alt+...` labels on Linux/Windows.
 */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  const navWithUad = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const platform =
    navWithUad.userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    "";
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}

/**
 * Formats a canonical shortcut chord string (using `Mod` for Ctrl/Cmd and `Alt` for Alt/Option).
 * Example: `formatShortcut("Mod+Shift+L")` -> `"Cmd+Shift+L"` on Mac, `"Ctrl+Shift+L"` elsewhere.
 */
export function formatShortcut(chord: string, apple = isApplePlatform()): string {
  return chord
    .replace(/\bMod\b/g, apple ? "Cmd" : "Ctrl")
    .replace(/\bAlt\b/g, apple ? "Option" : "Alt");
}

/**
 * Formats an `aria-keyshortcuts` attribute value for a canonical shortcut chord.
 * Example: `formatAriaKeyShortcuts("Mod+Shift+L")` -> `"Control+Shift+L Meta+Shift+L"`.
 */
export function formatAriaKeyShortcuts(chord: string): string {
  if (/\bMod\b/.test(chord)) {
    const ctrl = chord.replace(/\bMod\b/g, "Control");
    const meta = chord.replace(/\bMod\b/g, "Meta");
    return `${ctrl} ${meta}`;
  }
  return chord;
}
