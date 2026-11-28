// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ContextMenuProvider } from "@/components/ContextMenu";
import { ToastProvider } from "@/components/ToastProvider";
import { ContributionsScreen } from "@/components/ContributionsScreen";
import {
  computeContributionBucketCounts,
  computeContributionPersonCounts,
  filterContributionEntries,
  filterContributionLimits,
  filterContributionRooms,
  getRoomBucketKey,
} from "@/components/contributionsFilters";
import type { CaiShenClient } from "@/ipc/client";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  ContributionEntryDto,
  ContributionLimitDto,
  ContributionRoomDto,
  ContributionsOverviewDto,
  PersonDto,
  ViewMode,
} from "@/ipc/types";
import { makeQaRow } from "./mockTransport";

const dummyClient = {} as unknown as CaiShenClient;

function makePerson(overrides: Partial<PersonDto> = {}): PersonDto {
  return {
    id: 1,
    legal_name: "qa-verify-owner-a",
    preferred_name: "qa-verify-owner-a",
    kind: "adult",
    color: "#2563eb",
    relationship: null,
    archived: false,
    ...overrides,
  };
}

function makeRoom(overrides: Partial<ContributionRoomDto> = {}): ContributionRoomDto {
  return {
    person_id: 1,
    person_name: "qa-verify-owner-a",
    subtype_id: 101,
    subtype_code: "401k",
    subtype_label: "401(k)",
    account_kind: "retirement",
    tax_year: 2026,
    limit_amount_minor: "2450000",
    limit_seeded: false,
    limit_note: null,
    employee_used_minor: "1000000",
    employer_total_minor: "200000",
    rollover_total_minor: "0",
    remaining_room_minor: "1450000",
    percent_used_bps: 4082,
    at_90_percent: false,
    at_100_percent: false,
    over_limit: false,
    accounts: [],
    ...overrides,
  };
}

function makeLimit(overrides: Partial<ContributionLimitDto> = {}): ContributionLimitDto {
  return {
    id: 1,
    person_id: 1,
    person_name: "qa-verify-owner-a",
    subtype_id: 101,
    account_kind: "retirement",
    subtype_code: "401k",
    subtype_label: "401(k)",
    tax_year: 2026,
    limit_amount_minor: "2450000",
    note: null,
    seeded: false,
    version: 1,
    ...overrides,
  };
}

function makeEntry(overrides: Partial<ContributionEntryDto> = {}): ContributionEntryDto {
  return {
    id: 1,
    account_id: 501,
    account_name: "qa-verify-401k-a",
    account_kind: "retirement",
    subtype_id: 101,
    subtype_label: "401(k)",
    primary_owner_id: 1,
    primary_owner_name: "qa-verify-owner-a",
    contributed_on: "2026-03-15",
    tax_year: 2026,
    amount_minor: "1000000",
    source: "employee",
    notes: "Payroll deferral",
    over_limit: false,
    shared_remaining_room_minor: null,
    version: 1,
    ...overrides,
  };
}

const SUBTYPES: AccountSubtypeDto[] = [
  { id: 101, account_kind: "retirement", code: "401k", label: "401(k)", seeded: true },
  { id: 102, account_kind: "retirement", code: "roth_ira", label: "Roth IRA", seeded: true },
  { id: 103, account_kind: "retirement", code: "hsa", label: "HSA", seeded: true },
  { id: 104, account_kind: "education", code: "529", label: "529 Plan", seeded: true },
];

const PEOPLE: PersonDto[] = [
  makePerson({ id: 1, preferred_name: "qa-verify-owner-a", color: "#2563eb" }),
  makePerson({ id: 2, preferred_name: "qa-verify-owner-b", color: "#16a34a" }),
  makePerson({ id: 3, preferred_name: "qa-verify-owner-c", color: "#ea580c" }),
];

const ACCOUNTS: AccountRowDto[] = [
  makeQaRow({
    id: 501,
    name: "qa-verify-401k-a",
    kind: "retirement",
    subtype: "401k",
    currency: "USD",
    currency_scale: 2,
    owner_ids: [1],
    owner_names: ["qa-verify-owner-a"],
  }),
  makeQaRow({
    id: 502,
    name: "qa-verify-hsa-a",
    kind: "retirement",
    subtype: "hsa",
    currency: "USD",
    currency_scale: 2,
    owner_ids: [1],
    owner_names: ["qa-verify-owner-a"],
  }),
  makeQaRow({
    id: 503,
    name: "qa-verify-roth-b",
    kind: "retirement",
    subtype: "roth_ira",
    currency: "USD",
    currency_scale: 2,
    owner_ids: [2],
    owner_names: ["qa-verify-owner-b"],
  }),
  makeQaRow({
    id: 504,
    name: "qa-verify-529-b",
    kind: "education",
    subtype: "529",
    currency: "USD",
    currency_scale: 2,
    owner_ids: [2],
    owner_names: ["qa-verify-owner-b"],
  }),
];

