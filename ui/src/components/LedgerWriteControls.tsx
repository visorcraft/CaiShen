// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { createContext, useContext, type ComponentPropsWithRef } from "react";

export const LedgerReadOnlyContext = createContext(false);

export function useLedgerReadOnly() {
  return useContext(LedgerReadOnlyContext);
}

export function LedgerWriteButton({ disabled, ...props }: ComponentPropsWithRef<"button">) {
  const readOnly = useLedgerReadOnly();
  return <button {...props} disabled={readOnly || disabled} />;
}

export function LedgerWriteInput({ disabled, ...props }: ComponentPropsWithRef<"input">) {
  const readOnly = useLedgerReadOnly();
  return <input {...props} disabled={readOnly || disabled} />;
}

export function LedgerWriteSelect({ disabled, ...props }: ComponentPropsWithRef<"select">) {
  const readOnly = useLedgerReadOnly();
  return <select {...props} disabled={readOnly || disabled} />;
}

export function LedgerWriteForm({ children, onSubmit, ...props }: ComponentPropsWithRef<"form">) {
  const readOnly = useLedgerReadOnly();
  return (
    <form {...props} onSubmit={readOnly ? (event) => event.preventDefault() : onSubmit}>
      {readOnly ? <fieldset disabled className="ledger-write-fields">{children}</fieldset> : children}
    </form>
  );
}
