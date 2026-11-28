import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type { CustomColumnDefDto, CustomColumnType } from "@/ipc/types";
import { EmptyState } from "./EmptyState";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

const CUSTOM_REGISTERS: readonly {
  readonly code: string;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "account", labelKey: "ccol-reg-account" },
  { code: "policy", labelKey: "ccol-reg-policy" },
  { code: "property", labelKey: "ccol-reg-property" },
  { code: "vehicle", labelKey: "ccol-reg-vehicle" },
  { code: "person", labelKey: "ccol-reg-person" },
  { code: "identity_document", labelKey: "ccol-reg-identity-document" },
  { code: "loyalty_program", labelKey: "ccol-reg-loyalty-program" },
  { code: "tax_year", labelKey: "ccol-reg-tax-year" },
  { code: "budget_line", labelKey: "ccol-reg-budget-line" },
  { code: "service", labelKey: "ccol-reg-service" },
  { code: "employment", labelKey: "ccol-reg-employment" },
];

const CUSTOM_TYPES: readonly {
  readonly code: CustomColumnType;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "text", labelKey: "ccol-type-text" },
  { code: "money", labelKey: "ccol-type-money" },
  { code: "date", labelKey: "ccol-type-date" },
  { code: "url", labelKey: "ccol-type-url" },
  { code: "boolean", labelKey: "ccol-type-boolean" },
];

export interface CustomColumnsModalProps {
  open: boolean;
  client: CaiShenClient;
  definitions: CustomColumnDefDto[];
  defaultRegister?: string;
  onClose: () => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const CustomColumnsModal = memo(function CustomColumnsModal({
  open,
  client,
  definitions,
  defaultRegister = "account",
  onClose,
  onDataUpdated,
  onLockedError,
}: CustomColumnsModalProps) {
  const { t, formatError } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedRegister, setSelectedRegister] = useState(defaultRegister);

  useDialogA11y({ open, containerRef: dialogRef, onClose });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingVersion, setEditingVersion] = useState(1);
  const [nameInput, setNameInput] = useState("");
  const [typeInput, setTypeInput] = useState<CustomColumnType>("text");
  const [sortOrderInput, setSortOrderInput] = useState("0");
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  const registerDefs = useMemo(
    () =>
      definitions
        .filter((d) => d.register === selectedRegister)
        .sort(
          (a, b) =>
            a.sort_order - b.sort_order || a.name.localeCompare(b.name) || a.id - b.id,
        ),
    [definitions, selectedRegister],
  );

  useEffect(() => {
    if (open) {
      setSelectedRegister(defaultRegister);
      setEditingId(null);
      setNameInput("");
      setTypeInput("text");
      setSortOrderInput("0");
      setBanner(null);
    }
  }, [open, defaultRegister]);

  useEffect(() => {
    if (editingId === null) {
      const nextOrder =
        registerDefs.length > 0
          ? Math.max(...registerDefs.map((d) => d.sort_order)) + 1
          : 0;
      setSortOrderInput(String(nextOrder));
    }
  }, [editingId, registerDefs]);

  if (!open) {
    return null;
  }

  const localizeType = (colType: string): string => {
    const found = CUSTOM_TYPES.find((item) => item.code === colType);
    return found ? t(found.labelKey) : colType;
  };

  const startEdit = (def: CustomColumnDefDto) => {
    setEditingId(def.id);
    setEditingVersion(def.version);
    setNameInput(def.name);
    setSortOrderInput(String(def.sort_order));
    setBanner(null);
    nameInputRef.current?.focus();
  };

