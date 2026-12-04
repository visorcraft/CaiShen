// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { defaultCurrencyScale } from "@/i18n/format";
import type { AccountRowDto, MinorUnitsString } from "@/ipc/types";
import { isClosedOnDate } from "./StatusFilterBar";
import { useToast } from "./ToastProvider";
import { useLedgerReadOnly } from "./LedgerWriteControls";

export interface ContextMenuItem {
  readonly id: string;
  readonly kind?: "item";
  readonly label: string;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly requiresWrite?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void | boolean | Promise<void | boolean>;
}

export interface ContextMenuDivider {
  readonly id: string;
  readonly kind: "divider";
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuDivider;

export type PageContextMenuBuilder = () => readonly ContextMenuEntry[];

export interface OpenContextMenuOptions {
  /**
   * When true (default), right-clicking directly inside a text `<input>` or `<textarea>`
   * defers to the native-style text Edit context menu (Cut / Copy / Paste / Select all)
   * instead of replacing it with the enclosing row menu.
   */
  allowEditableFallback?: boolean;
}

export interface ContextMenuController {
  openContextMenu: (
    e: ReactMouseEvent | MouseEvent,
    entries: readonly ContextMenuEntry[],
    options?: OpenContextMenuOptions,
  ) => void;
  openContextMenuAt: (
    x: number,
    y: number,
    entries: readonly ContextMenuEntry[],
  ) => void;
  openMenuAtElement: (
    anchor: HTMLElement,
    entries: readonly ContextMenuEntry[],
  ) => void;
  closeContextMenu: () => void;
  setPageMenuBuilder: (builder: PageContextMenuBuilder | null) => void;
}

const NOOP_CONTROLLER: ContextMenuController = {
  openContextMenu: () => {},
  openContextMenuAt: () => {},
  openMenuAtElement: () => {},
  closeContextMenu: () => {},
  setPageMenuBuilder: () => {},
};

const ContextMenuContext = createContext<ContextMenuController>(NOOP_CONTROLLER);

export function useContextMenu(): ContextMenuController {
  const controller = useContext(ContextMenuContext);
  const readOnly = useLedgerReadOnly();
  return useMemo(() => {
    if (!readOnly) return controller;
    const disableWriteItems = (entries: readonly ContextMenuEntry[]) =>
      entries.map((entry) => entry.kind !== "divider" && entry.requiresWrite
        ? { ...entry, disabled: true }
        : entry);
    return {
      ...controller,
      openContextMenu: (event, entries, options) =>
        controller.openContextMenu(event, disableWriteItems(entries), options),
      openContextMenuAt: (x, y, entries) =>
        controller.openContextMenuAt(x, y, disableWriteItems(entries)),
      openMenuAtElement: (anchor, entries) =>
        controller.openMenuAtElement(anchor, disableWriteItems(entries)),
      setPageMenuBuilder: (builder) =>
        controller.setPageMenuBuilder(builder && (() => disableWriteItems(builder()))),
    };
  }, [controller, readOnly]);
}

/**
 * Registers the active page-level fallback context menu (used when the user
 * right-clicks empty page background, headers, or non-row cards).
 */
export function usePageContextMenu(builder: PageContextMenuBuilder | null): void {
  const { setPageMenuBuilder } = useContextMenu();
  useEffect(() => {
    setPageMenuBuilder(builder);
    return () => {
      setPageMenuBuilder(null);
    };
  }, [builder, setPageMenuBuilder]);
}

/**
 * Copies plain text to the OS clipboard with a textarea execCommand fallback.
 */
export async function copyPlainText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }
  try {
    if (typeof document !== "undefined") {
      const active = document.activeElement;
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      try {
        ta.select();
        return typeof document.execCommand === "function" && document.execCommand("copy");
      } finally {
        ta.remove();
        if (active instanceof HTMLElement && active.isConnected && document.activeElement === document.body) {
          active.focus({ preventScroll: true });
        }
      }
    }
  } catch {
    return false;
  }
  return false;
}

