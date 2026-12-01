import { useEffect, useLayoutEffect, useRef } from "react";
import type { ActiveScreen } from "./appDefaults";
import { ALT_NUMBER_SCREENS, type AltNavDigit } from "./appNav";

export interface UseGlobalShortcutsOptions {
  enabled: boolean;
  onFocusSearch: () => void;
  onFocusScreenFilter?: () => void;
  onLockBook: () => void;
  onRefresh?: () => void;
  onToggleMaskAmounts?: () => void;
  onToggleShortcuts?: () => void;
  onToggleCommandPalette?: () => void;
  onToggleSidebar?: () => void;
  onToggleHeader?: () => void;
  onToggleFullSheetFocus?: () => void;
  onExitFullSheetFocus?: () => void;
  onNavigateToScreen?: (screen: ActiveScreen) => void;
  hiddenScreens?: ReadonlySet<string>;
}

function getAltNumberDigit(e: KeyboardEvent): AltNavDigit | null {
  if (e.key.length === 1 && e.key >= "1" && e.key <= "9") {
    return Number(e.key) as AltNavDigit;
  }
  if (e.code.startsWith("Digit") && e.code.length === 6) {
    const ch = e.code.charAt(5);
    if (ch >= "1" && ch <= "9") {
      return Number(ch) as AltNavDigit;
    }
  }
  return null;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ) !== null
  );
}

const BLOCKING_MODAL_SELECTOR =
  '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';

function hasOtherBlockingModalOpen(allowedTestId: string): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const modals = document.querySelectorAll(BLOCKING_MODAL_SELECTOR);
  for (const modal of modals) {
    if (modal.getAttribute("data-testid") !== allowedTestId) {
      return true;
    }
  }
  return false;
}

/**
 * Registers unlocked-session global keyboard shortcuts:
 * - `Ctrl+K` / `Cmd+K`: focuses the global book search bar (suppressed while an
 *   `aria-modal="true"` dialog is open so modal focus traps stay intact)
 * - `Ctrl+F` / `Cmd+F`: focuses and selects the active screen's local filter/search
 *   input (falling back to global search; suppressed while an `aria-modal="true"`
 *   dialog is open)
 * - `Ctrl+J` / `Cmd+J` or `Ctrl+Shift+P` / `Cmd+Shift+P`: toggles the Command Palette
 * - `Ctrl+B` / `Cmd+B` (outside text inputs): collapses or expands the left sidebar rail
 * - `Alt+1` .. `Alt+9` (outside text inputs and modals): jumps to screens 1-9.
 *   Hidden screens are inert: the key is neither prevented nor navigated.
 * - `Escape` (outside inputs, menus, dialogs, drawers, and grid editors): exits
 *   full-sheet focus mode when that exit handler is provided. Capture-phase
 *   handlers that call `preventDefault` run first and suppress this exit.
 * - `Ctrl+Shift+M` / `Cmd+Shift+M`: toggles privacy masking of monetary amounts
 * - `F5`: refreshes ledger data
 * - `Ctrl+Shift+L` / `Cmd+Shift+L`: locks the book immediately
 * - `?` (outside text inputs) or `Ctrl+/` / `Cmd+/`: toggles the keyboard
 *   shortcuts cheat sheet modal
 */