function makeFixtureOverview(): ContributionsOverviewDto {
  const rooms: ContributionRoomDto[] = [
    makeRoom({
      person_id: 1,
      person_name: "qa-verify-owner-a",
      subtype_id: 101,
      subtype_code: "401k",
      subtype_label: "401(k)",
      account_kind: "retirement",
      employee_used_minor: "1000000", // $10,000.00
      limit_amount_minor: "2450000", // $24,500.00
      remaining_room_minor: "1450000", // $14,500.00
      accounts: [
        {
          account_id: 501,
          account_name: "qa-verify-401k-a",
          ytd_employee_minor: "1000000",
          ytd_employer_minor: "200000",
          ytd_rollover_minor: "0",
        },
      ],
    }),
    makeRoom({
      person_id: 1,
      person_name: "qa-verify-owner-a",
      subtype_id: 103,
      subtype_code: "hsa",
      subtype_label: "HSA",
      account_kind: "retirement",
      employee_used_minor: "200000", // $2,000.00
      limit_amount_minor: "440000", // $4,400.00
      remaining_room_minor: "240000", // $2,400.00
      accounts: [
        {
          account_id: 502,
          account_name: "qa-verify-hsa-a",
          ytd_employee_minor: "200000",
          ytd_employer_minor: "0",
          ytd_rollover_minor: "0",
        },
      ],
    }),
    makeRoom({
      person_id: 2,
      person_name: "qa-verify-owner-b",
      subtype_id: 102,
      subtype_code: "roth_ira",
      subtype_label: "Roth IRA",
      account_kind: "retirement",
      employee_used_minor: "500000", // $5,000.00
      limit_amount_minor: "750000", // $7,500.00
      remaining_room_minor: "250000", // $2,500.00
      accounts: [
        {
          account_id: 503,
          account_name: "qa-verify-roth-b",
          ytd_employee_minor: "500000",
          ytd_employer_minor: "0",
          ytd_rollover_minor: "0",
        },
      ],
    }),
    makeRoom({
      person_id: 2,
      person_name: "qa-verify-owner-b",
      subtype_id: 104,
      subtype_code: "529",
      subtype_label: "529 Plan",
      account_kind: "education",
      employee_used_minor: "300000", // $3,000.00
      limit_amount_minor: null,
      remaining_room_minor: null,
      percent_used_bps: null,
      accounts: [
        {
          account_id: 504,
          account_name: "qa-verify-529-b",
          ytd_employee_minor: "300000",
          ytd_employer_minor: "0",
          ytd_rollover_minor: "0",
        },
      ],
    }),
  ];

  const limits: ContributionLimitDto[] = [
    makeLimit({
      id: 1,
      person_id: 1,
      person_name: "qa-verify-owner-a",
      subtype_id: 101,
      subtype_code: "401k",
      subtype_label: "401(k)",
      limit_amount_minor: "2450000",
    }),
    makeLimit({
      id: 2,
      person_id: 1,
      person_name: "qa-verify-owner-a",
      subtype_id: 103,
      subtype_code: "hsa",
      subtype_label: "HSA",
      limit_amount_minor: "440000",
    }),
    makeLimit({
      id: 3,
      person_id: 2,
      person_name: "qa-verify-owner-b",
      subtype_id: 102,
      subtype_code: "roth_ira",
      subtype_label: "Roth IRA",
      limit_amount_minor: "750000",
    }),
  ];

  const entries: ContributionEntryDto[] = [
    makeEntry({
      id: 11,
      account_id: 501,
      account_name: "qa-verify-401k-a",
      account_kind: "retirement",
      subtype_id: 101,
      subtype_label: "401(k)",
      primary_owner_id: 1,
      primary_owner_name: "qa-verify-owner-a",
      amount_minor: "1000000",
    }),
    makeEntry({
      id: 12,
      account_id: 502,
      account_name: "qa-verify-hsa-a",
      account_kind: "retirement",
      subtype_id: 103,
      subtype_label: "HSA",
      primary_owner_id: 1,
      primary_owner_name: "qa-verify-owner-a",
      amount_minor: "200000",
    }),
    makeEntry({
      id: 13,
      account_id: 503,
      account_name: "qa-verify-roth-b",
      account_kind: "retirement",
      subtype_id: 102,
      subtype_label: "Roth IRA",
      primary_owner_id: 2,
      primary_owner_name: "qa-verify-owner-b",
      amount_minor: "500000",
    }),
    makeEntry({
      id: 14,
      account_id: 504,
      account_name: "qa-verify-529-b",
      account_kind: "education",
      subtype_id: 104,
      subtype_label: "529 Plan",
      primary_owner_id: 2,
      primary_owner_name: "qa-verify-owner-b",
      amount_minor: "300000",
    }),
  ];

  return {
    tax_year: 2026,
    starter_notice_visible: false,
    rooms,
    limits,
    entries,
  };
}