function isTextEditableElement(
  target: EventTarget | null,
): target is HTMLInputElement | HTMLTextAreaElement {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target instanceof HTMLTextAreaElement) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    const type = (target.type || "text").toLowerCase();
    return (
      type === "text" ||
      type === "search" ||
      type === "url" ||
      type === "email" ||
      type === "tel" ||
      type === "number" ||
      type === "password" ||
      type === "date"
    );
  }
  return false;
}

function isPasswordInput(el: HTMLInputElement | HTMLTextAreaElement): boolean {
  // Secret textareas use data-password-input / password autocomplete and must
  // be classified before the input-only type check. Ordinary note textareas
  // fail every check and keep Cut / Copy.
  if (el.dataset.passwordInput === "true") {
    return true;
  }
  const ac = (el.getAttribute("autocomplete") ?? "").trim().toLowerCase();
  if (ac === "current-password" || ac === "new-password") {
    return true;
  }
  if (!(el instanceof HTMLInputElement)) {
    return false;
  }
  return el.type.toLowerCase() === "password";
}

function getSelectionBounds(
  el: HTMLInputElement | HTMLTextAreaElement,
): { start: number; end: number } | null {
  try {
    if (typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
      return { start: el.selectionStart, end: el.selectionEnd };
    }
  } catch {
    // Some input types (e.g. number) throw on selectionStart in certain browsers.
  }
  return null;
}

function getSelectedEditableText(el: HTMLInputElement | HTMLTextAreaElement): string {
  const bounds = getSelectionBounds(el);
  if (bounds) {
    return el.value.slice(bounds.start, bounds.end);
  }
  if (typeof window !== "undefined") {
    return window.getSelection()?.toString() ?? "";
  }
  return "";
}

