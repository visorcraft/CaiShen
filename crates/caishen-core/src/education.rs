use std::fmt;

use serde::{Deserialize, Serialize};

use crate::time::Date;
use crate::Patch;

/// Redacted school/education profile row returned by education read/write APIs.
///
/// Security invariant: NEVER exposes plaintext `portal_password`. Call
/// `Book::reveal_secret("education_profile", id, "portal_password")` on explicit user request.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationProfileRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub school_name: String,
    pub student_id: Option<String>,
    pub current_grade: Option<String>,
    pub portal_url: Option<String>,
    pub portal_username: Option<String>,
    pub has_portal_password: bool,
    pub grade_schedule_notes: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input payload for creating a new `education_profile` row.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewEducationProfile {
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

impl fmt::Debug for NewEducationProfile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("NewEducationProfile")
            .field("person_id", &self.person_id)
            .field("school_name", &self.school_name)
            .field("student_id", &self.student_id)
            .field("current_grade", &self.current_grade)
            .field("portal_url", &self.portal_url)
            .field("portal_username", &self.portal_username)
            .field(
                "portal_password",
                &self.portal_password.as_ref().map(|_| "[REDACTED]"),
            )
            .field("grade_schedule_notes", &self.grade_schedule_notes)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Partial-patch input for updating an `education_profile` row.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationProfile {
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

impl fmt::Debug for UpdateEducationProfile {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let redact_pw = match &self.portal_password {
            Patch::Keep => "Keep",
            Patch::Clear => "Clear",
            Patch::Set(_) => "Set(\"[REDACTED]\")",
        };
        f.debug_struct("UpdateEducationProfile")
            .field("expected_version", &self.expected_version)
            .field("person_id", &self.person_id)
            .field("school_name", &self.school_name)
            .field("student_id", &self.student_id)
            .field("current_grade", &self.current_grade)
            .field("portal_url", &self.portal_url)
            .field("portal_username", &self.portal_username)
            .field("portal_password", &redact_pw)
            .field("grade_schedule_notes", &self.grade_schedule_notes)
            .field("notes", &self.notes)
            .finish()
    }
}

/// Materialized `education_course` row enriched with person and optional school profile names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationCourseRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub profile_id: Option<i64>,
    pub school_name: Option<String>,
    pub grade_or_term: Option<String>,
    pub subject: Option<String>,
    pub course_name: String,
    pub status: String,
    pub estimated_completion_on: Option<Date>,
    pub completed_on: Option<Date>,
    pub credits_bps: Option<i64>,
    pub grade_mark: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input payload for creating a new `education_course` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewEducationCourse {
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
    pub estimated_completion_on: Option<Date>,
    #[serde(default)]
    pub completed_on: Option<Date>,
    #[serde(default)]
    pub credits_bps: Option<i64>,
    #[serde(default)]
    pub grade_mark: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// Partial-patch input for updating an `education_course` row.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationCourse {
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
    pub estimated_completion_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub completed_on: Patch<Date>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub credits_bps: Patch<i64>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub grade_mark: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

/// Materialized `education_funding` row enriched with person and optional source account names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationFundingRow {
    pub id: i64,
    pub person_id: i64,
    pub person_name: String,
    pub recorded_on: Date,
    pub academic_term: Option<String>,
    pub kind: String,
    pub title: String,
    pub source_or_institution: Option<String>,
    pub from_account_id: Option<i64>,
    pub from_account_name: Option<String>,
    pub amount_minor: i64,
    pub currency_code: String,
    pub confirmation_number: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
}

/// Input payload for creating a new `education_funding` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewEducationFunding {
    pub person_id: i64,
    pub recorded_on: Date,
    #[serde(default)]
    pub academic_term: Option<String>,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub source_or_institution: Option<String>,
    #[serde(default)]
    pub from_account_id: Option<i64>,
    pub amount_minor: i64,
    pub currency_code: String,
    #[serde(default)]
    pub confirmation_number: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// Partial-patch input for updating an `education_funding` row.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateEducationFunding {
    #[serde(default)]
    pub expected_version: Option<i64>,
    #[serde(default)]
    pub person_id: Option<i64>,
    #[serde(default)]
    pub recorded_on: Option<Date>,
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
    pub amount_minor: Option<i64>,
    #[serde(default)]
    pub currency_code: Option<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub confirmation_number: Patch<String>,
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub notes: Patch<String>,
}

