// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { memo, useMemo, type RefObject } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import { useToast } from "./ToastProvider";

export type FolderPathMode = "open" | "create";

export interface FolderPathPreview {
  isEmpty: boolean;
  isAbsolute: boolean;
  hasInvalidChars: boolean;
  parentDir: string;
  folderName: string;
  normalized: string;
  hasCreateBookSuffix: boolean;
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export function splitFolderPathPreview(
  rawPath: string,
  _mode: FolderPathMode = "open",
): FolderPathPreview {
  const hasControlInRaw = CONTROL_CHAR_RE.test(rawPath);
  const trimmed = rawPath.trim();

  if (trimmed.length === 0 && !hasControlInRaw) {
    return {
      isEmpty: true,
      isAbsolute: false,
      hasInvalidChars: false,
      parentDir: "",
      folderName: "",
      normalized: "",
      hasCreateBookSuffix: false,
    };
  }

  const hasInvalidChars = hasControlInRaw;
  const candidate = trimmed.length > 0 ? trimmed : rawPath;

  let isAbsolute = false;
  let parentDir = "";
  let folderName = "";
  let normalized = candidate;
  let isRoot = false;

  if (candidate.startsWith("\\\\")) {
    // Windows UNC path: \\server\share\ledger
    isAbsolute = true;
    const withoutTrailing = candidate.replace(/[\\/]+$/, "");
    const tail = withoutTrailing.slice(2);
    const segments = tail.split(/[\\/]+/).filter(Boolean);
    if (segments.length === 0) {
      isRoot = true;
      parentDir = "";
      folderName = "\\\\";
      normalized = "\\\\";
    } else if (segments.length === 1) {
      const only = segments[0] ?? "";
      parentDir = "\\\\";
      folderName = only;
      normalized = `\\\\${only}`;
    } else {
      folderName = segments[segments.length - 1] ?? "";
      parentDir = `\\\\${segments.slice(0, -1).join("\\")}`;
      normalized = `\\\\${segments.join("\\")}`;
    }
  } else if (/^[A-Za-z]:[\\/]/.test(candidate)) {
    // Windows drive-letter absolute path: C:\Users\demo\CaiShen or C:/Users/demo/CaiShen
    isAbsolute = true;
    const sep = candidate.includes("\\") ? "\\" : "/";
    const drive = candidate.slice(0, 2);
    const rest = candidate.slice(2).replace(/[\\/]+$/, "");
    const segments = rest.split(/[\\/]+/).filter(Boolean);
    if (segments.length === 0) {
      isRoot = true;
      parentDir = "";
      folderName = `${drive}${sep}`;
      normalized = `${drive}${sep}`;
    } else if (segments.length === 1) {
      const only = segments[0] ?? "";
      parentDir = `${drive}${sep}`;
      folderName = only;
      normalized = `${drive}${sep}${only}`;
    } else {
      folderName = segments[segments.length - 1] ?? "";
      parentDir = `${drive}${sep}${segments.slice(0, -1).join(sep)}`;
      normalized = `${drive}${sep}${segments.join(sep)}`;
    }
  } else if (candidate.startsWith("/")) {
    // POSIX absolute path: /var/lib/caishen/household
    isAbsolute = true;
    const withoutTrailing = candidate.replace(/\/+$/, "");
    const segments = withoutTrailing.split(/\/+/).filter(Boolean);
    if (segments.length === 0) {
      isRoot = true;
      parentDir = "";
      folderName = "/";
      normalized = "/";
    } else if (segments.length === 1) {
      const only = segments[0] ?? "";
      parentDir = "/";
      folderName = only;
      normalized = `/${only}`;
    } else {
      folderName = segments[segments.length - 1] ?? "";
      parentDir = `/${segments.slice(0, -1).join("/")}`;
      normalized = `/${segments.join("/")}`;
    }
  } else {
    // Relative path (e.g. my-books/CaiShen or CaiShen)
    isAbsolute = false;
    const sep = candidate.includes("\\") && !candidate.includes("/") ? "\\" : "/";
    const withoutTrailing = candidate.replace(/[\\/]+$/, "");
    const segments = withoutTrailing.split(/[\\/]+/).filter(Boolean);
    if (segments.length === 0) {
      parentDir = "";
      folderName = candidate;
      normalized = candidate;
    } else if (segments.length === 1) {
      const only = segments[0] ?? "";
      parentDir = "";
      folderName = only;
      normalized = only;
    } else {
      folderName = segments[segments.length - 1] ?? "";
      parentDir = segments.slice(0, -1).join(sep);
      normalized = segments.join(sep);
    }
  }

  const lowerLeaf = folderName.toLowerCase();
  const hasCreateBookSuffix =
    !hasInvalidChars &&
    !isRoot &&
    (lowerLeaf === "caishen" || lowerLeaf.endsWith(".caishen"));

  return {
    isEmpty: false,
    isAbsolute,
    hasInvalidChars,
    parentDir,
    folderName,
    normalized,
    hasCreateBookSuffix,
  };
}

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

function CopyPathIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export interface FolderPathInputProps {
  id: string;
  value: string;
  placeholder?: string;
  inputTestId?: string;
  browseTestId?: string;
  copyTestId?: string;
  testId?: string;
  browseTitle?: string;
  browseLabel: string;
  mode?: FolderPathMode;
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
  copyTestId,
  testId,
  browseTitle,
  browseLabel,
  mode = "open",
  disabled = false,
  inputRef,
  onChange,
  onBrowse,
}: FolderPathInputProps) {
  const { t } = useI18n();
  const { pushToast } = useToast();

  const preview = useMemo(() => splitFolderPathPreview(value, mode), [value, mode]);

  const resolvedCopyTestId =
    copyTestId ?? (testId ? `${testId}-copy-btn` : "folder-path-copy-btn");
  const canCopy = !disabled && value.trim().length > 0;

  const handleCopyPath = async () => {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === "function"
      ) {
        await navigator.clipboard.writeText(trimmed);
        pushToast({ kind: "success", text: t("folder-path-copied-toast") });
      } else {
        pushToast({ kind: "error", text: t("folder-path-copy-failed") });
      }
    } catch {
      pushToast({ kind: "error", text: t("folder-path-copy-failed") });
    }
  };

  const parentPrefix = useMemo(() => {
    if (!preview.parentDir) {
      return "";
    }
    if (preview.parentDir.endsWith("/") || preview.parentDir.endsWith("\\")) {
      return preview.parentDir;
    }
    const sep =
      preview.parentDir.includes("\\") || preview.normalized.includes("\\") ? "\\" : "/";
    return `${preview.parentDir}${sep}`;
  }, [preview.parentDir, preview.normalized]);

  const statusTone = preview.hasInvalidChars
    ? "invalid"
    : !preview.isAbsolute
      ? "relative"
      : "valid";

  const statusLabel = preview.hasInvalidChars
    ? t("folder-path-status-invalid")
    : !preview.isAbsolute
      ? t("folder-path-status-relative")
      : mode === "create" && preview.hasCreateBookSuffix
        ? t("folder-path-status-create-ready")
        : t("folder-path-status-absolute");

  return (
    <div className="path-picker-field">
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
          aria-invalid={preview.hasInvalidChars || undefined}
        />
        <button
          type="button"
          className="path-picker-copy-btn"
          data-testid={resolvedCopyTestId}
          aria-label={t("folder-path-copy-aria")}
          title={t("folder-path-copy-title")}
          disabled={!canCopy}
          onClick={() => void handleCopyPath()}
        >
          <CopyPathIcon />
        </button>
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

      {!preview.isEmpty && (
        <div className="folder-path-meta">
          {!preview.hasInvalidChars && (
            <div
              className="folder-path-preview mono"
              data-testid="folder-path-preview"
              title={value}
            >
              {parentPrefix && (
                <span className="folder-path-preview-parent">{parentPrefix}</span>
              )}
              <span className="folder-path-preview-leaf">{preview.folderName}</span>
            </div>
          )}
          <span
            className={`folder-path-status-pill folder-path-status-pill--${statusTone}`}
            data-testid="folder-path-status-pill"
            data-status={statusTone}
            role={preview.hasInvalidChars ? "alert" : undefined}
          >
            {statusLabel}
          </span>
        </div>
      )}
    </div>
  );
});