function replaceEditableSelection(
  el: HTMLInputElement | HTMLTextAreaElement,
  replacement: string,
): void {
  const bounds = getSelectionBounds(el);
  const start = bounds ? bounds.start : el.value.length;
  const end = bounds ? bounds.end : el.value.length;
  const nextValue = el.value.slice(0, start) + replacement + el.value.slice(end);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (nativeSetter) {
    nativeSetter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  try {
    const nextCaret = start + replacement.length;
    el.setSelectionRange(nextCaret, nextCaret);
  } catch {
    // Ignore on input types without selection range support.
  }
}

export function normalizeContextMenuEntries(
  entries: readonly ContextMenuEntry[],
): ContextMenuEntry[] {
  const cleaned: ContextMenuEntry[] = [];
  for (const entry of entries) {
    if (entry.kind === "divider") {
      if (cleaned.length === 0) {
        continue;
      }
      if (cleaned[cleaned.length - 1]?.kind === "divider") {
        continue;
      }
      cleaned.push(entry);
    } else {
      cleaned.push(entry);
    }
  }
  while (cleaned.length > 0 && cleaned[cleaned.length - 1]?.kind === "divider") {
    cleaned.pop();
  }
  return cleaned;
}

const normalizeEntries = normalizeContextMenuEntries;

type TranslateFn = ReturnType<typeof useI18n>["t"];

export interface BuildAccountContextMenuOptions {
  account: AccountRowDto;
  today?: string;
  readOnly?: boolean;
  maskAmounts?: boolean;
  formatMoney: (
    minor: MinorUnitsString | null | undefined,
    currency: string,
    scale: number,
  ) => string;
  t: TranslateFn;
  onSaveBalance?: () => void | boolean | Promise<void | boolean>;
  onConfirmUnchanged?: () => void | boolean | Promise<void | boolean>;
  onClearBalance?: () => void | boolean | Promise<void | boolean>;
  onOpenDetails?: () => void;
  onEdit?: () => void;
  onOpenAttachments?: () => void;
  onOpenLogin?: (url: string) => void | boolean | Promise<void | boolean>;
  onCloseAccount?: () => void | boolean | Promise<void | boolean>;
  onReopenAccount?: () => void | boolean | Promise<void | boolean>;
}

/**
 * Shared builder producing consistent right-click menu entries for account rows
 * across RegisterGrid, NeedsReview, and every account Boxes/Spreadsheet screen.
 */
export function buildAccountContextMenuEntries({
  account,
  today,
  readOnly = false,
  maskAmounts = false,
  formatMoney,
  t,
  onSaveBalance,
  onConfirmUnchanged,
  onClearBalance,
  onOpenDetails,
  onEdit,
  onOpenAttachments,
  onOpenLogin,
  onCloseAccount,
  onReopenAccount,
}: BuildAccountContextMenuOptions): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [];
  const scale = account.currency_scale ?? defaultCurrencyScale(account.currency);
  const closed = isClosedOnDate(account.closed_on, today);

  if (onSaveBalance) {
    entries.push({
      id: "save-balance",
      requiresWrite: true,
      label: t("ctx-save-balance"),
      disabled: readOnly,
      onSelect: onSaveBalance,
    });
  }
  if (onConfirmUnchanged) {
    entries.push({
      id: "confirm-unchanged",
      requiresWrite: true,
      label: t("ctx-confirm-unchanged"),
      disabled: readOnly,
      onSelect: onConfirmUnchanged,
    });
  }
  if (onClearBalance) {
    entries.push({
      id: "clear-unknown",
      requiresWrite: true,
      label: t("ctx-clear-unknown"),
      disabled: readOnly || account.balance_minor === null,
      onSelect: onClearBalance,
    });
  }
  if (onEdit) {
    entries.push({
      id: "edit",
      requiresWrite: true,
      label: t("ctx-edit"),
      onSelect: onEdit,
    });
  }
  if (onOpenDetails) {
    entries.push({
      id: "open-details",
      label: t("ctx-open-details"),
      onSelect: onOpenDetails,
    });
  }
  if (onOpenAttachments) {
    entries.push({
      id: "attachments",
      label: t("ctx-attachments"),
      onSelect: onOpenAttachments,
    });
  }
  if (account.login_url && onOpenLogin) {
    const url = account.login_url;
    entries.push({
      id: "open-login",
      label: t("ctx-open-login"),
      onSelect: () => onOpenLogin(url),
    });
  }

  entries.push({ id: "div-copy", kind: "divider" });

  entries.push({
    id: "copy-account-name",
    label: t("ctx-copy-account-name"),
    onSelect: () => copyPlainText(account.name),
  });
  entries.push({
    id: "copy-balance",
    label: t("ctx-copy-balance"),
    disabled: maskAmounts || account.balance_minor === null,
    onSelect: () => {
      if (maskAmounts || account.balance_minor === null) {
        return false;
      }
      return copyPlainText(formatMoney(account.balance_minor, account.currency, scale));
    },
  });

  if (!closed && onCloseAccount) {
    entries.push({ id: "div-lifecycle", kind: "divider" });
    entries.push({
      id: "close-account",
      requiresWrite: true,
      label: t("ctx-close-account"),
      danger: true,
      disabled: readOnly,
      onSelect: onCloseAccount,
    });
  } else if (closed && onReopenAccount) {
    entries.push({ id: "div-lifecycle", kind: "divider" });
    entries.push({
      id: "reopen-account",
      requiresWrite: true,
      label: t("ctx-reopen-account"),
      disabled: readOnly,
      onSelect: onReopenAccount,
    });
  }

  return normalizeEntries(entries);
}

interface AnchorRect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

interface OpenMenuState {
  readonly x: number;
  readonly y: number;
  readonly anchorRect?: AnchorRect;
  readonly entries: readonly ContextMenuEntry[];
  readonly kind: "custom" | "editable" | "page";
  /** Element to restore on Escape or a non-navigating action. Never React state. */
  readonly returnFocusTarget: HTMLElement | null;
}

const TYPEAHEAD_WINDOW_MS = 500;
const MENU_VIEWPORT_MARGIN_PX = 8;
const MENU_ANCHOR_GAP_PX = 4;

function isUsableFocusTarget(el: HTMLElement | null): el is HTMLElement {
  if (!el || el === document.body || el === document.documentElement) {
    return false;
  }
  if (el.closest("[data-testid='context-menu']")) {
    return false;
  }
  return true;
}

