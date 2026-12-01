import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { PersonDetailDto, PersonDto, PersonKind, UpdatePersonPatch } from "@/ipc/types";
import { DEFAULT_OWNER_COLOR, OWNER_COLOR_SWATCHES, OwnerColorPicker } from "./OwnerColorPicker";
import { StatusBanner } from "./StatusBanner";
import { useToast } from "./ToastProvider";
import { useDialogA11y } from "./useDialogA11y";
import { useScreenActions } from "./useScreenActions";

export { OWNER_COLOR_SWATCHES };

const DEFAULT_PERSON_COLOR = DEFAULT_OWNER_COLOR;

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

  const previewName =
    preferredName.trim() || legalName.trim() || t("person-chip-preview-placeholder");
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
          <button type="button" className="btn-sm btn-subtle" disabled={submitting} onClick={onClose}>
            {t("settings-close")}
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
            <OwnerColorPicker
              value={color}
              onChange={setColor}
              disabled={readOnly || submitting}
              label={t("dialog-person-color")}
              showSelectedName={true}
              showPreview={true}
              previewName={previewName}
              swatchesTestId="person-color-swatches"
              selectedNameTestId="person-color-selected-name"
              previewTestId="person-chip-preview"
            />
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-subtle" disabled={submitting} onClick={onClose}>
              {t("dialog-cancel")}
            </button>
            <button type="submit" className="btn-primary" disabled={saveDisabled} aria-busy={submitting || undefined}>
              {t("dialog-save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
});
