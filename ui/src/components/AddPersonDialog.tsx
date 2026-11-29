import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDetailDto, PersonDto, PersonKind, UpdatePersonPatch } from "@/ipc/types";
import { OWNER_COLOR_SWATCHES } from "@/themes/themes";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

export { OWNER_COLOR_SWATCHES };

const DEFAULT_PERSON_COLOR = OWNER_COLOR_SWATCHES[0] ?? "#2D7FF9";

function buildEditPatch(
  personToEdit: PersonDto,
  legalName: string,
  preferredName: string,
  kind: PersonKind,
  relationship: string,
  color: string,
): UpdatePersonPatch {
  const trimmedLegal = legalName.trim();
  const trimmedPreferred = preferredName.trim();
  const normalizedRel = relationship.trim() || null;
  const baselineRel = (personToEdit.relationship ?? "").trim() || null;
  const baselineColor = personToEdit.color || DEFAULT_PERSON_COLOR;
  const patch: UpdatePersonPatch = {};
  if (trimmedLegal !== personToEdit.legal_name) {
    patch.legal_name = trimmedLegal;
  }
  if (trimmedPreferred !== personToEdit.preferred_name) {
    patch.preferred_name = trimmedPreferred;
  }
  if (kind !== personToEdit.kind) {
    patch.kind = kind;
  }
  if (normalizedRel !== baselineRel) {
    patch.relationship = normalizedRel;
  }
  if (color !== baselineColor) {
    patch.color = color;
  }
  return patch;
}

const PERSON_COLOR_LABELS: Readonly<Record<string, StaticMessageId>> = {
  "#2D7FF9": "person-color-blue",
  "#00A878": "person-color-emerald",
  "#A855F7": "person-color-purple",
  "#E07A2F": "person-color-amber",
  "#E11D48": "person-color-rose",
  "#14B8A6": "person-color-teal",
  "#6366F1": "person-color-indigo",
  "#F97316": "person-color-orange",
  "#0EA5E9": "person-color-sky",
  "#CA8A04": "person-color-gold",
};

export interface AddPersonDialogProps {
  open: boolean;
  client: CaiShenClient;
  /** Optional until App.tsx passes the book lock generation. */
  lockEpoch?: number;
  onClose: () => void;
  /** Required for create mode. Edit mode may omit it. */
  onCreated?: (person: PersonDto) => Promise<void> | void;
  onLockedError: () => void;
  /** When set, the dialog edits this household member instead of creating one. */
  personToEdit?: PersonDto | null;
  onUpdated?: (person: PersonDetailDto) => Promise<void> | void;
  /** Blocks save and submit when the book is read-only. */
  readOnly?: boolean;
}

