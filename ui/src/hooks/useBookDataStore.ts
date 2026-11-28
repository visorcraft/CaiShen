import { localYearMonth } from "@/i18n/format";
import type {
  AccountRowDto,
  AccountSubtypeDto,
  AccountsViewDto,
  AgendaViewDto,
  AttachmentMetaDto,
  BenefitsRecordDto,
  BudgetViewDto,
  CardsViewDto,
  CashAccountsViewDto,
  ContributionsOverviewDto,
  CreditScoreDto,
  CurrencyDto,
  CustomColumnDefDto,
  CustomColumnValueDto,
  EducationOverviewDto,
  ExportableRegistersDto,
  IdentityDocumentDto,
  InvestmentsViewDto,
  LoansViewDto,
  LoyaltyActivityDto,
  LoyaltyProgramDto,
  NavCountsDto,
  NeedsReviewDto,
  NetWorthOverviewDto,
  NotificationSyncDto,
  PersonDto,
  PinnedLinkDto,
  PolicyRowDto,
  PropertiesViewDto,
  QuoteDto,
  RetirementEducationViewDto,
  SaveBalanceResponseDto,
  SignupBonusViewDto,
  TaxYearDto,
  UndoResponseDto,
  VehicleRowDto,
} from "@/ipc/types";
import {
  EMPTY_AGENDA_VIEW,
  EMPTY_EDUCATION_OVERVIEW,
  EMPTY_EXPORTABLE,
  EMPTY_NET_WORTH,
  emptyAccountsView,
  emptyBudgetView,
  emptyCardsView,
  emptyCashView,
  emptyContributionsOverview,
  emptyInvestmentsView,
  emptyLoansView,
  emptyPropertiesView,
  emptyRetirementView,
  emptyReviewData,
} from "./appDefaults";

/** Complete in-memory state for an unlocked book. Every field is atomically wiped on PURGE_ALL. */
export interface BookDataState {
  coreLoaded: boolean;
  navCounts: NavCountsDto | null;
  people: PersonDto[];
  reviewData: NeedsReviewDto;
  accountsView: AccountsViewDto;
  investmentsView: InvestmentsViewDto;
  currencies: CurrencyDto[];
  quotes: QuoteDto[];
  retirementView: RetirementEducationViewDto;
  subtypes: AccountSubtypeDto[];
  benefits: BenefitsRecordDto[];
  educationOverview: EducationOverviewDto;
  signupBonuses: SignupBonusViewDto[];
  loansView: LoansViewDto;
  propertiesView: PropertiesViewDto;
  netWorthOverview: NetWorthOverviewDto;
  policies: PolicyRowDto[];
  vehicles: VehicleRowDto[];
  cardsView: CardsViewDto;
  cashView: CashAccountsViewDto;
  budgetView: BudgetViewDto;
  contributionsOverview: ContributionsOverviewDto;
  taxYears: TaxYearDto[];
  pinnedLinks: PinnedLinkDto[];
  loyaltyPrograms: LoyaltyProgramDto[];
  loyaltyActivities: LoyaltyActivityDto[];
  identityDocuments: IdentityDocumentDto[];
  creditScores: CreditScoreDto[];
  latestCreditScores: CreditScoreDto[];
  agendaView: AgendaViewDto;
  lastNotificationSync: NotificationSyncDto | null;
  customColumnDefs: CustomColumnDefDto[];
  customColumnValues: CustomColumnValueDto[];
  accountAttachmentsMeta: AttachmentMetaDto[];
  exportableRegisters: ExportableRegistersDto;
}

export function createEmptyBookDataState(): BookDataState {
  const { year, month } = localYearMonth();
  return {
    coreLoaded: false,
    navCounts: null,
    people: [],
    reviewData: emptyReviewData(),
    accountsView: emptyAccountsView(),
    investmentsView: emptyInvestmentsView(),
    currencies: [],
    quotes: [],
    retirementView: emptyRetirementView(),
    subtypes: [],
    benefits: [],
    educationOverview: EMPTY_EDUCATION_OVERVIEW,
    signupBonuses: [],
    loansView: emptyLoansView(),
    propertiesView: emptyPropertiesView(),
    netWorthOverview: EMPTY_NET_WORTH,
    policies: [],
    vehicles: [],
    cardsView: emptyCardsView(),
    cashView: emptyCashView(),
    budgetView: emptyBudgetView(year, month),
    contributionsOverview: emptyContributionsOverview(year),
    taxYears: [],
    pinnedLinks: [],
    loyaltyPrograms: [],
    loyaltyActivities: [],
    identityDocuments: [],
    creditScores: [],
    latestCreditScores: [],
    agendaView: EMPTY_AGENDA_VIEW,
    lastNotificationSync: null,
    customColumnDefs: [],
    customColumnValues: [],
    accountAttachmentsMeta: [],
    exportableRegisters: EMPTY_EXPORTABLE,
  };
}

