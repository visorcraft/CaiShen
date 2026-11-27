import { memo } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface PersonRequiredGateProps {
  screenTitle: string;
  onAddPerson: () => void;
  readOnly?: boolean;
}

export const PersonRequiredGate = memo(function PersonRequiredGate({
  screenTitle,
  onAddPerson,
  readOnly = false,
}: PersonRequiredGateProps) {
  const { t } = useI18n();

  return (
    <section
      className="screen-shell person-gate-shell"
      data-testid="person-required-gate"
      aria-labelledby="person-gate-heading"
    >
      <div className="person-gate-card">
        <div className="person-gate-icon" aria-hidden="true">
          <svg
            width="40"
            height="40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <line x1="19" y1="8" x2="19" y2="14" />
            <line x1="22" y1="11" x2="16" y2="11" />
          </svg>
        </div>
        <h2 id="person-gate-heading" className="person-gate-title">
          {screenTitle}
        </h2>
        <p className="person-gate-subtitle">{t("person-gate-title")}</p>
        <p className="person-gate-message">{t("person-gate-message")}</p>
        <div className="person-gate-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={readOnly}
            data-testid="person-required-add-btn"
            onClick={onAddPerson}
          >
            {t("person-gate-add-btn")}
          </button>
        </div>
      </div>
    </section>
  );
});