function captureInvokeFocus(
  e: ReactMouseEvent | MouseEvent,
): HTMLElement | null {
  const active =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (isUsableFocusTarget(active)) {
    return active;
  }
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (target) {
    if (isTextEditableElement(target)) {
      return target;
    }
    const closest = target.closest<HTMLElement>(
      "button, a[href], input, select, textarea, [role='row'], tr, [tabindex]:not([tabindex='-1'])",
    );
    if (isUsableFocusTarget(closest)) {
      return closest;
    }
  }
  const current = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
  return isUsableFocusTarget(current) ? current : null;
}

function captureActiveFocus(): HTMLElement | null {
  const active =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  return isUsableFocusTarget(active) ? active : null;
}

function higherPriorityOwnsFocus(): boolean {
  const active = document.activeElement;
  if (!(active instanceof Element)) {
    return false;
  }
  if (active.closest("[data-testid='lock-privacy-curtain']")) {
    return true;
  }
  if (active.closest("[role='dialog'][aria-modal='true']")) {
    return true;
  }
  return false;
}

/**
 * Restore focus only when the invocation target is still connected and nothing
 * else (dialog, lock curtain, or an action-chosen control) already owns focus.
 */
function restoreReturnFocus(target: HTMLElement | null, menuEl: HTMLElement | null): void {
  if (!target || !target.isConnected || !document.contains(target)) {
    return;
  }
  if (!isUsableFocusTarget(target)) {
    return;
  }
  if (higherPriorityOwnsFocus()) {
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== target) {
    const insideMenu = menuEl != null && (active === menuEl || menuEl.contains(active));
    const focusLost =
      active === document.body ||
      active === document.documentElement ||
      insideMenu ||
      !active.isConnected;
    if (!focusLost) {
      return;
    }
  }
  target.focus();
}

function menuItemLabel(item: HTMLElement): string {
  const label = item.querySelector(".context-menu-item-label");
  return (label?.textContent ?? item.textContent ?? "").trim().toLocaleLowerCase();
}

interface ContextMenuStore {
  readonly controller: ContextMenuController;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => OpenMenuState | null;
  setMenu: (next: OpenMenuState | null) => void;
  getPageMenuBuilder: () => PageContextMenuBuilder | null;
  markEventHandled: (e: Event) => void;
  isEventHandled: (e: Event) => boolean;
}