export type BookDataAction =
  | { type: "PURGE_ALL" }
  | {
      type: "SET_CORE";
      people: PersonDto[];
      currencies?: CurrencyDto[];
      subtypes?: AccountSubtypeDto[];
      navCounts?: NavCountsDto;
    }
  | { type: "SET_NAV_COUNTS"; navCounts: NavCountsDto }
  | { type: "SET_NEEDS_REVIEW"; reviewData: NeedsReviewDto }
  | { type: "SET_ACCOUNTS"; accountsView: AccountsViewDto }
  | {
      type: "SET_REGISTER_META";
      customColumnDefs: CustomColumnDefDto[];
      customColumnValues: CustomColumnValueDto[];
      accountAttachmentsMeta: AttachmentMetaDto[];
    }
  | { type: "SET_AGENDA"; agendaView: AgendaViewDto; signupBonuses?: SignupBonusViewDto[] }
  | {
      type: "SET_NOTIFICATION_SYNC";
      sync:
        | NotificationSyncDto
        | null
        | ((prev: NotificationSyncDto | null) => NotificationSyncDto | null);
    }
  | { type: "SET_NET_WORTH"; netWorthOverview: NetWorthOverviewDto }
  | {
      type: "SET_INVESTMENTS";
      investmentsView: InvestmentsViewDto;
      currencies?: CurrencyDto[];
      quotes: QuoteDto[];
      signupBonuses?: SignupBonusViewDto[];
    }
  | { type: "SET_INVESTMENTS_VIEW"; investmentsView: InvestmentsViewDto }
  | {
      type: "SET_RETIREMENT";
      retirementView: RetirementEducationViewDto;
      subtypes?: AccountSubtypeDto[];
      signupBonuses?: SignupBonusViewDto[];
      accountsView?: AccountsViewDto;
    }
  | { type: "SET_RETIREMENT_VIEW"; retirementView: RetirementEducationViewDto }
  | {
      type: "SET_EDUCATION";
      retirementView: RetirementEducationViewDto;
      subtypes?: AccountSubtypeDto[];
      educationOverview: EducationOverviewDto;
      signupBonuses?: SignupBonusViewDto[];
      accountsView?: AccountsViewDto;
    }
  | { type: "SET_BENEFITS"; benefits: BenefitsRecordDto[] }
  | {
      type: "SET_ASSETS_PROPERTY";
      loansView: LoansViewDto;
      propertiesView?: PropertiesViewDto;
      vehicles?: VehicleRowDto[];
      policies?: PolicyRowDto[];
    }
  | { type: "SET_LOANS_ONLY"; loansView: LoansViewDto }
  | { type: "SET_PROPERTIES_ONLY"; propertiesView: PropertiesViewDto }
  | {
      type: "SET_INSURANCE";
      policies: PolicyRowDto[];
      vehicles?: VehicleRowDto[];
      propertiesView?: PropertiesViewDto;
      accountsView?: AccountsViewDto;
    }
  | {
      type: "SET_CREDIT_CARDS";
      cardsView: CardsViewDto;
      signupBonuses?: SignupBonusViewDto[];
      accountsView?: AccountsViewDto;
    }
  | {
      type: "SET_BANK_ACCOUNTS";
      cashView: CashAccountsViewDto;
      signupBonuses?: SignupBonusViewDto[];
      accountsView?: AccountsViewDto;
    }
  | { type: "SET_CARDS_ONLY"; cardsView: CardsViewDto }
  | { type: "SET_CASH_ONLY"; cashView: CashAccountsViewDto }
  | {
      type: "SET_BUDGET";
      budgetView: BudgetViewDto;
      accountsView?: AccountsViewDto;
      propertiesView?: PropertiesViewDto;
      policies?: PolicyRowDto[];
    }
  | {
      type: "SET_CONTRIBUTIONS";
      contributionsOverview: ContributionsOverviewDto;
      accountsView?: AccountsViewDto;
      subtypes?: AccountSubtypeDto[];
    }
  | {
      type: "SET_TAX";
      taxYears: TaxYearDto[];
      pinnedLinks: PinnedLinkDto[];
      accountsView?: AccountsViewDto;
    }
  | {
      type: "SET_LOYALTY";
      loyaltyPrograms: LoyaltyProgramDto[];
      loyaltyActivities: LoyaltyActivityDto[];
      accountsView?: AccountsViewDto;
    }
  | {
      type: "SET_IDENTITY";
      identityDocuments: IdentityDocumentDto[];
      creditScores: CreditScoreDto[];
      latestCreditScores: CreditScoreDto[];
    }
  | { type: "SET_BACKUP_EXPORT"; exportableRegisters: ExportableRegistersDto }
  | { type: "PATCH_BALANCE_SAVED"; res: SaveBalanceResponseDto }
  | { type: "PATCH_UNDO_APPLIED"; res: UndoResponseDto }
  | {
      type: "PATCH_CUSTOM_VALUE_SAVED";
      defId: number;
      recordId: number;
      saved: CustomColumnValueDto | null;
      nextRowVersion: number;
    };

