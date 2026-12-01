import { memo, useState, type KeyboardEvent, type RefObject } from "react";
import { useI18n } from "@/i18n/I18nProvider";

export interface PasswordInputProps {
  id: string;
  value: string;
  /** Controlled reveal state. Omit (with `onToggleReveal`) to use internal reveal state. */
  revealed?: boolean;
  onChange: (value: string) => void;
  onToggleReveal?: () => void;
  /** Show Caps Lock warning banner when Caps Lock is active. Defaults to `true`. */
  showCapsLock?: boolean;
  autoComplete?: string;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  inputMode?: "text" | "numeric" | "decimal";
  maxLength?: number;
  inputRef?: RefObject<HTMLInputElement | null>;
  inputTestId?: string;
  toggleTestId?: string;
  capsLockTestId?: string;
  ariaLabel?: string;
  ariaInvalid?: boolean;
  ariaDescribedBy?: string;
  /** Re-hides uncontrolled secret values whenever the book locks or switches. */
  lockEpoch?: number;
}

export const PasswordInput = memo(function PasswordInput({
  id,
  value,
  revealed,
  onChange,
  onToggleReveal,
  showCapsLock: enableCapsLock = true,
  autoComplete,
  placeholder,
  required = false,
  autoFocus = false,
  disabled = false,
  className,
  inputClassName,
  inputMode,
  maxLength,
  inputRef,
  inputTestId,
  toggleTestId,
  capsLockTestId = "caps-lock-warning",
  ariaLabel,
  ariaInvalid,
  ariaDescribedBy,
  lockEpoch = 0,
}: PasswordInputProps) {
  const { t } = useI18n();
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [internalRevealed, setInternalRevealed] = useState(false);
  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);

  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    setInternalRevealed(false);
    setCapsLockOn(false);
  }

  const isControlled = revealed !== undefined;
  const isRevealed = isControlled ? revealed : internalRevealed;
  const handleToggleReveal = () => {
    if (onToggleReveal) {
      onToggleReveal();
    } else {
      setInternalRevealed((prev) => !prev);
    }
  };

  const handleKeyEvent = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!enableCapsLock) {
      return;
    }
    if (typeof e.getModifierState === "function") {
      setCapsLockOn(Boolean(e.getModifierState("CapsLock")));
    }
  };

  const showCapsLock = enableCapsLock && capsLockOn && !disabled;
  const capsLockHintId = `${id}-caps-lock`;
  const describedBy = showCapsLock
    ? ariaDescribedBy
      ? `${ariaDescribedBy} ${capsLockHintId}`
      : capsLockHintId
    : ariaDescribedBy;
  const fieldClass = className ? `password-input-field ${className}` : "password-input-field";
  const resolvedInputClass = inputClassName ? `password-input ${inputClassName}` : "password-input";

  return (
    <div className={fieldClass}>
      <div className="password-input-wrap">
        <input
          ref={inputRef}
          id={id}
          className={resolvedInputClass}
          type={isRevealed ? "text" : "password"}
          data-password-input="true"
          data-testid={inputTestId}
          value={value}
          placeholder={placeholder}
          required={required}
          autoFocus={autoFocus}
          disabled={disabled}
          inputMode={inputMode}
          maxLength={maxLength}
          aria-label={ariaLabel}
          aria-invalid={ariaInvalid || undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyEvent}
          onKeyUp={handleKeyEvent}
          onBlur={() => setCapsLockOn(false)}
          autoComplete={autoComplete}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
        />
        <button
          type="button"
          className="password-toggle-btn"
          aria-pressed={isRevealed}
          aria-controls={id}
          disabled={disabled}
          data-testid={toggleTestId}
          onClick={handleToggleReveal}
        >
          {isRevealed ? t("secret-hide") : t("secret-reveal")}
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