  const resetForm = () => {
    setEditingId(null);
    setEditingVersion(1);
    setNameInput("");
    setTypeInput("text");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) {
      return;
    }
    const trimmedName = nameInput.trim();
    const parsedOrder = Number(sortOrderInput.trim());
    if (!trimmedName || !Number.isInteger(parsedOrder) || parsedOrder < 0) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      if (editingId !== null) {
        await client.updateCustomColumnDef({
          id: editingId,
          expected_version: editingVersion,
          name: trimmedName,
          sort_order: parsedOrder,
        });
        resetForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("ccol-updated", { name: trimmedName }) });
      } else {
        await client.createCustomColumnDef({
          register: selectedRegister,
          name: trimmedName,
          col_type: typeInput,
          sort_order: parsedOrder,
        });
        resetForm();
        await onDataUpdated();
        setBanner({ kind: "success", text: t("ccol-created", { name: trimmedName }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (def: CustomColumnDefDto) => {
    setBusy(true);
    setBanner(null);
    try {
      await client.deleteCustomColumnDef(def.id);
      if (editingId === def.id) {
        resetForm();
      }
      await onDataUpdated();
      setBanner({ kind: "success", text: t("ccol-deleted", { name: def.name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-columns-title"
      data-testid="custom-columns-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-panel" style={{ maxWidth: "680px", width: "92vw" }}>
        <div className="modal-header">
          <div>
            <h2 id="custom-columns-title">{t("ccol-title")}</h2>
            <p className="field-hint">{t("ccol-subtitle")}</p>
          </div>
          <button type="button" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <div className="banner banner--info" data-testid="ccol-ignored-note">
          <span>{t("ccol-ignored-note")}</span>
        </div>

        <StatusBanner banner={banner} testId="ccol-banner" />

        <div className="field">
          <label htmlFor="ccol-register-select">{t("ccol-register-label")}</label>
          <select
            id="ccol-register-select"
            data-testid="ccol-register-select"
            value={selectedRegister}
            onChange={(e) => {
              setSelectedRegister(e.target.value);
              resetForm();
            }}
          >
            {CUSTOM_REGISTERS.map((reg) => (
              <option key={reg.code} value={reg.code}>
                {t(reg.labelKey)}
              </option>
            ))}
          </select>
        </div>

        <div className="panel" data-testid="ccol-defs-list">
          {registerDefs.length === 0 ? (
            <EmptyState compact={true} message={t("ccol-list-empty")} />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <tbody>
                  {registerDefs.map((def) => (
                    <tr key={def.id} data-testid={`ccol-def-row-${def.id}`}>
                      <td>
                        <strong>{def.name}</strong>
                      </td>
                      <td>
                        <span className="badge">{localizeType(def.col_type)}</span>
                      </td>
                      <td>
                        <span className="muted-text">
                          {t("ccol-sort-order-badge", { order: def.sort_order })}
                        </span>
                      </td>
                      <td>
                        <div className="inline-meta">
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={busy}
                            data-testid={`ccol-edit-def-${def.id}`}
                            onClick={() => startEdit(def)}
                          >
                            {t("ccol-edit-cell")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={busy}
                            data-testid={`ccol-delete-def-${def.id}`}
                            onClick={() => void handleDelete(def)}
                          >
                            {t("att-delete")}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <form
          className="panel"
          data-testid="ccol-form"
          aria-busy={busy || undefined}
          onSubmit={(e) => void handleSubmit(e)}
        >
          <h3>{editingId !== null ? t("ccol-edit-title") : t("ccol-add-title")}</h3>
          <div className="form-grid">
            <label className="field">
              <span>{t("ccol-field-name")}</span>
              <input
                ref={nameInputRef}
                type="text"
                data-autofocus="true"
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
              />
            </label>

            {editingId === null && (
              <label className="field">
                <span>{t("ccol-field-type")}</span>
                <select
                  value={typeInput}
                  onChange={(e) => setTypeInput(e.target.value as CustomColumnType)}
                >
                  {CUSTOM_TYPES.map((item) => (
                    <option key={item.code} value={item.code}>
                      {t(item.labelKey)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="field">
              <span>{t("ccol-field-sort-order")}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={sortOrderInput}
                onChange={(e) => setSortOrderInput(e.target.value)}
              />
            </label>
          </div>

          <div className="form-actions">
            <button type="submit" className="btn-primary" disabled={busy}>
              {t("dialog-save")}
            </button>
            {editingId !== null && (
              <button type="button" className="btn-subtle" disabled={busy} onClick={resetForm}>
                {t("dialog-cancel")}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
});
