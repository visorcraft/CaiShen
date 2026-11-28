// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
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

export interface ContextMenuItem {
  readonly id: string;
  readonly kind?: "item";
  readonly label: string;
  readonly shortcut?: string;
  readonly danger?: boolean;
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
  return useContext(ContextMenuContext);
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
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok =
        typeof document.execCommand === "function" ? document.execCommand("copy") : false;
      document.body.removeChild(ta);
      return ok;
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
  if (!(el instanceof HTMLInputElement)) {
    return false;
  }
  if (el.type.toLowerCase() === "password") {
    return true;
  }
  const ac = (el.getAttribute("autocomplete") ?? "").trim().toLowerCase();
  if (ac === "current-password" || ac === "new-password") {
    return true;
  }
  return el.dataset.passwordInput === "true";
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
  onSaveBalance?: () => void | Promise<void>;
  onConfirmUnchanged?: () => void | Promise<void>;
  onClearBalance?: () => void | Promise<void>;
  onOpenDetails?: () => void;
  onEdit?: () => void;
  onOpenAttachments?: () => void;
  onOpenLogin?: (url: string) => void | Promise<void>;
  onCloseAccount?: () => void | Promise<void>;
  onReopenAccount?: () => void | Promise<void>;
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
      label: t("ctx-save-balance"),
      disabled: readOnly,
      onSelect: onSaveBalance,
    });
  }
  if (onConfirmUnchanged) {
    entries.push({
      id: "confirm-unchanged",
      label: t("ctx-confirm-unchanged"),
      disabled: readOnly,
      onSelect: onConfirmUnchanged,
    });
  }
  if (onClearBalance) {
    entries.push({
      id: "clear-unknown",
      label: t("ctx-clear-unknown"),
      disabled: readOnly || account.balance_minor === null,
      onSelect: onClearBalance,
    });
  }
  if (onEdit) {
    entries.push({
      id: "edit",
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
      label: t("ctx-close-account"),
      danger: true,
      disabled: readOnly,
      onSelect: onCloseAccount,
    });
  } else if (closed && onReopenAccount) {
    entries.push({ id: "div-lifecycle", kind: "divider" });
    entries.push({
      id: "reopen-account",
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
    const y = rect.bottom + 4;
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
          });
        } else {
          store.setMenu(null);
        }
        return;
      }

      const pageEntries = normalizeEntries(store.getPageMenuBuilder()?.() ?? []);
      if (pageEntries.length > 0) {
        store.setMenu({
          x: e.clientX,
          y: e.clientY,
          entries: pageEntries,
          kind: "page",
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
      if (ar.right > 0 && ar.right - menuWidth >= 8) {
        targetX = ar.right - menuWidth;
      } else {
        targetX = ar.left;
      }
      if (ar.bottom + 4 + menuHeight > vh - 8 && ar.top - 4 - menuHeight >= 8) {
        targetY = ar.top - menuHeight - 4;
      } else {
        targetY = ar.bottom + 4;
      }
    }
    const clampedX = Math.max(8, Math.min(targetX, Math.max(8, vw - menuWidth - 8)));
    const clampedY = Math.max(8, Math.min(targetY, Math.max(8, vh - menuHeight - 8)));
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

    const handleMouseDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      store.setMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        store.setMenu(null);
      }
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

    window.addEventListener("mousedown", handleMouseDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, { capture: true, passive: true });
    window.addEventListener("resize", handleClose);
    window.addEventListener("blur", handleClose);

    return () => {
      window.removeEventListener("mousedown", handleMouseDown, true);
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
      if (items.length === 0) {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          store.setMenu(null);
        }
        return;
      }

      const currentIndex = items.findIndex((el) => el === document.activeElement);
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
      } else if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault();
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
              store.setMenu(null);
              void Promise.resolve(entry.onSelect()).then((result) => {
                if (
                  result === true &&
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
