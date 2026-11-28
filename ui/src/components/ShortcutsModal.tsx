// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { Fragment, memo, useLayoutEffect, useRef } from "react";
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
          { kind: "key", text: "Ctrl" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "Shift" },
          { kind: "sep", text: "+" },
          { kind: "key", text: "P" },
        ],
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
        id: "register-enter",
        labelKey: "shortcuts-register-enter",
        keys: [{ kind: "key", text: "Enter" }],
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
        id: "register-esc",
        labelKey: "shortcuts-register-esc",
        keys: [{ kind: "key", text: "Esc" }],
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

export const ShortcutsModal = memo(function ShortcutsModal({
  open,
  lockEpoch,
  onClose,
}: ShortcutsModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openEpochRef = useRef<number>(lockEpoch);

  useDialogA11y({ open, containerRef: dialogRef, onClose });

  useLayoutEffect(() => {
    if (!open) {
      openEpochRef.current = lockEpoch;
      return;
    }
    if (openEpochRef.current !== lockEpoch) {
      openEpochRef.current = lockEpoch;
      onClose();
    }
  }, [open, lockEpoch, onClose]);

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

        <div className="shortcuts-sections">
          {SHORTCUT_CATEGORIES.map((category) => (
            <section
              key={category.id}
              className="shortcuts-section"
              aria-labelledby={`shortcuts-section-${category.id}`}
            >
              <h3
                id={`shortcuts-section-${category.id}`}
                className="shortcuts-section-title"
              >
                {t(category.titleKey)}
              </h3>
              <ul className="shortcuts-list">
                {category.items.map((item) => (
                  <li key={item.id} className="shortcuts-row">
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
          ))}
        </div>

        <p className="field-hint shortcuts-footer-hint">{t("shortcuts-footer-hint")}</p>
      </div>
    </div>
  );
});
