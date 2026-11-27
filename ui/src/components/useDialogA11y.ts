import { useLayoutEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type='hidden'])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

/**
 * Tracks currently open modal/drawer containers in stacking order so that
 * when nested dialogs overlap (e.g. AttachmentsDrawer over RowDetailDrawer),
 * only the topmost dialog handles Escape and Tab focus trapping.
 */
const openDialogStack: HTMLElement[] = [];

function pushDialog(el: HTMLElement): void {
  const existing = openDialogStack.indexOf(el);
  if (existing !== -1) {
    openDialogStack.splice(existing, 1);
  }
  openDialogStack.push(el);
}

function removeDialog(el: HTMLElement | null): void {
  if (!el) return;
  const idx = openDialogStack.indexOf(el);
  if (idx !== -1) {
    openDialogStack.splice(idx, 1);
  }
}

function isTopmostDialog(el: HTMLElement): boolean {
  // Prune any detached nodes defensively.
  for (let i = openDialogStack.length - 1; i >= 0; i -= 1) {
    if (!openDialogStack[i]!.isConnected) {
      openDialogStack.splice(i, 1);
    }
  }
  return openDialogStack.length === 0 || openDialogStack[openDialogStack.length - 1] === el;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (
      el.hasAttribute("disabled") ||
      el.hasAttribute("hidden") ||
      el.getAttribute("aria-hidden") === "true" ||
      el.tabIndex < 0
    ) {
      return false;
    }
    if (el.closest("[hidden], [inert], [aria-hidden='true']")) {
      return false;
    }
    return true;
  });
}

export interface UseDialogA11yOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose?: () => void;
  allowEscape?: boolean;
}

/**
 * Reusable modal/drawer accessibility hook:
 * - Captures the invoking trigger element on open
 * - Moves initial focus inside the dialog/drawer
 * - Tracks stacking order so only the topmost open dialog intercepts Escape & Tab
 * - Traps Tab / Shift+Tab focus within the dialog/drawer
 * - Closes on Escape (when `allowEscape` is true)
 * - Restores focus to the invoking trigger element on close/unmount
 */
export function useDialogA11y({
  open,
  containerRef,
  onClose,
  allowEscape = true,
}: UseDialogA11yOptions): void {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const registeredElRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });

  useLayoutEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      const active =
        typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      previousFocusRef.current = active;

      const container = containerRef.current;
      if (container) {
        registeredElRef.current = container;
        pushDialog(container);
        if (!active || !container.contains(active)) {
          const focusables = getFocusableElements(container);
          if (focusables.length > 0) {
            focusables[0]!.focus();
          } else {
            container.focus();
          }
        }
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      removeDialog(registeredElRef.current);
      registeredElRef.current = null;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    }
  }, [open, containerRef]);

  // Restore focus & clean stack if the dialog component itself unmounts while open.
  useLayoutEffect(() => {
    return () => {
      removeDialog(registeredElRef.current);
      registeredElRef.current = null;
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (prev && prev.isConnected) {
          prev.focus();
        }
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || typeof document === "undefined") {
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container || !isTopmostDialog(container)) {
        return;
      }

      if (e.key === "Escape" && allowEscape && onCloseRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === "Tab") {
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!active || active === last || !container.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open, containerRef, allowEscape]);
}