/// Exact-integer funding totals per currency code across all education funding categories.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationFundingCurrencyTotals {
    pub currency_code: String,
    pub scholarship_minor: i64,
    pub grant_minor: i64,
    pub withdrawal_529_minor: i64,
    pub out_of_pocket_minor: i64,
    pub tuition_minor: i64,
    /// Exact integer sum of scholarships + grants + 529 withdrawals + out-of-pocket contributions.
    pub total_funding_minor: i64,
    /// Exact integer difference `tuition_minor - (scholarship + grant + withdrawal_529)`.
    pub net_out_of_pocket_gap_minor: i64,
}

/// Per-student education summary rolled up inside [`EducationOverview`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationPersonSummary {
    pub person_id: i64,
    pub person_name: String,
    pub profile_count: usize,
    pub courses_completed: usize,
    pub courses_in_progress: usize,
    pub courses_planned: usize,
    pub courses_dropped: usize,
    pub completed_credits_bps: i64,
    pub funding_by_currency: Vec<EducationFundingCurrencyTotals>,
}

/// Complete education, coursework, and academic funding overview returned by
/// `Book::get_education_overview`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EducationOverview {
    pub person_id: Option<i64>,
    pub profiles: Vec<EducationProfileRow>,
    pub courses: Vec<EducationCourseRow>,
    pub funding: Vec<EducationFundingRow>,
    pub per_person: Vec<EducationPersonSummary>,
    pub total_courses_completed: usize,
    pub total_courses_in_progress: usize,
    pub total_courses_planned: usize,
    pub total_courses_dropped: usize,
    pub total_completed_credits_bps: i64,
    pub total_funding_by_currency: Vec<EducationFundingCurrencyTotals>,
}

#[cfg(feature = "engine")]
mod engine_education {
    use std::collections::{BTreeMap, BTreeSet, HashMap};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::row_util::{
        checked_i64, load_people_names, next_version, put_opt_date, put_opt_i64,
        put_opt_str, row_has_nonempty_str, row_i64, row_opt_str, row_parse_date, row_req_i64,
        row_str, row_str_or_empty, validate_opt_nonneg,
    };
    use crate::schema::{EDUCATION_COURSE_STATUSES, EDUCATION_FUNDING_KINDS};
    use crate::{Book, BookError, ConstraintKind, Patch};

    use super::{
        EducationCourseRow, EducationFundingCurrencyTotals, EducationFundingRow,
        EducationOverview, EducationPersonSummary, EducationProfileRow, NewEducationCourse,
        NewEducationFunding, NewEducationProfile, UpdateEducationCourse, UpdateEducationFunding,
        UpdateEducationProfile,
    };

    #[derive(Default)]
    struct CurrencyAccumulator {
        scholarship: i128,
        grant: i128,
        withdrawal_529: i128,
        out_of_pocket: i128,
        tuition: i128,
    }

    impl CurrencyAccumulator {
        fn add(&mut self, kind: &str, amount_minor: i64) {
            let amt = i128::from(amount_minor);
            match kind {
                "scholarship" => self.scholarship += amt,
                "grant" => self.grant += amt,
                "withdrawal_529" => self.withdrawal_529 += amt,
                "out_of_pocket" => self.out_of_pocket += amt,
                "tuition" => self.tuition += amt,
                _ => {}
            }
        }

        fn finish(self, currency_code: String) -> Result<EducationFundingCurrencyTotals, BookError> {
            let total_funding =
                self.scholarship + self.grant + self.withdrawal_529 + self.out_of_pocket;
            let gap = self.tuition - (self.scholarship + self.grant + self.withdrawal_529);
            Ok(EducationFundingCurrencyTotals {
                currency_code,
                scholarship_minor: checked_i64(self.scholarship)?,
                grant_minor: checked_i64(self.grant)?,
                withdrawal_529_minor: checked_i64(self.withdrawal_529)?,
                out_of_pocket_minor: checked_i64(self.out_of_pocket)?,
                tuition_minor: checked_i64(self.tuition)?,
                total_funding_minor: checked_i64(total_funding)?,
                net_out_of_pocket_gap_minor: checked_i64(gap)?,
            })
        }
    }

