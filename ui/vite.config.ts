import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "@locales": path.resolve(__dirname, "../locales"),
    },
  },
  server: {
    port: 1420,
    strictPort: true,
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2023",
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (normalized.includes("/node_modules/")) {
            if (
              normalized.includes("/node_modules/react/") ||
              normalized.includes("/node_modules/react-dom/") ||
              normalized.includes("/node_modules/scheduler/")
            ) {
              return "vendor-react";
            }
            if (
              normalized.includes("/node_modules/@tanstack/") ||
              normalized.includes("/node_modules/@fluent/") ||
              normalized.includes("/node_modules/@tauri-apps/")
            ) {
              return "vendor-ui";
            }
            return "vendor";
          }
          if (normalized.includes("/locales/en/caishen.ftl")) {
            return "locale-en";
          }
          if (normalized.includes("/locales/th/caishen.ftl")) {
            return "locale-th";
          }
          if (
            normalized.includes("/src/i18n/") ||
            normalized.includes("/src/ipc/") ||
            normalized.includes("/src/themes/") ||
            normalized.endsWith("/src/hooks/appNav.ts") ||
            normalized.endsWith("/src/hooks/appDefaults.ts")
          ) {
            return "core-runtime";
          }
          if (
            normalized.includes("/src/components/spreadsheet/") &&
            !normalized.endsWith("/src/components/spreadsheet/SpreadsheetPrimitives.tsx") &&
            !normalized.endsWith("/src/components/spreadsheet/sheetActions.ts") &&
            !normalized.endsWith("/src/components/spreadsheet/ViewModeToggle.tsx")
          ) {
            return "spreadsheets";
          }
          if (
            normalized.endsWith("/src/components/CardsCashExtrasScreen.tsx") ||
            normalized.endsWith("/src/components/InvestmentsQuotesScreen.tsx") ||
            normalized.endsWith("/src/components/RetirementEducationScreen.tsx") ||
            normalized.endsWith("/src/components/EducationScreen.tsx") ||
            normalized.endsWith("/src/components/EducationCoursesSection.tsx") ||
            normalized.endsWith("/src/components/LoansPropertyScreen.tsx")
          ) {
            return "screens-accounts";
          }
          if (
            normalized.endsWith("/src/components/BudgetScreen.tsx") ||
            normalized.endsWith("/src/components/ContributionsScreen.tsx") ||
            normalized.endsWith("/src/components/TaxScreen.tsx") ||
            normalized.endsWith("/src/components/AgendaScreen.tsx") ||
            normalized.endsWith("/src/components/BenefitsScreen.tsx") ||
            normalized.endsWith("/src/components/InsuranceVehiclesScreen.tsx") ||
            normalized.endsWith("/src/components/LoyaltyScreen.tsx") ||
            normalized.endsWith("/src/components/IdentityScoresScreen.tsx") ||
            normalized.endsWith("/src/components/NetWorthScreen.tsx") ||
            normalized.endsWith("/src/components/NeedsReviewScreen.tsx")
          ) {
            return "screens-planning";
          }
          if (
            normalized.endsWith("/src/components/SettingsPage.tsx") ||
            normalized.endsWith("/src/components/SettingsModal.tsx") ||
            normalized.endsWith("/src/components/SettingsPeopleBlade.tsx") ||
            normalized.endsWith("/src/components/SettingsRemindersPreview.tsx") ||
            normalized.endsWith("/src/components/SettingsSecurityOverviewCard.tsx") ||
            normalized.endsWith("/src/components/SettingsHostedDiagnosticsCard.tsx") ||
            normalized.endsWith("/src/components/BackupExportScreen.tsx") ||
            normalized.endsWith("/src/components/SetupWizard.tsx") ||
            normalized.endsWith("/src/components/AboutPages.tsx") ||
            normalized.endsWith("/src/components/AboutModal.tsx") ||
            normalized.endsWith("/src/components/UnlockScreen.tsx") ||
            normalized.endsWith("/src/components/DisconnectedScreen.tsx")
          ) {
            return "screens-settings";
          }
          if (
            normalized.endsWith("/src/components/RowDetailDrawer.tsx") ||
            normalized.endsWith("/src/components/AttachmentsDrawer.tsx") ||
            normalized.endsWith("/src/components/CommandPalette.tsx") ||
            normalized.endsWith("/src/components/ShortcutsModal.tsx") ||
            normalized.endsWith("/src/components/CustomColumnsModal.tsx") ||
            normalized.endsWith("/src/components/AddAccountDialog.tsx")
          ) {
            return "overlays";
          }
          if (normalized.includes("/src/components/")) {
            return "shared-ui";
          }
          return undefined;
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
