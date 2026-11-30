// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/i18n/I18nProvider";
import { ToastProvider } from "@/components/ToastProvider";
import {
  EducationCoursesSpreadsheet,
  InsuranceSpreadsheet,
  LoyaltySpreadsheet,
} from "@/components/spreadsheet";
import type { CaiShenClient } from "@/ipc/client";
import type {
  EducationCourseDto,
  LoyaltyProgramDto,
  PolicyRowDto,
  VehicleRowDto,
} from "@/ipc/types";

function mockClipboardWrite() {
  const writeText = vi.fn(async (_text: string) => undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  return writeText;
}

function makePolicy(overrides: Partial<PolicyRowDto> = {}): PolicyRowDto {
  return {
    id: 1,
    policy_type: "auto",
    carrier_name: "qa-verify-carrier-alpha",
    has_policy_number: true,
    last4: "9876",
    term_start: "2026-01-01",
    term_end: "2026-12-31",
    renewal_date: "2026-12-31",
    premium_amount_minor: "145000",
    premium_cadence: "annual",
    next_premium_on: "2026-12-31",
    autopay: true,
    pay_from_account_id: null,
    pay_from_account_name: null,
    agent_name: null,
    agent_email: null,
    agent_phone: null,
    agent_company: null,
    login_id: 42,
    login_username: "SECRET-PORTAL-USER",
    login_url: "https://example.com/secret-portal",
    linked_property_id: null,
    linked_property_nickname: "qa-verify-home",
    linked_vehicle_ids: [7],
    death_benefit_minor: null,
    cash_value_minor: null,
    cash_value_as_of: null,
    cash_value_bucket: "none",
    cash_value_counts_toward_net_worth: false,
    no_autopay_warning: false,
    business: false,
    notes: "Comprehensive coverage",
    version: 1,
    owner_ids: [1],
    owner_names: ["qa-verify-owner"],
    primary_owner_color: "#2563eb",
    is_joint: false,
    coverages: [],
    beneficiaries: [],
    ...overrides,
  };
}

function makeVehicle(overrides: Partial<VehicleRowDto> = {}): VehicleRowDto {
  return {
    id: 7,
    nickname: "qa-verify-sedan",
    year: 2024,
    make: "Example",
    model: "Touring",
    has_vin: true,
    vin_last: "123456",
    plate: null,
    plate_region: null,
    owner_person_id: 1,
    owner_name: "qa-verify-owner",
    owner_color: "#2563eb",
    current_odometer_miles: 18000,
    current_odometer_as_of: "2026-03-01",
    value_minor: "2700000",
    value_as_of: "2026-01-01",
    bucket: "vehicles",
    counts_toward_net_worth: true,
    business: false,
    notes: null,
    version: 1,
    linked_policy_ids: [1],
    warranties: [],
    ...overrides,
  };
}

function makeLoyaltyProgram(overrides: Partial<LoyaltyProgramDto> = {}): LoyaltyProgramDto {
  return {
    id: 11,
    name: "qa-verify-air-miles",
    kind: "airline",
    unit: "miles",
    balance: "125400",
    balance_as_of: "2026-04-01",
    last_checked: "2026-04-01",
    staleness: "fresh",
    expiration_policy: "No expiration with activity",
    next_expiration_on: "2027-06-30",
    next_expiration_amount: "10000",
    login_id: 99,
    login_username: "SECRET-LOY-MEMBER",
    login_url: "https://example.com/loyalty-login",
    notes: "Transfer partner",
    version: 1,
    owner_ids: [1],
    owners: [
      {
        person_id: 1,
        preferred_name: "qa-verify-owner",
        color: "#2563eb",
        position: 0,
        share_weight: 100,
      },
    ],
    is_joint: false,
    linked_accounts: [],
    ...overrides,
  };
}

function makeCourse(overrides: Partial<EducationCourseDto> = {}): EducationCourseDto {
  return {
    id: 21,
    person_id: 1,
    person_name: "qa-verify-student",
    profile_id: 1,
    school_name: "Example Academy",
    grade_or_term: "Fall 2026",
    subject: "Mathematics",
    course_name: "qa-verify-calculus",
    status: "in_progress",
    estimated_completion_on: "2026-12-15",
    completed_on: null,
    credits_bps: 35000,
    grade_mark: "A",
    notes: "Honors track",
    version: 1,
    ...overrides,
  };
}

describe("InsuranceSpreadsheet Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized non-secret TSV for visible filtered rows and shows success toast", async () => {
    const writeText = mockClipboardWrite();
    const rows: PolicyRowDto[] = [
      makePolicy({
        id: 1,
        carrier_name: "=SUM(A1:A5)",
        policy_type: "home",
        premium_amount_minor: "145000",
        autopay: true,
        notes: "+cmd('calc')\trenewal",
        last4: "9876",
        login_username: "SECRET-PORTAL-USER",
        login_url: "https://example.com/secret-portal",
      }),
      makePolicy({
        id: 2,
        carrier_name: "qa-verify-other-carrier",
        policy_type: "auto",
        premium_amount_minor: "92000",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <InsuranceSpreadsheet
            rows={rows}
            vehicles={[makeVehicle()]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("insurance-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "SUM" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const tsvLines = copied.split("\n");
    expect(tsvLines).toHaveLength(2);
    expect(tsvLines[0]).toBe(
      "Carrier\tType\tOwner\tTerm start\tTerm end\tPremium\tCadence\tAutoPay\tLinked asset\tStatus\tNotes",
    );
    expect(tsvLines[0]).not.toContain("Policy #");

    const cols = (tsvLines[1] ?? "").split("\t");
    expect(cols).toHaveLength(11);
    expect(cols[0]).toBe("'=SUM(A1:A5)");
    expect(cols[1]).toBe("home");
    expect(cols[2]).toBe("qa-verify-owner");
    expect(cols[5]).toBe("$1,450.00");
    expect(cols[7]).toBe("Yes");
    expect(cols[8]).toBe("qa-verify-home, qa-verify-sedan");
    expect(cols[9]).toBe("Active");
    expect(cols[10]).toBe("'+cmd('calc') renewal");

    expect(copied).not.toContain("9876");
    expect(copied).not.toContain("SECRET-PORTAL-USER");
    expect(copied).not.toContain("secret-portal");
    expect(copied).not.toContain("qa-verify-other-carrier");

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("disables Copy TSV and never copies when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    render(
      <I18nProvider>
        <ToastProvider>
          <InsuranceSpreadsheet
            rows={[makePolicy()]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={true}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("hides Copy TSV button when there are 0 visible rows", () => {
    render(
      <I18nProvider>
        <ToastProvider>
          <InsuranceSpreadsheet
            rows={[]}
            today="2026-04-15"
            reportingCurrency="USD"
            reportingScale={2}
            maskAmounts={false}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });
});

describe("LoyaltySpreadsheet Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized TSV, excludes secrets, never calls revealSecret, and shows toast", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-PIN-4321" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    const rows: LoyaltyProgramDto[] = [
      makeLoyaltyProgram({
        id: 11,
        name: "=HYPERLINK(\"https://example.com\")",
        kind: "airline",
        balance: "125400",
        unit: "miles",
        notes: "+cmd\tbonus",
        login_username: "SECRET-LOY-MEMBER",
        login_url: "https://example.com/loyalty-login",
      }),
      makeLoyaltyProgram({
        id: 12,
        name: "qa-verify-hotel-points",
        kind: "hotel",
        balance: "50000",
        unit: "points",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <LoyaltySpreadsheet
            client={client}
            rows={rows}
            today="2026-04-15"
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("loyalty-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "HYPERLINK" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const tsvLines = copied.split("\n");
    expect(tsvLines).toHaveLength(2);
    expect(tsvLines[0]).toBe(
      "Program\tOwner\tKind\tBalance\tUnit\tExpiration\tNotes",
    );

    const cols = (tsvLines[1] ?? "").split("\t");
    expect(cols).toHaveLength(7);
    expect(cols[0]).toBe("'=HYPERLINK(\"https://example.com\")");
    expect(cols[1]).toBe("qa-verify-owner");
    expect(cols[2]).toBe("Airline");
    expect(cols[3]).toBe("125,400");
    expect(cols[4]).toBe("miles");
    expect(cols[6]).toBe("'+cmd bonus");

    expect(copied).not.toContain("SECRET-LOY-MEMBER");
    expect(copied).not.toContain("loyalty-login");
    expect(copied).not.toContain("SECRET-PIN-4321");
    expect(copied).not.toContain("qa-verify-hotel-points");
    expect(revealSecretSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("disables Copy TSV and never copies when maskAmounts is true", () => {
    const writeText = mockClipboardWrite();
    const client = {} as unknown as CaiShenClient;
    render(
      <I18nProvider>
        <ToastProvider>
          <LoyaltySpreadsheet
            client={client}
            rows={[makeLoyaltyProgram()]}
            today="2026-04-15"
            maskAmounts={true}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(true);
    expect(copyBtn.getAttribute("title")).toBe("Disable privacy mode to copy table");

    fireEvent.click(copyBtn);
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByTestId("toast-card")).toBeNull();
  });

  it("hides Copy TSV button when there are 0 visible rows", () => {
    const client = {} as unknown as CaiShenClient;
    render(
      <I18nProvider>
        <ToastProvider>
          <LoyaltySpreadsheet
            client={client}
            rows={[]}
            today="2026-04-15"
            maskAmounts={false}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });
});

describe("EducationCoursesSpreadsheet Copy TSV export", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("copies formula-sanitized TSV with school, credits, grade, status, and notes, and shows toast", async () => {
    const writeText = mockClipboardWrite();
    const revealSecretSpy = vi.fn(async () => ({ value: "SECRET-SCHOOL-PW" }));
    const client = { revealSecret: revealSecretSpy } as unknown as CaiShenClient;

    const rows: EducationCourseDto[] = [
      makeCourse({
        id: 21,
        person_name: "qa-verify-student",
        course_name: "=SUM(1,2)",
        subject: "Mathematics",
        grade_or_term: "Fall 2026",
        school_name: "Example Academy",
        credits_bps: 35000,
        grade_mark: "A+",
        status: "in_progress",
        estimated_completion_on: "2026-12-15",
        notes: "+cmd\thonors",
      }),
      makeCourse({
        id: 22,
        person_name: "qa-verify-student",
        course_name: "qa-verify-history",
        subject: "History",
        grade_or_term: "Spring 2026",
        school_name: "Example Academy",
        credits_bps: 30000,
        grade_mark: "A",
        status: "completed",
      }),
    ];

    render(
      <I18nProvider>
        <ToastProvider>
          <EducationCoursesSpreadsheet
            client={client}
            rows={rows}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    const searchInput = screen.getByTestId("edu-courses-sheet-toolbar-search");
    fireEvent.change(searchInput, { target: { value: "SUM" } });

    const copyBtn = screen.getByTestId("sheet-copy-tsv-btn") as HTMLButtonElement;
    expect(copyBtn.disabled).toBe(false);

    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    const copied = writeText.mock.calls[0]?.[0] ?? "";
    const tsvLines = copied.split("\n");
    expect(tsvLines).toHaveLength(2);
    expect(tsvLines[0]).toBe(
      "Person\tCourse\tSubject\tGrade / Term\tSchool / program name\tCredits\tGrade mark\tStatus\tEst. completion\tNotes",
    );

    const cols = (tsvLines[1] ?? "").split("\t");
    expect(cols).toHaveLength(10);
    expect(cols[0]).toBe("qa-verify-student");
    expect(cols[1]).toBe("'=SUM(1,2)");
    expect(cols[2]).toBe("Mathematics");
    expect(cols[3]).toBe("Fall 2026");
    expect(cols[4]).toBe("Example Academy");
    expect(cols[5]).toBe("3.5");
    expect(cols[6]).toBe("A+");
    expect(cols[7]).toBe("In progress");
    expect(cols[9]).toBe("'+cmd honors");

    expect(copied).not.toContain("qa-verify-history");
    expect(copied).not.toContain("SECRET-SCHOOL-PW");
    expect(revealSecretSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      const toast = screen.getByTestId("toast-card");
      expect(toast.textContent).toContain("Copied 1 rows as TSV");
    });
  });

  it("hides Copy TSV button when there are 0 visible rows", () => {
    const client = {} as unknown as CaiShenClient;
    render(
      <I18nProvider>
        <ToastProvider>
          <EducationCoursesSpreadsheet
            client={client}
            rows={[]}
            onDataUpdated={async () => {}}
            onLockedError={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );

    expect(screen.queryByTestId("sheet-copy-tsv-btn")).toBeNull();
  });
});
