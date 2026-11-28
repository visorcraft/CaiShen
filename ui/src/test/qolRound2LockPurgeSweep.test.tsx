// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "@/App";
import { BackToTopButton } from "@/components/BackToTopButton";
import { CommandPalette } from "@/components/CommandPalette";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { announcePolite, clearAnnouncement } from "@/components/LiveAnnouncer";
import { MobileBottomNav, type MobileNavSection } from "@/components/MobileBottomNav";
import { RegisterGrid } from "@/components/RegisterGrid";
import { SearchBar } from "@/components/SearchBar";
import { SettingsSecurityOverviewCard } from "@/components/SettingsSecurityOverviewCard";
import { ShortcutsModal } from "@/components/ShortcutsModal";
import { ToastProvider } from "@/components/ToastProvider";
import { DEFAULT_SETTINGS, INITIAL_REGISTER_FILTER } from "@/hooks/appDefaults";
import { I18nProvider } from "@/i18n/I18nProvider";
import type { SearchHitDto } from "@/ipc/types";
import { createMockBackend, makeQaRow } from "./mockTransport";

const UI_SRC_DIR = path.resolve(__dirname, "..");

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "test") {
        continue;
      }
      walkSourceFiles(full, out);
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Extracts JSX opening tags `<ComponentName ...>` (handling multi-line props and
 * nested `{ ... }` expressions) from a TSX source file.
 */