function createContextMenuStore(): ContextMenuStore {
  let menu: OpenMenuState | null = null;
  let pageMenuBuilder: PageContextMenuBuilder | null = null;
  const handledEvents = new WeakSet<Event>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const setMenu = (next: OpenMenuState | null) => {
    if (menu === next) {
      return;
    }
    menu = next;
    emit();
  };

  // Lock, disconnect, navigation, and purgeBookMemory call this synchronously.
  // Drop the menu and its returnFocusTarget without restoring focus.
  const closeContextMenu = () => {
    setMenu(null);
  };

  const setPageMenuBuilder = (builder: PageContextMenuBuilder | null) => {
    pageMenuBuilder = builder;
  };

  const openContextMenu = (
    e: ReactMouseEvent | MouseEvent,
    entries: readonly ContextMenuEntry[],
    options?: OpenContextMenuOptions,
  ) => {
    const allowEditableFallback = options?.allowEditableFallback ?? true;
    if (allowEditableFallback && isTextEditableElement(e.target)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const nativeEvent = "nativeEvent" in e ? e.nativeEvent : e;
    handledEvents.add(nativeEvent);

    const normalized = normalizeEntries(entries);
    if (normalized.length === 0) {
      setMenu(null);
      return;
    }
    setMenu({
      x: e.clientX,
      y: e.clientY,
      entries: normalized,
      kind: "custom",
      returnFocusTarget: captureInvokeFocus(e),
    });
  };

  const openContextMenuAt = (x: number, y: number, entries: readonly ContextMenuEntry[]) => {
    const normalized = normalizeEntries(entries);
    if (normalized.length === 0) {
      setMenu(null);
      return;
    }
    setMenu({
      x,
      y,
      entries: normalized,
      kind: "custom",
      returnFocusTarget: captureActiveFocus(),
    });
  };

  const openMenuAtElement = (anchor: HTMLElement, entries: readonly ContextMenuEntry[]) => {
    const normalized = normalizeEntries(entries);
    if (normalized.length === 0) {
      setMenu(null);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const x = rect.left;
    const y = rect.bottom + MENU_ANCHOR_GAP_PX;
    setMenu({
      x,
      y,
      anchorRect: {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
      },
      entries: normalized,
      kind: "custom",
      returnFocusTarget: anchor,
    });
  };

  const controller: ContextMenuController = {
    openContextMenu,
    openContextMenuAt,
    openMenuAtElement,
    closeContextMenu,
    setPageMenuBuilder,
  };

  return {
    controller,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => menu,
    setMenu,
    getPageMenuBuilder: () => pageMenuBuilder,
    markEventHandled: (e) => {
      handledEvents.add(e);
    },
    isEventHandled: (e) => handledEvents.has(e),
  };
}

const ContextMenuOverlay = memo(function ContextMenuOverlay({
  store,
}: {
  store: ContextMenuStore;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const menu = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [clampedPos, setClampedPos] = useState<{
    menu: OpenMenuState;
    x: number;
    y: number;
  } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuStateRef = useRef<OpenMenuState | null>(null);
  const typeaheadRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  menuStateRef.current = menu;

  const buildEditableMenuEntries = useCallback(
    (el: HTMLInputElement | HTMLTextAreaElement): ContextMenuEntry[] => {
      const isPassword = isPasswordInput(el);
      const isReadOnly = el.readOnly || el.disabled;
      const selected = isPassword ? "" : getSelectedEditableText(el);
      const hasSelection = !isPassword && selected.length > 0;

      return normalizeEntries([
        {
          id: "edit-cut",
          label: t("ctx-cut"),
          disabled: isPassword || isReadOnly || !hasSelection,
          onSelect: async () => {
            if (isPassword) {
              return;
            }
            el.focus();
            await copyPlainText(selected);
            const before = el.value;
            const didExec =
              typeof document.execCommand === "function" && document.execCommand("cut");
            if (!didExec || el.value === before) {
              replaceEditableSelection(el, "");
            }
          },
        },
        {
          id: "edit-copy",
          label: t("ctx-copy"),
          disabled: isPassword || !hasSelection,
          onSelect: async () => {
            if (isPassword) {
              return;
            }
            el.focus();
            const ok = await copyPlainText(selected);
            if (ok) {
              pushToast({ kind: "success", text: t("toast-copied") });
            }
          },
        },
        {
          id: "edit-paste",
          label: t("ctx-paste"),
          disabled: isReadOnly,
          onSelect: async () => {
            el.focus();
            try {
              if (typeof navigator !== "undefined" && navigator.clipboard?.readText) {
                const clipText = await navigator.clipboard.readText();
                if (typeof clipText === "string") {
                  replaceEditableSelection(el, clipText);
                  return;
                }
              }
            } catch {
              // Fall back to execCommand below.
            }
            try {
              if (typeof document.execCommand === "function") {
                document.execCommand("paste");
              }
            } catch {
              // Ignore unsupported execCommand paste.
            }
          },
        },
        { id: "edit-div", kind: "divider" },
        {
          id: "edit-select-all",
          label: t("ctx-select-all"),
          disabled: el.disabled || el.value.length === 0,
          onSelect: () => {
            el.focus();
            el.select();
          },
        },
      ]);
    },
    [pushToast, t],
  );

  // Global contextmenu interception: ALWAYS suppress WebKitGTK's default Back/Forward/Stop/Reload menu.
  useEffect(() => {
    const handleDocumentContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      if (store.isEventHandled(e)) {
        return;
      }

      if (isTextEditableElement(e.target)) {
        const editEntries = buildEditableMenuEntries(e.target);
        if (editEntries.length > 0) {
          store.setMenu({
            x: e.clientX,
            y: e.clientY,
            entries: editEntries,
            kind: "editable",
            returnFocusTarget: e.target,
          });
        } else {
          store.setMenu(null);
        }
        return;
      }

      const pageEntries = normalizeEntries(store.getPageMenuBuilder()?.() ?? []);
      if (pageEntries.length > 0) {
        const active =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        store.setMenu({
          x: e.clientX,
          y: e.clientY,
          entries: pageEntries,
          kind: "page",
          returnFocusTarget: isUsableFocusTarget(active) ? active : null,
        });
      } else {
        store.setMenu(null);
      }
    };

    document.addEventListener("contextmenu", handleDocumentContextMenu);
    return () => {
      document.removeEventListener("contextmenu", handleDocumentContextMenu);
    };
  }, [buildEditableMenuEntries, store]);

  // Viewport clamping & initial focus when the menu mounts or updates.
  useLayoutEffect(() => {
    typeaheadRef.current = { text: "", at: 0 };
    if (!menu || !menuRef.current) {
      return;
    }
    const el = menuRef.current;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const menuWidth = rect.width > 0 ? rect.width : 220;
    const menuHeight = rect.height > 0 ? rect.height : 200;
    let targetX = menu.x;
    let targetY = menu.y;
    if (menu.anchorRect) {
      const ar = menu.anchorRect;
      // Right-align beneath anchor when it fits comfortably in the viewport (ideal for right-edge Actions buttons).
      if (ar.right > 0 && ar.right - menuWidth >= MENU_VIEWPORT_MARGIN_PX) {
        targetX = ar.right - menuWidth;
      } else {
        targetX = ar.left;
      }
      if (
        ar.bottom + MENU_ANCHOR_GAP_PX + menuHeight > vh - MENU_VIEWPORT_MARGIN_PX &&
        ar.top - MENU_ANCHOR_GAP_PX - menuHeight >= MENU_VIEWPORT_MARGIN_PX
      ) {
        targetY = ar.top - menuHeight - MENU_ANCHOR_GAP_PX;
      } else {
        targetY = ar.bottom + MENU_ANCHOR_GAP_PX;
      }
    }
    const clampedX = Math.max(
      MENU_VIEWPORT_MARGIN_PX,
      Math.min(targetX, Math.max(MENU_VIEWPORT_MARGIN_PX, vw - menuWidth - MENU_VIEWPORT_MARGIN_PX)),
    );
    const clampedY = Math.max(
      MENU_VIEWPORT_MARGIN_PX,
      Math.min(targetY, Math.max(MENU_VIEWPORT_MARGIN_PX, vh - menuHeight - MENU_VIEWPORT_MARGIN_PX)),
    );
    if (clampedX !== menu.x || clampedY !== menu.y) {
      setClampedPos({ menu, x: clampedX, y: clampedY });
    }

    const firstEnabled = el.querySelector<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    );
    if (firstEnabled) {
      firstEnabled.focus();
    } else {
      el.focus();
    }
  }, [menu]);

  // Dismiss on Escape, outside click, scroll, resize, or window blur.
  useEffect(() => {
    if (!menu) {
      return;
    }

    const dismissWithoutRestore = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      // Outside press and scroll close the menu but must not steal the focus
      // the user just moved onto the clicked control.
      store.setMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") {
        return;
      }
      e.preventDefault();
      const target = menu.returnFocusTarget;
      store.setMenu(null);
      restoreReturnFocus(target, menuRef.current);
    };

    const handleScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      store.setMenu(null);
    };

    const handleClose = () => {
      store.setMenu(null);
    };

    window.addEventListener("mousedown", dismissWithoutRestore, true);
    window.addEventListener("pointerdown", dismissWithoutRestore, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", handleClose);
    window.addEventListener("blur", handleClose);

    return () => {
      window.removeEventListener("mousedown", dismissWithoutRestore, true);
      window.removeEventListener("pointerdown", dismissWithoutRestore, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleClose);
      window.removeEventListener("blur", handleClose);
    };
  }, [menu, store]);

  const handleMenuKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLDivElement>) => {
      const container = menuRef.current;
      if (!container) {
        return;
      }
      const items = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)'),
      );
      const currentIndex = items.findIndex((el) => el === document.activeElement);
      const printable =
        e.key.length === 1 &&
        e.key !== " " &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey;
      if (printable && items.length > 0) {
        e.preventDefault();
        const now = Date.now();
        const prev = typeaheadRef.current;
        const ch = e.key.toLocaleLowerCase();
        const fresh = prev.text.length === 0 || now - prev.at > TYPEAHEAD_WINDOW_MS;
        const repeatedSingle = !fresh && prev.text === ch;
        const query = fresh || repeatedSingle ? ch : `${prev.text}${ch}`;
        const startAtNext = fresh || repeatedSingle;
        typeaheadRef.current = { text: query, at: now };
        const origin = currentIndex < 0 ? 0 : currentIndex;
        const start = startAtNext ? (origin + 1) % items.length : origin;
        for (let step = 0; step < items.length; step += 1) {
          const idx = (start + step) % items.length;
          const candidate = items[idx];
          if (candidate && menuItemLabel(candidate).startsWith(query)) {
            candidate.focus();
            break;
          }
        }
        return;
      }

      if (items.length === 0) {
        if (e.key === "Escape") {
          e.preventDefault();
          const target = menuStateRef.current?.returnFocusTarget ?? null;
          store.setMenu(null);
          restoreReturnFocus(target, menuRef.current);
        } else if (e.key === "Tab") {
          store.setMenu(null);
        }
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        items[next]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev =
          currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
        items[prev]?.focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        items[0]?.focus();
      } else if (e.key === "End") {
        e.preventDefault();
        items[items.length - 1]?.focus();
      } else if (e.key === "Escape") {
        e.preventDefault();
        const target = menuStateRef.current?.returnFocusTarget ?? null;
        store.setMenu(null);
        restoreReturnFocus(target, menuRef.current);
      } else if (e.key === "Tab") {
        // Leave default Tab traversal alone. Do not trap focus and do not
        // pull it back to the invocation target.
        store.setMenu(null);
      } else if ((e.key === "Enter" || e.key === " ") && currentIndex >= 0) {
        e.preventDefault();
        items[currentIndex]?.click();
      }
    },
    [store],
  );

  if (!menu) {
    return null;
  }

  const posX = clampedPos?.menu === menu ? clampedPos.x : menu.x;
  const posY = clampedPos?.menu === menu ? clampedPos.y : menu.y;

  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      tabIndex={-1}
      aria-label={t("ctx-menu-label")}
      data-testid="context-menu"
      data-menu-kind={menu.kind}
      style={{ left: `${posX}px`, top: `${posY}px` }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        store.markEventHandled(e.nativeEvent);
      }}
    >
      {menu.entries.map((entry) => {
        if (entry.kind === "divider") {
          return (
            <div
              key={entry.id}
              role="separator"
              className="context-menu-divider"
            />
          );
        }
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={
              entry.danger
                ? "context-menu-item context-menu-item--danger"
                : "context-menu-item"
            }
            disabled={entry.disabled}
            data-testid={`ctx-item-${entry.id}`}
            onClick={() => {
              if (entry.disabled) {
                return;
              }
              const returnTarget = menu.returnFocusTarget;
              store.setMenu(null);
              let result: void | boolean | Promise<void | boolean>;
              try {
                result = entry.onSelect();
              } finally {
                restoreReturnFocus(returnTarget, menuRef.current);
              }
              void Promise.resolve(result).then((resolved) => {
                if (
                  resolved === true &&
                  (entry.id === "copy-account-name" || entry.id === "copy-balance")
                ) {
                  pushToast({ kind: "success", text: t("toast-copied") });
                }
              });
            }}
          >
            <span className="context-menu-item-label">{entry.label}</span>
            {entry.shortcut && (
              <kbd
                className="context-menu-shortcut context-menu-item-shortcut mono-num"
                aria-hidden="true"
              >
                {entry.shortcut}
              </kbd>
            )}
          </button>
        );
      })}
    </div>
  );
});

export interface ContextMenuProviderProps {
  children: ReactNode;
}

export function ContextMenuProvider({ children }: ContextMenuProviderProps) {
  const storeRef = useRef<ContextMenuStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createContextMenuStore();
  }
  const store = storeRef.current;

  return (
    <ContextMenuContext.Provider value={store.controller}>
      {children}
      <ContextMenuOverlay store={store} />
    </ContextMenuContext.Provider>
  );
}
