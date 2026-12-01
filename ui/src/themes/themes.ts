export const THEME_IDS = [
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
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export type DensityMode = "compact" | "normal" | "spacious";

export interface ThemeDefinition {
  /** Canonical CSS `data-theme` key and settings value. */
  readonly id: ThemeId;
  /** Numeric u8 ID matching Grexa's `ThemePreference` enum. */
  readonly grexaId: number;
  /** Fluent message ID for the localized display label. */
  readonly labelKey: `theme-${ThemeId}`;
  /** Whether the theme is dark, light, or dynamically follows OS color-scheme. */
  readonly mode: "system" | "light" | "dark";
  /**
   * 4-color live palette tuple matching exact CSS token hex values:
   * `[surface0, surface1, textPrimary, accent]` (for `"system"`, light+dark+muted+accent).
   */
  readonly palette: readonly [string, string, string, string];
  /** Exact WCAG-verified hex stops for swatches and programmatic inspection. */
  readonly swatch: {
    readonly surface0: string;
    readonly surfaceSidebar: string;
    readonly surface1: string;
    readonly surface2: string;
    readonly textPrimary: string;
    readonly accent: string;
    readonly accentHover: string;
    readonly accentPressed: string;
    readonly onAccent: string;
    readonly focusRing?: string;
  };
}

/**
 * All 13 Grexa themes in Grexa's exact dropdown selector order
 * (`OLED Black` directly after `Dark`).
 */
export const GREXA_THEMES: readonly ThemeDefinition[] = [
  {
    id: "system",
    grexaId: 0,
    labelKey: "theme-system",
    mode: "system",
    palette: ["#F5F5F5", "#1A1A1A", "#BDBDBD", "#2D7FF9"],
    swatch: {
      surface0: "#1A1A1A",
      surfaceSidebar: "#141414",
      surface1: "#282828",
      surface2: "#343434",
      textPrimary: "#FFFFFF",
      accent: "#2D7FF9",
      accentHover: "#5397FA",
      accentPressed: "#6DA8FB",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "light",
    grexaId: 1,
    labelKey: "theme-light",
    mode: "light",
    palette: ["#F5F5F5", "#EBEBEB", "#1A1A1A", "#2D7FF9"],
    swatch: {
      surface0: "#F5F5F5",
      surfaceSidebar: "#E9EBEE",
      surface1: "#EBEBEB",
      surface2: "#E4E4E4",
      textPrimary: "#1A1A1A",
      accent: "#2D7FF9",
      accentHover: "#5397FA",
      accentPressed: "#6DA8FB",
      onAccent: "#0B0B14",
      focusRing: "#1D68DC",
    },
  },
  {
    id: "dark",
    grexaId: 2,
    labelKey: "theme-dark",
    mode: "dark",
    palette: ["#181818", "#282828", "#F5F5F5", "#2D7FF9"],
    swatch: {
      surface0: "#181818",
      surfaceSidebar: "#131313",
      surface1: "#282828",
      surface2: "#343434",
      textPrimary: "#F5F5F5",
      accent: "#2D7FF9",
      accentHover: "#5397FA",
      accentPressed: "#6DA8FB",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "oled-black",
    grexaId: 12,
    labelKey: "theme-oled-black",
    mode: "dark",
    palette: ["#000000", "#050505", "#F5F5F5", "#2D7FF9"],
    swatch: {
      surface0: "#000000",
      surfaceSidebar: "#050505",
      surface1: "#050505",
      surface2: "#111111",
      textPrimary: "#F5F5F5",
      accent: "#2D7FF9",
      accentHover: "#5397FA",
      accentPressed: "#6DA8FB",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "gentle-gecko",
    grexaId: 3,
    labelKey: "theme-gentle-gecko",
    mode: "dark",
    palette: ["#000000", "#003322", "#FFFFFF", "#00B86B"],
    swatch: {
      surface0: "#000000",
      surfaceSidebar: "#003322",
      surface1: "#003322",
      surface2: "#00593D",
      textPrimary: "#FFFFFF",
      accent: "#00B86B",
      accentHover: "#2EC586",
      accentPressed: "#4DCE97",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "black-knight",
    grexaId: 4,
    labelKey: "theme-black-knight",
    mode: "dark",
    palette: ["#000000", "#003366", "#FFFFFF", "#0078D4"],
    swatch: {
      surface0: "#000000",
      surfaceSidebar: "#003366",
      surface1: "#003366",
      surface2: "#00478F",
      textPrimary: "#FFFFFF",
      accent: "#0078D4",
      accentHover: "#005EA6",
      accentPressed: "#004B85",
      onAccent: "#FFFFFF",
      focusRing: "#66BFFF",
    },
  },
  {
    id: "diamond",
    grexaId: 5,
    labelKey: "theme-diamond",
    mode: "dark",
    palette: ["#214954", "#285663", "#D4ECF7", "#A5C5D5"],
    swatch: {
      surface0: "#214954",
      surfaceSidebar: "#1A3B44",
      surface1: "#285663",
      surface2: "#3A7080",
      textPrimary: "#D4ECF7",
      accent: "#A5C5D5",
      accentHover: "#B5CFDD",
      accentPressed: "#C0D6E2",
      onAccent: "#0B0B14",
      focusRing: "#B9DAE9",
    },
  },
  {
    id: "dreams",
    grexaId: 6,
    labelKey: "theme-dreams",
    mode: "dark",
    palette: ["#210B4B", "#341664", "#FF78B8", "#B5307E"],
    swatch: {
      surface0: "#210B4B",
      surfaceSidebar: "#2A1058",
      surface1: "#341664",
      surface2: "#582285",
      textPrimary: "#FF78B8",
      accent: "#B5307E",
      accentHover: "#942466",
      accentPressed: "#7A1B53",
      onAccent: "#FFFFFF",
      focusRing: "#FF7AB8",
    },
  },
  {
    id: "paranoid",
    grexaId: 7,
    labelKey: "theme-paranoid",
    mode: "dark",
    palette: ["#1D1D4E", "#2F2F75", "#E0E0FA", "#9A9AE0"],
    swatch: {
      surface0: "#1D1D4E",
      surfaceSidebar: "#2B2B6E",
      surface1: "#2F2F75",
      surface2: "#4A4AA0",
      textPrimary: "#E0E0FA",
      accent: "#9A9AE0",
      accentHover: "#ACACED",
      accentPressed: "#B8B8EE",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "red-velvet",
    grexaId: 8,
    labelKey: "theme-red-velvet",
    mode: "dark",
    palette: ["#1A0F0F", "#3C1414", "#FFDCDC", "#DC3C3C"],
    swatch: {
      surface0: "#1A0F0F",
      surfaceSidebar: "#3C1414",
      surface1: "#3C1414",
      surface2: "#7A2020",
      textPrimary: "#FFDCDC",
      accent: "#DC3C3C",
      accentHover: "#E65D5D",
      accentPressed: "#EE7A7A",
      onAccent: "#000000",
      focusRing: "#FF8585",
    },
  },
  {
    id: "subspace",
    grexaId: 9,
    labelKey: "theme-subspace",
    mode: "dark",
    palette: ["#2E1A47", "#412462", "#EBD4EE", "#B77BB4"],
    swatch: {
      surface0: "#2E1A47",
      surfaceSidebar: "#3D225C",
      surface1: "#412462",
      surface2: "#693E7D",
      textPrimary: "#EBD4EE",
      accent: "#B77BB4",
      accentHover: "#C493C2",
      accentPressed: "#CDA3CB",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "tiefling",
    grexaId: 10,
    labelKey: "theme-tiefling",
    mode: "dark",
    palette: ["#3A0A4D", "#57157A", "#F9C54E", "#FF5C8A"],
    swatch: {
      surface0: "#3A0A4D",
      surfaceSidebar: "#57157A",
      surface1: "#57157A",
      surface2: "#8A249E",
      textPrimary: "#F9C54E",
      accent: "#FF5C8A",
      accentHover: "#FF799F",
      accentPressed: "#FF8DAD",
      onAccent: "#0B0B14",
    },
  },
  {
    id: "vibes",
    grexaId: 11,
    labelKey: "theme-vibes",
    mode: "dark",
    palette: ["#0F0F1E", "#1E1E3C", "#00FFCC", "#FFCC00"],
    swatch: {
      surface0: "#0F0F1E",
      surfaceSidebar: "#1E1E3C",
      surface1: "#1E1E3C",
      surface2: "#7A1AA8",
      textPrimary: "#00FFCC",
      accent: "#FFCC00",
      accentHover: "#FFD52E",
      accentPressed: "#FFDB4D",
      onAccent: "#0B0B14",
    },
  },
] as const;

export const DENSITY_ROW_HEIGHTS: Record<DensityMode, number> = {
  compact: 30,
  normal: 44,
  spacious: 60,
};

/** Curated owner-accent swatch palette tested for visibility on light and dark themes. */
export const OWNER_COLOR_SWATCHES: readonly string[] = [
  "#2D7FF9",
  "#00A878",
  "#A855F7",
  "#E07A2F",
  "#E11D48",
  "#14B8A6",
  "#6366F1",
  "#F97316",
  "#0EA5E9",
  "#CA8A04",
] as const;

const THEME_BY_ID: ReadonlyMap<ThemeId, ThemeDefinition> = new Map(
  GREXA_THEMES.map((theme) => [theme.id, theme]),
);

export function isThemeId(value: string): value is ThemeId {
  return THEME_BY_ID.has(value as ThemeId);
}

export function isDensityMode(value: string): value is DensityMode {
  return value === "compact" || value === "normal" || value === "spacious";
}

export function getThemeById(value: string | undefined | null): ThemeDefinition {
  return THEME_BY_ID.get(normalizeThemeId(value)) ?? GREXA_THEMES[0]!;
}

export function normalizeThemeId(value: string | undefined | null): ThemeId {
  if (value && isThemeId(value)) {
    return value;
  }
  return "system";
}

export function normalizeDensity(value: string | undefined | null): DensityMode {
  if (value && isDensityMode(value)) {
    return value;
  }
  return "normal";
}

export interface VisualPreferences {
  theme: ThemeId;
  highContrast: boolean;
  reducedMotion: boolean;
  density: DensityMode;
}

export function detectOsHighContrast(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return Boolean(
    window.matchMedia("(prefers-contrast: more)")?.matches ||
      window.matchMedia("(forced-colors: active)")?.matches,
  );
}

/**
 * Applies theme, contrast, motion, and density attributes directly onto
 * `document.documentElement` for live zero-restart switching.
 * Skips redundant attribute writes when values already match.
 */
export function applyVisualPreferences(prefs: VisualPreferences): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement;
  const nextTheme = normalizeThemeId(prefs.theme);
  if (root.dataset.theme !== nextTheme) {
    root.dataset.theme = nextTheme;
  }
  if (prefs.highContrast || detectOsHighContrast()) {
    if (root.dataset.contrast !== "high") {
      root.dataset.contrast = "high";
    }
  } else if ("contrast" in root.dataset) {
    delete root.dataset.contrast;
  }
  const nextMotion = prefs.reducedMotion ? "reduced" : "normal";
  if (root.dataset.motion !== nextMotion) {
    root.dataset.motion = nextMotion;
  }
  const nextDensity = normalizeDensity(prefs.density);
  if (root.dataset.density !== nextDensity) {
    root.dataset.density = nextDensity;
  }
}
