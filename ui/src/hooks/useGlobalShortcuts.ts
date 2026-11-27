import { useEffect } from "react";

export interface UseGlobalShortcutsOptions {
  enabled: boolean;
  onFocusSearch: () => void;
  onLockBook: () => void;
}

/**
 * Registers unlocked-session global keyboard shortcuts:
 * - `Ctrl+K` / `Cmd+K`: focuses the global book search bar
 * - `Ctrl+Shift+L` / `Cmd+Shift+L`: locks the book immediately
 */
export function useGlobalShortcuts({
  enabled,
  onFocusSearch,
  onLockBook,
}: UseGlobalShortcutsOptions): void {
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (!e.shiftKey && key === "k") {
        e.preventDefault();
        onFocusSearch();
      } else if (e.shiftKey && key === "l") {
        e.preventDefault();
        onLockBook();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled, onFocusSearch, onLockBook]);
}
