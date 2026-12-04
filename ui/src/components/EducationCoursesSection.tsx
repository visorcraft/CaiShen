import { LedgerWriteButton, LedgerWriteForm, LedgerWriteSelect } from "./LedgerWriteControls";
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useI18n } from "@/i18n/I18nProvider";
import {
  defaultCurrencyScale,
  minorUnitsToEditableString,
  parseBalanceExpressionToMinor,
} from "@/i18n/format";
import type { StaticMessageId } from "@/i18n/keys";
import type { CaiShenClient } from "@/ipc/client";
import { beginEditorSecretLoad } from "./revealEditorSecrets";
import type {
  AccountRowDto,
  EducationCourseDto,
  EducationCourseStatus,
  EducationFundingCurrencyTotalsDto,
  EducationFundingDto,
  EducationFundingKind,
  EducationOverviewDto,
  EducationProfileDto,
  PersonDto,
} from "@/ipc/types";
import { DateInputWithToday } from "./DateInputWithToday";
import { EmptyState } from "./EmptyState";
import { PasswordInput } from "./PasswordInput";
import { copyPlainText, useContextMenu } from "./ContextMenu";
import {
  EducationCoursesFilterBar,
  filterEducationCourses,
  type CourseStatusFilter,
} from "./EducationCoursesFilterBar";
import {
  filterEducationFundingBySource,
  type EducationFundingSourceFilter,
} from "./EducationFundingBreakdownBar";
import { CollapsibleHeaderSection } from "./ScreenHeader";
import { MaskedMoneyValue, MaskedValue } from "./MaskedValue";
import { useGlobalPersonFilter, useReportGlobalPersonCounts } from "@/hooks/useGlobalPersonFilter";
import { PersonFilterBar } from "./PersonFilterBar";
import { SecretFieldControl } from "./SecretFieldControl";
import type { BannerMessage } from "./StatusBanner";
import { creditsBpsToEditable, parseCreditsToBps } from "./formHelpers";
import { useConfirmDialog } from "./ConfirmDialog";
import { useScreenActions } from "./useScreenActions";
import { useSecretActions } from "./useSecretActions";
import { useToast } from "./ToastProvider";

const COURSE_STATUSES: readonly {
  readonly code: EducationCourseStatus;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "planned", labelKey: "edu-course-status-planned" },
  { code: "in_progress", labelKey: "edu-course-status-in-progress" },
  { code: "completed", labelKey: "edu-course-status-completed" },
  { code: "dropped", labelKey: "edu-course-status-dropped" },
];

const FUNDING_KINDS: readonly {
  readonly code: EducationFundingKind;
  readonly labelKey: StaticMessageId;
}[] = [
  { code: "scholarship", labelKey: "edu-funding-kind-scholarship" },
  { code: "grant", labelKey: "edu-funding-kind-grant" },
  { code: "withdrawal_529", labelKey: "edu-funding-kind-withdrawal-529" },
  { code: "out_of_pocket", labelKey: "edu-funding-kind-out-of-pocket" },
  { code: "tuition", labelKey: "edu-funding-kind-tuition" },
];

function courseStatusBadgeClass(status: string): string {
  switch (status) {
    case "completed":
      return "status-badge status-badge--fresh";
    case "in_progress":
      return "status-badge status-badge--aging";
    case "dropped":
      return "status-badge status-badge--stale";
    default:
      return "status-badge status-badge--unknown";
  }
}

export interface EducationCoursesSectionProps {
  client: CaiShenClient;
  overview: EducationOverviewDto;
  people: PersonDto[];
  accounts: AccountRowDto[];
  today: string;
  confirmBeforeDelete?: boolean;
  readOnly?: boolean;
  maskAmounts?: boolean;
  lockEpoch: number;
  reportingCurrency: string;
  reportingScale: number;
  selectedPersonId?: number | null;
  onSelectPerson?: (personId: number | null) => void;
  courseStatusFilter?: CourseStatusFilter;
  onCourseStatusFilterChange?: (next: CourseStatusFilter) => void;
  courseTermFilter?: string | null;
  onCourseTermFilterChange?: (next: string | null) => void;
  courseSearchQuery?: string;
  onCourseSearchQueryChange?: (next: string) => void;
  fundingKindFilter?: EducationFundingSourceFilter;
  onFundingKindFilterChange?: (next: EducationFundingSourceFilter) => void;
  hideCourseFilterBar?: boolean;
  hideCourseList?: boolean;
  editCourseRequest?: { course: EducationCourseDto; nonce: number } | null;
  onDataUpdated: () => Promise<void>;
  onLockedError: () => void;
  onBanner: (banner: BannerMessage | null) => void;
}