function renderScreen(opts: {
  overview?: ContributionsOverviewDto;
  viewMode?: ViewMode;
  lockEpoch?: number;
} = {}) {
  const overview = opts.overview ?? makeFixtureOverview();
  const viewMode = opts.viewMode ?? "boxes";
  const lockEpoch = opts.lockEpoch ?? 0;

  return render(
    <I18nProvider>
      <ContextMenuProvider>
        <ToastProvider>
          <ContributionsScreen
            client={dummyClient}
            overview={overview}
            taxYear={2026}
            onChangeTaxYear={vi.fn()}
            people={PEOPLE}
            accounts={ACCOUNTS}
            subtypes={SUBTYPES}
            viewMode={viewMode}
            today="2026-06-15"
            lockEpoch={lockEpoch}
            reportingCurrency="USD"
            reportingScale={2}
            onDataUpdated={vi.fn(async () => {})}
            onLockedError={vi.fn()}
          />
        </ToastProvider>
      </ContextMenuProvider>
    </I18nProvider>,
  );
}

describe("contributionsFilters pure helpers", () => {
  it("computes live per-person room counts with zero IPC", () => {
    const overview = makeFixtureOverview();
    const counts = computeContributionPersonCounts(overview.rooms);
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(2);
    expect(counts.get(3)).toBeUndefined();
  });

  it("computes bucket counts across person-filtered rooms while preserving universe 0-count buckets", () => {
    const overview = makeFixtureOverview();
    const allCounts = computeContributionBucketCounts(overview.rooms);
    expect(allCounts.all).toBe(4);
    expect(allCounts.buckets.map((b) => b.key)).toEqual([
      "retirement:401k",
      "retirement:roth_ira",
      "retirement:hsa",
      "education:529",
    ]);
    expect(allCounts.byKey.get("retirement:401k")).toBe(1);
    expect(allCounts.byKey.get("education:529")).toBe(1);

    const person1Rooms = filterContributionRooms(overview.rooms, 1, "all");
    const person1Buckets = computeContributionBucketCounts(person1Rooms, overview.rooms);
    expect(person1Buckets.all).toBe(2);
    expect(person1Buckets.byKey.get("retirement:401k")).toBe(1);
    expect(person1Buckets.byKey.get("retirement:hsa")).toBe(1);
    expect(person1Buckets.byKey.get("retirement:roth_ira")).toBe(0);
    expect(person1Buckets.byKey.get("education:529")).toBe(0);
  });

  it("disambiguates 'other' subtype across retirement and education kinds", () => {
    const rooms = [
      makeRoom({
        person_id: 1,
        subtype_id: 201,
        subtype_code: "other",
        subtype_label: "Other Retirement",
        account_kind: "retirement",
      }),
      makeRoom({
        person_id: 1,
        subtype_id: 202,
        subtype_code: "other",
        subtype_label: "Other Education",
        account_kind: "education",
      }),
    ];
    expect(getRoomBucketKey(rooms[0]!)).toBe("retirement:other");
    expect(getRoomBucketKey(rooms[1]!)).toBe("education:other");
    const filtered = filterContributionRooms(rooms, null, "education:other");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.subtype_id).toBe(202);
  });

  it("filters rooms, limits, and entries by person and bucket (including room-linked entry fallback)", () => {
    const overview = makeFixtureOverview();
    // Room filter by person + bucket
    expect(filterContributionRooms(overview.rooms, 1, "retirement:hsa")).toHaveLength(1);
    expect(filterContributionRooms(overview.rooms, 1, "hsa")).toHaveLength(1);
    expect(filterContributionRooms(overview.rooms, 1, "education:529")).toHaveLength(0);

    // Limit filter by person + bucket
    expect(filterContributionLimits(overview.limits, 2, "retirement:roth_ira")).toHaveLength(1);
    expect(filterContributionLimits(overview.limits, 2, "retirement:401k")).toHaveLength(0);

    // Entry filter with explicit primary_owner_id & subtype_id
    const b529Entries = filterContributionEntries(
      overview.entries,
      overview.rooms,
      2,
      "education:529",
    );
    expect(b529Entries.map((e) => e.id)).toEqual([14]);

    // Entry filter fallback when primary_owner_id and subtype_id are null (resolved via room.accounts)
    const sparseEntry = makeEntry({
      id: 99,
      account_id: 502,
      account_name: "qa-verify-hsa-a",
      account_kind: "retirement",
      subtype_id: null,
      subtype_label: null,
      primary_owner_id: null,
      primary_owner_name: null,
      amount_minor: "50000",
    });
    expect(
      filterContributionEntries([sparseEntry], overview.rooms, 1, "retirement:hsa").map(
        (e) => e.id,
      ),
    ).toEqual([99]);
    expect(
      filterContributionEntries([sparseEntry], overview.rooms, 2, "retirement:hsa"),
    ).toHaveLength(0);
  });
});

