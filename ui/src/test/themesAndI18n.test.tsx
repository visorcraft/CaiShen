import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/App";
import {
  formatCivilDate,
  formatMoneyExact,
  minorUnitsToDecimalString,
  sanitizeMoneyInputForParse,
} from "@/i18n/format";
import { GREXA_THEMES, THEME_IDS } from "@/themes/themes";
import { createMockBackend } from "./mockTransport";

function relativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("All 13 Grexa themes and WCAG contrast safeguards", () => {
  it("defines all 13 Grexa themes in exact dropdown selector order", () => {
    expect(THEME_IDS).toEqual([
      "system",
      "light",
      "dark",
      "oled-black",
      "gentle-gecko",
      "black-knight",
      "diamond",
      "dreams",
      "paranoid",
      "red-velvet",
      "subspace",
      "tiefling",
      "vibes",
    ]);
    expect(GREXA_THEMES).toHaveLength(13);
  });

  it("achieves WCAG 2.1 AA (>= 4.5:1) for --color-on-accent on every theme", () => {
    for (const theme of GREXA_THEMES) {
      const ratio = contrastRatio(theme.swatch.accent, theme.swatch.onAccent);
      expect(ratio, `theme ${theme.id} contrast`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("switches all 13 themes, high-contrast, reduced-motion, and density LIVE without restart", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    const themeSelect = await screen.findByLabelText("Theme");
    const options = Array.from((themeSelect as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual([...THEME_IDS]);

    for (const themeId of THEME_IDS) {
      await user.selectOptions(themeSelect, themeId);
      expect(document.documentElement.dataset.theme).toBe(themeId);
    }

    // Open full settings modal and toggle High Contrast, Reduced Motion, and Density.
    await user.click(screen.getByRole("button", { name: "Settings" }));
    await user.click(screen.getByLabelText(/High contrast/i));
    await user.click(screen.getByLabelText(/Reduced motion/i));
    await user.selectOptions(screen.getByLabelText("Row density"), "compact");

    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(document.documentElement.dataset.motion).toBe("reduced");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(backend.getSettings().theme).toBe("vibes");
    expect(backend.getSettings().high_contrast).toBe(true);
    expect(backend.getSettings().reduced_motion).toBe(true);
    expect(backend.getSettings().density).toBe("compact");
  });
});

describe("Day-one Fluent i18n, live en/th switching, and exact BigInt formatting", () => {
  it("switches live between English and Thai and updates <html lang dir>", async () => {
    const user = userEvent.setup();
    const backend = createMockBackend({ unlocked: false });

    render(<App client={backend.client} />);

    expect(await screen.findByText("Cai Shen")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");

    const langSelect = screen.getByLabelText("Language");
    await user.selectOptions(langSelect, "th");

    await waitFor(() => {
      expect(document.documentElement.lang).toBe("th");
    });
    expect(document.documentElement.dir).toBe("ltr");
    expect(screen.getByText("ไฉ่ซิงเอี๊ย (Cai Shen)")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "สร้างสมุดบัญชีใหม่" })).toBeInTheDocument();

    // Switch back to English live
    await user.selectOptions(screen.getByLabelText("ภาษา"), "en");
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en");
    });
    expect(screen.getByRole("tab", { name: "Create new book" })).toBeInTheDocument();
  });

  it("formats exact BigInt minor units above MAX_SAFE_INTEGER without float rounding", () => {
    expect(minorUnitsToDecimalString("100000", 2)).toBe("1000.00");
    expect(minorUnitsToDecimalString("-5", 2)).toBe("-0.05");
    expect(minorUnitsToDecimalString("900719925474099312", 2)).toBe("9007199254740993.12");

    const formatted = formatMoneyExact("900719925474099312", "USD", 2, "en");
    expect(formatted).toContain("9,007,199,254,740,993.12");

    expect(formatMoneyExact(null, "USD", 2, "en")).toBe("—");
    expect(formatMoneyExact("50000", "CUSTOMUNIT", 2, "en")).toBe("500.00 CUSTOMUNIT");
  });

  it("sanitizes pasted currency symbols and thousands separators cleanly", () => {
    expect(sanitizeMoneyInputForParse("$1,000.00", "en")).toBe("1000.00");
    expect(sanitizeMoneyInputForParse("฿12,500.50", "th")).toBe("12500.50");
    expect(sanitizeMoneyInputForParse("($1,234.56)", "en")).toBe("-1234.56");
    expect(sanitizeMoneyInputForParse("EUR 1.234,56", "de-DE")).toBe("1234.56");
    expect(sanitizeMoneyInputForParse("USD 10 000.00", "en")).toBe("10000.00");
  });

  it("formats civil dates in UTC so local time zones never shift the calendar day", () => {
    const formatted = formatCivilDate("2026-01-01", "en-US");
    expect(formatted).toContain("2026");
    expect(formatted).toContain("Jan");
    expect(formatted).toContain("1");
  });
});
