import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const normalize = (id: string): string => id.replace(/\\/g, "/");

const inNodeModules = (id: string): boolean => normalize(id).includes("/node_modules/");

const endsWithAny = (id: string, files: readonly string[]): boolean => {
  const normalized = normalize(id);
  return files.some((file) => normalized.endsWith(file));
};

const REACT_VENDOR = [
  "/node_modules/react/",
  "/node_modules/react-dom/",
  "/node_modules/scheduler/",
] as const;

const UI_VENDOR = [
  "/node_modules/@tanstack/",
  "/node_modules/@fluent/",
  "/node_modules/@tauri-apps/",
] as const;

const CORE_RUNTIME_SUFFIXES = [
  "/src/hooks/appNav.ts",
  "/src/hooks/appDefaults.ts",
] as const;

const SPREADSHEET_EXCLUDED = [
  "/src/components/spreadsheet/SpreadsheetPrimitives.tsx",
  "/src/components/spreadsheet/sheetActions.ts",
  "/src/components/spreadsheet/ViewModeToggle.tsx",
] as const;

const SCREENS_ACCOUNTS = [
  "/src/components/CardsCashExtrasScreen.tsx",
  "/src/components/InvestmentsQuotesScreen.tsx",
  "/src/components/RetirementEducationScreen.tsx",
  "/src/components/EducationScreen.tsx",
  "/src/components/EducationCoursesSection.tsx",
  "/src/components/LoansPropertyScreen.tsx",
] as const;

const SCREENS_PLANNING = [
  "/src/components/BudgetScreen.tsx",
  "/src/components/ContributionsScreen.tsx",
  "/src/components/TaxScreen.tsx",
  "/src/components/AgendaScreen.tsx",
  "/src/components/BenefitsScreen.tsx",
  "/src/components/InsuranceVehiclesScreen.tsx",
  "/src/components/LoyaltyScreen.tsx",
  "/src/components/IdentityScoresScreen.tsx",
  "/src/components/NetWorthScreen.tsx",
  "/src/components/NeedsReviewScreen.tsx",
] as const;

const SCREENS_SETTINGS = [
  "/src/components/SettingsPage.tsx",
  "/src/components/SettingsModal.tsx",
  "/src/components/SettingsPeopleBlade.tsx",
  "/src/components/SettingsRemindersPreview.tsx",
  "/src/components/SettingsSecurityOverviewCard.tsx",
  "/src/components/SettingsHostedDiagnosticsCard.tsx",
  "/src/components/BackupExportScreen.tsx",
  "/src/components/SetupWizard.tsx",
  "/src/components/AboutPages.tsx",
  "/src/components/AboutModal.tsx",
  "/src/components/UnlockScreen.tsx",
  "/src/components/DisconnectedScreen.tsx",
] as const;

const OVERLAYS = [
  "/src/components/RowDetailDrawer.tsx",
  "/src/components/AttachmentsDrawer.tsx",
  "/src/components/CommandPalette.tsx",
  "/src/components/ShortcutsModal.tsx",
  "/src/components/CustomColumnsModal.tsx",
  "/src/components/AddAccountDialog.tsx",
] as const;

/**
 * Acyclic chunk DAG, declared most-specific first (Rolldown picks the first matching group).
 *
 * `includeDependenciesRecursively: false` keeps Rollup's manualChunks semantics so a group only
 * owns the modules it matches; `strictExecutionOrder` keeps evaluation order valid without it.
 */
const CHUNK_GROUPS = [
  {
    name: "vendor-react",
    test: (id: string) =>
      inNodeModules(id) && REACT_VENDOR.some((dir) => normalize(id).includes(dir)),
  },
  {
    name: "vendor-ui",
    test: (id: string) =>
      inNodeModules(id) && UI_VENDOR.some((dir) => normalize(id).includes(dir)),
  },
  { name: "vendor", test: (id: string) => inNodeModules(id) },
  { name: "locale-en", test: (id: string) => normalize(id).includes("/locales/en/caishen.ftl") },
  { name: "locale-th", test: (id: string) => normalize(id).includes("/locales/th/caishen.ftl") },
  {
    name: "core-runtime",
    test: (id: string) => {
      const normalized = normalize(id);
      return (
        normalized.includes("/src/i18n/") ||
        normalized.includes("/src/ipc/") ||
        normalized.includes("/src/themes/") ||
        endsWithAny(id, CORE_RUNTIME_SUFFIXES)
      );
    },
  },
  {
    name: "spreadsheets",
    test: (id: string) =>
      normalize(id).includes("/src/components/spreadsheet/") &&
      !endsWithAny(id, SPREADSHEET_EXCLUDED),
  },
  { name: "screens-accounts", test: (id: string) => endsWithAny(id, SCREENS_ACCOUNTS) },
  { name: "screens-planning", test: (id: string) => endsWithAny(id, SCREENS_PLANNING) },
  { name: "screens-settings", test: (id: string) => endsWithAny(id, SCREENS_SETTINGS) },
  { name: "overlays", test: (id: string) => endsWithAny(id, OVERLAYS) },
  { name: "shared-ui", test: (id: string) => normalize(id).includes("/src/components/") },
].map((group) => ({ ...group, includeDependenciesRecursively: false }));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@locales": path.resolve(import.meta.dirname, "../locales"),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: [path.resolve(import.meta.dirname, "..")],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2023",
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          groups: CHUNK_GROUPS,
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    css: true,
    testTimeout: 15000,
  },
});