export function useGlobalShortcuts({
  enabled,
  onFocusSearch,
  onFocusScreenFilter,
  onLockBook,
  onRefresh,
  onToggleMaskAmounts,
  onToggleShortcuts,
  onToggleCommandPalette,
  onToggleSidebar,
  onToggleHeader,
  onToggleFullSheetFocus,
  onExitFullSheetFocus,
  onNavigateToScreen,
  hiddenScreens,
}: UseGlobalShortcutsOptions): void {
  const onFocusSearchRef = useRef(onFocusSearch);
  const onFocusScreenFilterRef = useRef(onFocusScreenFilter);
  const onLockBookRef = useRef(onLockBook);
  const onRefreshRef = useRef(onRefresh);
  const onToggleMaskAmountsRef = useRef(onToggleMaskAmounts);
  const onToggleShortcutsRef = useRef(onToggleShortcuts);
  const onToggleCommandPaletteRef = useRef(onToggleCommandPalette);
  const onToggleSidebarRef = useRef(onToggleSidebar);
  const onToggleHeaderRef = useRef(onToggleHeader);
  const onToggleFullSheetFocusRef = useRef(onToggleFullSheetFocus);
  const onExitFullSheetFocusRef = useRef(onExitFullSheetFocus);
  const onNavigateToScreenRef = useRef(onNavigateToScreen);
  const hiddenScreensRef = useRef(hiddenScreens);

  useLayoutEffect(() => {
    onFocusSearchRef.current = onFocusSearch;
    onFocusScreenFilterRef.current = onFocusScreenFilter;
    onLockBookRef.current = onLockBook;
    onRefreshRef.current = onRefresh;
    onToggleMaskAmountsRef.current = onToggleMaskAmounts;
    onToggleShortcutsRef.current = onToggleShortcuts;
    onToggleCommandPaletteRef.current = onToggleCommandPalette;
    onToggleSidebarRef.current = onToggleSidebar;
    onToggleHeaderRef.current = onToggleHeader;
    onToggleFullSheetFocusRef.current = onToggleFullSheetFocus;
    onExitFullSheetFocusRef.current = onExitFullSheetFocus;
    onNavigateToScreenRef.current = onNavigateToScreen;
    hiddenScreensRef.current = hiddenScreens;
  }, [
    onFocusSearch,
    onFocusScreenFilter,
    onLockBook,
    onRefresh,
    onToggleMaskAmounts,
    onToggleShortcuts,
    onToggleCommandPalette,
    onToggleSidebar,
    onToggleHeader,
    onToggleFullSheetFocus,
    onExitFullSheetFocus,
    onNavigateToScreen,
    hiddenScreens,
  ]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) {
        return;
      }

      if (e.altKey) {
        if (e.ctrlKey || e.metaKey || e.shiftKey || !onNavigateToScreenRef.current) {
          return;
        }
        const digit = getAltNumberDigit(e);
        if (digit === null) {
          return;
        }
        if (
          isEditableElement(e.target) ||
          (typeof document !== "undefined" && isEditableElement(document.activeElement))
        ) {
          return;
        }
        if (
          typeof document !== "undefined" &&
          document.querySelector(BLOCKING_MODAL_SELECTOR) !== null
        ) {
          return;
        }
        const target = ALT_NUMBER_SCREENS[digit];
        if (hiddenScreensRef.current?.has(target)) {
          return;
        }
        e.preventDefault();
        onNavigateToScreenRef.current(target);
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (!e.shiftKey && key === "k") {
          if (
            typeof document !== "undefined" &&
            document.querySelector(BLOCKING_MODAL_SELECTOR) !== null
          ) {
            return;
          }
          e.preventDefault();
          onFocusSearchRef.current();
        } else if (!e.shiftKey && key === "f" && onFocusScreenFilterRef.current) {
          if (
            typeof document !== "undefined" &&
            document.querySelector(BLOCKING_MODAL_SELECTOR) !== null
          ) {
            return;
          }
          e.preventDefault();
          onFocusScreenFilterRef.current();
        } else if (
          ((!e.shiftKey && key === "j") || (e.shiftKey && key === "p")) &&
          onToggleCommandPaletteRef.current
        ) {
          if (hasOtherBlockingModalOpen("command-palette")) {
            return;
          }
          e.preventDefault();
          onToggleCommandPaletteRef.current();
        } else if (!e.shiftKey && key === "b" && onToggleSidebarRef.current) {
          if (
            isEditableElement(e.target) ||
            (typeof document !== "undefined" && isEditableElement(document.activeElement))
          ) {
            return;
          }
          if (
            typeof document !== "undefined" &&
            document.querySelector(BLOCKING_MODAL_SELECTOR) !== null
          ) {
            return;
          }
          e.preventDefault();
          onToggleSidebarRef.current();
        } else if (e.shiftKey && (key === "h" || key === "z")) {
          const toggle = key === "h" ? onToggleHeaderRef.current : onToggleFullSheetFocusRef.current;
          if (!toggle || e.repeat || isEditableElement(e.target) ||
              isEditableElement(document.activeElement) ||
              document.querySelector(BLOCKING_MODAL_SELECTOR)) {
            return;
          }
          e.preventDefault();
          toggle();
        } else if (e.shiftKey && key === "m" && onToggleMaskAmountsRef.current) {
          e.preventDefault();
          onToggleMaskAmountsRef.current();
        } else if (e.shiftKey && key === "l") {
          e.preventDefault();
          onLockBookRef.current();
        } else if (
          !e.shiftKey &&
          (e.key === "/" || e.code === "Slash") &&
          onToggleShortcutsRef.current
        ) {
          if (hasOtherBlockingModalOpen("shortcuts-modal")) {
            return;
          }
          e.preventDefault();
          onToggleShortcutsRef.current();
        }
        return;
      }

      if (e.key === "F5" && !e.shiftKey && onRefreshRef.current) {
        e.preventDefault();
        onRefreshRef.current();
        return;
      }

      if (
        e.key === "Escape" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        onExitFullSheetFocusRef.current
      ) {
        if (
          isEditableElement(e.target) ||
          (typeof document !== "undefined" && isEditableElement(document.activeElement))
        ) {
          return;
        }
        if (typeof document !== "undefined") {
          if (document.querySelector('[data-testid="context-menu"]') !== null) {
            return;
          }
          if (
            document.querySelector(
              `${BLOCKING_MODAL_SELECTOR}, [data-testid="row-detail-drawer"], [data-testid="attachments-drawer"]`,
            ) !== null
          ) {
            return;
          }
          if (
            document.querySelector(
              '[data-testid="register-table-tools-popover"], [data-testid="register-column-popover"], input[data-editing-cell="true"]',
            ) !== null
          ) {
            return;
          }
        }
        e.preventDefault();
        onExitFullSheetFocusRef.current();
        return;
      }

      if (e.key === "?" && onToggleShortcutsRef.current) {
        if (
          isEditableElement(e.target) ||
          (typeof document !== "undefined" && isEditableElement(document.activeElement))
        ) {
          return;
        }
        if (hasOtherBlockingModalOpen("shortcuts-modal")) {
          return;
        }
        e.preventDefault();
        onToggleShortcutsRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled]);
}