export function bookDataReducer(state: BookDataState, action: BookDataAction): BookDataState {
  switch (action.type) {
    case "PURGE_ALL":
      return createEmptyBookDataState();
    case "SET_CORE":
      return {
        ...state,
        coreLoaded: true,
        people: action.people,
        ...(action.currencies !== undefined ? { currencies: action.currencies } : {}),
        ...(action.subtypes !== undefined ? { subtypes: action.subtypes } : {}),
        ...(action.navCounts !== undefined ? { navCounts: action.navCounts } : {}),
      };
    case "SET_NAV_COUNTS":
      return { ...state, navCounts: action.navCounts };
    case "SET_NEEDS_REVIEW":
      return { ...state, reviewData: action.reviewData };
    case "SET_ACCOUNTS":
      return { ...state, accountsView: action.accountsView };
    case "SET_REGISTER_META":
      return {
        ...state,
        customColumnDefs: action.customColumnDefs,
        customColumnValues: action.customColumnValues,
        accountAttachmentsMeta: action.accountAttachmentsMeta,
      };
    case "SET_AGENDA":
      return {
        ...state,
        agendaView: action.agendaView,
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
      };
    case "SET_NOTIFICATION_SYNC":
      return {
        ...state,
        lastNotificationSync:
          typeof action.sync === "function" ? action.sync(state.lastNotificationSync) : action.sync,
      };
    case "SET_NET_WORTH":
      return { ...state, netWorthOverview: action.netWorthOverview };
    case "SET_INVESTMENTS":
      return {
        ...state,
        investmentsView: action.investmentsView,
        ...(action.currencies !== undefined ? { currencies: action.currencies } : {}),
        quotes: action.quotes,
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
      };
    case "SET_INVESTMENTS_VIEW":
      return { ...state, investmentsView: action.investmentsView };
    case "SET_RETIREMENT":
      return {
        ...state,
        retirementView: action.retirementView,
        ...(action.subtypes !== undefined ? { subtypes: action.subtypes } : {}),
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_RETIREMENT_VIEW":
      return { ...state, retirementView: action.retirementView };
    case "SET_EDUCATION":
      return {
        ...state,
        retirementView: action.retirementView,
        ...(action.subtypes !== undefined ? { subtypes: action.subtypes } : {}),
        educationOverview: action.educationOverview,
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_BENEFITS":
      return {
        ...state,
        benefits: action.benefits,
      };
    case "SET_ASSETS_PROPERTY":
      return {
        ...state,
        loansView: action.loansView,
        ...(action.propertiesView !== undefined ? { propertiesView: action.propertiesView } : {}),
        ...(action.vehicles !== undefined ? { vehicles: action.vehicles } : {}),
        ...(action.policies !== undefined ? { policies: action.policies } : {}),
      };
    case "SET_LOANS_ONLY":
      return { ...state, loansView: action.loansView };
    case "SET_PROPERTIES_ONLY":
      return { ...state, propertiesView: action.propertiesView };
    case "SET_INSURANCE":
      return {
        ...state,
        policies: action.policies,
        ...(action.vehicles !== undefined ? { vehicles: action.vehicles } : {}),
        ...(action.propertiesView !== undefined ? { propertiesView: action.propertiesView } : {}),
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_CREDIT_CARDS":
      return {
        ...state,
        cardsView: action.cardsView,
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_BANK_ACCOUNTS":
      return {
        ...state,
        cashView: action.cashView,
        ...(action.signupBonuses !== undefined ? { signupBonuses: action.signupBonuses } : {}),
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_CARDS_ONLY":
      return { ...state, cardsView: action.cardsView };
    case "SET_CASH_ONLY":
      return { ...state, cashView: action.cashView };
    case "SET_BUDGET":
      return {
        ...state,
        budgetView: action.budgetView,
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
        ...(action.propertiesView !== undefined ? { propertiesView: action.propertiesView } : {}),
        ...(action.policies !== undefined ? { policies: action.policies } : {}),
      };
    case "SET_CONTRIBUTIONS":
      return {
        ...state,
        contributionsOverview: action.contributionsOverview,
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
        ...(action.subtypes !== undefined ? { subtypes: action.subtypes } : {}),
      };
    case "SET_TAX":
      return {
        ...state,
        taxYears: action.taxYears,
        pinnedLinks: action.pinnedLinks,
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_LOYALTY":
      return {
        ...state,
        loyaltyPrograms: action.loyaltyPrograms,
        loyaltyActivities: action.loyaltyActivities,
        ...(action.accountsView !== undefined ? { accountsView: action.accountsView } : {}),
      };
    case "SET_IDENTITY":
      return {
        ...state,
        identityDocuments: action.identityDocuments,
        creditScores: action.creditScores,
        latestCreditScores: action.latestCreditScores,
      };
    case "SET_BACKUP_EXPORT":
      return { ...state, exportableRegisters: action.exportableRegisters };
    case "PATCH_BALANCE_SAVED":
      return {
        ...state,
        accountsView: {
          ...state.accountsView,
          rows: state.accountsView.rows.map((r) => (r.id === action.res.row.id ? action.res.row : r)),
          footer: action.res.footer,
          snapshot:
            action.res.snapshot !== undefined ? action.res.snapshot : state.accountsView.snapshot,
        },
      };
    case "PATCH_UNDO_APPLIED": {
      const updatedRow = action.res.row;
      if (!updatedRow) {
        return state;
      }
      return {
        ...state,
        accountsView: {
          ...state.accountsView,
          rows: state.accountsView.rows.map((r) => (r.id === updatedRow.id ? updatedRow : r)),
          footer: action.res.footer ?? state.accountsView.footer,
          snapshot:
            action.res.snapshot !== undefined ? action.res.snapshot : state.accountsView.snapshot,
        },
      };
    }
    case "PATCH_CUSTOM_VALUE_SAVED": {
      const { defId, recordId, saved, nextRowVersion } = action;
      const prevVals = state.customColumnValues;
      const idx = prevVals.findIndex(
        (v) => v.column_def_id === defId && v.record_id === recordId,
      );
      let nextVals: CustomColumnValueDto[];
      if (saved === null) {
        if (idx < 0) {
          nextVals = prevVals;
        } else {
          nextVals = [...prevVals];
          nextVals.splice(idx, 1);
        }
      } else if (idx >= 0) {
        nextVals = [...prevVals];
        nextVals[idx] = saved;
      } else {
        nextVals = [...prevVals, saved];
      }
      return {
        ...state,
        customColumnValues: nextVals,
        accountsView: {
          ...state.accountsView,
          rows: state.accountsView.rows.map((r) =>
            r.id === recordId ? { ...r, version: Math.max(r.version, nextRowVersion) } : r,
          ),
        },
      };
    }
  }
}

export function findSelectedAccountRow(
  state: BookDataState,
  selectedRowId: number | null,
): AccountRowDto | null {
  if (selectedRowId === null) {
    return null;
  }
  const candidates: Array<AccountRowDto | undefined> = [
    state.accountsView.rows.find((r) => r.id === selectedRowId),
    state.reviewData.rows.find((r) => r.id === selectedRowId),
    state.investmentsView.rows.find((r) => r.account.id === selectedRowId)?.account,
    state.retirementView.rows.find((r) => r.account.id === selectedRowId)?.account,
    state.loansView.rows.find((r) => r.account.id === selectedRowId)?.account,
    state.cardsView.rows.find((r) => r.account.id === selectedRowId)?.account,
    state.cashView.rows.find((r) => r.account.id === selectedRowId)?.account,
  ];
  let best: AccountRowDto | null = null;
  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    if (!best || candidate.version > best.version) {
      best = candidate;
    }
  }
  return best;
}
