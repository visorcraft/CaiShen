use std::fmt;

use caishen_core::{
    EducationCourseRow, EducationFundingCurrencyTotals, EducationFundingRow, EducationOverview,
    EducationPersonSummary, EducationProfileRow, NewEducationCourse, NewEducationFunding,
    NewEducationProfile, Patch, UpdateEducationCourse, UpdateEducationFunding,
    UpdateEducationProfile,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use zeroize::Zeroize;

use crate::commands::{
    desktop_commands, parse_optional_date, parse_required_date, DesktopService, IpcError,
};
use crate::commands_accounts_people::{parse_opt_minor_arg, parse_patch_date_str, MinorIntArg};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationCourseDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profile_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub school_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grade_or_term: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    pub course_name: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub estimated_completion_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credits_bps: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grade_mark: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<EducationCourseRow> for EducationCourseDto {
    fn from(c: EducationCourseRow) -> Self {
        Self {
            id: c.id,
            person_id: c.person_id,
            person_name: c.person_name,
            profile_id: c.profile_id,
            school_name: c.school_name,
            grade_or_term: c.grade_or_term,
            subject: c.subject,
            course_name: c.course_name,
            status: c.status,
            estimated_completion_on: c.estimated_completion_on.map(|d| d.to_string()),
            completed_on: c.completed_on.map(|d| d.to_string()),
            credits_bps: c.credits_bps,
            grade_mark: c.grade_mark,
            notes: c.notes,
            version: c.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationFundingDto {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub recorded_on: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub academic_term: Option<String>,
    pub kind: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source_or_institution: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_account_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub from_account_name: Option<String>,
    pub amount_minor: String,
    pub currency_code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub confirmation_number: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub version: i64,
}

impl From<EducationFundingRow> for EducationFundingDto {
    fn from(f: EducationFundingRow) -> Self {
        Self {
            id: f.id,
            person_id: f.person_id,
            person_name: f.person_name,
            recorded_on: f.recorded_on.to_string(),
            academic_term: f.academic_term,
            kind: f.kind,
            title: f.title,
            source_or_institution: f.source_or_institution,
            from_account_id: f.from_account_id,
            from_account_name: f.from_account_name,
            amount_minor: f.amount_minor.to_string(),
            currency_code: f.currency_code,
            confirmation_number: f.confirmation_number,
            notes: f.notes,
            version: f.version,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationFundingCurrencyTotalsDto {
    pub currency_code: String,
    pub scholarship_minor: String,
    pub grant_minor: String,
    pub withdrawal_529_minor: String,
    pub out_of_pocket_minor: String,
    pub tuition_minor: String,
    pub total_funding_minor: String,
    pub net_out_of_pocket_gap_minor: String,
}

impl From<EducationFundingCurrencyTotals> for EducationFundingCurrencyTotalsDto {
    fn from(t: EducationFundingCurrencyTotals) -> Self {
        Self {
            currency_code: t.currency_code,
            scholarship_minor: t.scholarship_minor.to_string(),
            grant_minor: t.grant_minor.to_string(),
            withdrawal_529_minor: t.withdrawal_529_minor.to_string(),
            out_of_pocket_minor: t.out_of_pocket_minor.to_string(),
            tuition_minor: t.tuition_minor.to_string(),
            total_funding_minor: t.total_funding_minor.to_string(),
            net_out_of_pocket_gap_minor: t.net_out_of_pocket_gap_minor.to_string(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationPersonSummaryDto {
    pub person_id: i64,
    pub person_name: String,
    pub profile_count: usize,
    pub courses_completed: usize,
    pub courses_in_progress: usize,
    pub courses_planned: usize,
    pub courses_dropped: usize,
    pub completed_credits_bps: i64,
    pub funding_by_currency: Vec<EducationFundingCurrencyTotalsDto>,
}

impl From<EducationPersonSummary> for EducationPersonSummaryDto {
    fn from(s: EducationPersonSummary) -> Self {
        Self {
            person_id: s.person_id,
            person_name: s.person_name,
            profile_count: s.profile_count,
            courses_completed: s.courses_completed,
            courses_in_progress: s.courses_in_progress,
            courses_planned: s.courses_planned,
            courses_dropped: s.courses_dropped,
            completed_credits_bps: s.completed_credits_bps,
            funding_by_currency: s
                .funding_by_currency
                .into_iter()
                .map(EducationFundingCurrencyTotalsDto::from)
                .collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationOverviewDto {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub person_id: Option<i64>,
    pub profiles: Vec<EducationProfileRow>,
    pub courses: Vec<EducationCourseDto>,
    pub funding: Vec<EducationFundingDto>,
    pub per_person: Vec<EducationPersonSummaryDto>,
    pub total_courses_completed: usize,
    pub total_courses_in_progress: usize,
    pub total_courses_planned: usize,
    pub total_courses_dropped: usize,
    pub total_completed_credits_bps: i64,
    pub total_funding_by_currency: Vec<EducationFundingCurrencyTotalsDto>,
}

impl From<EducationOverview> for EducationOverviewDto {
    fn from(o: EducationOverview) -> Self {
        Self {
            person_id: o.person_id,
            profiles: o.profiles,
            courses: o.courses.into_iter().map(EducationCourseDto::from).collect(),
            funding: o
                .funding
                .into_iter()
                .map(EducationFundingDto::from)
                .collect(),
            per_person: o
                .per_person
                .into_iter()
                .map(EducationPersonSummaryDto::from)
                .collect(),
            total_courses_completed: o.total_courses_completed,
            total_courses_in_progress: o.total_courses_in_progress,
            total_courses_planned: o.total_courses_planned,
            total_courses_dropped: o.total_courses_dropped,
            total_completed_credits_bps: o.total_completed_credits_bps,
            total_funding_by_currency: o
                .total_funding_by_currency
                .into_iter()
                .map(EducationFundingCurrencyTotalsDto::from)
                .collect(),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateEducationProfileInput {
    pub person_id: i64,
    pub school_name: String,
    #[serde(default)]
    pub student_id: Option<String>,
    #[serde(default)]
    pub current_grade: Option<String>,
    #[serde(default)]
    pub portal_url: Option<String>,
    #[serde(default)]
    pub portal_username: Option<String>,
    #[serde(default)]
    pub portal_password: Option<String>,
    #[serde(default)]
    pub grade_schedule_notes: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

impl Drop for CreateEducationProfileInput {
    fn drop(&mut self) {
        if let Some(ref mut pw) = self.portal_password {
            pw.zeroize();
        }
    }
}

impl fmt::Debug for CreateEducationProfileInput {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("CreateEducationProfileInput")
            .field("person_id", &self.person_id)
            .field("school_name", &self.school_name)
            .field(
                "portal_password",
                &self.portal_password.as_ref().map(|_| "[REDACTED]"),
            )
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationProfilePatch {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub school_name: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub student_id: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub current_grade: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub portal_url: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub portal_username: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub portal_password: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub grade_schedule_notes: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

impl Drop for UpdateEducationProfilePatch {
    fn drop(&mut self) {
        if let Patch::Set(ref mut pw) = self.portal_password {
            pw.zeroize();
        }
    }
}

impl fmt::Debug for UpdateEducationProfilePatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redact_pw = match &self.portal_password {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        f.debug_struct("UpdateEducationProfilePatch")
            .field("expected_version", &self.expected_version)
            .field("school_name", &self.school_name)
            .field("portal_password", &redact_pw)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateEducationCourseInput {
    pub person_id: i64,
    #[serde(default)]
    pub profile_id: Option<i64>,
    #[serde(default)]
    pub grade_or_term: Option<String>,
    #[serde(default)]
    pub subject: Option<String>,
    pub course_name: String,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub estimated_completion_on: Option<String>,
    #[serde(default)]
    pub completed_on: Option<String>,
    #[serde(default)]
    pub credits_bps: Option<i64>,
    #[serde(default)]
    pub grade_mark: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationCoursePatch {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub profile_id: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub grade_or_term: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub subject: Patch<String>,
    #[serde(default)]
    pub course_name: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub estimated_completion_on: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub completed_on: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub credits_bps: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub grade_mark: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CreateEducationFundingInput {
    pub person_id: i64,
    pub recorded_on: String,
    #[serde(default)]
    pub academic_term: Option<String>,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub source_or_institution: Option<String>,
    #[serde(default)]
    pub from_account_id: Option<i64>,
    pub amount_minor: MinorIntArg,
    pub currency_code: String,
    #[serde(default)]
    pub confirmation_number: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationFundingPatch {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub recorded_on: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub academic_term: Patch<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub source_or_institution: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub from_account_id: Patch<i64>,
    #[serde(default)]
    pub amount_minor: Option<MinorIntArg>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub confirmation_number: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

impl DesktopService {
    pub fn get_education_overview(
        &self,
        person_id: Option<i64>,
    ) -> Result<EducationOverviewDto, IpcError> {
        if let Some(res) = self.try_hosted_with("get_education_overview", || {
            json!({ "person_id": person_id })
        }) {
            return res;
        }
        let ov = self.with_book_read(|book| book.get_education_overview(person_id))?;
        Ok(EducationOverviewDto::from(ov))
    }

    pub fn list_education_profiles(
        &self,
        person_id: Option<i64>,
    ) -> Result<Vec<EducationProfileRow>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_education_profiles", || {
            json!({ "person_id": person_id })
        }) {
            return res;
        }
        self.with_book_read(|book| book.list_education_profiles(person_id))
    }

    pub fn create_education_profile(
        &self,
        mut input: CreateEducationProfileInput,
    ) -> Result<EducationProfileRow, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_education_profile", || json!({ "input": &input }))
        {
            return res;
        }
        let core_input = NewEducationProfile {
            person_id: input.person_id,
            school_name: std::mem::take(&mut input.school_name),
            student_id: input.student_id.take(),
            current_grade: input.current_grade.take(),
            portal_url: input.portal_url.take(),
            portal_username: input.portal_username.take(),
            portal_password: input.portal_password.take(),
            grade_schedule_notes: input.grade_schedule_notes.take(),
            notes: input.notes.take(),
        };
        self.with_book_write(|book| book.create_education_profile(core_input))
    }

    pub fn update_education_profile(
        &self,
        profile_id: i64,
        mut patch: UpdateEducationProfilePatch,
    ) -> Result<EducationProfileRow, IpcError> {
        if let Some(res) = self.try_hosted_with("update_education_profile", || {
            json!({ "profile_id": profile_id, "patch": &patch })
        }) {
            return res;
        }
        let core_patch = UpdateEducationProfile {
            expected_version: patch.expected_version.take(),
            person_id: patch.person_id.take(),
            school_name: patch.school_name.take(),
            student_id: std::mem::take(&mut patch.student_id),
            current_grade: std::mem::take(&mut patch.current_grade),
            portal_url: std::mem::take(&mut patch.portal_url),
            portal_username: std::mem::take(&mut patch.portal_username),
            portal_password: std::mem::take(&mut patch.portal_password),
            grade_schedule_notes: std::mem::take(&mut patch.grade_schedule_notes),
            notes: std::mem::take(&mut patch.notes),
        };
        self.with_book_write(|book| book.update_education_profile(profile_id, core_patch))
    }

    pub fn delete_education_profile(&self, profile_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_education_profile", || {
            json!({ "profile_id": profile_id })
        }) {
            return res;
        }
        self.with_book_write(|book| book.delete_education_profile(profile_id))
    }

    pub fn list_education_courses(
        &self,
        person_id: Option<i64>,
        profile_id: Option<i64>,
        status: Option<String>,
    ) -> Result<Vec<EducationCourseDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_education_courses", || {
            json!({
                "person_id": person_id,
                "profile_id": profile_id,
                "status": &status,
            })
        }) {
            return res;
        }
        let rows = self.with_book_read(|book| {
            book.list_education_courses(person_id, profile_id, status.as_deref())
        })?;
        Ok(rows.into_iter().map(EducationCourseDto::from).collect())
    }

    pub fn create_education_course(
        &self,
        input: CreateEducationCourseInput,
    ) -> Result<EducationCourseDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_education_course", || json!({ "input": &input }))
        {
            return res;
        }
        let core_input = NewEducationCourse {
            person_id: input.person_id,
            profile_id: input.profile_id,
            grade_or_term: input.grade_or_term,
            subject: input.subject,
            course_name: input.course_name,
            status: input.status,
            estimated_completion_on: parse_optional_date(input.estimated_completion_on.as_deref())?,
            completed_on: parse_optional_date(input.completed_on.as_deref())?,
            credits_bps: input.credits_bps,
            grade_mark: input.grade_mark,
            notes: input.notes,
        };
        let created = self.with_book_write(|book| book.create_education_course(core_input))?;
        Ok(EducationCourseDto::from(created))
    }

    pub fn update_education_course(
        &self,
        course_id: i64,
        patch: UpdateEducationCoursePatch,
    ) -> Result<EducationCourseDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_education_course", || {
            json!({ "course_id": course_id, "patch": &patch })
        }) {
            return res;
        }
        let core_patch = UpdateEducationCourse {
            expected_version: patch.expected_version,
            person_id: patch.person_id,
            profile_id: patch.profile_id,
            grade_or_term: patch.grade_or_term,
            subject: patch.subject,
            course_name: patch.course_name,
            status: patch.status,
            estimated_completion_on: parse_patch_date_str(patch.estimated_completion_on)?,
            completed_on: parse_patch_date_str(patch.completed_on)?,
            credits_bps: patch.credits_bps,
            grade_mark: patch.grade_mark,
            notes: patch.notes,
        };
        let updated =
            self.with_book_write(|book| book.update_education_course(course_id, core_patch))?;
        Ok(EducationCourseDto::from(updated))
    }

    pub fn delete_education_course(&self, course_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_education_course", || {
            json!({ "course_id": course_id })
        }) {
            return res;
        }
        self.with_book_write(|book| book.delete_education_course(course_id))
    }

    pub fn list_education_funding(
        &self,
        person_id: Option<i64>,
        kind: Option<String>,
    ) -> Result<Vec<EducationFundingDto>, IpcError> {
        if let Some(res) = self.try_hosted_with("list_education_funding", || {
            json!({ "person_id": person_id, "kind": &kind })
        }) {
            return res;
        }
        let rows =
            self.with_book_read(|book| book.list_education_funding(person_id, kind.as_deref()))?;
        Ok(rows.into_iter().map(EducationFundingDto::from).collect())
    }

    pub fn create_education_funding(
        &self,
        input: CreateEducationFundingInput,
    ) -> Result<EducationFundingDto, IpcError> {
        if let Some(res) =
            self.try_hosted_with("create_education_funding", || json!({ "input": &input }))
        {
            return res;
        }
        let core_input = NewEducationFunding {
            person_id: input.person_id,
            recorded_on: parse_required_date(&input.recorded_on)?,
            academic_term: input.academic_term,
            kind: input.kind,
            title: input.title,
            source_or_institution: input.source_or_institution,
            from_account_id: input.from_account_id,
            amount_minor: input.amount_minor.parse_required()?,
            currency_code: input.currency_code,
            confirmation_number: input.confirmation_number,
            notes: input.notes,
        };
        let created = self.with_book_write(|book| book.create_education_funding(core_input))?;
        Ok(EducationFundingDto::from(created))
    }

    pub fn update_education_funding(
        &self,
        funding_id: i64,
        patch: UpdateEducationFundingPatch,
    ) -> Result<EducationFundingDto, IpcError> {
        if let Some(res) = self.try_hosted_with("update_education_funding", || {
            json!({ "funding_id": funding_id, "patch": &patch })
        }) {
            return res;
        }
        let core_patch = UpdateEducationFunding {
            expected_version: patch.expected_version,
            person_id: patch.person_id,
            recorded_on: parse_optional_date(patch.recorded_on.as_deref())?,
            academic_term: patch.academic_term,
            kind: patch.kind,
            title: patch.title,
            source_or_institution: patch.source_or_institution,
            from_account_id: patch.from_account_id,
            amount_minor: parse_opt_minor_arg(patch.amount_minor.as_ref())?,
            currency_code: patch.currency_code,
            confirmation_number: patch.confirmation_number,
            notes: patch.notes,
        };
        let updated =
            self.with_book_write(|book| book.update_education_funding(funding_id, core_patch))?;
        Ok(EducationFundingDto::from(updated))
    }

    pub fn delete_education_funding(&self, funding_id: i64) -> Result<(), IpcError> {
        if let Some(res) = self.try_hosted_with("delete_education_funding", || {
            json!({ "funding_id": funding_id })
        }) {
            return res;
        }
        self.with_book_write(|book| book.delete_education_funding(funding_id))
    }
}

desktop_commands! {
    get_education_overview(person_id: Option<i64>) -> EducationOverviewDto;
    list_education_profiles(person_id: Option<i64>) -> Vec<EducationProfileRow>;
    create_education_profile(input: CreateEducationProfileInput) -> EducationProfileRow;
    update_education_profile(profile_id: i64, patch: UpdateEducationProfilePatch) -> EducationProfileRow;
    delete_education_profile(profile_id: i64) -> ();
    list_education_courses(person_id: Option<i64>, profile_id: Option<i64>, status: Option<String>) -> Vec<EducationCourseDto>;
    create_education_course(input: CreateEducationCourseInput) -> EducationCourseDto;
    update_education_course(course_id: i64, patch: UpdateEducationCoursePatch) -> EducationCourseDto;
    delete_education_course(course_id: i64) -> ();
    list_education_funding(person_id: Option<i64>, kind: Option<String>) -> Vec<EducationFundingDto>;
    create_education_funding(input: CreateEducationFundingInput) -> EducationFundingDto;
    update_education_funding(funding_id: i64, patch: UpdateEducationFundingPatch) -> EducationFundingDto;
    delete_education_funding(funding_id: i64) -> ();
}
