// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  MIN_PASSPHRASE_CHARS,
  PassphraseStrengthMeter,
  evaluatePassphraseStrength,
} from "@/components/PassphraseStrengthMeter";
import { UnlockScreen } from "@/components/UnlockScreen";
import { DEFAULT_SETTINGS } from "@/hooks/appDefaults";
import { I18nProvider, translateMessage } from "@/i18n/I18nProvider";
import { createMockBackend } from "./mockTransport";

describe("Iteration 113: PassphraseStrengthMeter & Create Book UX", () => {
  it("counts Unicode scalar values (code points) rather than UTF-16 code units", () => {
    // Each key emoji is 2 UTF-16 code units (surrogate pair) but 1 Unicode scalar value.
    const sevenEmoji = "🔑".repeat(7);
    expect(sevenEmoji.length).toBe(14);
    const res7 = evaluatePassphraseStrength(sevenEmoji);
    expect(res7.charCount).toBe(7);
    expect(res7.meetsMinimum).toBe(false);
    expect(res7.tier).toBe("too-short");
    expect(res7.segments).toBe(1);

    const eightEmoji = "🔑".repeat(8);
    expect(eightEmoji.length).toBe(16);
    const res8 = evaluatePassphraseStrength(eightEmoji);
    expect(res8.charCount).toBe(8);
    expect(res8.meetsMinimum).toBe(true);
    expect(res8.tier).toBe("fair");
    expect(res8.segments).toBe(2);

    // Thai characters count accurately by Unicode code points.
    const thaiSeven = "กขคงจฉช";
    expect(evaluatePassphraseStrength(thaiSeven)).toEqual({
      charCount: 7,
      meetsMinimum: false,
      tier: "too-short",
      segments: 1,
    });
    const thaiEight = "กขคงจฉชซ";
    expect(evaluatePassphraseStrength(thaiEight)).toEqual({
      charCount: 8,
      meetsMinimum: true,
      tier: "fair",
      segments: 2,
    });
  });

  it("classifies empty, too-short, fair, good, and strong tiers cleanly", () => {
    expect(evaluatePassphraseStrength("")).toEqual({
      charCount: 0,
      meetsMinimum: false,
      tier: "empty",
      segments: 0,
    });

    expect(evaluatePassphraseStrength("abc12")).toEqual({
      charCount: 5,
      meetsMinimum: false,
      tier: "too-short",
      segments: 1,
    });

    // 8 lowercase chars -> fair (2 segments)
    expect(evaluatePassphraseStrength("abcdefgh")).toEqual({
      charCount: 8,
      meetsMinimum: true,
      tier: "fair",
      segments: 2,
    });

    // 8 chars with 3 classes -> good (3 segments)
    expect(evaluatePassphraseStrength("Abcdef12")).toEqual({
      charCount: 8,
      meetsMinimum: true,
      tier: "good",
      segments: 3,
    });

    // 12 chars with 2 classes -> good (3 segments)
    expect(evaluatePassphraseStrength("abcdefgh1234")).toEqual({
      charCount: 12,
      meetsMinimum: true,
      tier: "good",
      segments: 3,
    });

    // Multi-word passphrase with spaces (>= 14 chars, >= 2 classes) -> strong (4 segments)
    expect(evaluatePassphraseStrength("correct horse battery")).toEqual({
      charCount: 21,
      meetsMinimum: true,
      tier: "strong",
      segments: 4,
    });

    // 12 chars with >= 3 classes -> strong (4 segments)
    expect(evaluatePassphraseStrength("Abcdef123456")).toEqual({
      charCount: 12,
      meetsMinimum: true,
      tier: "strong",
      segments: 4,
    });

    // 20 identical scalars are long but low-diversity, so they stay fair.
    expect(evaluatePassphraseStrength("a".repeat(20))).toEqual({
      charCount: 20,
      meetsMinimum: true,
      tier: "fair",
      segments: 2,
    });
  });

  it("caps repetitive inputs and scores Unicode classes without leaking passphrase text", () => {
    const expectTier = (
      passphrase: string,
      tier: "fair" | "good" | "strong",
      segments: 2 | 3 | 4,
    ) => {
      const charCount = Array.from(passphrase).length;
      const scored = evaluatePassphraseStrength(passphrase);
      expect(scored).toEqual({
        charCount,
        meetsMinimum: true,
        tier,
        segments,
      });
      expect(JSON.stringify(scored)).not.toContain(passphrase);
    };

    expectTier("qa-verify-Secret-42!", "strong", 4);
    expectTier("qa-verify strong ledger phrase", "strong", 4);
    expectTier("🔑".repeat(20), "fair", 2);
    expectTier("ab".repeat(12), "fair", 2);
    expectTier("Ab1!".repeat(5), "fair", 2);
    expectTier("กขคงจฉชซ", "fair", 2);
    // Tone marks and vowels that are combining marks are not a separate class.
    expectTier("กาข่าค้างจ๋า", "fair", 2);
    expectTier("กขคงจฉชซ๑๒๓๔", "good", 3);
    expectTier("กขคงจฉชซ ญฎฏฐฑฒ", "strong", 4);
    expectTier("สวัสดี ครับ เพื่อน", "strong", 4);
    expectTier("correcthorsebatterystaple", "strong", 4);
    // 20 scalars, 7 distinct, one class: long enough, but not varied enough for strong.
    expectTier("abcdefgabcdefgabcdef", "good", 3);
  });

  it("renders progressbar, tier labels, live checklist pills, and never leaks passphrase text to DOM", () => {
    const secret = "qa-verify-Secret-42!";
    const { container, rerender } = render(
      <I18nProvider initialLocale="en">
        <PassphraseStrengthMeter passphrase="abc12" confirmPassphrase="" showMatchCheck />
      </I18nProvider>,
    );

    const meter = screen.getByTestId("passphrase-strength-meter");
    expect(meter).toHaveAttribute("data-strength-tier", "too-short");
    const bar = screen.getByTestId("passphrase-strength-meter-bar");
    expect(bar).toHaveAttribute("role", "progressbar");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "4");
    expect(bar).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByTestId("passphrase-strength-meter-label")).toHaveTextContent(
      `Too short (5/${MIN_PASSPHRASE_CHARS})`,
    );
    expect(screen.getByTestId("passphrase-strength-meter-check-min")).toHaveAttribute(
      "data-met",
      "false",
    );
    expect(screen.getByTestId("passphrase-strength-meter-check-match")).toHaveAttribute(
      "data-met",
      "false",
    );

    // Update to strong passphrase with non-matching confirm
    rerender(
      <I18nProvider initialLocale="en">
        <PassphraseStrengthMeter
          passphrase={secret}
          confirmPassphrase="qa-verify-other"
          showMatchCheck
        />
      </I18nProvider>,
    );
    expect(meter).toHaveAttribute("data-strength-tier", "strong");
    expect(bar).toHaveAttribute("aria-valuenow", "4");
    expect(screen.getByTestId("passphrase-strength-meter-label")).toHaveTextContent("Strong");
    expect(screen.getByTestId("passphrase-strength-meter-check-min")).toHaveAttribute(
      "data-met",
      "true",
    );
    expect(screen.getByTestId("passphrase-strength-meter-check-match")).toHaveAttribute(
      "data-met",
      "false",
    );

    // Matching confirm checks the match pill
    rerender(
      <I18nProvider initialLocale="en">
        <PassphraseStrengthMeter
          passphrase={secret}
          confirmPassphrase={secret}
          showMatchCheck
        />
      </I18nProvider>,
    );
    expect(screen.getByTestId("passphrase-strength-meter-check-match")).toHaveAttribute(
      "data-met",
      "true",
    );
    expect(screen.getByTestId("passphrase-strength-meter-check-match")).toHaveTextContent(
      "Passphrases match",
    );

    // Passphrase text must NEVER appear in DOM attributes or text content
    expect(container.innerHTML).not.toContain(secret);
  });

  it("mounts live inside UnlockScreen Create New Book form and updates with passphrase & confirm inputs", () => {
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

    // Switch to Create New Book tab
    fireEvent.click(screen.getByRole("tab", { name: /Create new book/i }));

    const meter = screen.getByTestId("create-passphrase-strength-meter");
    expect(meter).toHaveAttribute("data-strength-tier", "empty");

    const passInput = screen.getByLabelText("Passphrase") as HTMLInputElement;
    const confirmInput = screen.getByLabelText("Confirm passphrase") as HTMLInputElement;

    fireEvent.change(passInput, { target: { value: "short" } });
    expect(meter).toHaveAttribute("data-strength-tier", "too-short");
    expect(screen.getByTestId("create-passphrase-strength-meter-label")).toHaveTextContent(
      "Too short (5/8)",
    );
    expect(screen.getByTestId("create-passphrase-strength-meter-check-min")).toHaveAttribute(
      "data-met",
      "false",
    );

    fireEvent.change(passInput, { target: { value: "qa-verify strong ledger phrase" } });
    expect(meter).toHaveAttribute("data-strength-tier", "strong");
    expect(screen.getByTestId("create-passphrase-strength-meter-label")).toHaveTextContent(
      "Strong",
    );
    expect(screen.getByTestId("create-passphrase-strength-meter-check-min")).toHaveAttribute(
      "data-met",
      "true",
    );
    expect(screen.getByTestId("create-passphrase-strength-meter-check-match")).toHaveAttribute(
      "data-met",
      "false",
    );

    fireEvent.change(confirmInput, { target: { value: "qa-verify strong ledger phrase" } });
    expect(screen.getByTestId("create-passphrase-strength-meter-check-match")).toHaveAttribute(
      "data-met",
      "true",
    );
  });

  it("maintains EN/TH localization parity with zero U+2014 em-dashes", () => {
    const staticKeys = [
      "passphrase-strength-aria",
      "passphrase-strength-fair",
      "passphrase-strength-good",
      "passphrase-strength-strong",
      "passphrase-check-match",
    ] as const;

    for (const key of staticKeys) {
      const en = translateMessage("en", key);
      const th = translateMessage("th", key);
      expect(en).not.toBe(key);
      expect(th).not.toBe(key);
      expect(en).not.toContain("\u2014");
      expect(th).not.toContain("\u2014");
    }

    const enTooShort = translateMessage("en", "passphrase-strength-too-short", {
      count: 5,
      min: 8,
    });
    const thTooShort = translateMessage("th", "passphrase-strength-too-short", {
      count: 5,
      min: 8,
    });
    expect(enTooShort).toContain("5");
    expect(enTooShort).toContain("8");
    expect(thTooShort).toContain("5");
    expect(thTooShort).toContain("8");
    expect(enTooShort).not.toContain("\u2014");
    expect(thTooShort).not.toContain("\u2014");

    const enMin = translateMessage("en", "passphrase-check-min-chars", { min: 8 });
    const thMin = translateMessage("th", "passphrase-check-min-chars", { min: 8 });
    expect(enMin).toContain("8");
    expect(thMin).toContain("8");
    expect(enMin).not.toContain("\u2014");
    expect(thMin).not.toContain("\u2014");
  });
});
