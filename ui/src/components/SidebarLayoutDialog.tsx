// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { useRef, useState } from "react";
import { moveSidebarEntry, normalizeSidebarLayout, sidebarEntryGroup, sidebarEntryLabel } from "@/hooks/appNav";
import { useI18n } from "@/i18n/I18nProvider";
import { normalizeIpcError } from "@/ipc/client";
import { useDialogA11y } from "./useDialogA11y";

interface DropTarget {
  entry: string;
  after: boolean;
}

function targetAt(row: Element | null, y: number): DropTarget | null {
  const entry = row?.getAttribute("data-sidebar-entry");
  if (!row || !entry) return null;
  const bounds = row.getBoundingClientRect();
  return { entry, after: y >= bounds.top + bounds.height / 2 };
}

function touchTarget(x: number, y: number): DropTarget | null {
  const row = document.elementFromPoint(x, y)?.closest("[data-sidebar-entry]") ?? null;
  return targetAt(row, y);
}

interface SidebarLayoutDialogProps {
  initialLayout: readonly string[];
  isMobile?: boolean;
  onClose: () => void;
  onSave: (layout: string[]) => Promise<void>;
}

export function SidebarLayoutDialog({ initialLayout, isMobile, onClose, onSave }: SidebarLayoutDialogProps) {
  const { t, formatError } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const dragEntry = useRef<string | null>(null);
  const [layout, setLayout] = useState(initialLayout);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    if (!saving) onClose();
  };
  useDialogA11y({ open: true, containerRef: dialogRef, onClose: close });

  const groups = layout.filter(sidebarEntryGroup);
  const changed = layout.some((entry, index) => entry !== initialLayout[index]);

  function finishDrag(target: DropTarget | null = null) {
    const source = dragEntry.current;
    if (source && target) {
      setLayout((previous) => moveSidebarEntry(previous, source, target.entry, target.after));
    }
    dragEntry.current = null;
    setDropTarget(null);
  }

  async function save() {
    setSaving(true);
    setError(null);
    const defaultLayout = normalizeSidebarLayout();
    try {
      await onSave(layout.every((entry, index) => entry === defaultLayout[index]) ? [] : [...layout]);
    } catch (err) {
      const ipcError = normalizeIpcError(err);
      setError(formatError(ipcError.code, ipcError.details));
      setSaving(false);
    }
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sidebar-layout-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form className="modal-panel" onSubmit={(event) => {
        event.preventDefault();
        if (!saving && changed) void save();
      }}>
        <h2 id="sidebar-layout-title">{t("nav-customize")}</h2>
        <p className="field-hint">{t("nav-customize-hint")}</p>
        {isMobile && <p className="field-hint">{t("nav-customize-mobile-hint")}</p>}
        <ol className="sidebar-layout-list" role="list">
          {layout.map((entry) => {
            const group = sidebarEntryGroup(entry);
            const siblings = group ? groups : layout;
            const index = siblings.indexOf(entry);
            const label = t(sidebarEntryLabel(entry));
            const move = (direction: -1 | 1) =>
              moveSidebarEntry(layout, entry, siblings[index + direction], direction === 1);
            const up = move(-1);
            const down = move(1);
            return (
              <li
                key={entry}
                className={group ? "sidebar-layout-group" : "sidebar-layout-page"}
                data-sidebar-entry={entry}
                data-drop={dropTarget?.entry === entry ? (dropTarget.after ? "after" : "before") : undefined}
                draggable={!saving}
                onDragStart={(event) => {
                  dragEntry.current = entry;
                  event.dataTransfer.setData("text/plain", entry);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (!dragEntry.current || dragEntry.current === entry) {
                    setDropTarget(null);
                    return;
                  }
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  const target = targetAt(event.currentTarget, event.clientY);
                  setDropTarget((previous) =>
                    previous?.entry === target?.entry && previous?.after === target?.after
                      ? previous
                      : target,
                  );
                }}
                onDragEnd={() => finishDrag()}
                onDrop={(event) => {
                  event.preventDefault();
                  finishDrag(targetAt(event.currentTarget, event.clientY));
                }}
              >
                <span
                  aria-hidden="true"
                  className="sidebar-layout-grip"
                  onPointerDown={(event) => {
                    if (saving || event.pointerType !== "touch" || !event.isPrimary) return;
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragEntry.current = entry;
                  }}
                  onPointerMove={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    setDropTarget(touchTarget(event.clientX, event.clientY));
                  }}
                  onPointerUp={(event) => {
                    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                    finishDrag(touchTarget(event.clientX, event.clientY));
                  }}
                  onLostPointerCapture={() => finishDrag()}
                >⠿</span>
                <span>{label}</span>
                <button
                  type="button"
                  aria-label={t("nav-customize-up", { item: label })}
                  aria-disabled={saving || up === layout}
                  onClick={() => { if (!saving) setLayout(up); }}
                >↑</button>
                <button
                  type="button"
                  aria-label={t("nav-customize-down", { item: label })}
                  aria-disabled={saving || down === layout}
                  onClick={() => { if (!saving) setLayout(down); }}
                >↓</button>
              </li>
            );
          })}
        </ol>
        {error && <p role="alert">{error}</p>}
        <div className="btn-row">
          <button type="button" disabled={saving} onClick={() => setLayout(normalizeSidebarLayout())}>
            {t("nav-customize-reset")}
          </button>
          <button type="button" disabled={saving} onClick={close}>{t("dialog-cancel")}</button>
          <button type="submit" className="btn-primary" disabled={saving || !changed}>
            {t("dialog-save")}
          </button>
        </div>
      </form>
    </div>
  );
}
