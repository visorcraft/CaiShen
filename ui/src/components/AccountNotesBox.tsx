import { memo, useEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AccountRowDto } from "@/ipc/types";
import type { BannerMessage } from "./StatusBanner";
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
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner?: (banner: BannerMessage | null) => void;
}

export const AccountNotesBox = memo(function AccountNotesBox({
  client,
  account,
  onDataUpdated,
  onLockedError,
  onBanner,
}: AccountNotesBoxProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(account.notes ?? "");
  const [busy, setBusy] = useState(false);
  const lastSyncedRef = useRef(`${account.id}:${account.version}:${account.notes ?? ""}`);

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
  });

  const isDirty = draft.trim() !== (account.notes ?? "").trim();

  const handleSave = async () => {
    setBusy(true);
    onBanner?.(null);
    try {
      const cleaned = draft.trim() || null;
      const updated = await client.updateAccountNotes(account.id, cleaned, account.version);
      lastSyncedRef.current = `${updated.id}:${updated.version}:${updated.notes ?? ""}`;
      setDraft(updated.notes ?? "");
      await onDataUpdated();
      onBanner?.({
        kind: "success",
        text: t("acct-notes-saved", { name: account.name }),
      });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="account-notes-inline" data-testid={`account-notes-box-${account.id}`}>
      <div className="row-between">
        <label className="field-label" htmlFor={`acct-notes-input-${account.id}`}>
          {t("acct-notes-title")}
        </label>
        <button
          type="button"
          className="btn-sm btn-primary"
          disabled={busy || !isDirty}
          data-testid={`account-notes-save-${account.id}`}
          onClick={() => void handleSave()}
        >
          {t("acct-notes-save")}
        </button>
      </div>
      <textarea
        id={`acct-notes-input-${account.id}`}
        rows={2}
        aria-label={`${account.name} ${t("acct-notes-title")}`}
        placeholder={t("acct-notes-placeholder")}
        data-testid={`account-notes-input-${account.id}`}
        value={draft}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
      />
    </div>
  );
});
