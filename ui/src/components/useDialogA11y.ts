// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useLayoutEffect, useRef, type RefObject } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not(:disabled)",
  "input:not(:disabled):not([type='hidden'])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

const PRIMARY_INPUT_SELECTOR = [
  "input:not(:disabled):not([type='hidden']):not([type='checkbox']):not([type='radio']):not([type='file'])",
  "select:not(:disabled)",
  "textarea:not(:disabled)",
].join(", ");

const SUBMIT_BUTTON_SELECTOR =
  "button[type='submit'], button:not([type]), input[type='submit']";

/**
 * Tracks currently open modal/drawer containers in stacking order so that
 * when nested dialogs overlap (e.g. AttachmentsDrawer over RowDetailDrawer),
 * only the topmost dialog handles Escape, Ctrl/Cmd+Enter, and Tab focus trapping.
 */
const openDialogStack: HTMLElement[] = [];

function pruneDetachedDialogs(): void {
  for (let i = openDialogStack.length - 1; i >= 0; i -= 1) {
    if (!openDialogStack[i]!.isConnected) {
      openDialogStack.splice(i, 1);
    }
  }
}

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
  pruneDetachedDialogs();
  return openDialogStack.length === 0 || openDialogStack[openDialogStack.length - 1] === el;
}

function isElementFocusable(el: HTMLElement): boolean {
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
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    isElementFocusable,
  );
}

function firstFocusable(container: HTMLElement, selector: string): HTMLElement | undefined {
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).find(isElementFocusable);
}

function getInitialFocusTarget(
  container: HTMLElement,
  autoFocusInput: boolean,
): HTMLElement {
  if (autoFocusInput) {
    const explicit = firstFocusable(container, "[data-autofocus='true']");
    if (explicit) {
      return explicit;
    }

    const primaryInput = firstFocusable(container, PRIMARY_INPUT_SELECTOR);
    if (primaryInput) {
      return primaryInput;
    }

    const primaryAction = firstFocusable(
      container,
      "button.btn-primary:not(.btn-danger):not(:disabled)",
    );
    if (primaryAction) {
      return primaryAction;
    }
  }

  const focusables = getFocusableElements(container);
  return focusables[0] ?? container;
}

function restoreFocusSafely(prev: HTMLElement | null): void {
  if (!prev || !prev.isConnected || !isElementFocusable(prev)) {
    return;
  }
  pruneDetachedDialogs();
  if (openDialogStack.length > 0) {
    const topDialog = openDialogStack[openDialogStack.length - 1]!;
    if (!topDialog.contains(prev)) {
      return;
    }
  }
  prev.focus();
}

function resolveTargetForm(
  container: HTMLElement,
  eventTarget: EventTarget | null,
): HTMLFormElement | null {
  const targetEl = eventTarget instanceof HTMLElement ? eventTarget : null;
  if (targetEl && container.contains(targetEl)) {
    const closestForm = targetEl.closest("form");
    if (closestForm && container.contains(closestForm)) {
      return closestForm;
    }
  }
  const forms = container.querySelectorAll<HTMLFormElement>("form");
  return forms.length === 1 ? forms[0]! : null;
}

export interface UseDialogA11yOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  onClose?: () => void;
  allowEscape?: boolean;
  /**
   * When true (default), focuses `[data-autofocus="true"]` or the first
   * non-disabled editable input/select/textarea inside the dialog on open,
   * falling back to the primary non-destructive action button or first
   * focusable element. Set to false for inspection drawers that should keep
   * initial focus on the first focusable header control.
   */
  autoFocusInput?: boolean;
  /**
   * When true (default), pressing Ctrl+Enter or Cmd+Enter inside the topmost
   * dialog submits the active (or sole) `<form>` while respecting `aria-busy`
   * and disabled submit buttons.
   */
  enableModEnterSubmit?: boolean;
}

/**
 * Reusable modal/drawer accessibility and keyboard ergonomics hook:
 * - Captures the invoking trigger element on open
 * - Moves initial focus to the primary editable input (or fallback control)
 * - Tracks stacking order so only the topmost open dialog intercepts Escape,
 *   Ctrl/Cmd+Enter form submission, and Tab focus trapping
 * - Traps Tab / Shift+Tab focus within the dialog/drawer
 * - Closes on Escape (when `allowEscape` is true)
 * - Restores focus safely to the invoking trigger element on close/unmount
 *   without stealing focus from a higher-priority dialog such as LockCurtain
 */
export function useDialogA11y({
  open,
  containerRef,
  onClose,
  allowEscape = true,
  autoFocusInput = true,
  enableModEnterSubmit = true,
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
          getInitialFocusTarget(container, autoFocusInput).focus();
        }
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      removeDialog(registeredElRef.current);
      registeredElRef.current = null;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      restoreFocusSafely(prev);
    }
  }, [open, containerRef, autoFocusInput]);

  // Restore focus & clean stack if the dialog component itself unmounts while open.
  useLayoutEffect(() => {
    return () => {
      removeDialog(registeredElRef.current);
      registeredElRef.current = null;
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        restoreFocusSafely(prev);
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

      if (
        enableModEnterSubmit &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key === "Enter" &&
        !e.defaultPrevented
      ) {
        const form = resolveTargetForm(container, e.target);
        if (form) {
          if (form.getAttribute("aria-busy") === "true") {
            e.preventDefault();
            return;
          }
          const submitBtn =
            form.querySelector<HTMLButtonElement | HTMLInputElement>(SUBMIT_BUTTON_SELECTOR);
          if (submitBtn && submitBtn.disabled) {
            e.preventDefault();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          if (typeof form.requestSubmit === "function") {
            if (submitBtn) {
              form.requestSubmit(submitBtn);
            } else {
              form.requestSubmit();
            }
          } else {
            form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
          }
          return;
        }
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
  }, [open, containerRef, allowEscape, enableModEnterSubmit]);
}
