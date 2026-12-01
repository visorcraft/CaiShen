// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { Fragment, memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import { useDialogA11y } from "./useDialogA11y";

export interface ShortcutsModalProps {
  open: boolean;
  lockEpoch: number;
  onClose: () => void;
}

type KeyToken =
  | { kind: "key"; text: string }
  | { kind: "keyMsg"; msgId: StaticMessageId }
  | { kind: "sep"; text: string }
  | { kind: "or" };

interface ShortcutEntry {
  id: string;
  labelKey: StaticMessageId;
  keys: readonly KeyToken[];
}

interface ShortcutCategory {
  id: string;
  titleKey: StaticMessageId;
  items: readonly ShortcutEntry[];
}

function ctrlOrCmdShift(key: string): KeyToken[] {
  return [
    { kind: "key", text: "Ctrl" },
    { kind: "sep", text: "+" },
    { kind: "key", text: "Shift" },
    { kind: "sep", text: "+" },
    { kind: "key", text: key },
    { kind: "or" },
    { kind: "key", text: "Cmd" },
    { kind: "sep", text: "+" },
    { kind: "key", text: "Shift" },
    { kind: "sep", text: "+" },
    { kind: "key", text: key },
  ];
}

const SHORTCUT_CATEGORIES: readonly ShortcutCategory[] = [
  {
    id: "global",
    titleKey: "shortcuts-section-global",
    items: [
      {
        id: "global-palette",
        labelKey: "shortcuts-global-palette",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "J" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "J" },
          { kind: "or" },
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "P" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "P" },
        ],
      },
      {
        id: "global-refresh",
        labelKey: "nav-refresh",
        keys: [{ kind: "key", text: "F5" }],
      },
      {
        id: "global-search",
        labelKey: "shortcuts-global-search",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "K" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "K" },
        ],
      },
      {
        id: "global-screen-filter",
        labelKey: "shortcuts-global-screen-filter",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "F" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "F" },
        ],
      },
      {
        id: "global-sidebar",
        labelKey: "shortcuts-global-sidebar",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "B" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "B" },
        ],
      },
      { id: "global-header", labelKey: "screen-header-toggle", keys: ctrlOrCmdShift("H") },
      { id: "global-full-sheet-focus", labelKey: "full-sheet-focus-toggle", keys: ctrlOrCmdShift("Z") },
      {
        id: "global-exit-focus",
        labelKey: "shortcuts-global-exit-focus",
        keys: [{ kind: "key", text: "Esc" }],
      },
      {
        id: "global-quick-nav",
        labelKey: "shortcuts-global-quick-nav",
        keys: [
          { kind: "key", text: "Alt" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "1" },
          { kind: "sep", text: "-" },
          { kind: "key", text: "9" },
        ],
      },
      {
        id: "global-mask",
        labelKey: "shortcuts-global-mask",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "M" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "M" },
        ],
      },
      {
        id: "global-lock",
        labelKey: "shortcuts-global-lock",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "L" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "L" },
        ],
      },
      {
        id: "global-help",
        labelKey: "shortcuts-global-help",
        keys: [
          { kind: "key", text: "?" },
          { kind: "or" },
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "/" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "/" },
        ],
      },
      {
        id: "global-skip-links",
        labelKey: "shortcuts-global-skip-links",
        keys: [{ kind: "key", text: "Tab" }],
      },
    ],
  },
  {
    id: "register",
    titleKey: "shortcuts-section-register",
    items: [
      {
        id: "register-arrows",
        labelKey: "shortcuts-register-arrows",
        keys: [{ kind: "keyMsg", msgId: "shortcuts-key-arrows" }],
      },
      {
        id: "register-tab",
        labelKey: "shortcuts-register-tab",
        keys: [
          { kind: "key", text: "Tab" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Tab" },
        ],
      },
      {
        id: "register-row-ends",
        labelKey: "shortcuts-register-row-ends",
        keys: [
          { kind: "key", text: "Home" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "End" },
        ],
      },
      {
        id: "register-column-ends",
        labelKey: "shortcuts-register-column-ends",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Home" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "End" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Home" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "End" },
        ],
      },
      {
        id: "register-copy-cell",
        labelKey: "shortcuts-register-copy-cell",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "C" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "C" },
        ],
      },
      {
        id: "register-context-menu",
        labelKey: "shortcuts-register-context-menu",
        keys: [
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "F10" },
        ],
      },
      {
        id: "register-column-page",
        labelKey: "shortcuts-register-column-page",
        keys: [
          { kind: "key", text: "PageUp" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "PageDown" },
        ],
      },
      {
        id: "register-enter",
        labelKey: "shortcuts-register-enter",
        keys: [{ kind: "key", text: "Enter" }],
      },
      {
        id: "register-f2",
        labelKey: "shortcuts-register-f2",
        keys: [{ kind: "key", text: "F2" }],
      },
      {
        id: "register-shift-enter",
        labelKey: "shortcuts-register-shift-enter",
        keys: [
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Enter" },
        ],
      },
      {
        id: "register-undo",
        labelKey: "shortcuts-register-undo",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Z" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Z" },
        ],
      },
      {
        id: "register-login",
        labelKey: "shortcuts-register-login",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "O" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "O" },
        ],
      },
    ],
  },
  {
    id: "menus",
    titleKey: "shortcuts-section-menus",
    items: [
      {
        id: "details-drawer-nav",
        labelKey: "shortcuts-details-drawer-nav",
        keys: [
          { kind: "key", text: "Alt" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Up" },
          { kind: "sep", text: "/" },
          { kind: "key", text: "Alt" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Down" },
        ],
      },
      {
        id: "details-notes-save",
        labelKey: "shortcuts-details-notes-save",
        keys: [
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Enter" },
          { kind: "or" },
          { kind: "key", text: "Cmd" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Enter" },
        ],
      },
      {
        id: "register-esc",
        labelKey: "shortcuts-register-esc",
        keys: [{ kind: "key", text: "Esc" }],
      },
      {
        id: "menus-context",
        labelKey: "shortcuts-menus-context",
        keys: [
          { kind: "keyMsg", msgId: "shortcuts-key-right-click" },
          { kind: "or" },
          { kind: "key", text: "⋯" },
        ],
      },
    ],
  },
];

function buildKeySearchText(
  tokens: readonly KeyToken[],
  t: (id: StaticMessageId) => string,
): string {
  const compactParts: string[] = [];
  const spacedParts: string[] = [];
  for (const token of tokens) {
    if (token.kind === "key") {
      compactParts.push(token.text);
      spacedParts.push(token.text);
    } else if (token.kind === "keyMsg") {
      const translated = t(token.msgId);
      compactParts.push(translated);
      spacedParts.push(translated);
    } else if (token.kind === "or") {
      compactParts.push(" ");
      spacedParts.push(t("shortcuts-key-or"));
    } else {
      compactParts.push(token.text);
      spacedParts.push(token.text);
    }
  }
  return `${compactParts.join("")} ${spacedParts.join(" ")}`;
}

export const ShortcutsModal = memo(function ShortcutsModal({
  open,
  lockEpoch,
  onClose,
}: ShortcutsModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const openEpochRef = useRef<number>(lockEpoch);
  const [filterQuery, setFilterQuery] = useState("");

  const handleClearFilter = useCallback(() => {
    setFilterQuery("");
    filterInputRef.current?.focus();
  }, []);

  const handleDialogEscape = useCallback(() => {
    if (filterQuery.length > 0) {
      setFilterQuery("");
      filterInputRef.current?.focus();
      return;
    }
    onClose();
  }, [filterQuery, onClose]);

  useDialogA11y({ open, containerRef: dialogRef, onClose: handleDialogEscape });

  useLayoutEffect(() => {
    if (!open) {
      openEpochRef.current = lockEpoch;
      setFilterQuery("");
      return;
    }
    if (openEpochRef.current !== lockEpoch) {
      openEpochRef.current = lockEpoch;
      setFilterQuery("");
      onClose();
    }
  }, [open, lockEpoch, onClose]);

  const filteredCategories = useMemo(() => {
    const trimmed = filterQuery.trim().toLowerCase();
    if (!trimmed) {
      return SHORTCUT_CATEGORIES;
    }
    const terms = trimmed.split(/\s+/).filter(Boolean);
    const result: ShortcutCategory[] = [];
    for (const category of SHORTCUT_CATEGORIES) {
      const categoryTitle = t(category.titleKey);
      const matchingItems = category.items.filter((item) => {
        const haystack = `${categoryTitle} ${t(item.labelKey)} ${buildKeySearchText(item.keys, t)}`.toLowerCase();
        return terms.every((term) => haystack.includes(term));
      });
      if (matchingItems.length > 0) {
        result.push({ ...category, items: matchingItems });
      }
    }
    return result;
  }, [filterQuery, t]);

  if (!open) {
    return null;
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      data-testid="shortcuts-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-panel modal-panel--shortcuts">
        <div className="modal-header">
          <div>
            <h2 id="shortcuts-modal-title">{t("shortcuts-title")}</h2>
            <p className="field-hint">{t("shortcuts-subtitle")}</p>
          </div>
          <button type="button" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <div className="shortcuts-filter-bar">
          <input
            ref={filterInputRef}
            type="text"
            className="shortcuts-filter-input"
            data-testid="shortcuts-filter-input"
            aria-label={t("shortcuts-filter-aria")}
            placeholder={t("shortcuts-filter-placeholder")}
            value={filterQuery}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
          {filterQuery.length > 0 && (
            <button
              type="button"
              className="btn-sm"
              data-testid="shortcuts-filter-clear"
              onClick={handleClearFilter}
            >
              {t("shortcuts-filter-clear")}
            </button>
          )}
        </div>

        <div className="shortcuts-sections">
          {filteredCategories.length === 0 ? (
            <div
              className="shortcuts-empty"
              data-testid="shortcuts-filter-empty"
              role="status"
            >
              <p className="shortcuts-empty-text">{t("shortcuts-filter-empty")}</p>
              <button
                type="button"
                className="btn-sm"
                data-testid="shortcuts-filter-empty-clear"
                onClick={handleClearFilter}
              >
                {t("shortcuts-filter-clear")}
              </button>
            </div>
          ) : (
            filteredCategories.map((category) => (
              <section
                key={category.id}
                className="shortcuts-section"
                aria-labelledby={`shortcuts-section-${category.id}`}
                data-testid={`shortcuts-section-${category.id}`}
              >
                <h3
                  id={`shortcuts-section-${category.id}`}
                  className="shortcuts-section-title"
                >
                  {t(category.titleKey)}
                </h3>
                <ul className="shortcuts-list">
                  {category.items.map((item) => (
                    <li
                      key={item.id}
                      className="shortcuts-row"
                      data-testid={`shortcuts-row-${item.id}`}
                    >
                      <span className="shortcuts-desc">{t(item.labelKey)}</span>
                      <span className="shortcuts-keys">
                        {item.keys.map((token, idx) => (
                          <Fragment key={`${item.id}-${idx}`}>
                            {token.kind === "key" ? (
                              <kbd className="kbd-key">{token.text}</kbd>
                            ) : token.kind === "keyMsg" ? (
                              <kbd className="kbd-key">{t(token.msgId)}</kbd>
                            ) : token.kind === "or" ? (
                              <span className="shortcuts-key-sep">
                                {t("shortcuts-key-or")}
                              </span>
                            ) : (
                              <span className="shortcuts-key-sep" aria-hidden="true">
                                {token.text}
                              </span>
                            )}
                          </Fragment>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>

        <p className="field-hint shortcuts-footer-hint">{t("shortcuts-footer-hint")}</p>
      </div>
    </div>
  );
});
