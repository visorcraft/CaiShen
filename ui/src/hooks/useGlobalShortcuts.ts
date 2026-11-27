import { useEffect, useLayoutEffect, useRef } from "react";

export interface UseGlobalShortcutsOptions {
  enabled: boolean;
  onFocusSearch: () => void;
  onLockBook: () => void;
}

/**
 * Registers unlocked-session global keyboard shortcuts:
 * - `Ctrl+K` / `Cmd+K`: focuses the global book search bar (suppressed while an
 *   `aria-modal="true"` dialog is open so modal focus traps stay intact)
 * - `Ctrl+Shift+L` / `Cmd+Shift+L`: locks the book immediately
 */
export function useGlobalShortcuts({
  enabled,
  onFocusSearch,
  onLockBook,
}: UseGlobalShortcutsOptions): void {
  const onFocusSearchRef = useRef(onFocusSearch);
  const onLockBookRef = useRef(onLockBook);

  useLayoutEffect(() => {
    onFocusSearchRef.current = onFocusSearch;
    onLockBookRef.current = onLockBook;
  }, [onFocusSearch, onLockBook]);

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
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [enabled]);
}
