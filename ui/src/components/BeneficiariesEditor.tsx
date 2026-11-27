import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { PersonDto } from "@/ipc/types";
import { formatBpsPercent } from "./formHelpers";

export interface SavedBeneficiarySummary {
  readonly id: number;
  readonly person_name: string;
  readonly percent_bps?: number | null;
}

export interface BeneficiaryDraftRow {
  person_id: number;
  percent: string;
}

export interface BeneficiariesEditorProps {
  /** Human-readable record name used to qualify input aria-labels (e.g. account or carrier name). */
  recordLabel: string;
  savedBeneficiaries: readonly SavedBeneficiarySummary[];
  drafts: readonly BeneficiaryDraftRow[];
  people: readonly PersonDto[];
  busy?: boolean;
  summaryTestId?: string;
  onAdd: () => void;
  onChangePerson: (index: number, personId: number) => void;
  onChangePercent: (index: number, percent: string) => void;
  onRemove: (index: number) => void;
  onSave: () => void;
}

export const BeneficiariesEditor = memo(function BeneficiariesEditor({
  recordLabel,
  savedBeneficiaries,
  drafts,
  people,
  busy = false,
  summaryTestId,
  onAdd,
  onChangePerson,
  onChangePercent,
  onRemove,
  onSave,
}: BeneficiariesEditorProps) {
  const { t } = useI18n();

  return (
    <div className="card-subsection">
      <div className="secret-row">
        <strong>{t("ret-beneficiaries-title")}</strong>
        <div className="btn-row">
          {people.length > 0 && (
            <button
              type="button"
              className="btn-sm"
              disabled={busy}
              onClick={onAdd}
            >
              {t("ret-beneficiary-add")}
            </button>
          )}
          <button
            type="button"
            className="btn-primary btn-sm"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={onSave}
          >
            {t("ret-beneficiaries-save")}
          </button>
        </div>
      </div>

      {savedBeneficiaries.length > 0 && (
        <div className="chip-group" data-testid={summaryTestId}>
          {savedBeneficiaries.map((b) => (
            <span key={b.id} className="tag-badge">
              {b.person_name}
              {b.percent_bps != null ? ` (${formatBpsPercent(b.percent_bps)})` : ""}
            </span>
          ))}
        </div>
      )}

      {drafts.length === 0 ? (
        <div className="field-hint">{t("ret-beneficiaries-empty")}</div>
      ) : (
        drafts.map((bd, idx) => (
          <div key={idx} className="quotes-form-inline">
            <select
              aria-label={`${recordLabel} ${t("ret-beneficiary-person")} ${idx + 1}`}
              value={bd.person_id}
              disabled={busy}
              onChange={(e) => onChangePerson(idx, Number(e.target.value))}
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.preferred_name}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="mono-num"
              style={{ width: "86px" }}
              aria-label={`${recordLabel} ${t("ret-beneficiary-percent")} ${idx + 1}`}
              placeholder="50"
              value={bd.percent}
              disabled={busy}
              onChange={(e) => onChangePercent(idx, e.target.value)}
            />
            <button
              type="button"
              className="btn-sm btn-danger"
              disabled={busy}
              onClick={() => onRemove(idx)}
            >
              {t("ret-beneficiary-remove")}
            </button>
          </div>
        ))
      )}
    </div>
  );
});
