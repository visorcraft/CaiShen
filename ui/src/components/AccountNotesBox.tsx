// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";
import { useLedgerReadOnly } from "./LedgerWriteControls";
import type { BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { formatShortcut } from "./shortcutFormat";
import { useScreenActions } from "./useScreenActions";

export function formatNotesSnippet(notes?: string | null, maxChars = 48): string | null {
  if (!notes) return null;
  const collapsed = notes.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 3).trimEnd()}...`;
}

export interface AccountNotesBoxProps {
  client: CaiShenClient;
  account: AccountRowDto;
  lockEpoch?: number;
  collapsible?: boolean;
  summaryTestId?: string;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
}

export const AccountNotesBox = memo(function AccountNotesBox({
  client,
  account,
  lockEpoch,
  collapsible = false,
  summaryTestId,
  onDataUpdated,
  onLockedError,
  onBanner,
}: AccountNotesBoxProps) {
  const { t } = useI18n();
  const readOnly = useLedgerReadOnly();
  const { pushToast } = useToast();
  const [draft, setDraft] = useState(account.notes ?? "");
  const [editing, setEditing] = useState(false);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const restoreFocusRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const lastSyncedRef = useRef(`${account.id}:${account.version}:${account.notes ?? ""}`);
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const busyRef = useRef(false);

  // Synchronously discard unsaved draft text when lockEpoch increments so
  // in-progress note edits never linger across a lock/unlock cycle.
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  if (lockEpoch !== undefined && prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    busyRef.current = false;
    restoreFocusRef.current = false;
    setEditing(false);
    if (busy) {
      setBusy(false);
    }
    const saved = account.notes ?? "";
    if (draft !== saved) {
      setDraft(saved);
    }
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const sig = `${account.id}:${account.version}:${account.notes ?? ""}`;
    if (lastSyncedRef.current !== sig) {
      lastSyncedRef.current = sig;
      setDraft(account.notes ?? "");
    }
  }, [account.id, account.version, account.notes]);

  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner,
    onConflict: onDataUpdated,
  });

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      editButtonRef.current?.focus();
    }
  }, [editing]);

  const closeEditor = () => {
    restoreFocusRef.current = true;
    setEditing(false);
  };

  const isDirty = draft.trim() !== (account.notes ?? "").trim();

  const handleSave = async () => {
    if (busyRef.current || busy) {
      return;
    }
    const epochAtStart = lockEpochRef.current;
    busyRef.current = true;
    setBusy(true);
    onBanner?.(null);
    try {
      const cleaned = draft.trim() || null;
      const updated = await client.updateAccountNotes(account.id, cleaned, account.version);
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      lastSyncedRef.current = `${updated.id}:${updated.version}:${updated.notes ?? ""}`;
      setDraft(updated.notes ?? "");
      await onDataUpdated();
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      if (collapsible) closeEditor();
      const savedText = t("acct-notes-saved", { name: account.name });
      onBanner?.({
        kind: "success",
        text: savedText,
      });
      pushToast({
        kind: "success",
        text: savedText,
      });
    } catch (err) {
      if (!mountedRef.current || lockEpochRef.current !== epochAtStart) {
        return;
      }
      handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === epochAtStart) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      if (isDirty && !busy) {
        void handleSave();
      }
      return;
    }
    if (e.key === "Escape" && (collapsible || isDirty) && !busy) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(account.notes ?? "");
      if (collapsible) closeEditor();
    }
  };

  if (collapsible && !editing) {
    const snippet = formatNotesSnippet(account.notes);
    return (
      <div className="inline-meta">
        {snippet && (
          <span className="account-notes-snippet" title={account.notes ?? undefined} data-testid={summaryTestId}>
            {t("acct-notes-indicator", { snippet })}
          </span>
        )}
        <button
          ref={editButtonRef}
          type="button"
          className="btn-sm btn-subtle"
          disabled={readOnly}
          onClick={() => {
            if (readOnly) return;
            setDraft(account.notes ?? "");
            setEditing(true);
          }}
        >
          {t("acct-notes-edit")}
        </button>
      </div>
    );
  }

  return (
    <div
      className="account-notes-inline"
      data-testid={`account-notes-box-${account.id}`}
      onKeyDown={(e) => {
        if (collapsible && e.key === "Escape" && !busy) {
          e.preventDefault();
          e.stopPropagation();
          closeEditor();
        }
      }}
    >
      <div className="row-between account-notes-header">
        <div className="account-notes-title-group">
          <label className="field-label" htmlFor={`acct-notes-input-${account.id}`}>
            {t("acct-notes-title")}
          </label>
          {isDirty && (
            <>
              <span className="notes-dirty-pill" data-testid="notes-dirty-pill">
                {t("acct-notes-unsaved")}
              </span>
              <span className="notes-char-count mono-num" data-testid="notes-char-count">
                {t("acct-notes-char-count", { count: draft.length })}
              </span>
            </>
          )}
        </div>
        <div className="btn-row">
          {collapsible && (
            <button type="button" className="btn-sm btn-subtle" disabled={busy} onClick={closeEditor}>
              {t("dialog-cancel")}
            </button>
          )}
          <button
            type="button"
            className="btn-sm btn-primary"
            disabled={busy || readOnly || !isDirty}
            aria-busy={busy || undefined}
            data-testid={`account-notes-save-${account.id}`}
            onClick={() => void handleSave()}
          >
            {t("acct-notes-save")}
          </button>
        </div>
      </div>
      <textarea
        ref={inputRef}
        id={`acct-notes-input-${account.id}`}
        rows={2}
        aria-label={`${account.name} ${t("acct-notes-title")}`}
        placeholder={t("acct-notes-placeholder")}
        title={t("editor-save-cancel-hint", { save: formatShortcut("Mod+Enter") })}
        data-testid={`account-notes-input-${account.id}`}
        value={draft}
        disabled={busy || readOnly}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </div>
  );
});
