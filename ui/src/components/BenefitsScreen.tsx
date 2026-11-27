import { memo, useEffect, useMemo, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { BenefitsRecordDto, PersonDto } from "@/ipc/types";
import { EmptyState } from "./EmptyState";
import { PersonFilterBar } from "./PersonFilterBar";
import { ScreenHeader } from "./ScreenHeader";
import { StatusBanner, type BannerMessage } from "./StatusBanner";
import { confirmDeleteAction } from "./formHelpers";
import { useScreenActions } from "./useScreenActions";

export interface BenefitsScreenProps {
  client: CaiShenClient;
  benefits: BenefitsRecordDto[];
  people: PersonDto[];
  confirmBeforeDelete?: boolean;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
}

export const BenefitsScreen = memo(function BenefitsScreen({
  client,
  benefits,
  people,
  confirmBeforeDelete = true,
  onDataUpdated,
  onLockedError,
}: BenefitsScreenProps) {
  const { t } = useI18n();
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const [filterPersonId, setFilterPersonId] = useState<number | null>(null);
  const [banner, setBanner] = useState<BannerMessage | null>(null);
  const { handleError, openExternalUrl: handleOpenLogin } = useScreenActions({
    client,
    onLockedError,
    onBanner: setBanner,
  });

  const [editingBenefitId, setEditingBenefitId] = useState<number | null>(null);
  const [editingBenefitVersion, setEditingBenefitVersion] = useState<number>(1);
  const [benefitPersonId, setBenefitPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [benefitProgram, setBenefitProgram] = useState("");
  const [benefitLoginUrl, setBenefitLoginUrl] = useState("");
  const [benefitLoginUser, setBenefitLoginUser] = useState("");
  const [benefitNotes, setBenefitNotes] = useState("");
  const [benefitBusy, setBenefitBusy] = useState(false);

  useEffect(() => {
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === benefitPersonId)) {
      setBenefitPersonId(activePeople[0]!.id);
    }
  }, [activePeople, benefitPersonId]);

  const displayedBenefits = useMemo(
    () =>
      filterPersonId === null
        ? benefits
        : benefits.filter((b) => b.person_id === filterPersonId),
    [benefits, filterPersonId],
  );

  const resetBenefitForm = () => {
    setEditingBenefitId(null);
    setEditingBenefitVersion(1);
    setBenefitProgram("");
    setBenefitLoginUrl("");
    setBenefitLoginUser("");
    setBenefitNotes("");
  };

  const handleSubmitBenefit = async (e: FormEvent) => {
    e.preventDefault();
    if (!benefitPersonId || !benefitProgram.trim()) {
      return;
    }
    setBenefitBusy(true);
    setBanner(null);
    try {
      const saved =
        editingBenefitId !== null
          ? await client.updateBenefitsRecord({
              id: editingBenefitId,
              expected_version: editingBenefitVersion,
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            })
          : await client.createBenefitsRecord({
              person_id: benefitPersonId,
              program_name: benefitProgram.trim(),
              login_url: benefitLoginUrl.trim() || null,
              login_username: benefitLoginUser.trim() || null,
              notes: benefitNotes.trim() || null,
            });
      resetBenefitForm();
      setBanner({ kind: "success", text: t("ret-benefits-saved", { name: saved.program_name }) });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    } finally {
      setBenefitBusy(false);
    }
  };

  const handleDeleteBenefit = async (id: number) => {
    if (!confirmDeleteAction(confirmBeforeDelete, t("confirm-delete-prompt"))) {
      return;
    }
    setBanner(null);
    try {
      await client.deleteBenefitsRecord(id);
      if (editingBenefitId === id) {
        resetBenefitForm();
      }
      setBanner({ kind: "success", text: t("ret-benefits-deleted") });
      await onDataUpdated();
    } catch (err) {
      handleError(err);
    }
  };

  return (
    <section className="screen-shell screen-shell--fixed" data-testid="benefits-screen">
      <ScreenHeader
        title={t("ben-title")}
        subtitle={t("ben-subtitle")}
        actions={
          <span className="tag-badge" data-testid="benefits-row-count">
            {t("register-row-count", { count: displayedBenefits.length })}
          </span>
        }
      />

      <StatusBanner banner={banner} onDismiss={() => setBanner(null)} testId="benefits-banner" />

      {activePeople.length > 0 && (
        <div className="screen-filter-bar">
          <PersonFilterBar
            people={activePeople}
            selectedPersonId={filterPersonId}
            allLabel={t("ag-filter-person-all")}
            ariaLabel={t("ag-filter-person-all")}
            testId="benefits-person-filter"
            onSelectPerson={setFilterPersonId}
          />
        </div>
      )}

      <div className="investments-layout">
        <section
          className="investments-list"
          aria-label={t("ben-title")}
          data-testid="benefits-list"
        >
          {displayedBenefits.length === 0 ? (
            <EmptyState message={t("ret-benefits-empty")} />
          ) : (
            displayedBenefits.map((b) => (
              <article key={b.id} className="inv-card" data-testid={`benefit-row-${b.id}`}>
                <div className="inv-card-header">
                  <div className="review-card-title-row">
                    <strong>{b.program_name}</strong>
                    <span className="tag-badge">{b.person_name}</span>
                    {b.login_username && (
                      <span className="tag-badge mono-num">{b.login_username}</span>
                    )}
                  </div>
                  <div className="btn-row">
                    {b.login_url && (
                      <button
                        type="button"
                        className="btn-sm btn-subtle"
                        onClick={() => void handleOpenLogin(b.login_url!)}
                      >
                        {t("register-open-login")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-sm"
                      onClick={() => {
                        setEditingBenefitId(b.id);
                        setEditingBenefitVersion(b.version);
                        setBenefitPersonId(b.person_id);
                        setBenefitProgram(b.program_name);
                        setBenefitLoginUrl(b.login_url ?? "");
                        setBenefitLoginUser(b.login_username ?? "");
                        setBenefitNotes(b.notes ?? "");
                      }}
                    >
                      {t("ret-benefits-edit")}
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-danger"
                      onClick={() => void handleDeleteBenefit(b.id)}
                    >
                      {t("ret-benefits-delete")}
                    </button>
                  </div>
                </div>
                {b.notes && <div className="field-hint">{b.notes}</div>}
              </article>
            ))
          )}
        </section>

        <aside className="quotes-panel" data-testid="benefits-panel">
          <section className="secret-box" aria-label={t("ret-benefits-title")}>
            <div>
              <strong>{t("ret-benefits-title")}</strong>
              <div className="field-hint">{t("ret-benefits-subtitle")}</div>
            </div>

            {activePeople.length > 0 && (
              <form className="form-grid" onSubmit={(e) => void handleSubmitBenefit(e)}>
                <label className="field">
                  <span className="field-label">{t("ret-benefits-person")}</span>
                  <select
                    aria-label={t("ret-benefits-person")}
                    value={benefitPersonId}
                    onChange={(e) => setBenefitPersonId(Number(e.target.value))}
                  >
                    {activePeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.preferred_name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-program")}</span>
                  <input
                    type="text"
                    required
                    aria-label={t("ret-benefits-program")}
                    value={benefitProgram}
                    onChange={(e) => setBenefitProgram(e.target.value)}
                  />
                </label>

                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-url")}</span>
                    <input
                      type="url"
                      aria-label={t("ret-benefits-login-url")}
                      value={benefitLoginUrl}
                      onChange={(e) => setBenefitLoginUrl(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">{t("ret-benefits-login-user")}</span>
                    <input
                      type="text"
                      aria-label={t("ret-benefits-login-user")}
                      value={benefitLoginUser}
                      onChange={(e) => setBenefitLoginUser(e.target.value)}
                    />
                  </label>
                </div>

                <label className="field">
                  <span className="field-label">{t("ret-benefits-notes")}</span>
                  <textarea
                    rows={3}
                    aria-label={t("ret-benefits-notes")}
                    value={benefitNotes}
                    onChange={(e) => setBenefitNotes(e.target.value)}
                  />
                </label>

                <div className="btn-row">
                  <button
                    type="submit"
                    className="btn-primary btn-sm"
                    disabled={benefitBusy || !benefitProgram.trim()}
                  >
                    {editingBenefitId !== null ? t("ret-benefits-save") : t("ret-benefits-add")}
                  </button>
                  {editingBenefitId !== null && (
                    <button
                      type="button"
                      className="btn-sm btn-subtle"
                      onClick={resetBenefitForm}
                    >
                      {t("dialog-cancel")}
                    </button>
                  )}
                </div>
              </form>
            )}
          </section>
        </aside>
      </div>
    </section>
  );
});
