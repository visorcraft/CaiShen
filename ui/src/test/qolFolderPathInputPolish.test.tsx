// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  FolderPathInput,
  splitFolderPathPreview,
  type FolderPathInputProps,
} from "@/components/FolderPathInput";

function renderFolderPathInput(overrides: Partial<FolderPathInputProps> = {}) {
  const props: FolderPathInputProps = {
    id: "qa-folder-path",
    value: "",
    browseLabel: "Browse...",
    inputTestId: "qa-folder-input",
    browseTestId: "qa-folder-browse",
    onChange: vi.fn(),
    onBrowse: vi.fn(),
    ...overrides,
  };
  return render(
    <I18nProvider>
      <ToastProvider>
        <FolderPathInput {...props} />
      </ToastProvider>
    </I18nProvider>,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("splitFolderPathPreview (pure cross-platform helper)", () => {
  it("splits POSIX absolute paths and trims trailing slashes", () => {
    expect(splitFolderPathPreview("/srv/qa-verify/CaiShen")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "/srv/qa-verify",
      folderName: "CaiShen",
      normalized: "/srv/qa-verify/CaiShen",
      hasCreateBookSuffix: true,
    });

    expect(splitFolderPathPreview("/srv/qa-verify/household///")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "/srv/qa-verify",
      folderName: "household",
      normalized: "/srv/qa-verify/household",
      hasCreateBookSuffix: false,
    });

    expect(splitFolderPathPreview("/qa-verify.caishen/", "create")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "/",
      folderName: "qa-verify.caishen",
      normalized: "/qa-verify.caishen",
      hasCreateBookSuffix: true,
    });
  });

  it("splits Windows drive-letter and UNC paths cleanly", () => {
    expect(splitFolderPathPreview("C:\\qa-verify\\CaiShen")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "C:\\qa-verify",
      folderName: "CaiShen",
      normalized: "C:\\qa-verify\\CaiShen",
      hasCreateBookSuffix: true,
    });

    expect(splitFolderPathPreview("C:\\qa-verify\\ledger\\\\")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "C:\\qa-verify",
      folderName: "ledger",
      normalized: "C:\\qa-verify\\ledger",
      hasCreateBookSuffix: false,
    });

    expect(splitFolderPathPreview("\\\\qa-server\\share\\ledger")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "\\\\qa-server\\share",
      folderName: "ledger",
      normalized: "\\\\qa-server\\share\\ledger",
      hasCreateBookSuffix: false,
    });
  });

  it("handles root, relative, and blank paths", () => {
    expect(splitFolderPathPreview("/")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "",
      folderName: "/",
      normalized: "/",
      hasCreateBookSuffix: false,
    });

    expect(splitFolderPathPreview("C:\\")).toEqual({
      isEmpty: false,
      isAbsolute: true,
      hasInvalidChars: false,
      parentDir: "",
      folderName: "C:\\",
      normalized: "C:\\",
      hasCreateBookSuffix: false,
    });

    expect(splitFolderPathPreview("qa-verify/CaiShen")).toEqual({
      isEmpty: false,
      isAbsolute: false,
      hasInvalidChars: false,
      parentDir: "qa-verify",
      folderName: "CaiShen",
      normalized: "qa-verify/CaiShen",
      hasCreateBookSuffix: true,
    });

    expect(splitFolderPathPreview("   ")).toEqual({
      isEmpty: true,
      isAbsolute: false,
      hasInvalidChars: false,
      parentDir: "",
      folderName: "",
      normalized: "",
      hasCreateBookSuffix: false,
    });
  });

  it("flags null bytes and ASCII control characters as invalid", () => {
    const withNull = splitFolderPathPreview("/srv/qa-verify/\u0000bad");
    expect(withNull.isEmpty).toBe(false);
    expect(withNull.hasInvalidChars).toBe(true);
    expect(withNull.hasCreateBookSuffix).toBe(false);

    const withNewline = splitFolderPathPreview("/srv/qa-verify/\nCaiShen");
    expect(withNewline.hasInvalidChars).toBe(true);
  });
});

describe("FolderPathInput component polish", () => {
  it("disables Copy button and hides preview strip when path is blank", () => {
    renderFolderPathInput({ value: "   " });

    const copyBtn = screen.getByTestId("folder-path-copy-btn");
    expect(copyBtn).toBeDisabled();
    expect(screen.queryByTestId("folder-path-preview")).not.toBeInTheDocument();
    expect(screen.queryByTestId("folder-path-status-pill")).not.toBeInTheDocument();
  });

  it("renders dirname/basename split preview, absolute status pill, and copies path with toast feedback", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    renderFolderPathInput({
      value: "/srv/qa-verify/CaiShen",
      mode: "create",
      testId: "create-folder",
    });

    const preview = screen.getByTestId("folder-path-preview");
    expect(preview).toHaveAttribute("title", "/srv/qa-verify/CaiShen");
    expect(preview).toHaveTextContent("/srv/qa-verify/CaiShen");
    expect(preview.querySelector(".folder-path-preview-parent")).toHaveTextContent(
      "/srv/qa-verify/",
    );
    expect(preview.querySelector(".folder-path-preview-leaf")).toHaveTextContent("CaiShen");

    const pill = screen.getByTestId("folder-path-status-pill");
    expect(pill).toHaveAttribute("data-status", "valid");
    expect(pill).toHaveTextContent("Absolute path - CaiShen book folder");

    const copyBtn = screen.getByTestId("create-folder-copy-btn");
    expect(copyBtn).toBeEnabled();
    await user.click(copyBtn);

    expect(writeText).toHaveBeenCalledWith("/srv/qa-verify/CaiShen");
    await waitFor(() => {
      expect(screen.getByTestId("toast-card")).toHaveTextContent(
        "Copied folder path to clipboard.",
      );
    });
  });

  it("shows relative path recommendation pill for relative paths", () => {
    renderFolderPathInput({ value: "qa-verify/ledger" });

    const preview = screen.getByTestId("folder-path-preview");
    expect(preview.querySelector(".folder-path-preview-parent")).toHaveTextContent("qa-verify/");
    expect(preview.querySelector(".folder-path-preview-leaf")).toHaveTextContent("ledger");

    const pill = screen.getByTestId("folder-path-status-pill");
    expect(pill).toHaveAttribute("data-status", "relative");
    expect(pill).toHaveTextContent("Relative path - full path recommended");
  });

  it("shows invalid-character alert pill and suppresses preview strip for control chars", () => {
    renderFolderPathInput({ value: "/srv/qa-verify/\u0000bad" });

    expect(screen.queryByTestId("folder-path-preview")).not.toBeInTheDocument();
    const pill = screen.getByTestId("folder-path-status-pill");
    expect(pill).toHaveAttribute("data-status", "invalid");
    expect(pill).toHaveAttribute("role", "alert");
    expect(pill).toHaveTextContent("Invalid control characters in path");
  });
});