export const EducationCoursesSection = memo(function EducationCoursesSection({
  client,
  overview,
  people,
  accounts,
  today,
  confirmBeforeDelete = true,
  readOnly = false,
  maskAmounts = false,
  lockEpoch,
  reportingCurrency,
  reportingScale,
  selectedPersonId: controlledPersonId,
  onSelectPerson,
  courseStatusFilter: controlledCourseStatusFilter,
  onCourseStatusFilterChange,
  courseTermFilter: controlledCourseTermFilter,
  onCourseTermFilterChange,
  courseSearchQuery: controlledCourseSearchQuery,
  onCourseSearchQueryChange,
  fundingKindFilter: controlledFundingKindFilter,
  onFundingKindFilterChange,
  hideCourseFilterBar = false,
  hideCourseList = false,
  editCourseRequest = null,
  onDataUpdated,
  onLockedError,
  onBanner,
}: EducationCoursesSectionProps) {
  const { locale, t, formatMoney, formatDate, formatInt, formatError } = useI18n();
  const { confirm } = useConfirmDialog();
  const { pushToast } = useToast();
  const { openContextMenu } = useContextMenu();
  const mountedRef = useRef(true);
  const lockEpochRef = useRef(lockEpoch);
  lockEpochRef.current = lockEpoch;
  const profBusyRef = useRef(false);
  const courseBusyRef = useRef(false);
  const fundBusyRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const activePeople = useMemo(() => people.filter((p) => !p.archived), [people]);
  const openAccounts = useMemo(() => accounts.filter((a) => !a.closed_on), [accounts]);

  const { handleError, openExternalUrl } = useScreenActions({
    client,
    onLockedError,
    onBanner,
    onConflict: onDataUpdated,
  });
  const secretActions = useSecretActions({
    client,
    lockEpoch,
    onLockedError,
    onNotice: onBanner,
  });

  // Person filter (supports controlled state from EducationScreen or standalone local state)
  const [localPersonId, setLocalPersonId] = useState<number | null>(null);
  const globalPersonFilter = useGlobalPersonFilter();
  const selectedPersonId = globalPersonFilter ? globalPersonFilter.selectedPersonId : controlledPersonId !== undefined ? controlledPersonId : localPersonId;
  const setSelectedPersonId = globalPersonFilter?.setSelectedPersonId ?? onSelectPerson ?? setLocalPersonId;

  // Course filters (supports controlled state from EducationScreen or standalone local state)
  const [localCourseStatusFilter, setLocalCourseStatusFilter] =
    useState<CourseStatusFilter>("all");
  const [localCourseTermFilter, setLocalCourseTermFilter] = useState<string | null>(null);
  const [localCourseSearchQuery, setLocalCourseSearchQuery] = useState("");
  const effectiveCourseStatusFilter =
    controlledCourseStatusFilter !== undefined
      ? controlledCourseStatusFilter
      : localCourseStatusFilter;
  const setEffectiveCourseStatusFilter =
    onCourseStatusFilterChange ?? setLocalCourseStatusFilter;
  const effectiveCourseTermFilter =
    controlledCourseTermFilter !== undefined
      ? controlledCourseTermFilter
      : localCourseTermFilter;
  const setEffectiveCourseTermFilter =
    onCourseTermFilterChange ?? setLocalCourseTermFilter;
  const effectiveCourseSearchQuery =
    controlledCourseSearchQuery !== undefined
      ? controlledCourseSearchQuery
      : localCourseSearchQuery;
  const setEffectiveCourseSearchQuery =
    onCourseSearchQueryChange ?? setLocalCourseSearchQuery;

  useEffect(() => {
    setLocalPersonId(null);
    setLocalCourseStatusFilter("all");
    setLocalCourseTermFilter(null);
    setLocalCourseSearchQuery("");
  }, [lockEpoch]);

  // Profile form state
  const [editingProfileId, setEditingProfileId] = useState<number | null>(null);
  const [editingProfileVersion, setEditingProfileVersion] = useState(1);
  const [profPersonId, setProfPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [profSchoolName, setProfSchoolName] = useState("");
  const [profStudentId, setProfStudentId] = useState("");
  const [profGrade, setProfGrade] = useState("");
  const [profPortalUrl, setProfPortalUrl] = useState("");
  const [profPortalUser, setProfPortalUser] = useState("");
  const [profPortalPw, setProfPortalPw] = useState("");
  const [profClearPw, setProfClearPw] = useState(false);
  const profSecretLoadGen = useRef(0);
  const profClearPwRef = useRef(false);
  const revealedPortalPwRef = useRef("");
  profClearPwRef.current = profClearPw;
  const [profHasSavedPw, setProfHasSavedPw] = useState(false);
  const [profScheduleNotes, setProfScheduleNotes] = useState("");
  const [profNotes, setProfNotes] = useState("");
  const [profBusy, setProfBusy] = useState(false);

  // Course form state
  const [editingCourseId, setEditingCourseId] = useState<number | null>(null);
  const [editingCourseVersion, setEditingCourseVersion] = useState(1);
  const [coursePersonId, setCoursePersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [courseProfileId, setCourseProfileId] = useState("");
  const [courseName, setCourseName] = useState("");
  const [courseGradeTerm, setCourseGradeTerm] = useState("");
  const [courseSubject, setCourseSubject] = useState("");
  const [courseStatus, setCourseStatus] = useState<string>("planned");
  const [courseEstCompletion, setCourseEstCompletion] = useState("");
  const [courseCompletedOn, setCourseCompletedOn] = useState("");
  const [courseCredits, setCourseCredits] = useState("");
  const [courseGradeMark, setCourseGradeMark] = useState("");
  const [courseNotes, setCourseNotes] = useState("");
  const [courseBusy, setCourseBusy] = useState(false);

  // Funding form state
  const [editingFundingId, setEditingFundingId] = useState<number | null>(null);
  const [editingFundingVersion, setEditingFundingVersion] = useState(1);
  const [fundPersonId, setFundPersonId] = useState<number>(activePeople[0]?.id ?? 0);
  const [fundDate, setFundDate] = useState(today || "2026-01-01");
  const [fundTerm, setFundTerm] = useState("");
  const [fundKind, setFundKind] = useState<string>("scholarship");
  const [fundTitle, setFundTitle] = useState("");
  const [fundSource, setFundSource] = useState("");
  const [fundAccountId, setFundAccountId] = useState("");
  const [fundAmount, setFundAmount] = useState("");
  const [fundCurrency, setFundCurrency] = useState(reportingCurrency || "USD");
  const [fundConfirmation, setFundConfirmation] = useState("");
  const [fundNotes, setFundNotes] = useState("");
  const [fundBusy, setFundBusy] = useState(false);

  useEffect(() => {
    const fallbackId = selectedPersonId ?? activePeople[0]?.id ?? 0;
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === profPersonId)) {
      setProfPersonId(fallbackId);
    }
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === coursePersonId)) {
      setCoursePersonId(fallbackId);
    }
    if (activePeople.length > 0 && !activePeople.some((p) => p.id === fundPersonId)) {
      setFundPersonId(fallbackId);
    }
  }, [activePeople, selectedPersonId, profPersonId, coursePersonId, fundPersonId]);

  useEffect(() => {
    if (selectedPersonId !== null && editingProfileId === null) {
      setProfPersonId(selectedPersonId);
    }
    if (selectedPersonId !== null && editingCourseId === null) {
      setCoursePersonId(selectedPersonId);
    }
    if (selectedPersonId !== null && editingFundingId === null) {
      setFundPersonId(selectedPersonId);
    }
  }, [selectedPersonId, editingProfileId, editingCourseId, editingFundingId]);

  const filteredProfiles = useMemo(
    () =>
      overview.profiles.filter(
        (p) => selectedPersonId === null || p.person_id === selectedPersonId,
      ),
    [overview.profiles, selectedPersonId],
  );

  const personCourses = useMemo(
    () =>
      selectedPersonId === null
        ? overview.courses
        : overview.courses.filter((c) => c.person_id === selectedPersonId),
    [overview.courses, selectedPersonId],
  );

  const filteredCourses = useMemo(
    () =>
      filterEducationCourses(
        personCourses,
        effectiveCourseStatusFilter,
        effectiveCourseSearchQuery,
        effectiveCourseTermFilter,
      ),
    [
      personCourses,
      effectiveCourseStatusFilter,
      effectiveCourseSearchQuery,
      effectiveCourseTermFilter,
    ],
  );

  const hasActiveCourseFilters =
    effectiveCourseStatusFilter !== "all" ||
    effectiveCourseTermFilter !== null ||
    effectiveCourseSearchQuery.trim().length > 0;

  const clearCourseFilters = () => {
    setEffectiveCourseStatusFilter("all");
    setEffectiveCourseTermFilter(null);
    setEffectiveCourseSearchQuery("");
  };

  const effectiveFundingKindFilter: EducationFundingSourceFilter =
    controlledFundingKindFilter ?? "all";

  const filteredFunding = useMemo(() => {
    const byPerson = overview.funding.filter(
      (f) => selectedPersonId === null || f.person_id === selectedPersonId,
    );
    return filterEducationFundingBySource(byPerson, effectiveFundingKindFilter);
  }, [overview.funding, selectedPersonId, effectiveFundingKindFilter]);

  const summary = useMemo(() => {
    if (selectedPersonId !== null) {
      const found = overview.per_person.find((p) => p.person_id === selectedPersonId);
      if (found) {
        return {
          completed: found.courses_completed,
          inProgress: found.courses_in_progress,
          planned: found.courses_planned,
          fundingByCurrency: found.funding_by_currency,
        };
      }
      return {
        completed: 0,
        inProgress: 0,
        planned: 0,
        fundingByCurrency: [] as EducationFundingCurrencyTotalsDto[],
      };
    }
    return {
      completed: overview.total_courses_completed,
      inProgress: overview.total_courses_in_progress,
      planned: overview.total_courses_planned,
      fundingByCurrency: overview.total_funding_by_currency,
    };
  }, [overview, selectedPersonId]);

  const formatCurrencyRollup = (
    pick: (row: EducationFundingCurrencyTotalsDto) => string,
  ): string => {
    if (summary.fundingByCurrency.length === 0) {
      return formatMoney("0", reportingCurrency, reportingScale);
    }
    return summary.fundingByCurrency
      .map((row) => {
        const sc =
          row.currency_code === reportingCurrency
            ? reportingScale
            : defaultCurrencyScale(row.currency_code);
        return formatMoney(pick(row), row.currency_code, sc);
      })
      .join(" + ");
  };

  const localizeCourseStatus = (status: string): string => {
    const found = COURSE_STATUSES.find((s) => s.code === status);
    return found ? t(found.labelKey) : status;
  };

  const localizeFundingKind = (kind: string): string => {
    const found = FUNDING_KINDS.find((k) => k.code === kind);
    return found ? t(found.labelKey) : kind;
  };

  // Profile actions
  const loadStoredPortalPassword = (profile: EducationProfileDto) => {
    beginEditorSecretLoad(
      client,
      profile.has_portal_password
        ? [{ entity: "education_profile", id: profile.id, field: "portal_password" }]
        : [],
      {
        generation: profSecretLoadGen,
        epoch: lockEpochRef,
        onLocked: onLockedError,
        apply: (values) => {
          const password = values.portal_password;
          if (!password) return;
          revealedPortalPwRef.current = password;
          setProfPortalPw((prev) => (prev === "" && !profClearPwRef.current ? password : prev));
        },
      },
    );
  };

  const resetProfileForm = () => {
    profSecretLoadGen.current += 1;
    revealedPortalPwRef.current = "";
    setEditingProfileId(null);
    setEditingProfileVersion(1);
    setProfSchoolName("");
    setProfStudentId("");
    setProfGrade("");
    setProfPortalUrl("");
    setProfPortalUser("");
    setProfPortalPw("");
    setProfClearPw(false);
    setProfHasSavedPw(false);
    setProfScheduleNotes("");
    setProfNotes("");
  };

  const startEditProfile = (p: EducationProfileDto) => {
    setEditingProfileId(p.id);
    setEditingProfileVersion(p.version);
    setProfPersonId(p.person_id);
    setProfSchoolName(p.school_name);
    setProfStudentId(p.student_id ?? "");
    setProfGrade(p.current_grade ?? "");
    setProfPortalUrl(p.portal_url ?? "");
    setProfPortalUser(p.portal_username ?? "");
    setProfPortalPw("");
    setProfClearPw(false);
    profClearPwRef.current = false;
    setProfHasSavedPw(p.has_portal_password);
    revealedPortalPwRef.current = "";
    loadStoredPortalPassword(p);
    setProfScheduleNotes(p.grade_schedule_notes ?? "");
    setProfNotes(p.notes ?? "");
  };

  const handleSubmitProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || !profPersonId || !profSchoolName.trim()) return;
    setProfBusy(true);
    onBanner(null);
    try {
      if (editingProfileId !== null) {
        const saved = await client.updateEducationProfile(editingProfileId, {
          expected_version: editingProfileVersion,
          person_id: profPersonId,
          school_name: profSchoolName.trim(),
          student_id: profStudentId.trim() || null,
          current_grade: profGrade.trim() || null,
          portal_url: profPortalUrl.trim() || null,
          portal_username: profPortalUser.trim() || null,
          ...(profClearPw
            ? { portal_password: null }
            : profPortalPw.length > 0 && profPortalPw !== revealedPortalPwRef.current
              ? { portal_password: profPortalPw }
              : {}),
          grade_schedule_notes: profScheduleNotes.trim() || null,
          notes: profNotes.trim() || null,
        });
        secretActions.hide({
          entity: "education_profile",
          id: editingProfileId,
          field: "portal_password",
        });
        resetProfileForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-profile-saved", { school: saved.school_name }) });
      } else {
        const saved = await client.createEducationProfile({
          person_id: profPersonId,
          school_name: profSchoolName.trim(),
          student_id: profStudentId.trim() || null,
          current_grade: profGrade.trim() || null,
          portal_url: profPortalUrl.trim() || null,
          portal_username: profPortalUser.trim() || null,
          portal_password: profPortalPw.length > 0 ? profPortalPw : null,
          grade_schedule_notes: profScheduleNotes.trim() || null,
          notes: profNotes.trim() || null,
        });
        resetProfileForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-profile-saved", { school: saved.school_name }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setProfBusy(false);
    }
  };

  const handleDeleteProfile = async (id: number) => {
    if (readOnly || profBusy || profBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    const target = overview.profiles.find((p) => p.id === id);
    profBusyRef.current = true;
    try {
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.school_name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setProfBusy(true);
      onBanner(null);
      try {
        await client.deleteEducationProfile(id);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        if (editingProfileId === id) resetProfileForm();
        secretActions.hide({ entity: "education_profile", id, field: "portal_password" });
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("edu-profile-deleted") });
      } catch (err) {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          handleError(err);
        }
      } finally {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          setProfBusy(false);
        }
      }
    } finally {
      if (lockEpochRef.current === startEpoch) {
        profBusyRef.current = false;
      }
    }
  };

  // Course actions
  const resetCourseForm = () => {
    setEditingCourseId(null);
    setEditingCourseVersion(1);
    setCourseProfileId("");
    setCourseName("");
    setCourseGradeTerm("");
    setCourseSubject("");
    setCourseStatus("planned");
    setCourseEstCompletion("");
    setCourseCompletedOn("");
    setCourseCredits("");
    setCourseGradeMark("");
    setCourseNotes("");
  };

  const startEditCourse = (c: EducationCourseDto) => {
    setEditingCourseId(c.id);
    setEditingCourseVersion(c.version);
    setCoursePersonId(c.person_id);
    setCourseProfileId(c.profile_id != null ? String(c.profile_id) : "");
    setCourseName(c.course_name);
    setCourseGradeTerm(c.grade_or_term ?? "");
    setCourseSubject(c.subject ?? "");
    setCourseStatus(c.status);
    setCourseEstCompletion(c.estimated_completion_on ?? "");
    setCourseCompletedOn(c.completed_on ?? "");
    setCourseCredits(creditsBpsToEditable(c.credits_bps));
    setCourseGradeMark(c.grade_mark ?? "");
    setCourseNotes(c.notes ?? "");
  };

  useEffect(() => {
    if (!editCourseRequest) {
      return;
    }
    startEditCourse(editCourseRequest.course);
    if (typeof document !== "undefined") {
      const formEl = document.querySelector('[data-testid="edu-course-form"]');
      if (formEl && typeof formEl.scrollIntoView === "function") {
        formEl.scrollIntoView({ block: "nearest" });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editCourseRequest?.nonce]);

  const handleSubmitCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || !coursePersonId || !courseName.trim()) return;
    const creditsBps = parseCreditsToBps(courseCredits);
    if (creditsBps !== null && Number.isNaN(creditsBps)) {
      onBanner({ kind: "error", text: formatError("invalid_constraint") });
      return;
    }
    setCourseBusy(true);
    onBanner(null);
    try {
      if (editingCourseId !== null) {
        const saved = await client.updateEducationCourse(editingCourseId, {
          expected_version: editingCourseVersion,
          person_id: coursePersonId,
          profile_id: courseProfileId ? Number(courseProfileId) : null,
          grade_or_term: courseGradeTerm.trim() || null,
          subject: courseSubject.trim() || null,
          course_name: courseName.trim(),
          status: courseStatus,
          estimated_completion_on: courseEstCompletion.trim() || null,
          completed_on: courseCompletedOn.trim() || null,
          credits_bps: creditsBps,
          grade_mark: courseGradeMark.trim() || null,
          notes: courseNotes.trim() || null,
        });
        resetCourseForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-course-saved", { name: saved.course_name }) });
      } else {
        const saved = await client.createEducationCourse({
          person_id: coursePersonId,
          profile_id: courseProfileId ? Number(courseProfileId) : null,
          grade_or_term: courseGradeTerm.trim() || null,
          subject: courseSubject.trim() || null,
          course_name: courseName.trim(),
          status: courseStatus,
          estimated_completion_on: courseEstCompletion.trim() || null,
          completed_on: courseCompletedOn.trim() || null,
          credits_bps: creditsBps,
          grade_mark: courseGradeMark.trim() || null,
          notes: courseNotes.trim() || null,
        });
        resetCourseForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-course-saved", { name: saved.course_name }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setCourseBusy(false);
    }
  };

  const handleQuickCourseStatus = async (c: EducationCourseDto, nextStatus: string) => {
    if (readOnly) return;
    setCourseBusy(true);
    onBanner(null);
    try {
      await client.updateEducationCourse(c.id, {
        expected_version: c.version,
        status: nextStatus,
        ...(nextStatus === "completed" && !c.completed_on && today ? { completed_on: today } : {}),
      });
      await onDataUpdated();
      onBanner({ kind: "success", text: t("edu-course-saved", { name: c.course_name }) });
    } catch (err) {
      handleError(err);
    } finally {
      setCourseBusy(false);
    }
  };

  const handleDeleteCourse = async (id: number) => {
    if (readOnly || courseBusy || courseBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    const target = overview.courses.find((c) => c.id === id);
    courseBusyRef.current = true;
    try {
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.course_name })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setCourseBusy(true);
      onBanner(null);
      try {
        await client.deleteEducationCourse(id);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        if (editingCourseId === id) resetCourseForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("edu-course-deleted") });
      } catch (err) {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          handleError(err);
        }
      } finally {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          setCourseBusy(false);
        }
      }
    } finally {
      if (lockEpochRef.current === startEpoch) {
        courseBusyRef.current = false;
      }
    }
  };

  // Funding actions
  const resetFundingForm = () => {
    setEditingFundingId(null);
    setEditingFundingVersion(1);
    setFundDate(today || "2026-01-01");
    setFundTerm("");
    setFundKind("scholarship");
    setFundTitle("");
    setFundSource("");
    setFundAccountId("");
    setFundAmount("");
    setFundCurrency(reportingCurrency || "USD");
    setFundConfirmation("");
    setFundNotes("");
  };

  const startEditFunding = (f: EducationFundingDto) => {
    const sc =
      f.currency_code === reportingCurrency
        ? reportingScale
        : defaultCurrencyScale(f.currency_code);
    setEditingFundingId(f.id);
    setEditingFundingVersion(f.version);
    setFundPersonId(f.person_id);
    setFundDate(f.recorded_on);
    setFundTerm(f.academic_term ?? "");
    setFundKind(f.kind);
    setFundTitle(f.title);
    setFundSource(f.source_or_institution ?? "");
    setFundAccountId(f.from_account_id != null ? String(f.from_account_id) : "");
    setFundAmount(minorUnitsToEditableString(f.amount_minor, sc));
    setFundCurrency(f.currency_code);
    setFundConfirmation(f.confirmation_number ?? "");
    setFundNotes(f.notes ?? "");
  };

  const handleSubmitFunding = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || !fundPersonId || !fundTitle.trim() || !fundDate.trim()) return;
    const curr = fundCurrency.trim().toUpperCase() || reportingCurrency || "USD";
    const sc = curr === reportingCurrency ? reportingScale : defaultCurrencyScale(curr);
    const parsed = parseBalanceExpressionToMinor(fundAmount, sc, locale);
    if (!parsed.ok) {
      onBanner({ kind: "error", text: formatError("invalid_money") });
      return;
    }

    setFundBusy(true);
    onBanner(null);
    try {
      if (editingFundingId !== null) {
        const saved = await client.updateEducationFunding(editingFundingId, {
          expected_version: editingFundingVersion,
          person_id: fundPersonId,
          recorded_on: fundDate.trim(),
          academic_term: fundTerm.trim() || null,
          kind: fundKind,
          title: fundTitle.trim(),
          source_or_institution: fundSource.trim() || null,
          from_account_id: fundAccountId ? Number(fundAccountId) : null,
          amount_minor: parsed.minor.toString(),
          currency_code: curr,
          confirmation_number: fundConfirmation.trim() || null,
          notes: fundNotes.trim() || null,
        });
        resetFundingForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-funding-saved", { title: saved.title }) });
      } else {
        const saved = await client.createEducationFunding({
          person_id: fundPersonId,
          recorded_on: fundDate.trim(),
          academic_term: fundTerm.trim() || null,
          kind: fundKind,
          title: fundTitle.trim(),
          source_or_institution: fundSource.trim() || null,
          from_account_id: fundAccountId ? Number(fundAccountId) : null,
          amount_minor: parsed.minor.toString(),
          currency_code: curr,
          confirmation_number: fundConfirmation.trim() || null,
          notes: fundNotes.trim() || null,
        });
        resetFundingForm();
        await onDataUpdated();
        onBanner({ kind: "success", text: t("edu-funding-saved", { title: saved.title }) });
      }
    } catch (err) {
      handleError(err);
    } finally {
      setFundBusy(false);
    }
  };

  const handleDeleteFunding = async (id: number) => {
    if (readOnly || fundBusy || fundBusyRef.current) return;
    const startEpoch = lockEpochRef.current;
    const target = overview.funding.find((f) => f.id === id);
    fundBusyRef.current = true;
    try {
      if (
        !(await confirm({
          message: target
            ? t("confirm-delete-named-prompt", { name: target.title })
            : t("confirm-delete-prompt"),
          confirmBeforeDelete,
        }))
      ) {
        return;
      }
      if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
      setFundBusy(true);
      onBanner(null);
      try {
        await client.deleteEducationFunding(id);
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        if (editingFundingId === id) resetFundingForm();
        await onDataUpdated();
        if (!mountedRef.current || lockEpochRef.current !== startEpoch) return;
        pushToast({ kind: "success", text: t("edu-funding-deleted") });
      } catch (err) {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          handleError(err);
        }
      } finally {
        if (mountedRef.current && lockEpochRef.current === startEpoch) {
          setFundBusy(false);
        }
      }
    } finally {
      if (lockEpochRef.current === startEpoch) {
        fundBusyRef.current = false;
      }
    }
  };

  useEffect(() => {
    profBusyRef.current = false;
    courseBusyRef.current = false;
    fundBusyRef.current = false;
    setProfBusy(false);
    setCourseBusy(false);
    setFundBusy(false);
  }, [lockEpoch]);

  const [prevLockEpoch, setPrevLockEpoch] = useState(lockEpoch);
  if (prevLockEpoch !== lockEpoch) {
    setPrevLockEpoch(lockEpoch);
    resetProfileForm();
    resetCourseForm();
    resetFundingForm();
    const personId = activePeople[0]?.id ?? 0;
    setProfPersonId(personId);
    setCoursePersonId(personId);
    setFundPersonId(personId);
  }

  const schoolItemCountsByPerson = useMemo(() => {
    const counts = new Map<number, number>();
    for (const p of overview.profiles) {
      counts.set(p.person_id, (counts.get(p.person_id) ?? 0) + 1);
    }
    for (const c of overview.courses) {
      counts.set(c.person_id, (counts.get(c.person_id) ?? 0) + 1);
    }
    for (const f of overview.funding) {
      counts.set(f.person_id, (counts.get(f.person_id) ?? 0) + 1);
    }
    return counts;
  }, [overview.courses, overview.funding, overview.profiles]);
  const totalSchoolItemCount =
    overview.profiles.length + overview.courses.length + overview.funding.length;

  const profilesForCoursePerson = useMemo(
    () => overview.profiles.filter((p) => p.person_id === coursePersonId),
    [overview.profiles, coursePersonId],
  );

  useReportGlobalPersonCounts(totalSchoolItemCount, schoolItemCountsByPerson);

  return (
    <div className="edu-shell" data-testid="education-courses-section">
      <CollapsibleHeaderSection>
        <div className="field-hint">{t("edu-subtitle")}</div>

        {/* Person filter */}
        {!globalPersonFilter?.hideLocalPersonFilter && (
          <PersonFilterBar
            people={activePeople}
            selectedPersonId={selectedPersonId}
            allLabel={t("edu-filter-person-all")}
            ariaLabel={t("edu-title")}
            toggleOffOnReselect={true}
            testId="edu-person-chips"
            totalCount={totalSchoolItemCount}
            countsByPersonId={schoolItemCountsByPerson}
            onSelectPerson={setSelectedPersonId}
          />
        )}

        {/* Summary metrics */}
        <div className="edu-summary-grid" data-testid="edu-summary-grid">
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-completed")}</span>
            <strong className="mono-num" data-testid="edu-metric-completed">
              {formatInt(summary.completed)}
            </strong>
          </div>
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-in-progress")}</span>
            <strong className="mono-num" data-testid="edu-metric-in-progress">
              {formatInt(summary.inProgress)}
            </strong>
          </div>
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-planned")}</span>
            <strong className="mono-num" data-testid="edu-metric-planned">
              {formatInt(summary.planned)}
            </strong>
          </div>
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-scholarships")}</span>
            <MaskedValue
              as="strong"
              value={formatCurrencyRollup((r) =>
                (BigInt(r.scholarship_minor) + BigInt(r.grant_minor)).toString(),
              )}
              masked={maskAmounts}
              className="mono-num"
              testId="edu-metric-scholarships"
            />
          </div>
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-529")}</span>
            <MaskedValue
              as="strong"
              value={formatCurrencyRollup((r) => r.withdrawal_529_minor)}
              masked={maskAmounts}
              className="mono-num"
              testId="edu-metric-529"
            />
          </div>
          <div className="edu-summary-tile">
            <span className="field-hint">{t("edu-metric-out-of-pocket")}</span>
            <MaskedValue
              as="strong"
              value={formatCurrencyRollup((r) => r.out_of_pocket_minor)}
              masked={maskAmounts}
              className="mono-num"
              testId="edu-metric-out-of-pocket"
            />
          </div>
        </div>
      </CollapsibleHeaderSection>

      {/* 1. Academic Profiles */}
      <section className="edu-section" data-testid="edu-profiles-section">
        <div className="edu-section-header">
          <h3>{t("edu-profiles-title")}</h3>
          <span className="tag-badge mono-num">{filteredProfiles.length}</span>
        </div>

        {activePeople.length > 0 && (
          <LedgerWriteForm
            className="inv-detail-editor inv-detail-editor--flush"
            data-testid="edu-profile-form"
            onSubmit={(e) => void handleSubmitProfile(e)}
          >
            <div className="field-group">
              <label htmlFor="edu-prof-person">{t("edu-profile-person")}</label>
              <select
                id="edu-prof-person"
                value={profPersonId}
                onChange={(e) => setProfPersonId(Number(e.target.value))}
              >
                {activePeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.preferred_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-school">{t("edu-profile-school")}</label>
              <input
                id="edu-prof-school"
                type="text"
                required
                value={profSchoolName}
                onChange={(e) => setProfSchoolName(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-sid">{t("edu-profile-student-id")}</label>
              <input
                id="edu-prof-sid"
                type="text"
                value={profStudentId}
                onChange={(e) => setProfStudentId(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-grade">{t("edu-profile-grade")}</label>
              <input
                id="edu-prof-grade"
                type="text"
                value={profGrade}
                onChange={(e) => setProfGrade(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-url">{t("edu-profile-portal-url")}</label>
              <input
                id="edu-prof-url"
                type="url"
                value={profPortalUrl}
                onChange={(e) => setProfPortalUrl(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-user">{t("edu-profile-portal-user")}</label>
              <input
                id="edu-prof-user"
                type="text"
                value={profPortalUser}
                onChange={(e) => setProfPortalUser(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-pw">{t("edu-profile-portal-password-input")}</label>
              <PasswordInput
                id="edu-prof-pw"
                autoComplete="new-password"
                disabled={readOnly || profBusy}
                lockEpoch={lockEpoch}
                value={profPortalPw}
                onChange={(next) => {
                  setProfPortalPw(next);
                  if (next.length > 0) {
                    profClearPwRef.current = false;
                    setProfClearPw(false);
                  }
                }}
              />
              {editingProfileId !== null && profHasSavedPw && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={profClearPw}
                    onChange={(e) => {
                      profClearPwRef.current = e.target.checked;
                      setProfClearPw(e.target.checked);
                      if (e.target.checked) setProfPortalPw("");
                    }}
                  />
                  <span>{t("edu-profile-portal-password-clear")}</span>
                </label>
              )}
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-sched">{t("edu-profile-schedule-notes")}</label>
              <input
                id="edu-prof-sched"
                type="text"
                value={profScheduleNotes}
                onChange={(e) => setProfScheduleNotes(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-prof-notes">{t("col-notes")}</label>
              <input
                id="edu-prof-notes"
                type="text"
                value={profNotes}
                onChange={(e) => setProfNotes(e.target.value)}
              />
            </div>
            <div className="btn-row">
              {editingProfileId !== null && (
                <button type="button" className="btn-sm btn-subtle" disabled={profBusy} onClick={resetProfileForm}>
                  {t("dialog-cancel")}
                </button>
              )}
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={readOnly || profBusy || !profSchoolName.trim()}
                aria-busy={profBusy || undefined}
                data-testid="edu-profile-submit-btn"
              >
                {editingProfileId !== null ? t("edu-profile-save") : t("edu-profile-add")}
              </button>
            </div>
          </LedgerWriteForm>
        )}

        {filteredProfiles.length === 0 ? (
          <EmptyState compact={true} message={t("edu-profiles-empty")} />
        ) : (
          <div className="edu-item-list">
            {filteredProfiles.map((p) => {
              const pwReq = {
                entity: "education_profile" as const,
                id: p.id,
                field: "portal_password",
              };
              return (
                <article
                  key={p.id}
                  className="edu-item-card"
                  data-testid={`edu-profile-row-${p.id}`}
                  data-search-record={`education_profile:${p.id}`}
                  onContextMenu={(e) => {
                    const entries = [
                      {
                        id: "edit",
                        requiresWrite: true,
                        label: t("ctx-edit"),
                        onSelect: () => startEditProfile(p),
                      },
                      ...(p.portal_url
                        ? [
                            {
                              id: "open-login",
                              label: t("ctx-open-login"),
                              onSelect: () => void openExternalUrl(p.portal_url!),
                            },
                          ]
                        : []),
                      {
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(`${p.person_name} - ${p.school_name}`);
                        },
                      },
                      { id: "div-del", kind: "divider" as const },
                      {
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        disabled: readOnly || profBusy,
                        onSelect: () => void handleDeleteProfile(p.id),
                      },
                    ];
                    openContextMenu(e, entries);
                  }}
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{p.school_name}</strong>
                      <span className="tag-badge">{p.person_name}</span>
                      {p.current_grade && <span className="tag-badge">{p.current_grade}</span>}
                      {p.student_id && (
                        <span className="tag-badge mono-num">
                          {t("edu-profile-student-id")}: {p.student_id}
                        </span>
                      )}
                      {p.portal_username && (
                        <span className="field-hint mono-num">{p.portal_username}</span>
                      )}
                    </div>
                    <div className="btn-row">
                      {p.portal_url && (
                        <button
                          type="button"
                          className="btn-sm btn-subtle"
                          onClick={() => void openExternalUrl(p.portal_url!)}
                        >
                          {t("register-open-login")}
                        </button>
                      )}
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm"
                        onClick={() => startEditProfile(p)}
                      >
                        {t("edu-profile-edit")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={readOnly || profBusy}
                        onClick={() => void handleDeleteProfile(p.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>

                  {p.grade_schedule_notes && (
                    <div className="field-hint">{p.grade_schedule_notes}</div>
                  )}
                  {p.notes && <div className="field-hint">{p.notes}</div>}

                  <SecretFieldControl
                    layout="inline"
                    boxed={true}
                    label={t("edu-profile-portal-password")}
                    hasSecret={p.has_portal_password}
                    isRevealed={secretActions.isRevealed(pwReq)}
                    revealedValue={secretActions.getValue(pwReq)}
                    valueTestId={`edu-profile-pw-${p.id}`}
                    revealTestId={`reveal-edu-profile-pw-${p.id}`}
                    copyTestId={`copy-edu-profile-pw-${p.id}`}
                    revealBusy={secretActions.isRevealBusy(pwReq)}
                    copyBusy={secretActions.isCopyBusy(pwReq)}
                    copiedSecondsLeft={secretActions.copiedSecondsLeftFor(pwReq)}
                    revealedSecondsLeft={secretActions.revealedSecondsLeftFor(pwReq)}
                    onToggleReveal={() => void secretActions.toggleReveal(pwReq)}
                    onCopy={() => void secretActions.copySecret(pwReq)}
                  />
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Courses Tracker */}
      <section className="edu-section" data-testid="edu-courses-section">
        <div className="edu-section-header">
          <h3>{t("edu-courses-title")}</h3>
          <span className="tag-badge mono-num">{filteredCourses.length}</span>
        </div>

        {/* Course filters */}
        <CollapsibleHeaderSection>
          {!hideCourseFilterBar && (
            <EducationCoursesFilterBar
              courses={personCourses}
              filteredCount={filteredCourses.length}
              statusFilter={effectiveCourseStatusFilter}
              onStatusFilterChange={setEffectiveCourseStatusFilter}
              termFilter={effectiveCourseTermFilter}
              onTermFilterChange={setEffectiveCourseTermFilter}
              searchQuery={effectiveCourseSearchQuery}
              onSearchQueryChange={setEffectiveCourseSearchQuery}
              onClearFilters={clearCourseFilters}
            />
          )}
        </CollapsibleHeaderSection>

        {activePeople.length > 0 && (
          <LedgerWriteForm
            className="inv-detail-editor"
            data-testid="edu-course-form"
            onSubmit={(e) => void handleSubmitCourse(e)}
          >
            <div className="field-group">
              <label htmlFor="edu-crs-person">{t("edu-profile-person")}</label>
              <select
                id="edu-crs-person"
                value={coursePersonId}
                onChange={(e) => {
                  setCoursePersonId(Number(e.target.value));
                  setCourseProfileId("");
                }}
              >
                {activePeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.preferred_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-profile">{t("edu-course-profile")}</label>
              <select
                id="edu-crs-profile"
                value={courseProfileId}
                onChange={(e) => setCourseProfileId(e.target.value)}
              >
                <option value="">{t("edu-course-profile-none")}</option>
                {profilesForCoursePerson.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.school_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-name">{t("edu-course-name")}</label>
              <input
                id="edu-crs-name"
                type="text"
                required
                value={courseName}
                onChange={(e) => setCourseName(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-term">{t("edu-course-grade-term")}</label>
              <input
                id="edu-crs-term"
                type="text"
                value={courseGradeTerm}
                onChange={(e) => setCourseGradeTerm(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-subj">{t("edu-course-subject")}</label>
              <input
                id="edu-crs-subj"
                type="text"
                value={courseSubject}
                onChange={(e) => setCourseSubject(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-status">{t("edu-course-status")}</label>
              <select
                id="edu-crs-status"
                value={courseStatus}
                onChange={(e) => setCourseStatus(e.target.value)}
              >
                {COURSE_STATUSES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {t(s.labelKey)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-est">{t("edu-course-est-completion")}</label>
              <DateInputWithToday
                id="edu-crs-est"
                today={today}
                disabled={readOnly || courseBusy}
                value={courseEstCompletion}
                onChange={setCourseEstCompletion}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-comp">{t("edu-course-completed-on")}</label>
              <DateInputWithToday
                id="edu-crs-comp"
                today={today}
                disabled={readOnly || courseBusy}
                value={courseCompletedOn}
                onChange={setCourseCompletedOn}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-cred">{t("edu-course-credits")}</label>
              <input
                id="edu-crs-cred"
                type="text"
                placeholder="3.0"
                style={{ width: "86px" }}
                value={courseCredits}
                onChange={(e) => setCourseCredits(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-mark">{t("edu-course-grade-mark")}</label>
              <input
                id="edu-crs-mark"
                type="text"
                placeholder={t("edu-course-grade-placeholder")}
                style={{ width: "80px" }}
                value={courseGradeMark}
                onChange={(e) => setCourseGradeMark(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-crs-notes">{t("col-notes")}</label>
              <input
                id="edu-crs-notes"
                type="text"
                value={courseNotes}
                onChange={(e) => setCourseNotes(e.target.value)}
              />
            </div>
            <div className="btn-row">
              {editingCourseId !== null && (
                <button type="button" className="btn-sm btn-subtle" disabled={courseBusy} onClick={resetCourseForm}>
                  {t("dialog-cancel")}
                </button>
              )}
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={readOnly || courseBusy || !courseName.trim()}
                aria-busy={courseBusy || undefined}
                data-testid="edu-course-submit-btn"
              >
                {editingCourseId !== null ? t("edu-course-save") : t("edu-course-add")}
              </button>
            </div>
          </LedgerWriteForm>
        )}

        {!hideCourseList && (filteredCourses.length === 0 ? (
          <EmptyState
            compact={true}
            variant={hasActiveCourseFilters ? "filtered" : "default"}
            message={
              hasActiveCourseFilters ? t("edu-courses-filter-empty") : t("edu-courses-empty")
            }
            actionLabel={hasActiveCourseFilters ? t("edu-courses-filter-clear") : undefined}
            onAction={hasActiveCourseFilters ? clearCourseFilters : undefined}
            actionTestId="edu-courses-empty-clear-filters"
          />
        ) : (
          <div className="edu-item-list">
            {filteredCourses.map((c) => (
              <article
                key={c.id}
                className="edu-item-card"
                data-testid={`edu-course-row-${c.id}`}
                data-search-record={`education_course:${c.id}`}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    {
                      id: "edit",
                      requiresWrite: true,
                      label: t("ctx-edit"),
                      onSelect: () => startEditCourse(c),
                    },
                    {
                      id: "copy",
                      label: t("ctx-copy"),
                      onSelect: () => {
                        void copyPlainText(`${c.person_name} - ${c.course_name}`);
                      },
                    },
                    { id: "div-del", kind: "divider" },
                    {
                      id: "delete",
                      requiresWrite: true,
                      label: t("ctx-delete"),
                      danger: true,
                      disabled: readOnly || courseBusy,
                      onSelect: () => handleDeleteCourse(c.id),
                    },
                  ])
                }
              >
                <div className="inv-card-header">
                  <div className="row-wrap">
                    <strong>{c.course_name}</strong>
                    <span className={courseStatusBadgeClass(c.status)}>
                      {localizeCourseStatus(c.status)}
                    </span>
                    <span className="tag-badge">{c.person_name}</span>
                    {c.school_name && <span className="tag-badge">{c.school_name}</span>}
                    {c.grade_or_term && <span className="tag-badge">{c.grade_or_term}</span>}
                    {c.subject && <span className="tag-badge">{c.subject}</span>}
                    {c.credits_bps != null && (
                      <span className="tag-badge mono-num" data-testid={`edu-course-credits-${c.id}`}>
                        {creditsBpsToEditable(c.credits_bps)} {t("edu-course-credits")}
                      </span>
                    )}
                    {c.grade_mark && (
                      <span className="tag-badge mono-num">{c.grade_mark}</span>
                    )}
                  </div>
                  <div className="btn-row">
                    <LedgerWriteSelect
                      aria-label={`${c.course_name} ${t("edu-course-status")}`}
                      data-testid={`edu-course-quick-status-${c.id}`}
                      value={c.status}
                      disabled={readOnly || courseBusy}
                      onChange={(e) => void handleQuickCourseStatus(c, e.target.value)}
                    >
                      {COURSE_STATUSES.map((s) => (
                        <option key={s.code} value={s.code}>
                          {t(s.labelKey)}
                        </option>
                      ))}
                    </LedgerWriteSelect>
                    <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditCourse(c)}>
                      {t("edu-course-edit")}
                    </LedgerWriteButton>
                    <LedgerWriteButton
                      type="button"
                      className="btn-sm btn-danger"
                      disabled={readOnly || courseBusy}
                      onClick={() => void handleDeleteCourse(c.id)}
                    >
                      {t("nw-action-delete")}
                    </LedgerWriteButton>
                  </div>
                </div>
                <div className="row-wrap field-hint">
                  {c.estimated_completion_on && (
                    <span className="mono-num">
                      {t("edu-course-est-completion")}: {formatDate(c.estimated_completion_on)}
                    </span>
                  )}
                  {c.completed_on && (
                    <span className="mono-num">
                      {t("edu-course-completed-on")}: {formatDate(c.completed_on)}
                    </span>
                  )}
                  {c.notes && <span>{c.notes}</span>}
                </div>
              </article>
            ))}
          </div>
        ))}
      </section>

      {/* 3. Scholarships & Academic Funding */}
      <section className="edu-section" data-testid="edu-funding-section">
        <div className="edu-section-header">
          <h3>{t("edu-funding-title")}</h3>
          <span className="tag-badge mono-num">{filteredFunding.length}</span>
          {effectiveFundingKindFilter !== "all" && onFundingKindFilterChange && (
            <button
              type="button"
              className="btn-sm btn-subtle"
              data-testid="edu-funding-section-clear-filter"
              onClick={() => onFundingKindFilterChange("all")}
            >
              {t("edu-funding-breakdown-clear-filter")}
            </button>
          )}
        </div>

        {activePeople.length > 0 && (
          <LedgerWriteForm
            className="inv-detail-editor inv-detail-editor--flush"
            data-testid="edu-funding-form"
            onSubmit={(e) => void handleSubmitFunding(e)}
          >
            <div className="field-group">
              <label htmlFor="edu-fnd-person">{t("edu-profile-person")}</label>
              <select
                id="edu-fnd-person"
                value={fundPersonId}
                onChange={(e) => setFundPersonId(Number(e.target.value))}
              >
                {activePeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.preferred_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-date">{t("edu-funding-date")}</label>
              <DateInputWithToday
                id="edu-fnd-date"
                required
                today={today}
                disabled={readOnly || fundBusy}
                value={fundDate}
                onChange={setFundDate}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-term">{t("edu-funding-term")}</label>
              <input
                id="edu-fnd-term"
                type="text"
                value={fundTerm}
                onChange={(e) => setFundTerm(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-kind">{t("edu-funding-kind")}</label>
              <select
                id="edu-fnd-kind"
                value={fundKind}
                onChange={(e) => setFundKind(e.target.value)}
              >
                {FUNDING_KINDS.map((fk) => (
                  <option key={fk.code} value={fk.code}>
                    {t(fk.labelKey)}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-title">{t("edu-funding-item-title")}</label>
              <input
                id="edu-fnd-title"
                type="text"
                required
                value={fundTitle}
                onChange={(e) => setFundTitle(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-src">{t("edu-funding-source")}</label>
              <input
                id="edu-fnd-src"
                type="text"
                value={fundSource}
                onChange={(e) => setFundSource(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-acct">{t("edu-funding-account")}</label>
              <select
                id="edu-fnd-acct"
                value={fundAccountId}
                onChange={(e) => setFundAccountId(e.target.value)}
              >
                <option value="">{t("lp-loan-linked-none")}</option>
                {openAccounts.map((a) => (
                  <option key={a.id} value={String(a.id)}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-amt">{t("edu-funding-amount")}</label>
              <input
                id="edu-fnd-amt"
                type="text"
                required
                value={fundAmount}
                onChange={(e) => setFundAmount(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-curr">{t("edu-funding-currency")}</label>
              <input
                id="edu-fnd-curr"
                type="text"
                style={{ width: "80px" }}
                value={fundCurrency}
                onChange={(e) => setFundCurrency(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-conf">{t("edu-funding-confirmation")}</label>
              <input
                id="edu-fnd-conf"
                type="text"
                value={fundConfirmation}
                onChange={(e) => setFundConfirmation(e.target.value)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="edu-fnd-notes">{t("col-notes")}</label>
              <input
                id="edu-fnd-notes"
                type="text"
                value={fundNotes}
                onChange={(e) => setFundNotes(e.target.value)}
              />
            </div>
            <div className="btn-row">
              {editingFundingId !== null && (
                <button type="button" className="btn-sm btn-subtle" disabled={fundBusy} onClick={resetFundingForm}>
                  {t("dialog-cancel")}
                </button>
              )}
              <button
                type="submit"
                className="btn-primary btn-sm"
                disabled={readOnly || fundBusy || !fundTitle.trim() || !fundAmount.trim()}
                aria-busy={fundBusy || undefined}
                data-testid="edu-funding-submit-btn"
              >
                {editingFundingId !== null ? t("edu-funding-save") : t("edu-funding-add")}
              </button>
            </div>
          </LedgerWriteForm>
        )}

        {filteredFunding.length === 0 ? (
          <EmptyState
            compact={true}
            message={
              effectiveFundingKindFilter !== "all"
                ? t("edu-funding-breakdown-filter-empty")
                : t("edu-funding-empty")
            }
          />
        ) : (
          <div className="edu-item-list">
            {filteredFunding.map((f) => {
              const sc =
                f.currency_code === reportingCurrency
                  ? reportingScale
                  : defaultCurrencyScale(f.currency_code);
              return (
                <article
                  key={f.id}
                  className="edu-item-card"
                  data-testid={`edu-funding-row-${f.id}`}
                  data-search-record={`education_funding:${f.id}`}
                  onContextMenu={(e) =>
                    openContextMenu(e, [
                      {
                        id: "edit",
                        requiresWrite: true,
                        label: t("ctx-edit"),
                        onSelect: () => startEditFunding(f),
                      },
                      {
                        id: "copy",
                        label: t("ctx-copy"),
                        onSelect: () => {
                          void copyPlainText(
                            maskAmounts
                              ? `${f.person_name} - ${f.title}`
                              : `${f.person_name} - ${f.title}: ${formatMoney(f.amount_minor, f.currency_code, sc)}`,
                          );
                        },
                      },
                      { id: "div-del", kind: "divider" },
                      {
                        id: "delete",
                        requiresWrite: true,
                        label: t("ctx-delete"),
                        danger: true,
                        disabled: readOnly || fundBusy,
                        onSelect: () => void handleDeleteFunding(f.id),
                      },
                    ])
                  }
                >
                  <div className="inv-card-header">
                    <div className="row-wrap">
                      <strong>{f.title}</strong>
                      <span className="tag-badge">{localizeFundingKind(f.kind)}</span>
                      <MaskedMoneyValue
                        valueMinor={f.amount_minor}
                        currency={f.currency_code}
                        scale={sc}
                        maskAmounts={maskAmounts}
                        className="text-strong"
                      />
                      <span className="tag-badge">{f.person_name}</span>
                      <span className="field-hint mono-num">{formatDate(f.recorded_on)}</span>
                      {f.academic_term && <span className="tag-badge">{f.academic_term}</span>}
                      {f.source_or_institution && (
                        <span className="field-hint">{f.source_or_institution}</span>
                      )}
                      {f.from_account_name && (
                        <span className="tag-badge">{f.from_account_name}</span>
                      )}
                      {f.confirmation_number && (
                        <span className="field-hint mono-num">#{f.confirmation_number}</span>
                      )}
                    </div>
                    <div className="btn-row">
                      <LedgerWriteButton type="button" className="btn-sm" onClick={() => startEditFunding(f)}>
                        {t("edu-funding-edit")}
                      </LedgerWriteButton>
                      <LedgerWriteButton
                        type="button"
                        className="btn-sm btn-danger"
                        disabled={readOnly || fundBusy}
                        onClick={() => void handleDeleteFunding(f.id)}
                      >
                        {t("nw-action-delete")}
                      </LedgerWriteButton>
                    </div>
                  </div>
                  {f.notes && <div className="field-hint">{f.notes}</div>}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
});