describe("ContributionsScreen PersonFilterBar & Bucket filter pills", () => {
  it("filters Boxes view rooms, entries, KPIs, and shows Clear filters empty-state recovery", () => {
    renderScreen({ viewMode: "boxes" });

    // PersonFilterBar live counts (4 total rooms: 2 for A, 2 for B, 0 for C)
    const personBar = screen.getByTestId("contrib-person-filter");
    expect(within(personBar).getByTestId("person-chip-count-all")).toHaveTextContent("4");
    expect(within(personBar).getByTestId("person-chip-count-1")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-2")).toHaveTextContent("2");
    expect(within(personBar).getByTestId("person-chip-count-3")).toHaveTextContent("0");

    // Initial KPIs: $10k + $2k + $5k + $3k = $20,000.00 contributed; cap $36,400.00
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveTextContent("$36,400.00");

    // Click Person A -> only Person A's card & rooms (401k + HSA = $12,000.00 contributed)
    fireEvent.click(within(personBar).getByRole("button", { name: /qa-verify-owner-a/i }));
    expect(screen.getByTestId("ctr-person-card-1")).toBeInTheDocument();
    expect(screen.queryByTestId("ctr-person-card-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$12,000.00");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveTextContent("$28,900.00");

    // Bucket pill counts updated live for Person A (All=2, 401k=1, HSA=1, Roth IRA=0, 529=0)
    expect(screen.getByTestId("contrib-bucket-filter-all-count")).toHaveTextContent("2");
    expect(screen.getByTestId("contrib-bucket-filter-retirement:401k-count")).toHaveTextContent(
      "1",
    );
    expect(screen.getByTestId("contrib-bucket-filter-retirement:roth_ira-count")).toHaveTextContent(
      "0",
    );

    // Click HSA pill -> only HSA room ($2,000.00 contributed, $4,400.00 cap)
    fireEvent.click(screen.getByTestId("contrib-bucket-filter-retirement:hsa"));
    expect(screen.getByTestId("ctr-room-1-103")).toBeInTheDocument();
    expect(screen.queryByTestId("ctr-room-1-101")).not.toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("contrib-kpi-cap-value")).toHaveTextContent("$4,400.00");

    // Switch to Entries tab -> only HSA entry (#12) is shown in Boxes view
    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    expect(screen.getByTestId("ctr-entry-row-12")).toBeInTheDocument();
    expect(screen.queryByTestId("ctr-entry-row-11")).not.toBeInTheDocument();
    expect(screen.queryByTestId("ctr-entry-row-13")).not.toBeInTheDocument();

    // Click 529 pill while Person A is selected -> 0 matching entries -> Clear filters empty state
    fireEvent.click(screen.getByTestId("contrib-bucket-filter-education:529"));
    expect(screen.getByTestId("contrib-entries-filter-empty")).toBeInTheDocument();

    // Switch back to Rooms tab -> 0 matching rooms -> Clear filters empty state
    fireEvent.click(screen.getByRole("tab", { name: /Dashboard/i }));
    expect(screen.getByTestId("contrib-rooms-filter-empty")).toBeInTheDocument();

    // Click Clear filters inside empty state -> all rooms & KPIs restored
    fireEvent.click(screen.getByTestId("contrib-rooms-empty-clear-filters"));
    expect(screen.getByTestId("ctr-person-card-1")).toBeInTheDocument();
    expect(screen.getByTestId("ctr-person-card-2")).toBeInTheDocument();
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$20,000.00");
  });

  it("syncs Spreadsheet view Rooms & Entries rows and pinned tfoot totals with Person + Bucket filters", () => {
    renderScreen({ viewMode: "spreadsheet" });

    // Initial Rooms tfoot: 4 rows, $20,000.00 contributed, $36,400.00 cap, $19,400.00 remaining
    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (4 rows)");
    expect(screen.getByTestId("contrib-rooms-sheet-total-contributed")).toHaveTextContent(
      "$20,000.00",
    );
    expect(screen.getByTestId("contrib-rooms-sheet-total-limit")).toHaveTextContent("$36,400.00");
    expect(screen.getByTestId("contrib-rooms-sheet-total-remaining")).toHaveTextContent(
      "$19,400.00",
    );

    // Filter to Person B -> 2 rows (Roth IRA $5k + 529 $3k = $8,000.00; cap $7,500.00; remaining $2,500.00)
    const personBar = screen.getByTestId("contrib-person-filter");
    fireEvent.click(within(personBar).getByRole("button", { name: /qa-verify-owner-b/i }));
    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (2 rows)");
    expect(screen.getByTestId("contrib-rooms-sheet-total-contributed")).toHaveTextContent(
      "$8,000.00",
    );
    expect(screen.getByTestId("contrib-rooms-sheet-total-limit")).toHaveTextContent("$7,500.00");
    expect(screen.getByTestId("contrib-rooms-sheet-total-remaining")).toHaveTextContent(
      "$2,500.00",
    );

    // Filter to Roth IRA pill -> 1 row ($5,000.00 contributed, $7,500.00 cap, $2,500.00 remaining)
    fireEvent.click(screen.getByTestId("contrib-bucket-filter-retirement:roth_ira"));
    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-rooms-sheet-total-contributed")).toHaveTextContent(
      "$5,000.00",
    );

    // Switch to Entries tab -> 1 row ($5,000.00) in pinned tfoot
    fireEvent.click(screen.getByRole("tab", { name: /Entries/i }));
    expect(screen.getByTestId("contrib-entries-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-entries-sheet-total-amount")).toHaveTextContent("$5,000.00");

    // Filter to Person C (0 rooms/entries) -> empty-state recovery in Spreadsheet view
    fireEvent.click(within(personBar).getByRole("button", { name: /qa-verify-owner-c/i }));
    expect(screen.getByTestId("contrib-entries-filter-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("contrib-entries-sheet-tfoot")).not.toBeInTheDocument();

    // Clear filters -> all 4 entries ($20,000.00) restored
    fireEvent.click(screen.getByTestId("contrib-entries-empty-clear-filters"));
    expect(screen.getByTestId("contrib-entries-sheet-tfoot")).toHaveTextContent("Total (4 rows)");
    expect(screen.getByTestId("contrib-entries-sheet-total-amount")).toHaveTextContent(
      "$20,000.00",
    );
  });

  it("resets both person and bucket filters synchronously when lockEpoch increments", () => {
    const overview = makeFixtureOverview();
    const { rerender } = renderScreen({ overview, viewMode: "spreadsheet", lockEpoch: 1 });

    const personBar = screen.getByTestId("contrib-person-filter");
    fireEvent.click(within(personBar).getByRole("button", { name: /qa-verify-owner-a/i }));
    fireEvent.click(screen.getByTestId("contrib-bucket-filter-retirement:hsa"));

    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (1 row)");
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$2,000.00");
    expect(screen.getByTestId("contrib-bucket-filter-retirement:hsa")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // Advance lockEpoch -> synchronous reset on render
    rerender(
      <I18nProvider>
        <ContextMenuProvider>
          <ToastProvider>
            <ContributionsScreen
              client={dummyClient}
              overview={overview}
              taxYear={2026}
              onChangeTaxYear={vi.fn()}
              people={PEOPLE}
              accounts={ACCOUNTS}
              subtypes={SUBTYPES}
              viewMode="spreadsheet"
              today="2026-06-15"
              lockEpoch={2}
              reportingCurrency="USD"
              reportingScale={2}
              onDataUpdated={vi.fn(async () => {})}
              onLockedError={vi.fn()}
            />
          </ToastProvider>
        </ContextMenuProvider>
      </I18nProvider>,
    );

    expect(screen.getByTestId("contrib-rooms-sheet-tfoot")).toHaveTextContent("Total (4 rows)");
    expect(screen.getByTestId("contrib-kpi-contributed-value")).toHaveTextContent("$20,000.00");
    expect(screen.getByTestId("contrib-bucket-filter-all")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("contrib-clear-filters")).not.toBeInTheDocument();
  });
});
