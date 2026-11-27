import { memo, useEffect, useRef, useState } from "react";
import caishenIconUrl from "@/assets/caishen-icon.png";
import { useI18n } from "@/i18n/I18nProvider";
import type { CaiShenClient } from "@/ipc/client";
import type { AboutInfoDto } from "@/ipc/types";
import { useDialogA11y } from "./useDialogA11y";

const FALLBACK_ABOUT: AboutInfoDto = {
  product_name: "CaiShen",
  technical_id: "caishen",
  pronunciation: "cash in",
  origin:
    "The name is the Chinese god of wealth. In Thai, via Teochew, he is ไฉ่ซิงเอี๊ย (Chai Sing Ia), and people call him เทพเจ้าแห่งโชคลาภ, the god of fortune.",
  license: "GPL-3.0-only",
  version: "0.1.0",
  schema_version: 14,
};

export interface AboutModalProps {
  open: boolean;
  client: CaiShenClient;
  onClose: () => void;
}

export const AboutModal = memo(function AboutModal({ open, client, onClose }: AboutModalProps) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [info, setInfo] = useState<AboutInfoDto>(FALLBACK_ABOUT);

  useDialogA11y({ open, containerRef: dialogRef, onClose });

  useEffect(() => {
    if (!open) {
      return;
    }
    let cancelled = false;
    void client
      .getAboutInfo()
      .then((loaded) => {
        if (!cancelled) {
          setInfo(loaded);
        }
      })
      .catch(() => {
        // Keep built-in fallback metadata if transport is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [open, client]);

  if (!open) {
    return null;
  }

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-modal-title"
      data-testid="about-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="modal-panel" style={{ maxWidth: "560px", width: "92vw" }}>
        <div className="modal-header">
          <div className="brand-lockup">
            <img
              src={caishenIconUrl}
              alt=""
              aria-hidden="true"
              width={40}
              height={40}
              className="brand-emblem brand-emblem--about"
            />
            <div>
              <h2 id="about-modal-title">{t("about-title")}</h2>
              <p className="field-hint" data-testid="about-pronunciation">
                {info.product_name} - {t("about-pronunciation", { pronunciation: info.pronunciation })}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose}>
            {t("settings-close")}
          </button>
        </div>

        <div className="secret-box">
          <p data-testid="about-origin-sentence">{t("about-origin-sentence")}</p>
          <p className="muted-text">{t("about-ledger-note")}</p>
        </div>

        <div className="secret-box">
          <div className="secret-row">
            <span className="field-label">{t("about-technical-id")}</span>
            <span className="mono-num" data-testid="about-technical-id">
              {info.technical_id}
            </span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("about-license")}</span>
            <span className="mono-num" data-testid="about-license">
              {info.license}
            </span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("about-version")}</span>
            <span className="mono-num" data-testid="about-version">
              {info.version}
            </span>
          </div>
          <div className="secret-row">
            <span className="field-label">{t("about-schema-version")}</span>
            <span className="mono-num" data-testid="about-schema-version">
              {t("about-schema-value", { version: info.schema_version })}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});