export const AddPersonDialog = memo(function AddPersonDialog({
  open,
  client,
  lockEpoch = 0,
  onClose,
  onCreated,
  onLockedError,
  personToEdit = null,
  onUpdated,
  readOnly = false,
}: AddPersonDialogProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const swatchRowRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const lockEpochRef = useRef(lockEpoch);
  const personIdRef = useRef<number | null>(personToEdit?.id ?? null);
  const submitGenRef = useRef(0);
  const personId = personToEdit?.id ?? null;
  const [legalName, setLegalName] = useState("");

  useDialogA11y({ open, containerRef: dialogRef, onClose });
  const [preferredName, setPreferredName] = useState("");
  const [kind, setKind] = useState<PersonKind>("adult");
  const [relationship, setRelationship] = useState("");
  const [color, setColor] = useState<string>(DEFAULT_PERSON_COLOR);
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const { handleError } = useScreenActions({
    client,
    onLockedError,
    onErrorText: setErrorText,
  });

  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      submitGenRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    openRef.current = open;
    lockEpochRef.current = lockEpoch;
    personIdRef.current = personId;
    submitGenRef.current += 1;
    setSubmitting(false);
  }, [open, lockEpoch, personId]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    if (personToEdit) {
      setLegalName(personToEdit.legal_name);
      setPreferredName(personToEdit.preferred_name);
      setKind((personToEdit.kind as PersonKind) || "adult");
      setRelationship(personToEdit.relationship ?? "");
      setColor(personToEdit.color || DEFAULT_PERSON_COLOR);
      setErrorText(null);
      return;
    }
    setLegalName("");
    setPreferredName("");
    setKind("adult");
    setRelationship("");
    setColor(DEFAULT_PERSON_COLOR);
    setErrorText(null);
  }, [open, personToEdit]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) {
      return;
    }
    const trimmedLegal = legalName.trim();
    const trimmedPreferred = preferredName.trim();
    if (!trimmedLegal || !trimmedPreferred) {
      return;
    }
    const editingPerson = personToEdit;
    const patch = editingPerson
      ? buildEditPatch(
          editingPerson,
          legalName,
          preferredName,
          kind,
          relationship,
          color,
        )
      : null;
    if (editingPerson && (!patch || Object.keys(patch).length === 0)) {
      return;
    }
    const runEpoch = lockEpochRef.current;
    const runGen = submitGenRef.current;
    const runPersonId = personIdRef.current;
    const isStale = () =>
      !mountedRef.current ||
      !openRef.current ||
      lockEpochRef.current !== runEpoch ||
      personIdRef.current !== runPersonId ||
      submitGenRef.current !== runGen;
    setSubmitting(true);
    setErrorText(null);
    try {
      if (editingPerson && patch) {
        const updated = await client.updatePerson(editingPerson.id, patch);
        if (isStale()) {
          return;
        }
        pushToast({
          kind: "success",
          text: t("settings-people-updated-toast", {
            name: updated.preferred_name || updated.legal_name,
          }),
        });
        await onUpdated?.(updated);
        if (isStale()) {
          return;
        }
        onClose();
      } else {
        const created = await client.createPerson({
          legal_name: trimmedLegal,
          preferred_name: trimmedPreferred,
          kind,
          color,
          relationship: relationship.trim() || null,
        });
        if (isStale()) {
          return;
        }
        setLegalName("");
        setPreferredName("");
        setRelationship("");
        pushToast({
          kind: "success",
          text: t("person-created-toast", {
            name: created.preferred_name || created.legal_name,
          }),
        });
        await onCreated?.(created);
        if (isStale()) {
          return;
        }
        onClose();
      }
    } catch (err) {
      if (isStale()) {
        return;
      }
      handleError(err);
    } finally {
      if (!isStale()) {
        setSubmitting(false);
      }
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
  const colorNameFor = (swatch: string): string => {
    const key = PERSON_COLOR_LABELS[swatch];
    return key ? t(key) : swatch;
  };
  const selectedColorName = colorNameFor(color);
  const trimmedLegal = legalName.trim();
  const trimmedPreferred = preferredName.trim();
  const editPatch = personToEdit
    ? buildEditPatch(personToEdit, legalName, preferredName, kind, relationship, color)
    : null;
  const hasChanges = !!editPatch && Object.keys(editPatch).length > 0;
  const saveDisabled = personToEdit
    ? !hasChanges || submitting || readOnly || !trimmedLegal || !trimmedPreferred
    : submitting || readOnly || !trimmedLegal || !trimmedPreferred;
  const isDirty = personToEdit
    ? hasChanges
    : legalName !== "" ||
      preferredName !== "" ||
      relationship !== "" ||
      kind !== "adult" ||
      color !== DEFAULT_PERSON_COLOR;

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-person-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDirty && !submitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="add-person-title">
            {personToEdit ? t("settings-people-edit-title") : t("dialog-person-title")}
          </h2>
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
            <span className="field-hint" data-testid="person-color-selected-name">
              {selectedColorName}
            </span>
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
                const colorName = colorNameFor(swatch);
                return (
                  <button
                    key={swatch}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={colorName}
                    title={colorName}
                    data-swatch={swatch}
                    data-color-name={colorName}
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
            <button type="submit" className="btn-primary" disabled={saveDisabled}>
              {t("dialog-save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
