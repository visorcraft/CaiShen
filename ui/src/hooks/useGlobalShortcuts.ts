import { useEffect, useLayoutEffect, useRef } from "react";

export interface UseGlobalShortcutsOptions {
  enabled: boolean;
  onFocusSearch: () => void;
  onLockBook: () => void;
  onToggleShortcuts?: () => void;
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

function hasOtherBlockingModalOpen(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (const modal of modals) {
    if (modal.getAttribute("data-testid") !== "shortcuts-modal") {
      return true;
    }
  }
  return false;
}

/**
 * Registers unlocked-session global keyboard shortcuts:
 * - `Ctrl+K` / `Cmd+K`: focuses the global book search bar (suppressed while an
 *   `aria-modal="true"` dialog is open so modal focus traps stay intact)
 * - `Ctrl+Shift+L` / `Cmd+Shift+L`: locks the book immediately
 * - `?` (outside text inputs) or `Ctrl+/` / `Cmd+/`: toggles the keyboard
 *   shortcuts cheat sheet modal
 */
export function useGlobalShortcuts({
  enabled,
  onFocusSearch,
  onLockBook,
  onToggleShortcuts,
}: UseGlobalShortcutsOptions): void {
  const onFocusSearchRef = useRef(onFocusSearch);
  const onLockBookRef = useRef(onLockBook);
  const onToggleShortcutsRef = useRef(onToggleShortcuts);

  useLayoutEffect(() => {
    onFocusSearchRef.current = onFocusSearch;
    onLockBookRef.current = onLockBook;
    onToggleShortcutsRef.current = onToggleShortcuts;
  }, [onFocusSearch, onLockBook, onToggleShortcuts]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey) {
        return;
      }

      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (!e.shiftKey && key === "k") {
          if (
            typeof document !== "undefined" &&
            document.querySelector('[role="dialog"][aria-modal="true"]') !== null
          ) {
            return;
          }
          e.preventDefault();
          onFocusSearchRef.current();
        } else if (e.shiftKey && key === "l") {
          e.preventDefault();
          onLockBookRef.current();
        } else if (
          !e.shiftKey &&
          (e.key === "/" || e.code === "Slash") &&
          onToggleShortcutsRef.current
        ) {
          if (hasOtherBlockingModalOpen()) {
            return;
          }
          e.preventDefault();
          onToggleShortcutsRef.current();
        }
        return;
      }

      if (e.key === "?" && onToggleShortcutsRef.current) {
        if (
          isEditableElement(e.target) ||
          (typeof document !== "undefined" && isEditableElement(document.activeElement))
        ) {
          return;
        }
        if (hasOtherBlockingModalOpen()) {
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
