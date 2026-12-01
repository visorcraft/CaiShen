// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { createContext, useContext, useEffect, type RefObject } from "react";
import type { SearchHitDto } from "@/ipc/types";

export const SearchTargetContext = createContext<SearchHitDto | null>(null);

export function useSearchTarget() {
  return useContext(SearchTargetContext);
}

export function useFocusSearchTarget(
  mainRef: RefObject<HTMLElement | null>,
  target: SearchHitDto | null,
) {
  useEffect(() => {
    const main = mainRef.current;
    if (!main || !target) return;
    const recordKey = `${target.table}:${target.record_id}`;

    function focusRecord() {
      const record = Array.from(main!.querySelectorAll<HTMLElement>("[data-search-record]"))
        .find((element) => element.dataset.searchRecord === recordKey && element.getClientRects().length > 0);
      if (!record) return false;
      if (record.tabIndex < 0 && !record.hasAttribute("tabindex")) record.tabIndex = -1;
      record.dataset.searchMatch = "true";
      record.focus({ preventScroll: true });
      record.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      return true;
    }

    if (focusRecord()) return;
    // A new destination can render before its ledger data arrives.
    const observer = new MutationObserver(() => {
      if (focusRecord()) observer.disconnect();
    });
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-search-record"] });
    return () => observer.disconnect();
  }, [mainRef, target]);
}
