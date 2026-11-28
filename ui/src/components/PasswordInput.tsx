import { memo, useState, type KeyboardEvent, type RefObject } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface PasswordInputProps {
  id: string;
  value: string;
  revealed: boolean;
  onChange: (value: string) => void;
  onToggleReveal: () => void;
  autoComplete?: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  inputTestId?: string;
  toggleTestId?: string;
  capsLockTestId?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
}

export const PasswordInput = memo(function PasswordInput({
  id,
  value,
  revealed,
  onChange,
  onToggleReveal,
  autoComplete,
  disabled = false,
  inputRef,
  inputTestId,
  toggleTestId,
  capsLockTestId = "caps-lock-warning",
  ariaInvalid,
  ariaDescribedBy,
}: PasswordInputProps) {
  const { t } = useI18n();
  const [capsLockOn, setCapsLockOn] = useState(false);

  const handleKeyEvent = (e: KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === "function") {
      setCapsLockOn(Boolean(e.getModifierState("CapsLock")));
    }
  };

  const showCapsLock = capsLockOn && !disabled;
  const capsLockHintId = `${id}-caps-lock`;
  const describedBy = showCapsLock
    ? ariaDescribedBy
      ? `${ariaDescribedBy} ${capsLockHintId}`
      : capsLockHintId
    : ariaDescribedBy;

  return (
    <div className="password-input-field">
      <div className="password-input-wrap">
        <input
          ref={inputRef}
          id={id}
          className="password-input"
          type={revealed ? "text" : "password"}
          data-password-input="true"
          data-testid={inputTestId}
          value={value}
          disabled={disabled}
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyEvent}
          onKeyUp={handleKeyEvent}
          onBlur={() => setCapsLockOn(false)}
          autoComplete={autoComplete}
        />
        <button
          type="button"
          className="password-toggle-btn"
          aria-pressed={revealed}
          aria-controls={id}
          disabled={disabled}
          data-testid={toggleTestId}
          onClick={onToggleReveal}
        >
          {revealed ? t("secret-hide") : t("secret-reveal")}
        </button>
      </div>
      {showCapsLock && (
        <div
          id={capsLockHintId}
          className="caps-lock-hint"
          role="status"
          aria-live="polite"
          data-testid={capsLockTestId}
        >
          <span className="caps-lock-hint-icon" aria-hidden="true">
            !
          </span>
          <span>{t("auth-caps-lock-on")}</span>
        </div>
      )}
    </div>
  );
});