    fn build_profile_row(row: &Row, people: &HashMap<i64, String>) -> Result<EducationProfileRow, BookError> {
        let id = row_req_i64(row, "education_profile", "id")?;
        let person_id = row_req_i64(row, "education_profile", "person_id")?;
        Ok(EducationProfileRow {
            id,
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            school_name: row_str_or_empty(row, "school_name"),
            student_id: row_opt_str(row, "student_id"),
            current_grade: row_opt_str(row, "current_grade"),
            portal_url: row_opt_str(row, "portal_url"),
            portal_username: row_opt_str(row, "portal_username"),
            has_portal_password: row_has_nonempty_str(row, "portal_password"),
            grade_schedule_notes: row_opt_str(row, "grade_schedule_notes"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
        })
    }

    fn build_course_row(
        row: &Row,
        people: &HashMap<i64, String>,
        profile_schools: &HashMap<i64, String>,
    ) -> Result<EducationCourseRow, BookError> {
        let id = row_req_i64(row, "education_course", "id")?;
        let person_id = row_req_i64(row, "education_course", "person_id")?;
        let profile_id = row_i64(row, "profile_id");
        let school_name = profile_id.and_then(|pid| profile_schools.get(&pid).cloned());
        Ok(EducationCourseRow {
            id,
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            profile_id,
            school_name,
            grade_or_term: row_opt_str(row, "grade_or_term"),
            subject: row_opt_str(row, "subject"),
            course_name: row_str_or_empty(row, "course_name"),
            status: row_str(row, "status").unwrap_or("planned").to_string(),
            estimated_completion_on: row_parse_date(row, "estimated_completion_on")?,
            completed_on: row_parse_date(row, "completed_on")?,
            credits_bps: row_i64(row, "credits_bps"),
            grade_mark: row_opt_str(row, "grade_mark"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
        })
    }

    fn build_funding_row(
        row: &Row,
        people: &HashMap<i64, String>,
        account_names: &HashMap<i64, String>,
    ) -> Result<EducationFundingRow, BookError> {
        let id = row_req_i64(row, "education_funding", "id")?;
        let person_id = row_req_i64(row, "education_funding", "person_id")?;
        let recorded_on = row_parse_date(row, "recorded_on")?
            .ok_or_else(|| BookError::Other("education_funding.recorded_on missing".to_string()))?;
        let from_account_id = row_i64(row, "from_account_id");
        let from_account_name = from_account_id.and_then(|aid| account_names.get(&aid).cloned());
        Ok(EducationFundingRow {
            id,
            person_id,
            person_name: people.get(&person_id).cloned().unwrap_or_default(),
            recorded_on,
            academic_term: row_opt_str(row, "academic_term"),
            kind: row_str_or_empty(row, "kind"),
            title: row_str_or_empty(row, "title"),
            source_or_institution: row_opt_str(row, "source_or_institution"),
            from_account_id,
            from_account_name,
            amount_minor: row_i64(row, "amount_minor").unwrap_or(0),
            currency_code: row_str_or_empty(row, "currency_code"),
            confirmation_number: row_opt_str(row, "confirmation_number"),
            notes: row_opt_str(row, "notes"),
            version: row_i64(row, "version").unwrap_or(1),
        })
    }

    fn load_account_names(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
        let rows = tx.all_rows("account").map_err(map_kit_err)?;
        let mut map = HashMap::with_capacity(rows.len());
        for row in rows {
            if let Some(id) = row_i64(&row, "id") {
                map.insert(id, row_str_or_empty(&row, "name"));
            }
        }
        Ok(map)
    }

    fn load_profile_schools(tx: &Transaction<'_>) -> Result<HashMap<i64, String>, BookError> {
        let rows = tx.all_rows("education_profile").map_err(map_kit_err)?;
        let mut map = HashMap::with_capacity(rows.len());
        for row in rows {
            if let Some(id) = row_i64(&row, "id") {
                map.insert(id, row_str_or_empty(&row, "school_name"));
            }
        }
        Ok(map)
    }

    fn validate_person_exists(tx: &Transaction<'_>, person_id: i64) -> Result<String, BookError> {
        let row = tx
            .get_by_pk("person", &Value::from(person_id))
            .map_err(map_kit_err)?
            .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
        Ok(row_str_or_empty(&row, "preferred_name"))
    }

    fn validate_profile_for_person(
        tx: &Transaction<'_>,
        profile_id: i64,
        expected_person_id: i64,
    ) -> Result<String, BookError> {
        let prow = tx
            .get_by_pk("education_profile", &Value::from(profile_id))
            .map_err(map_kit_err)?
            .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
        if row_i64(&prow, "person_id") != Some(expected_person_id) {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(row_str_or_empty(&prow, "school_name"))
    }

    fn validate_currency_fk(tx: &Transaction<'_>, raw: &str) -> Result<String, BookError> {
        let norm = raw.trim().to_uppercase();
        if norm.is_empty()
            || tx
                .get_by_pk("currency", &Value::from(norm.as_str()))
                .map_err(map_kit_err)?
                .is_none()
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
        }
        Ok(norm)
    }

    fn sort_profiles(profiles: &mut [EducationProfileRow]) {
        profiles.sort_by(|a, b| {
            (&a.person_name, &a.school_name, a.id).cmp(&(&b.person_name, &b.school_name, b.id))
        });
    }

    fn sort_courses(courses: &mut [EducationCourseRow]) {
        courses.sort_by(|a, b| {
            (
                &a.person_name,
                a.grade_or_term.as_deref().unwrap_or(""),
                a.subject.as_deref().unwrap_or(""),
                &a.course_name,
                a.id,
            )
                .cmp(&(
                    &b.person_name,
                    b.grade_or_term.as_deref().unwrap_or(""),
                    b.subject.as_deref().unwrap_or(""),
                    &b.course_name,
                    b.id,
                ))
        });
    }

    fn sort_funding(funding: &mut [EducationFundingRow]) {
        funding.sort_by(|a, b| {
            b.recorded_on
                .cmp(&a.recorded_on)
                .then_with(|| b.id.cmp(&a.id))
        });
    }

    impl Book {
        /// Returns a complete education overview optionally filtered by `person_id`: redacted
        /// school profiles (NEVER exposing `portal_password`), sorted courses, funding records,
        /// and exact-integer per-person and household totals by currency.
        pub fn get_education_overview(
            &self,
            person_id: Option<i64>,
        ) -> Result<EducationOverview, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;

            let people = load_people_names(&tx)?;
            let account_names = load_account_names(&tx)?;

            let mut profiles = Vec::new();
            let mut profile_schools: HashMap<i64, String> = HashMap::new();
            for row in tx.all_rows("education_profile").map_err(map_kit_err)? {
                if let Some(id) = row_i64(&row, "id") {
                    profile_schools.insert(id, row_str_or_empty(&row, "school_name"));
                }
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                profiles.push(build_profile_row(&row, &people)?);
            }
            sort_profiles(&mut profiles);

            let mut courses = Vec::new();
            for row in tx.all_rows("education_course").map_err(map_kit_err)? {
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                courses.push(build_course_row(&row, &people, &profile_schools)?);
            }
            sort_courses(&mut courses);

            let mut funding = Vec::new();
            for row in tx.all_rows("education_funding").map_err(map_kit_err)? {
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                funding.push(build_funding_row(&row, &people, &account_names)?);
            }
            sort_funding(&mut funding);

            let mut person_ids: BTreeSet<i64> = BTreeSet::new();
            for p in &profiles {
                person_ids.insert(p.person_id);
            }
            for c in &courses {
                person_ids.insert(c.person_id);
            }
            for f in &funding {
                person_ids.insert(f.person_id);
            }

            let mut total_completed = 0usize;
            let mut total_in_progress = 0usize;
            let mut total_planned = 0usize;
            let mut total_dropped = 0usize;
            let mut total_completed_credits: i128 = 0;
            let mut total_currency_map: BTreeMap<String, CurrencyAccumulator> = BTreeMap::new();

            let mut per_person_profiles: HashMap<i64, usize> = HashMap::new();
            for p in &profiles {
                *per_person_profiles.entry(p.person_id).or_default() += 1;
            }

            let mut per_person_courses: HashMap<i64, (usize, usize, usize, usize, i128)> =
                HashMap::new();
            for c in &courses {
                let entry = per_person_courses.entry(c.person_id).or_default();
                match c.status.as_str() {
                    "completed" => {
                        entry.0 += 1;
                        total_completed += 1;
                        if let Some(cr) = c.credits_bps {
                            entry.4 += i128::from(cr);
                            total_completed_credits += i128::from(cr);
                        }
                    }
                    "in_progress" => {
                        entry.1 += 1;
                        total_in_progress += 1;
                    }
                    "planned" => {
                        entry.2 += 1;
                        total_planned += 1;
                    }
                    "dropped" => {
                        entry.3 += 1;
                        total_dropped += 1;
                    }
                    _ => {}
                }
            }

            let mut per_person_funding: HashMap<i64, BTreeMap<String, CurrencyAccumulator>> =
                HashMap::new();
            for f in &funding {
                per_person_funding
                    .entry(f.person_id)
                    .or_default()
                    .entry(f.currency_code.clone())
                    .or_default()
                    .add(&f.kind, f.amount_minor);
                total_currency_map
                    .entry(f.currency_code.clone())
                    .or_default()
                    .add(&f.kind, f.amount_minor);
            }

            let mut per_person = Vec::with_capacity(person_ids.len());
            for pid in person_ids {
                let (comp, in_prog, plan, drop_cnt, cr_bps) =
                    per_person_courses.remove(&pid).unwrap_or((0, 0, 0, 0, 0));
                let mut funding_by_currency = Vec::new();
                if let Some(cmap) = per_person_funding.remove(&pid) {
                    for (code, acc) in cmap {
                        funding_by_currency.push(acc.finish(code)?);
                    }
                }
                per_person.push(EducationPersonSummary {
                    person_id: pid,
                    person_name: people.get(&pid).cloned().unwrap_or_default(),
                    profile_count: per_person_profiles.get(&pid).copied().unwrap_or(0),
                    courses_completed: comp,
                    courses_in_progress: in_prog,
                    courses_planned: plan,
                    courses_dropped: drop_cnt,
                    completed_credits_bps: checked_i64(cr_bps)?,
                    funding_by_currency,
                });
            }
            per_person.sort_by(|a, b| {
                (&a.person_name, a.person_id).cmp(&(&b.person_name, b.person_id))
            });

            let mut total_funding_by_currency = Vec::with_capacity(total_currency_map.len());
            for (code, acc) in total_currency_map {
                total_funding_by_currency.push(acc.finish(code)?);
            }

            Ok(EducationOverview {
                person_id,
                profiles,
                courses,
                funding,
                per_person,
                total_courses_completed: total_completed,
                total_courses_in_progress: total_in_progress,
                total_courses_planned: total_planned,
                total_courses_dropped: total_dropped,
                total_completed_credits_bps: checked_i64(total_completed_credits)?,
                total_funding_by_currency,
            })
        }

        /// Lists redacted school profiles optionally filtered by `person_id`.
        pub fn list_education_profiles(
            &self,
            person_id: Option<i64>,
        ) -> Result<Vec<EducationProfileRow>, BookError> {
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("education_profile").map_err(map_kit_err)? {
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                out.push(build_profile_row(&row, &people)?);
            }
            sort_profiles(&mut out);
            Ok(out)
        }

        /// Creates a school/education profile with optional encrypted `portal_password`.
        pub fn create_education_profile(
            &self,
            input: NewEducationProfile,
        ) -> Result<EducationProfileRow, BookError> {
            let school_name = input.school_name.trim().to_string();
            if school_name.is_empty() {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person_name = validate_person_exists(&tx, input.person_id)?;

            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            rec.insert("school_name".to_string(), Value::from(school_name.as_str()));
            put_opt_str(&mut rec, "student_id", input.student_id);
            put_opt_str(&mut rec, "current_grade", input.current_grade);
            let portal_url = crate::custom::optional_http_url(input.portal_url.as_deref().unwrap_or(""))?;
            rec.insert(
                "portal_url".to_string(),
                portal_url.map_or(Value::Null, Value::from),
            );
            put_opt_str(&mut rec, "portal_username", input.portal_username);
            let portal_password = input.portal_password.filter(|pw| !pw.is_empty());
            rec.insert(
                "portal_password".to_string(),
                portal_password
                    .as_deref()
                    .map_or(Value::Null, Value::from),
            );
            put_opt_str(
                &mut rec,
                "grade_schedule_notes",
                input.grade_schedule_notes,
            );
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("education_profile", rec).map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(input.person_id, person_name);
            let out = build_profile_row(&inserted, &people)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Partially updates an existing `education_profile` row (including setting or clearing
        /// the encrypted `portal_password` secret column).
        pub fn update_education_profile(
            &self,
            id: i64,
            patch: UpdateEducationProfile,
        ) -> Result<EducationProfileRow, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("education_profile", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("education_profile {id} not found")))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if let Some(ev) = patch.expected_version {
                if ev != current_version {
                    return Err(BookError::Conflict);
                }
            }

            let existing_person_id = row_req_i64(&existing, "education_profile", "person_id")?;
            let target_person_id = patch.person_id.unwrap_or(existing_person_id);
            let person_name = validate_person_exists(&tx, target_person_id)?;

            // If reassigning person_id, refuse when courses linked to this profile belong to another person.
            if target_person_id != existing_person_id {
                let has_linked_courses = tx
                    .all_rows("education_course")
                    .map_err(map_kit_err)?
                    .iter()
                    .any(|r| {
                        row_i64(r, "profile_id") == Some(id)
                            && row_i64(r, "person_id") != Some(target_person_id)
                    });
                if has_linked_courses {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
            }

            let mut updates = Map::new();
            if let Some(pid) = patch.person_id {
                updates.insert("person_id".to_string(), Value::from(pid));
            }
            if let Some(raw_school) = patch.school_name {
                let school = raw_school.trim().to_string();
                if school.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("school_name".to_string(), Value::from(school));
            }
            match patch.student_id {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("student_id".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "student_id", Some(v)),
            }
            match patch.current_grade {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("current_grade".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "current_grade", Some(v)),
            }
            match patch.portal_url {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("portal_url".to_string(), Value::Null);
                }
                Patch::Set(v) => {
                    updates.insert(
                        "portal_url".to_string(),
                        crate::custom::optional_http_url(&v)?.map_or(Value::Null, Value::from),
                    );
                }
            }
            match patch.portal_username {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("portal_username".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "portal_username", Some(v)),
            }
            match patch.portal_password {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("portal_password".to_string(), Value::Null);
                }
                Patch::Set(v) => {
                    updates.insert("portal_password".to_string(), if v.is_empty() { Value::Null } else { Value::from(v) });
                }
            }
            match patch.grade_schedule_notes {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("grade_schedule_notes".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "grade_schedule_notes", Some(v)),
            }
            match patch.notes {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("notes".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "notes", Some(v)),
            }

            let next_ver = next_version(current_version)?;
            updates.insert("version".to_string(), Value::from(next_ver));
            let updated = tx
                .update("education_profile", &Value::from(id), updates)
                .map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(target_person_id, person_name);
            let out = build_profile_row(&updated, &people)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes an `education_profile` row. Fails with `InvalidConstraint(Restrict)` if any
        /// `education_course` still references this profile.
        pub fn delete_education_profile(&self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("education_profile", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("education_profile {id} not found")));
            }
            if tx
                .all_rows("education_course")
                .map_err(map_kit_err)?
                .iter()
                .any(|r| row_i64(r, "profile_id") == Some(id))
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Restrict));
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "education_profile", id)?;
            tx.delete("education_profile", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists education courses optionally filtered by `person_id`, `profile_id`, and/or `status`.
        pub fn list_education_courses(
            &self,
            person_id: Option<i64>,
            profile_id: Option<i64>,
            status: Option<&str>,
        ) -> Result<Vec<EducationCourseRow>, BookError> {
            let status_filter = match status.map(str::trim).filter(|s| !s.is_empty()) {
                Some(s) => {
                    if !EDUCATION_COURSE_STATUSES.contains(&s) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    Some(s)
                }
                None => None,
            };
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let profile_schools = load_profile_schools(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("education_course").map_err(map_kit_err)? {
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                if let Some(prid) = profile_id {
                    if row_i64(&row, "profile_id") != Some(prid) {
                        continue;
                    }
                }
                if let Some(st) = status_filter {
                    if row_str(&row, "status") != Some(st) {
                        continue;
                    }
                }
                out.push(build_course_row(&row, &people, &profile_schools)?);
            }
            sort_courses(&mut out);
            Ok(out)
        }

        /// Creates a new `education_course` row.
        pub fn create_education_course(
            &self,
            input: NewEducationCourse,
        ) -> Result<EducationCourseRow, BookError> {
            let course_name = input.course_name.trim().to_string();
            let status = input
                .status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("planned")
                .to_string();
            if course_name.is_empty() || !EDUCATION_COURSE_STATUSES.contains(&status.as_str()) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            validate_opt_nonneg(input.credits_bps)?;

            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person_name = validate_person_exists(&tx, input.person_id)?;
            let mut profile_schools = HashMap::new();
            if let Some(prid) = input.profile_id {
                let school = validate_profile_for_person(&tx, prid, input.person_id)?;
                profile_schools.insert(prid, school);
            }

            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            put_opt_i64(&mut rec, "profile_id", input.profile_id);
            put_opt_str(&mut rec, "grade_or_term", input.grade_or_term);
            put_opt_str(&mut rec, "subject", input.subject);
            rec.insert("course_name".to_string(), Value::from(course_name.as_str()));
            rec.insert("status".to_string(), Value::from(status.as_str()));
            put_opt_date(
                &mut rec,
                "estimated_completion_on",
                input.estimated_completion_on,
            );
            put_opt_date(&mut rec, "completed_on", input.completed_on);
            put_opt_i64(&mut rec, "credits_bps", input.credits_bps);
            put_opt_str(&mut rec, "grade_mark", input.grade_mark);
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("education_course", rec).map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(input.person_id, person_name);
            let out = build_course_row(&inserted, &people, &profile_schools)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Partially updates an existing `education_course` row.
        pub fn update_education_course(
            &self,
            id: i64,
            patch: UpdateEducationCourse,
        ) -> Result<EducationCourseRow, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("education_course", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("education_course {id} not found")))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if let Some(ev) = patch.expected_version {
                if ev != current_version {
                    return Err(BookError::Conflict);
                }
            }

            let target_person_id = patch
                .person_id
                .unwrap_or_else(|| row_i64(&existing, "person_id").unwrap_or(0));
            let person_name = validate_person_exists(&tx, target_person_id)?;
            let target_profile_id = match patch.profile_id {
                Patch::Keep => row_i64(&existing, "profile_id"),
                Patch::Clear => None,
                Patch::Set(prid) => Some(prid),
            };
            let mut profile_schools = HashMap::new();
            if let Some(prid) = target_profile_id {
                let school = validate_profile_for_person(&tx, prid, target_person_id)?;
                profile_schools.insert(prid, school);
            }

            let mut updates = Map::new();
            if let Some(pid) = patch.person_id {
                updates.insert("person_id".to_string(), Value::from(pid));
            }
            match patch.profile_id {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("profile_id".to_string(), Value::Null);
                }
                Patch::Set(prid) => {
                    updates.insert("profile_id".to_string(), Value::from(prid));
                }
            }
            match patch.grade_or_term {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("grade_or_term".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "grade_or_term", Some(v)),
            }
            match patch.subject {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("subject".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "subject", Some(v)),
            }
            if let Some(raw_name) = patch.course_name {
                let name = raw_name.trim().to_string();
                if name.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("course_name".to_string(), Value::from(name));
            }
            if let Some(raw_status) = patch.status {
                let st = raw_status.trim();
                if !EDUCATION_COURSE_STATUSES.contains(&st) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("status".to_string(), Value::from(st));
            }
            match patch.estimated_completion_on {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("estimated_completion_on".to_string(), Value::Null);
                }
                Patch::Set(d) => {
                    updates.insert(
                        "estimated_completion_on".to_string(),
                        Value::from(d.to_string()),
                    );
                }
            }
            match patch.completed_on {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("completed_on".to_string(), Value::Null);
                }
                Patch::Set(d) => {
                    updates.insert("completed_on".to_string(), Value::from(d.to_string()));
                }
            }
            match patch.credits_bps {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("credits_bps".to_string(), Value::Null);
                }
                Patch::Set(cr) => {
                    validate_opt_nonneg(Some(cr))?;
                    updates.insert("credits_bps".to_string(), Value::from(cr));
                }
            }
            match patch.grade_mark {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("grade_mark".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "grade_mark", Some(v)),
            }
            match patch.notes {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("notes".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "notes", Some(v)),
            }

            let next_ver = next_version(current_version)?;
            updates.insert("version".to_string(), Value::from(next_ver));
            let updated = tx
                .update("education_course", &Value::from(id), updates)
                .map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(target_person_id, person_name);
            let out = build_course_row(&updated, &people, &profile_schools)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes an `education_course` row by id.
        pub fn delete_education_course(&self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("education_course", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("education_course {id} not found")));
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "education_course", id)?;
            tx.delete("education_course", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists education funding records optionally filtered by `person_id` and/or `kind`.
        pub fn list_education_funding(
            &self,
            person_id: Option<i64>,
            kind: Option<&str>,
        ) -> Result<Vec<EducationFundingRow>, BookError> {
            let kind_filter = match kind.map(str::trim).filter(|s| !s.is_empty()) {
                Some(k) => {
                    if !EDUCATION_FUNDING_KINDS.contains(&k) {
                        return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                    }
                    Some(k)
                }
                None => None,
            };
            let db = self.db_ref()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let people = load_people_names(&tx)?;
            let account_names = load_account_names(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("education_funding").map_err(map_kit_err)? {
                if let Some(pid) = person_id {
                    if row_i64(&row, "person_id") != Some(pid) {
                        continue;
                    }
                }
                if let Some(kf) = kind_filter {
                    if row_str(&row, "kind") != Some(kf) {
                        continue;
                    }
                }
                out.push(build_funding_row(&row, &people, &account_names)?);
            }
            sort_funding(&mut out);
            Ok(out)
        }

        /// Creates a new `education_funding` record (scholarship, grant, 529 withdrawal,
        /// out-of-pocket payment, or tuition charge).
        pub fn create_education_funding(
            &self,
            input: NewEducationFunding,
        ) -> Result<EducationFundingRow, BookError> {
            let title = input.title.trim().to_string();
            let kind = input.kind.trim().to_string();
            if title.is_empty()
                || !EDUCATION_FUNDING_KINDS.contains(&kind.as_str())
                || input.amount_minor < 0
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            let person_name = validate_person_exists(&tx, input.person_id)?;
            let currency_code = validate_currency_fk(&tx, &input.currency_code)?;

            let mut account_names = HashMap::new();
            if let Some(aid) = input.from_account_id {
                let acc = tx
                    .get_by_pk("account", &Value::from(aid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                account_names.insert(aid, row_str_or_empty(&acc, "name"));
            }

            let mut rec = Map::new();
            rec.insert("person_id".to_string(), Value::from(input.person_id));
            rec.insert(
                "recorded_on".to_string(),
                Value::from(input.recorded_on.to_string()),
            );
            put_opt_str(&mut rec, "academic_term", input.academic_term);
            rec.insert("kind".to_string(), Value::from(kind.as_str()));
            rec.insert("title".to_string(), Value::from(title.as_str()));
            put_opt_str(
                &mut rec,
                "source_or_institution",
                input.source_or_institution,
            );
            put_opt_i64(&mut rec, "from_account_id", input.from_account_id);
            rec.insert("amount_minor".to_string(), Value::from(input.amount_minor));
            rec.insert(
                "currency_code".to_string(),
                Value::from(currency_code.as_str()),
            );
            put_opt_str(&mut rec, "confirmation_number", input.confirmation_number);
            put_opt_str(&mut rec, "notes", input.notes);
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("education_funding", rec).map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(input.person_id, person_name);
            let out = build_funding_row(&inserted, &people, &account_names)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Partially updates an existing `education_funding` record.
        pub fn update_education_funding(
            &self,
            id: i64,
            patch: UpdateEducationFunding,
        ) -> Result<EducationFundingRow, BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("education_funding", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("education_funding {id} not found")))?;
            let current_version = row_i64(&existing, "version").unwrap_or(1);
            if let Some(ev) = patch.expected_version {
                if ev != current_version {
                    return Err(BookError::Conflict);
                }
            }

            let target_person_id = patch
                .person_id
                .unwrap_or_else(|| row_i64(&existing, "person_id").unwrap_or(0));
            let person_name = validate_person_exists(&tx, target_person_id)?;

            let target_account_id = match patch.from_account_id {
                Patch::Keep => row_i64(&existing, "from_account_id"),
                Patch::Clear => None,
                Patch::Set(aid) => Some(aid),
            };
            let mut account_names = HashMap::new();
            if let Some(aid) = target_account_id {
                let acc = tx
                    .get_by_pk("account", &Value::from(aid))
                    .map_err(map_kit_err)?
                    .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
                account_names.insert(aid, row_str_or_empty(&acc, "name"));
            }

            let mut updates = Map::new();
            if let Some(pid) = patch.person_id {
                updates.insert("person_id".to_string(), Value::from(pid));
            }
            if let Some(recorded_on) = patch.recorded_on {
                updates.insert(
                    "recorded_on".to_string(),
                    Value::from(recorded_on.to_string()),
                );
            }
            match patch.academic_term {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("academic_term".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "academic_term", Some(v)),
            }
            if let Some(raw_kind) = patch.kind {
                let k = raw_kind.trim();
                if !EDUCATION_FUNDING_KINDS.contains(&k) {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("kind".to_string(), Value::from(k));
            }
            if let Some(raw_title) = patch.title {
                let t = raw_title.trim().to_string();
                if t.is_empty() {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("title".to_string(), Value::from(t));
            }
            match patch.source_or_institution {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("source_or_institution".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "source_or_institution", Some(v)),
            }
            match patch.from_account_id {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("from_account_id".to_string(), Value::Null);
                }
                Patch::Set(aid) => {
                    updates.insert("from_account_id".to_string(), Value::from(aid));
                }
            }
            if let Some(amt) = patch.amount_minor {
                if amt < 0 {
                    return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
                }
                updates.insert("amount_minor".to_string(), Value::from(amt));
            }
            if let Some(raw_cur) = patch.currency_code {
                let norm = validate_currency_fk(&tx, &raw_cur)?;
                updates.insert("currency_code".to_string(), Value::from(norm));
            }
            match patch.confirmation_number {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("confirmation_number".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "confirmation_number", Some(v)),
            }
            match patch.notes {
                Patch::Keep => {}
                Patch::Clear => {
                    updates.insert("notes".to_string(), Value::Null);
                }
                Patch::Set(v) => put_opt_str(&mut updates, "notes", Some(v)),
            }

            let next_ver = next_version(current_version)?;
            updates.insert("version".to_string(), Value::from(next_ver));
            let updated = tx
                .update("education_funding", &Value::from(id), updates)
                .map_err(map_kit_err)?;
            let mut people = HashMap::with_capacity(1);
            people.insert(target_person_id, person_name);
            let out = build_funding_row(&updated, &people, &account_names)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes an `education_funding` record by id.
        pub fn delete_education_funding(&self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db_ref()?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("education_funding", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("education_funding {id} not found")));
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "education_funding", id)?;
            tx.delete("education_funding", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}
