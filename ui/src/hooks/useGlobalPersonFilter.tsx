// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

type ScreenCounts = {
  totalCount?: number;
  countsByPersonId?: ReadonlyMap<number, number> | Readonly<Record<number, number>>;
};

export interface GlobalPersonFilterContextValue {
  selectedPersonId: number | null;
  setSelectedPersonId: (personId: number | null) => void;
  screenCounts: ScreenCounts | null;
  setScreenCounts: (next: ScreenCounts | null) => void;
  hideLocalPersonFilter: true;
}

const GlobalPersonFilterContext = createContext<GlobalPersonFilterContextValue | null>(null);

export function GlobalPersonFilterProvider({
  selectedPersonId,
  setSelectedPersonId,
  screenKey,
  children,
}: Pick<GlobalPersonFilterContextValue, "selectedPersonId" | "setSelectedPersonId"> & {
  screenKey: string;
  children: ReactNode;
}) {
  const [report, setReport] = useState<{ screenKey: string; counts: ScreenCounts } | null>(null);
  const setScreenCounts = useCallback((counts: ScreenCounts | null) => {
    setReport((current) => (
      counts ? { screenKey, counts } : current?.screenKey === screenKey ? null : current
    ));
  }, [screenKey]);
  const value = useMemo<GlobalPersonFilterContextValue>(() => ({
    selectedPersonId,
    setSelectedPersonId,
    screenCounts: report?.screenKey === screenKey ? report.counts : null,
    setScreenCounts,
    hideLocalPersonFilter: true,
  }), [selectedPersonId, setSelectedPersonId, report, screenKey, setScreenCounts]);

  return <GlobalPersonFilterContext value={value}>{children}</GlobalPersonFilterContext>;
}

export function useGlobalPersonFilter(): GlobalPersonFilterContextValue | null {
  return useContext(GlobalPersonFilterContext);
}

export function useReportGlobalPersonCounts(
  totalCount?: number,
  countsByPersonId?: ScreenCounts["countsByPersonId"],
) {
  const setScreenCounts = useGlobalPersonFilter()?.setScreenCounts;

  useLayoutEffect(() => {
    if (!setScreenCounts || (totalCount === undefined && countsByPersonId === undefined)) return;
    setScreenCounts({ totalCount, countsByPersonId });
    return () => setScreenCounts(null);
  }, [setScreenCounts, totalCount, countsByPersonId]);
}
