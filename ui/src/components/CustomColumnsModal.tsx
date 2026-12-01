import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type { CustomColumnDefDto, CustomColumnType } from "@/ipc/types";
import { EmptyState } from "./EmptyState";
import { useLedgerReadOnly } from "./LedgerWriteControls";
import { useConfirmDialog } from "./ConfirmDialog";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { useToast } from "./ToastProvider";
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
  readonly hintKey: StaticMessageId;
}[] = [
  { code: "text", labelKey: "ccol-type-text", hintKey: "custom-col-hint-text" },
  { code: "money", labelKey: "ccol-type-money", hintKey: "custom-col-hint-money" },
  { code: "date", labelKey: "ccol-type-date", hintKey: "custom-col-hint-date" },
  { code: "url", labelKey: "ccol-type-url", hintKey: "custom-col-hint-url" },
  { code: "boolean", labelKey: "ccol-type-boolean", hintKey: "custom-col-hint-boolean" },
];

function typeBadgeVariant(colType: string): CustomColumnType | "other" {
  return CUSTOM_TYPES.some((item) => item.code === colType)
    ? (colType as CustomColumnType)
    : "other";
}

export interface CustomColumnsModalProps {
  open: boolean;
  client: CaiShenClient;
  definitions: CustomColumnDefDto[];
  defaultRegister?: string;
  /** Optional until App.tsx passes the book lock generation. */
  lockEpoch?: number;
  /** When true (default), delete asks for confirmation before any IPC call. */
  confirmBeforeDelete?: boolean;
  onClose: () => void;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const CustomColumnsModal = memo(function CustomColumnsModal({
  open,
  client,
  definitions,
  defaultRegister = "account",
  lockEpoch = 0,
  confirmBeforeDelete,
  onClose,
  onDataUpdated,
  onLockedError,
}: CustomColumnsModalProps) {
  const { t, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const readOnly = useLedgerReadOnly();
  const { pushToast } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const lockEpochRef = useRef(lockEpoch);
  const opGenRef = useRef(0);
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

  const duplicateDef = useMemo(() => {
    const normalized = nameInput.trim().toLocaleLowerCase();
    if (!normalized) {
      return null;
    }
    return (
      registerDefs.find(
        (def) =>
          def.id !== editingId &&
          def.name.trim().toLocaleLowerCase() === normalized,
      ) ?? null
    );
  }, [nameInput, registerDefs, editingId]);

  const selectedTypeHintKey = useMemo(() => {
    const found = CUSTOM_TYPES.find((item) => item.code === typeInput);
    return found ? found.hintKey : "custom-col-hint-text";
  }, [typeInput]);

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      opGenRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    openRef.current = open;
    lockEpochRef.current = lockEpoch;
    opGenRef.current += 1;
    setBusy(false);
  }, [open, lockEpoch]);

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
    if (busy || duplicateDef !== null) {
      return;
    }
    const trimmedName = nameInput.trim();
    const parsedOrder = Number(sortOrderInput.trim());
    if (!trimmedName || !Number.isInteger(parsedOrder) || parsedOrder < 0) {
      setBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    const runEpoch = lockEpochRef.current;
    const runGen = opGenRef.current;
    const isStale = () =>
      !mountedRef.current ||
      !openRef.current ||
      lockEpochRef.current !== runEpoch ||
      opGenRef.current !== runGen;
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
        if (isStale()) {
          return;
        }
        resetForm();
        await onDataUpdated();
        if (isStale()) {
          return;
        }
        setBanner({ kind: "success", text: t("ccol-updated", { name: trimmedName }) });
        pushToast({
          kind: "success",
          text: t("custom-col-toast-updated", { name: trimmedName }),
        });
      } else {
        await client.createCustomColumnDef({
          register: selectedRegister,
          name: trimmedName,
          col_type: typeInput,
          sort_order: parsedOrder,
        });
        if (isStale()) {
          return;
        }
        resetForm();
        await onDataUpdated();
        if (isStale()) {
          return;
        }
        setBanner({ kind: "success", text: t("ccol-created", { name: trimmedName }) });
        pushToast({
          kind: "success",
          text: t("custom-col-toast-created", { name: trimmedName }),
        });
      }
    } catch (err) {
      if (isStale()) {
        return;
      }
      handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === runEpoch && opGenRef.current === runGen) {
        setBusy(false);
      }
    }
  };

  const handleDelete = async (def: CustomColumnDefDto) => {
    if (busy || readOnly) {
      return;
    }
    const runEpoch = lockEpochRef.current;
    const runGen = opGenRef.current;
    const isStale = () =>
      !mountedRef.current ||
      !openRef.current ||
      lockEpochRef.current !== runEpoch ||
      opGenRef.current !== runGen;
    if (
      !(await confirm({
        message: t("ccol-delete-confirm", { name: def.name }),
        confirmBeforeDelete,
      }))
    ) {
      return;
    }
    if (isStale()) {
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      await client.deleteCustomColumnDef(def.id);
      if (isStale()) {
        return;
      }
      if (editingId === def.id) {
        resetForm();
      }
      await onDataUpdated();
      if (isStale()) {
        return;
      }
      setBanner({ kind: "success", text: t("ccol-deleted", { name: def.name }) });
      pushToast({
        kind: "info",
        text: t("custom-col-toast-deleted", { name: def.name }),
      });
    } catch (err) {
      if (isStale()) {
        return;
      }
      handleError(err);
    } finally {
      if (mountedRef.current && lockEpochRef.current === runEpoch && opGenRef.current === runGen) {
        setBusy(false);
      }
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
        if (e.target === e.currentTarget && !busy && !nameInput.trim() && editingId === null) {
          onClose();
        }
      }}
    >
      <div className="modal-panel" style={{ maxWidth: "680px", width: "92vw" }}>
        <div className="modal-header">
          <div>
            <div className="custom-cols-header-title">
              <h2 id="custom-columns-title">{t("ccol-title")}</h2>
              <span
                className="badge custom-cols-count-pill"
                data-testid="custom-cols-count"
              >
                {t("custom-cols-count", { count: registerDefs.length })}
              </span>
            </div>
            <p className="field-hint">{t("ccol-subtitle")}</p>
          </div>
          <button type="button" className="btn-sm btn-subtle" disabled={busy} onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <StatusBanner
          banner={{ kind: "info", text: t("ccol-ignored-note") }}
          role="note"
          testId="ccol-ignored-note"
        />

        <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="ccol-banner" />

        <div className="field">
          <label className="field-label" htmlFor="ccol-register-select">{t("ccol-register-label")}</label>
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
                        <span
                          className={`badge custom-col-type-badge custom-col-type-badge--${typeBadgeVariant(def.col_type)}`}
                          data-testid={`custom-col-type-badge-${def.id}`}
                        >
                          {localizeType(def.col_type)}
                        </span>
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
                            disabled={busy || readOnly}
                            data-testid={`ccol-edit-def-${def.id}`}
                            onClick={() => startEdit(def)}
                          >
                            {t("ccol-edit-cell")}
                          </button>
                          <button
                            type="button"
                            className="btn-sm btn-danger"
                            disabled={busy || readOnly}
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
          onSubmit={(e) => {
            if (readOnly) {
              e.preventDefault();
              return;
            }
            void handleSubmit(e);
          }}
        >
          <h3>{editingId !== null ? t("ccol-edit-title") : t("ccol-add-title")}</h3>
          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor="ccol-field-name">{t("ccol-field-name")}</label>
              <input
                id="ccol-field-name"
                ref={nameInputRef}
                type="text"
                data-autofocus="true"
                required
                value={nameInput}
                aria-invalid={duplicateDef !== null ? true : undefined}
                aria-describedby={duplicateDef !== null ? "custom-col-duplicate-hint" : undefined}
                onChange={(e) => setNameInput(e.target.value)}
              />
              {duplicateDef !== null && (
                <span
                  id="custom-col-duplicate-hint"
                  className="custom-col-duplicate-hint"
                  data-testid="custom-col-duplicate-hint"
                  role="status"
                >
                  {t("custom-col-duplicate-name", { name: duplicateDef.name })}
                </span>
              )}
            </div>

            {editingId === null && (
              <div className="field">
                <label className="field-label" htmlFor="ccol-field-type">{t("ccol-field-type")}</label>
                <select
                  id="ccol-field-type"
                  value={typeInput}
                  aria-describedby="custom-col-type-hint"
                  onChange={(e) => setTypeInput(e.target.value as CustomColumnType)}
                >
                  {CUSTOM_TYPES.map((item) => (
                    <option key={item.code} value={item.code}>
                      {t(item.labelKey)}
                    </option>
                  ))}
                </select>
                <span
                  id="custom-col-type-hint"
                  className="field-hint custom-col-type-hint"
                  data-testid="custom-col-type-hint"
                >
                  {t(selectedTypeHintKey)}
                </span>
              </div>
            )}

            <label className="field">
              <span className="field-label">{t("ccol-field-sort-order")}</span>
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
            {editingId !== null && (
              <button type="button" className="btn-subtle" disabled={busy} onClick={resetForm}>
                {t("dialog-cancel")}
              </button>
            )}
            <button
              type="submit"
              className="btn-primary"
              disabled={busy || readOnly || duplicateDef !== null}
              aria-busy={busy || undefined}
            >
              {t("dialog-save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
