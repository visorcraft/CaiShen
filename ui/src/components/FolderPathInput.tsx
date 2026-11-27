import { memo, type RefObject } from "react";

export function FolderPickerIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4.6a2 2 0 0 1 1.5.7l1.4 1.6a2 2 0 0 0 1.5.7H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </svg>
  );
}

export interface FolderPathInputProps {
  id: string;
  value: string;
  placeholder?: string;
  inputTestId?: string;
  browseTestId?: string;
  browseTitle?: string;
  browseLabel: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  onChange: (nextValue: string) => void;
  onBrowse: () => void;
}

export const FolderPathInput = memo(function FolderPathInput({
  id,
  value,
  placeholder,
  inputTestId,
  browseTestId,
  browseTitle,
  browseLabel,
  disabled = false,
  inputRef,
  onChange,
  onBrowse,
}: FolderPathInputProps) {
  return (
    <div className="path-picker">
      <input
        ref={inputRef}
        id={id}
        data-testid={inputTestId}
        className="path-picker-input"
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
      />
      <button
        type="button"
        className="path-picker-btn"
        data-testid={browseTestId}
        title={browseTitle}
        disabled={disabled}
        onClick={onBrowse}
      >
        <FolderPickerIcon />
        <span>{browseLabel}</span>
      </button>
    </div>
  );
});