function findJsxMounts(source: string, componentName: string): string[] {
  const mounts: string[] = [];
  const token = `<${componentName}`;
  let idx = 0;
  while (idx < source.length) {
    const start = source.indexOf(token, idx);
    if (start === -1) break;
    const nextChar = source[start + token.length] ?? "";
    if (!/[\s/>]/.test(nextChar)) {
      idx = start + token.length;
      continue;
    }
    let pos = start + token.length;
    let braceDepth = 0;
    let quote: '"' | "'" | null = null;
    while (pos < source.length) {
      const ch = source[pos]!;
      if (quote) {
        if (ch === "\\" && pos + 1 < source.length) {
          pos += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "{") {
        braceDepth += 1;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ">" && braceDepth === 0) {
        mounts.push(source.slice(start, pos + 1));
        pos += 1;
        break;
      }
      pos += 1;
    }
    idx = pos;
  }
  return mounts;
}

describe("Round 2 Lock-Purge and Privacy Curtain Security Sweep", () => {
  it("verifies EVERY component under ui/src/components/ declaring lockEpoch receives lockEpoch at EVERY mount site in App.tsx and parent screens", () => {
    const componentsDir = path.join(UI_SRC_DIR, "components");
    const componentFiles = walkSourceFiles(componentsDir).filter((f) => f.endsWith(".tsx"));
    const allTsxFiles = walkSourceFiles(UI_SRC_DIR).filter((f) => f.endsWith(".tsx"));

    const componentsWithLockEpoch = new Set<string>();
    for (const filePath of componentFiles) {
      const src = fs.readFileSync(filePath, "utf8");
      const interfaceMatches = src.matchAll(
        /(?:export\s+)?interface\s+(\w+)Props\s*(?:extends[^{]+)?\{([\s\S]*?)\n\}/g,
      );
      for (const m of interfaceMatches) {
        if (/\blockEpoch\??\s*:/.test(m[2]!)) {
          componentsWithLockEpoch.add(m[1]!);
        }
      }
      const typeMatches = src.matchAll(
        /(?:export\s+)?type\s+(\w+)Props\s*=\s*\{([\s\S]*?)\n\}/g,
      );
      for (const m of typeMatches) {
        if (/\blockEpoch\??\s*:/.test(m[2]!)) {
          componentsWithLockEpoch.add(m[1]!);
        }
      }
    }

    // Round 2 has 40+ components declaring lockEpoch across screens, overlays, and spreadsheet panels
    expect(componentsWithLockEpoch.size).toBeGreaterThanOrEqual(40);

    const missingMounts: string[] = [];
    let totalVerifiedMounts = 0;

    for (const filePath of allTsxFiles) {
      const rel = path.relative(UI_SRC_DIR, filePath);
      const src = fs.readFileSync(filePath, "utf8");
      for (const compName of componentsWithLockEpoch) {
        const mounts = findJsxMounts(src, compName);
        for (const mount of mounts) {
          totalVerifiedMounts += 1;
          if (!/\blockEpoch=\{/.test(mount)) {
            missingMounts.push(`${rel} -> <${compName}>: ${mount.replace(/\s+/g, " ").slice(0, 140)}`);
          }
        }
      }
    }

    expect(totalVerifiedMounts).toBeGreaterThanOrEqual(70);
    expect(missingMounts).toEqual([]);
  });

  it("guarantees zero sensitive localStorage or sessionStorage writes across Round 2 modules", () => {
    const zeroStorageModules = [
      "components/CommandPalette.tsx",
      "components/SearchBar.tsx",
      "components/BackupExportScreen.tsx",
      "components/SettingsSecurityOverviewCard.tsx",
      "components/LiveAnnouncer.tsx",
      "components/MobileBottomNav.tsx",
      "components/BackToTopButton.tsx",
      "components/ShortcutsModal.tsx",
      "components/useSecretActions.ts",
    ];

    for (const rel of zeroStorageModules) {
      const src = fs.readFileSync(path.join(UI_SRC_DIR, rel), "utf8");
      expect(src, `${rel} must never touch localStorage`).not.toMatch(/\blocalStorage\b/);
      expect(src, `${rel} must never touch sessionStorage`).not.toMatch(/\bsessionStorage\b/);
    }

    // Across ALL non-test source files: zero sessionStorage anywhere, and localStorage
    // is strictly confined to non-sensitive sidebar layout keys in App.tsx and reset cleanup in SettingsPage.tsx.
    const allSrcFiles = walkSourceFiles(UI_SRC_DIR);
    const localStorageFiles: string[] = [];
    const sessionStorageFiles: string[] = [];

    for (const filePath of allSrcFiles) {
      const rel = path.relative(UI_SRC_DIR, filePath).replace(/\\/g, "/");
      const src = fs.readFileSync(filePath, "utf8");
      if (/\blocalStorage\b/.test(src)) {
        localStorageFiles.push(rel);
      }
      if (/\bsessionStorage\b/.test(src)) {
        sessionStorageFiles.push(rel);
      }
    }

    expect(sessionStorageFiles).toEqual([]);
    expect(localStorageFiles.sort()).toEqual(["App.tsx", "components/SettingsPage.tsx"]);
  });

  it("synchronously purges LiveAnnouncer, SkipLinks, toasts, context menu, and disables Ctrl+F/Ctrl+J/Ctrl+K/Ctrl+B/Alt+1-9/? when locked", async () => {
    clearAnnouncement();
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 1,
          name: "QA Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "150000",
          converted_balance_minor: "150000",
          staleness: "stale",
        }),
      ],
    });

    render(<App client={backend.client} />);
    await screen.findByRole("heading", { name: "Needs review" });

    // Unlocked state: SkipLinks is mounted and LiveAnnouncer can hold a message
    expect(screen.getByTestId("skip-links")).toBeInTheDocument();
    act(() => {
      announcePolite("Switched to Needs review");
    });
    expect(screen.getByTestId("live-announcer").textContent).toContain("Switched to Needs review");

    // Open ContextMenu and trigger lock via Ctrl+Shift+L
    fireEvent.contextMenu(document.body, { clientX: 80, clientY: 80 });
    expect(await screen.findByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "L", ctrlKey: true, shiftKey: true });

    await waitFor(() => {
      expect(screen.getByTestId("lock-privacy-curtain")).toBeInTheDocument();
      expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();
      expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(screen.getByTestId("toast-stack").children.length).toBe(0);
      expect(screen.getByTestId("live-announcer").textContent).toBe("");
    });

    // Global shortcuts MUST be completely inert while LockCurtain is active
    const sidebarKeyBefore = window.localStorage.getItem("caishen.sidebarCollapsed");
    for (const evt of [
      { key: "f", ctrlKey: true },
      { key: "j", ctrlKey: true },
      { key: "k", ctrlKey: true },
      { key: "b", ctrlKey: true },
      { key: "1", altKey: true },
      { key: "2", altKey: true },
      { key: "9", altKey: true },
      { key: "?" },
      { key: "/", ctrlKey: true },
    ]) {
      const event = new KeyboardEvent("keydown", { ...evt, bubbles: true, cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }

    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
    expect(window.localStorage.getItem("caishen.sidebarCollapsed")).toBe(sidebarKeyBefore);

    // Proceed to UnlockScreen: SkipLinks stays unmounted and shortcuts remain inert
    fireEvent.click(screen.getByRole("button", { name: /Enter passphrase to unlock/i }));
    await waitFor(() => {
      expect(screen.queryByTestId("lock-privacy-curtain")).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId("skip-links")).not.toBeInTheDocument();

    for (const evt of [
      { key: "f", ctrlKey: true },
      { key: "j", ctrlKey: true },
      { key: "k", ctrlKey: true },
      { key: "b", ctrlKey: true },
      { key: "3", altKey: true },
      { key: "?" },
    ]) {
      const event = new KeyboardEvent("keydown", { ...evt, bubbles: true, cancelable: true });
      window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.queryByTestId("shortcuts-modal")).not.toBeInTheDocument();
  });

  it("clears CommandPalette MRU recent commands and closes synchronously on lockEpoch bump", () => {
    const onClose = vi.fn();
    const onNavigateScreen = vi.fn();
    const renderPalette = (open: boolean, lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <CommandPalette
          open={open}
          lockEpoch={lockEpoch}
          activeScreen="needs-review"
          readOnly={false}
          onClose={onClose}
          onNavigateScreen={onNavigateScreen}
          onToggleMaskAmounts={() => {}}
          onAddAccount={() => {}}
          onAddPerson={() => {}}
          onOpenSettingsBlade={() => {}}
          onOpenShortcuts={() => {}}
          onLockLedger={() => {}}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderPalette(true, 1));
    const navRegister = screen.getByTestId("command-palette-item-nav-register");
    fireEvent.click(navRegister);
    expect(onNavigateScreen).toHaveBeenCalledWith("register");

    // Re-open in same epoch -> Recent group is populated
    rerender(renderPalette(false, 1));
    rerender(renderPalette(true, 1));
    expect(screen.getByTestId("palette-group-recent")).toBeInTheDocument();

    // Bump lockEpoch -> triggers onClose and wipes recentIds synchronously
    onClose.mockClear();
    rerender(renderPalette(true, 2));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(renderPalette(false, 2));
    rerender(renderPalette(true, 2));
    expect(screen.queryByTestId("palette-group-recent")).not.toBeInTheDocument();
  });

  it("clears SearchBar recent searches, query, and popover synchronously on lockEpoch bump", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({
          id: 11,
          name: "QA Vault Checking",
          kind: "checking",
          bucket: "cash",
          balance_minor: "250000",
        }),
      ],
    });
    const onSelectHit = vi.fn<(hit: SearchHitDto) => void>();

    const renderSearch = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <SearchBar
          client={backend.client}
          lockEpoch={lockEpoch}
          onSelectHit={onSelectHit}
          onLockedError={() => {}}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderSearch(1));
    const input = screen.getByRole("textbox") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "QA Vault" } });

    const option = await screen.findByRole("option");
    fireEvent.click(option);
    expect(onSelectHit).toHaveBeenCalledTimes(1);

    // Clear query and focus -> recent search pill appears
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.focus(input);
    expect(await screen.findByTestId("search-recent-popover")).toBeInTheDocument();

    // Bump lockEpoch -> query, popover, and recent searches clear synchronously
    rerender(renderSearch(2));
    expect(input.value).toBe("");
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();
    fireEvent.focus(input);
    expect(screen.queryByTestId("search-recent-popover")).not.toBeInTheDocument();
  });

  it("dismisses MobileBottomNav 'More screens' sheet synchronously on lockEpoch bump", () => {
    const navSections: MobileNavSection[] = [
      {
        id: "overview",
        items: [
          { id: "needs-review", labelKey: "nav-needs-review", icon: "needs-review", group: "overview", count: 1 },
          { id: "net-worth", labelKey: "nav-net-worth", icon: "net-worth", group: "overview", count: 1 },
          { id: "register", labelKey: "nav-register", icon: "register", group: "overview", count: 1 },
          { id: "agenda", labelKey: "nav-agenda", icon: "agenda", group: "overview", count: 0 },
        ],
      },
      {
        id: "accounts",
        items: [
          { id: "credit-cards", labelKey: "nav-credit-cards", icon: "credit-cards", group: "accounts", count: 1 },
        ],
      },
    ];

    const renderNav = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <MobileBottomNav
          activeScreen="needs-review"
          navSections={navSections}
          lockEpoch={lockEpoch}
          onNavigate={() => {}}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderNav(1));
    fireEvent.click(screen.getByTestId("mobile-nav-more-btn"));
    expect(screen.getByTestId("mobile-more-sheet")).toBeInTheDocument();

    rerender(renderNav(2));
    expect(screen.queryByTestId("mobile-more-sheet")).not.toBeInTheDocument();
  });

  it("hides BackToTopButton synchronously on lockEpoch bump", () => {
    const container = document.createElement("div");
    Object.defineProperty(container, "scrollTop", { value: 600, writable: true, configurable: true });
    document.body.appendChild(container);
    const ref = { current: container };

    const renderBtn = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <BackToTopButton
          scrollContainerRef={ref}
          activeScreen="register"
          lockEpoch={lockEpoch}
        />
      </I18nProvider>
    );

    const { rerender, unmount } = render(renderBtn(1));
    fireEvent.scroll(container);
    expect(screen.getByTestId("back-to-top-btn")).toBeInTheDocument();

    rerender(renderBtn(2));
    expect(screen.queryByTestId("back-to-top-btn")).not.toBeInTheDocument();
    unmount();
    container.remove();
  });

  it("wipes SettingsSecurityOverviewCard passphrase tester to empty and collapses synchronously on lockEpoch bump", () => {
    const renderCard = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <SettingsSecurityOverviewCard
          settings={DEFAULT_SETTINGS}
          idleMinutes={5}
          schemaVersion={18}
          lockEpoch={lockEpoch}
        />
      </I18nProvider>
    );

    const { rerender } = render(renderCard(1));
    fireEvent.click(screen.getByTestId("settings-passphrase-tester-toggle"));
    const candidateInput = screen.getByTestId("settings-passphrase-tester-input") as HTMLInputElement;
    const confirmInput = screen.getByTestId("settings-passphrase-tester-confirm") as HTMLInputElement;

    fireEvent.change(candidateInput, { target: { value: "qa-secret-passphrase-42!" } });
    fireEvent.change(confirmInput, { target: { value: "qa-secret-passphrase-42!" } });
    fireEvent.click(screen.getByTestId("settings-passphrase-tester-reveal"));
    expect(candidateInput.type).toBe("text");
    expect(candidateInput.value).toBe("qa-secret-passphrase-42!");

    // Bump lockEpoch -> panel collapses synchronously
    rerender(renderCard(2));
    expect(screen.queryByTestId("settings-passphrase-tester-panel")).not.toBeInTheDocument();

    // Re-open -> fields are wiped to "" and masked as password
    fireEvent.click(screen.getByTestId("settings-passphrase-tester-toggle"));
    const reopenedCandidate = screen.getByTestId("settings-passphrase-tester-input") as HTMLInputElement;
    const reopenedConfirm = screen.getByTestId("settings-passphrase-tester-confirm") as HTMLInputElement;
    expect(reopenedCandidate.value).toBe("");
    expect(reopenedConfirm.value).toBe("");
    expect(reopenedCandidate.type).toBe("password");
  });

  it("clears ShortcutsModal quick filter and invokes onClose synchronously on lockEpoch bump", () => {
    const onClose = vi.fn();
    const renderModal = (open: boolean, lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ShortcutsModal open={open} lockEpoch={lockEpoch} onClose={onClose} />
      </I18nProvider>
    );

    const { rerender } = render(renderModal(true, 1));
    const filterInput = screen.getByTestId("shortcuts-filter-input") as HTMLInputElement;
    fireEvent.change(filterInput, { target: { value: "Ctrl+F" } });
    expect(filterInput.value).toBe("Ctrl+F");

    rerender(renderModal(true, 2));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId("shortcuts-filter-input") as HTMLInputElement).value).toBe("");
  });

  it("closes RegisterGrid ColumnLayoutPanel and resets quick search and kind filter synchronously on lockEpoch bump", async () => {
    const backend = createMockBackend({
      unlocked: true,
      today: "2026-11-28",
      accounts: [
        makeQaRow({ id: 1, name: "QA Checking", kind: "checking", bucket: "cash" }),
        makeQaRow({ id: 2, name: "QA Visa", kind: "credit_card", bucket: "credit_card" }),
      ],
    });
    const view = await backend.client.listAccounts(INITIAL_REGISTER_FILTER);

    const renderGrid = (lockEpoch: number) => (
      <I18nProvider initialLocale="en">
        <ToastProvider>
          <ContextMenuProvider>
            <RegisterGrid
              client={backend.client}
              registerTab="all"
              onRegisterTabChange={() => {}}
              view={view}
              people={[]}
              filter={INITIAL_REGISTER_FILTER}
              onFilterChange={() => {}}
              today="2026-11-28"
              reportingCurrency="USD"
              reportingScale={2}
              density="normal"
              viewMode="boxes"
              lockEpoch={lockEpoch}
              onSaveLayout={() => {}}
              onDataUpdated={async () => {}}
              onLockedError={() => {}}
              onSelectRow={() => {}}
            />
          </ContextMenuProvider>
        </ToastProvider>
      </I18nProvider>
    );

    const { rerender } = render(renderGrid(1));

    // Open ColumnLayoutPanel and enter a quick-search query
    fireEvent.click(screen.getByRole("button", { name: /Columns/i }));
    expect(screen.getByTestId("column-layout-panel")).toBeInTheDocument();

    const quickSearchInput = screen.getByTestId("register-quick-search") as HTMLInputElement;
    fireEvent.change(quickSearchInput, { target: { value: "QA Visa" } });
    expect(quickSearchInput.value).toBe("QA Visa");

    const kindChip = screen.getByTestId("register-kind-filter-cards");
    fireEvent.click(kindChip);
    expect(kindChip).toHaveAttribute("aria-pressed", "true");

    // Bump lockEpoch -> ColumnLayoutPanel closes, quickSearch clears, kind filter resets to All
    rerender(renderGrid(2));
    expect(screen.queryByTestId("column-layout-panel")).not.toBeInTheDocument();
    expect((screen.getByTestId("register-quick-search") as HTMLInputElement).value).toBe("");
    expect(screen.getByTestId("register-kind-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(within(screen.getByTestId("register-kind-filter-bar")).getByTestId("register-kind-filter-cards")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
});
