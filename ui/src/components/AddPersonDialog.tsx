import { memo, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDto, PersonKind } from "@/ipc/types";
import { OWNER_COLOR_SWATCHES } from "@/themes/themes";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

export { OWNER_COLOR_SWATCHES };

export interface AddPersonDialogProps {
  open: boolean;
  client: CaiShenClient;
  onClose: () => void;
  onCreated: (person: PersonDto) => void;
  onLockedError: () => void;
}

export const AddPersonDialog = memo(function AddPersonDialog({
  open,
  client,
  onClose,
  onCreated,
  onLockedError,
}: AddPersonDialogProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const swatchRowRef = useRef<HTMLDivElement | null>(null);
  const [legalName, setLegalName] = useState("");

  useDialogA11y({ open, containerRef: dialogRef, onClose });
  const [preferredName, setPreferredName] = useState("");
  const [kind, setKind] = useState<PersonKind>("adult");
  const [relationship, setRelationship] = useState("");
  const [color, setColor] = useState<string>(OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9");
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
  });

  useEffect(() => {
    if (open) {
      setLegalName("");
      setPreferredName("");
      setKind("adult");
      setRelationship("");
      setColor(OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9");
      setErrorText(null);
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !legalName.trim() || !preferredName.trim()) {
      return;
    }
    setSubmitting(true);
    setErrorText(null);
    try {
      const created = await client.createPerson({
        legal_name: legalName.trim(),
        preferred_name: preferredName.trim(),
        kind,
        color,
        relationship: relationship.trim() || null,
      });
      setLegalName("");
      setPreferredName("");
      setRelationship("");
      pushToast({
        kind: "success",
        text: t("person-created-toast", {
          name: created.preferred_name || created.legal_name,
        }),
      });
      onCreated(created);
      onClose();
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSwatchKeyDown = (index: number, e: KeyboardEvent<HTMLButtonElement>) => {
    const total = OWNER_COLOR_SWATCHES.length;
    let nextIndex: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (index + 1) % total;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (index - 1 + total) % total;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = total - 1;
    }
    if (nextIndex === null) {
      return;
    }
    e.preventDefault();
    const nextColor = OWNER_COLOR_SWATCHES[nextIndex];
    if (nextColor) {
      setColor(nextColor);
    }
    const buttons =
      swatchRowRef.current?.querySelectorAll<HTMLButtonElement>(".owner-color-swatch");
    buttons?.[nextIndex]?.focus();
  };

  const selectedSwatchIndex = OWNER_COLOR_SWATCHES.indexOf(color);
  const previewName =
    preferredName.trim() || legalName.trim() || t("person-chip-preview-placeholder");

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-person-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="add-person-title">{t("dialog-person-title")}</h2>
          <button type="button" onClick={onClose}>
            {t("dialog-cancel")}
          </button>
        </div>

        <StatusBanner banner={errorText ? { kind: "error", text: errorText } : null} />

        <form
          className="form-grid"
          aria-busy={submitting || undefined}
          onSubmit={(e) => void handleSubmit(e)}
        >
          <div className="field">
            <label className="field-label" htmlFor="person-legal-name">
              {t("dialog-person-legal-name")}
            </label>
            <input
              id="person-legal-name"
              type="text"
              data-autofocus="true"
              required
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="person-preferred-name">
              {t("dialog-person-preferred-name")}
            </label>
            <input
              id="person-preferred-name"
              type="text"
              required
              value={preferredName}
              onChange={(e) => setPreferredName(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="person-kind">
              {t("dialog-person-kind")}
            </label>
            <select
              id="person-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as PersonKind)}
            >
              <option value="adult">{t("person-kind-adult")}</option>
              <option value="minor">{t("person-kind-minor")}</option>
              <option value="entity">{t("person-kind-entity")}</option>
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="person-relationship">
              {t("dialog-person-relationship")}
            </label>
            <input
              id="person-relationship"
              type="text"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
            />
          </div>

          <div className="field">
            <span className="field-label">{t("dialog-person-color")}</span>
            <div
              ref={swatchRowRef}
              className="owner-color-swatches"
              role="radiogroup"
              aria-label={t("person-color-presets-aria")}
              data-testid="person-color-swatches"
            >
              {OWNER_COLOR_SWATCHES.map((swatch, index) => {
                const isSelected = color === swatch;
                const isTabStop =
                  isSelected || (selectedSwatchIndex === -1 && index === 0);
                return (
                  <button
                    key={swatch}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={swatch}
                    title={swatch}
                    data-swatch={swatch}
                    tabIndex={isTabStop ? 0 : -1}
                    className={
                      isSelected
                        ? "owner-color-swatch owner-color-swatch--selected"
                        : "owner-color-swatch"
                    }
                    style={{ background: swatch }}
                    onClick={() => setColor(swatch)}
                    onKeyDown={(e) => handleSwatchKeyDown(index, e)}
                  >
                    {isSelected && (
                      <svg
                        className="owner-color-swatch-check"
                        viewBox="0 0 16 16"
                        width="14"
                        height="14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <polyline points="3.5 8.5 6.5 11.5 12.5 5" />
                      </svg>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="person-chip-preview-row">
              <span className="person-chip-preview-label">
                {t("person-chip-preview-label")}
              </span>
              <span
                className="chip person-chip person-chip-preview"
                data-testid="person-chip-preview"
              >
                <span
                  className="owner-dot person-chip-dot"
                  style={{ background: color }}
                  aria-hidden="true"
                />
                <span>{previewName}</span>
              </span>
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" onClick={onClose}>
              {t("dialog-cancel")}
            </button>
            <button
              type="submit"
              className="btn-primary"
              disabled={submitting || !legalName.trim() || !preferredName.trim()}
            >
              {t("dialog-save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
