use serde::{Deserialize, Serialize};

use crate::staleness::Staleness;
use crate::time::Date;
use crate::OwnerSummary;

/// Input for creating a loyalty program (`SPEC.md` section 16).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewLoyaltyProgram {
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub linked_account_ids: Vec<i64>,
    pub expiration_policy: Option<String>,
    pub next_expiration_on: Option<Date>,
    pub next_expiration_amount: Option<i64>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub notes: Option<String>,
}

/// Input for updating a loyalty program with optimistic concurrency (`expected_version`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateLoyaltyProgram {
    pub id: i64,
    pub expected_version: i64,
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub primary_owner_id: i64,
    pub additional_owner_ids: Vec<i64>,
    pub linked_account_ids: Vec<i64>,
    pub expiration_policy: Option<String>,
    pub next_expiration_on: Option<Date>,
    pub next_expiration_amount: Option<i64>,
    pub login_url: Option<String>,
    pub login_username: Option<String>,
    pub notes: Option<String>,
}

/// Input for saving a loyalty program points/miles balance observation (`None` = unknown).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyBalanceEdit {
    pub program_id: i64,
    pub expected_version: i64,
    pub balance: Option<i64>,
    pub as_of: Date,
}

/// Input for recording a single-program activity (`earn`, `redeem`, `expire`, `adjust`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyActivityInput {
    pub program_id: i64,
    pub expected_version: i64,
    pub activity_on: Date,
    pub kind: String,
    pub delta_points: i64,
    pub notes: Option<String>,
}

/// Input for an atomic two-program transfer (`SPEC.md` section 16, `PLAN.md` Commit 10).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyTransferInput {
    pub from_program_id: i64,
    pub to_program_id: i64,
    pub activity_on: Date,
    pub from_points: i64,
    pub to_points: i64,
    pub expected_from_version: i64,
    pub expected_to_version: i64,
    pub notes: Option<String>,
}

/// Summary of an account/card linked as an earner to a loyalty program.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LinkedAccountSummary {
    pub account_id: i64,
    pub account_name: String,
    pub account_kind: String,
}

/// Materialized row for the Loyalty Programs register (`SPEC.md` section 16).
///
/// Programs are NEVER included in net worth.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyProgramRow {
    pub id: i64,
    pub name: String,
    pub kind: String,
    pub unit: String,
    pub balance: Option<i64>,
    pub balance_as_of: Option<Date>,
    pub last_checked: Option<Date>,
    pub staleness: Staleness,
    pub expiration_policy: Option<String>,
    pub next_expiration_on: Option<Date>,
    pub next_expiration_amount: Option<i64>,
    pub login_id: Option<i64>,
    pub login_username: Option<String>,
    pub login_url: Option<String>,
    pub notes: Option<String>,
    pub version: i64,
    pub owner_ids: Vec<i64>,
    pub owners: Vec<OwnerSummary>,
    pub is_joint: bool,
    pub linked_accounts: Vec<LinkedAccountSummary>,
}

/// Stored loyalty activity row (`earn`, `redeem`, `transfer_in`, `transfer_out`, `expire`, `adjust`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyActivityRow {
    pub id: i64,
    pub program_id: i64,
    pub program_name: String,
    pub activity_on: Date,
    pub kind: String,
    pub delta_points: i64,
    pub counterparty_program_id: Option<i64>,
    pub counterparty_program_name: Option<String>,
    pub notes: Option<String>,
}

#[cfg(feature = "engine")]
mod engine_loyalty {
    use std::collections::{BTreeSet, HashMap};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::schema::LOYALTY_PROGRAM_KINDS;
    use crate::staleness::staleness;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind, OwnerSummary};

    use super::{
        LinkedAccountSummary, LoyaltyActivityInput, LoyaltyActivityRow, LoyaltyBalanceEdit,
        LoyaltyProgramRow, LoyaltyTransferInput, NewLoyaltyProgram, UpdateLoyaltyProgram,
    };

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub(crate) struct CardLoyaltySummary {
        pub program_id: i64,
        pub program_name: String,
        pub unit: String,
        pub balance: Option<i64>,
        pub version: i64,
    }

    fn clean_opt(value: Option<String>) -> Option<String> {
        value.and_then(|s| {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        })
    }

    fn get_str(row: &Row, col: &str) -> Option<String> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
    }

    fn get_i64(row: &Row, col: &str) -> Option<i64> {
        row.values.get(col).and_then(Value::as_i64)
    }

    fn get_date(row: &Row, col: &str) -> Option<Date> {
        row.values
            .get(col)
            .and_then(Value::as_str)
            .and_then(Date::parse_iso)
    }

    fn now_unix_millis() -> i64 {
        use std::time::{SystemTime, UNIX_EPOCH};
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    fn upsert_institution_by_name(tx: &mut Transaction<'_>, name: &str) -> Result<i64, BookError> {
        let needle = name.trim().to_lowercase();
        for row in tx.all_rows("institution").map_err(map_kit_err)? {
            if let Some(existing) = get_str(&row, "name") {
                if existing.trim().to_lowercase() == needle {
                    return Ok(get_i64(&row, "id").unwrap_or(0));
                }
            }
        }
        let mut rec = Map::new();
        rec.insert("name".to_string(), Value::from(name.trim()));
        let inserted = tx.insert("institution", rec).map_err(map_kit_err)?;
        get_i64(&inserted, "id").ok_or_else(|| BookError::Other("institution id missing".into()))
    }

    fn upsert_loyalty_login(
        tx: &mut Transaction<'_>,
        existing_login_id: Option<i64>,
        program_name: &str,
        primary_owner_id: i64,
        login_url: Option<String>,
        login_username: Option<String>,
    ) -> Result<Option<i64>, BookError> {
        let url = clean_opt(login_url);
        let username = clean_opt(login_username);
        if url.is_none() && username.is_none() {
            return Ok(existing_login_id);
        }
        let institution_id = upsert_institution_by_name(tx, program_name)?;
        if let Some(lid) = existing_login_id {
            let mut patch = Map::new();
            patch.insert("institution_id".to_string(), Value::from(institution_id));
            patch.insert("person_id".to_string(), Value::from(primary_owner_id));
            if let Some(u) = username {
                patch.insert("username".to_string(), Value::from(u));
            }
            patch.insert("url".to_string(), url.map_or(Value::Null, Value::from));
            tx.update("login", &Value::from(lid), patch)
                .map_err(map_kit_err)?;
            return Ok(Some(lid));
        }
        let mut rec = Map::new();
        rec.insert("institution_id".to_string(), Value::from(institution_id));
        rec.insert("person_id".to_string(), Value::from(primary_owner_id));
        rec.insert(
            "username".to_string(),
            Value::from(username.unwrap_or_default()),
        );
        rec.insert("url".to_string(), url.map_or(Value::Null, Value::from));
        let inserted = tx.insert("login", rec).map_err(map_kit_err)?;
        Ok(get_i64(&inserted, "id"))
    }

    fn sync_loyalty_owners(
        tx: &mut Transaction<'_>,
        program_id: i64,
        primary_owner_id: i64,
        additional_owner_ids: &[i64],
    ) -> Result<(), BookError> {
        let mut desired_order = vec![primary_owner_id];
        for &pid in additional_owner_ids {
            if !desired_order.contains(&pid) {
                desired_order.push(pid);
            }
        }
        for &pid in &desired_order {
            if tx
                .get_by_pk("person", &Value::from(pid))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
        }

        let mut existing_by_person: HashMap<i64, i64> = HashMap::new();
        for row in tx.all_rows("loyalty_program_owner").map_err(map_kit_err)? {
            if get_i64(&row, "program_id") == Some(program_id) {
                if let (Some(id), Some(pid)) = (get_i64(&row, "id"), get_i64(&row, "person_id")) {
                    existing_by_person.insert(pid, id);
                }
            }
        }
        let desired_set: BTreeSet<i64> = desired_order.iter().copied().collect();
        for (&pid, &row_id) in &existing_by_person {
            if !desired_set.contains(&pid) {
                tx.delete("loyalty_program_owner", &Value::from(row_id))
                    .map_err(map_kit_err)?;
            }
        }
        for (pos, pid) in desired_order.into_iter().enumerate() {
            if let Some(&row_id) = existing_by_person.get(&pid) {
                let mut patch = Map::new();
                patch.insert("position".to_string(), Value::from(pos as i64));
                tx.update("loyalty_program_owner", &Value::from(row_id), patch)
                    .map_err(map_kit_err)?;
            } else {
                let mut rec = Map::new();
                rec.insert("program_id".to_string(), Value::from(program_id));
                rec.insert("person_id".to_string(), Value::from(pid));
                rec.insert("position".to_string(), Value::from(pos as i64));
                tx.insert("loyalty_program_owner", rec)
                    .map_err(map_kit_err)?;
            }
        }
        Ok(())
    }

    fn sync_loyalty_card_links(
        tx: &mut Transaction<'_>,
        program_id: i64,
        linked_account_ids: &[i64],
    ) -> Result<(), BookError> {
        let mut desired: BTreeSet<i64> = BTreeSet::new();
        for &acc_id in linked_account_ids {
            if tx
                .get_by_pk("account", &Value::from(acc_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::ForeignKey));
            }
            desired.insert(acc_id);
        }

        let mut existing_for_prog: HashMap<i64, i64> = HashMap::new();
        for row in tx.all_rows("loyalty_card_link").map_err(map_kit_err)? {
            if get_i64(&row, "program_id") == Some(program_id) {
                if let (Some(id), Some(acc_id)) =
                    (get_i64(&row, "id"), get_i64(&row, "account_id"))
                {
                    existing_for_prog.insert(acc_id, id);
                }
            }
        }
        for (&acc_id, &row_id) in &existing_for_prog {
            if !desired.contains(&acc_id) {
                tx.delete("loyalty_card_link", &Value::from(row_id))
                    .map_err(map_kit_err)?;
            }
        }
        for &acc_id in &desired {
            if !existing_for_prog.contains_key(&acc_id) {
                let mut rec = Map::new();
                rec.insert("program_id".to_string(), Value::from(program_id));
                rec.insert("account_id".to_string(), Value::from(acc_id));
                tx.insert("loyalty_card_link", rec).map_err(map_kit_err)?;
            }
        }
        Ok(())
    }

    type LatestLoyaltyObs = (Option<i64>, Date, i64, i64);

    fn latest_observation_by_program(
        tx: &Transaction<'_>,
    ) -> Result<HashMap<i64, LatestLoyaltyObs>, BookError> {
        let mut latest: HashMap<i64, LatestLoyaltyObs> = HashMap::new();
        let Ok(rows) = tx.all_rows("loyalty_observation") else {
            return Ok(latest);
        };
        for row in rows {
            let (Some(id), Some(prog_id), Some(as_of)) = (
                get_i64(&row, "id"),
                get_i64(&row, "program_id"),
                get_date(&row, "as_of"),
            ) else {
                continue;
            };
            let recorded_at = get_i64(&row, "recorded_at").unwrap_or(0);
            let balance = get_i64(&row, "balance");
            let replace = match latest.get(&prog_id) {
                None => true,
                Some(&(_, prev_as_of, prev_rec, prev_id)) => {
                    (as_of, recorded_at, id) > (prev_as_of, prev_rec, prev_id)
                }
            };
            if replace {
                latest.insert(prog_id, (balance, as_of, recorded_at, id));
            }
        }
        Ok(latest)
    }

    fn load_staleness_thresholds(tx: &Transaction<'_>) -> Result<(i64, i64), BookError> {
        if let Some(row) = tx
            .get_by_pk("book_settings", &Value::from(1))
            .map_err(map_kit_err)?
        {
            return Ok((
                get_i64(&row, "fresh_days").unwrap_or(14),
                get_i64(&row, "aging_days").unwrap_or(30),
            ));
        }
        Ok((14, 30))
    }

    /// Loads linked loyalty program summaries keyed by `account_id` for `Book::list_cards`.
    pub(crate) fn linked_loyalty_by_account_in_txn(
        tx: &Transaction<'_>,
    ) -> Result<HashMap<i64, CardLoyaltySummary>, BookError> {
        let Ok(links) = tx.all_rows("loyalty_card_link") else {
            return Ok(HashMap::new());
        };
        if links.is_empty() {
            return Ok(HashMap::new());
        }
        let latest = latest_observation_by_program(tx)?;
        let mut programs: HashMap<i64, (String, String, i64)> = HashMap::new();
        for row in tx.all_rows("loyalty_program").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                programs.insert(
                    id,
                    (
                        get_str(&row, "name").unwrap_or_default(),
                        get_str(&row, "unit").unwrap_or_default(),
                        get_i64(&row, "version").unwrap_or(1),
                    ),
                );
            }
        }

        let mut out = HashMap::new();
        for link in links {
            if let (Some(prog_id), Some(acc_id)) =
                (get_i64(&link, "program_id"), get_i64(&link, "account_id"))
            {
                if let Some((name, unit, version)) = programs.get(&prog_id) {
                    let balance = latest.get(&prog_id).and_then(|(b, _, _, _)| *b);
                    out.insert(
                        acc_id,
                        CardLoyaltySummary {
                            program_id: prog_id,
                            program_name: name.clone(),
                            unit: unit.clone(),
                            balance,
                            version: *version,
                        },
                    );
                }
            }
        }
        Ok(out)
    }

    struct LoyaltyContext {
        logins: HashMap<i64, (Option<String>, Option<String>)>,
        owners_by_prog: HashMap<i64, Vec<OwnerSummary>>,
        links_by_prog: HashMap<i64, Vec<LinkedAccountSummary>>,
        latest_obs: HashMap<i64, LatestLoyaltyObs>,
        fresh_days: i64,
        aging_days: i64,
    }

    fn load_loyalty_context(tx: &Transaction<'_>) -> Result<LoyaltyContext, BookError> {
        let mut people = HashMap::new();
        for row in tx.all_rows("person").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                people.insert(
                    id,
                    (
                        get_str(&row, "preferred_name").unwrap_or_default(),
                        get_str(&row, "color"),
                    ),
                );
            }
        }

        let mut accounts = HashMap::new();
        for row in tx.all_rows("account").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                accounts.insert(
                    id,
                    (
                        get_str(&row, "name").unwrap_or_default(),
                        get_str(&row, "kind").unwrap_or_default(),
                    ),
                );
            }
        }

        let mut logins = HashMap::new();
        for row in tx.all_rows("login").map_err(map_kit_err)? {
            if let Some(id) = get_i64(&row, "id") {
                let uname = get_str(&row, "username").filter(|s| !s.is_empty());
                logins.insert(id, (uname, get_str(&row, "url")));
            }
        }

        let mut owners_by_prog: HashMap<i64, Vec<OwnerSummary>> = HashMap::new();
        for row in tx.all_rows("loyalty_program_owner").map_err(map_kit_err)? {
            if let (Some(prog_id), Some(pid)) =
                (get_i64(&row, "program_id"), get_i64(&row, "person_id"))
            {
                let pos = get_i64(&row, "position").unwrap_or(0);
                let (preferred_name, color) = people.get(&pid).cloned().unwrap_or_default();
                owners_by_prog
                    .entry(prog_id)
                    .or_default()
                    .push(OwnerSummary {
                        person_id: pid,
                        preferred_name,
                        color,
                        position: pos,
                        share_weight: 1,
                    });
            }
        }
        for list in owners_by_prog.values_mut() {
            list.sort_by_key(|o| (o.position, o.person_id));
        }

        let mut links_by_prog: HashMap<i64, Vec<LinkedAccountSummary>> = HashMap::new();
        for row in tx.all_rows("loyalty_card_link").map_err(map_kit_err)? {
            if let (Some(prog_id), Some(acc_id)) =
                (get_i64(&row, "program_id"), get_i64(&row, "account_id"))
            {
                let (account_name, account_kind) =
                    accounts.get(&acc_id).cloned().unwrap_or_default();
                links_by_prog
                    .entry(prog_id)
                    .or_default()
                    .push(LinkedAccountSummary {
                        account_id: acc_id,
                        account_name,
                        account_kind,
                    });
            }
        }
        for list in links_by_prog.values_mut() {
            list.sort_by(|a, b| (&a.account_name, a.account_id).cmp(&(&b.account_name, b.account_id)));
        }

        let latest_obs = latest_observation_by_program(tx)?;
        let (fresh_days, aging_days) = load_staleness_thresholds(tx)?;

        Ok(LoyaltyContext {
            logins,
            owners_by_prog,
            links_by_prog,
            latest_obs,
            fresh_days,
            aging_days,
        })
    }

    fn build_program_row(
        row: &Row,
        ctx: &LoyaltyContext,
        today: Date,
    ) -> LoyaltyProgramRow {
        let id = get_i64(row, "id").unwrap_or(0);
        let (balance, balance_as_of) = ctx
            .latest_obs
            .get(&id)
            .map(|(b, d, _, _)| (*b, Some(*d)))
            .unwrap_or((None, None));
        let last_checked = get_date(row, "last_checked");
        let row_staleness = staleness(
            balance.is_some(),
            last_checked.map(|d| today.days_since(d)),
            ctx.fresh_days,
            ctx.aging_days,
        );
        let login_id = get_i64(row, "login_id");
        let (login_username, login_url) = login_id
            .and_then(|lid| ctx.logins.get(&lid).cloned())
            .unwrap_or((None, None));
        let owners = ctx.owners_by_prog.get(&id).cloned().unwrap_or_default();
        let owner_ids: Vec<i64> = owners.iter().map(|o| o.person_id).collect();
        let is_joint = owners.len() > 1;
        let linked_accounts = ctx.links_by_prog.get(&id).cloned().unwrap_or_default();

        LoyaltyProgramRow {
            id,
            name: get_str(row, "name").unwrap_or_default(),
            kind: get_str(row, "kind").unwrap_or_else(|| "other".to_string()),
            unit: get_str(row, "unit").unwrap_or_else(|| "points".to_string()),
            balance,
            balance_as_of,
            last_checked,
            staleness: row_staleness,
            expiration_policy: get_str(row, "expiration_policy"),
            next_expiration_on: get_date(row, "next_expiration_on"),
            next_expiration_amount: get_i64(row, "next_expiration_amount"),
            login_id,
            login_username,
            login_url,
            notes: get_str(row, "notes"),
            version: get_i64(row, "version").unwrap_or(1),
            owner_ids,
            owners,
            is_joint,
            linked_accounts,
        }
    }

    fn insert_loyalty_obs_and_bump(
        tx: &mut Transaction<'_>,
        program_id: i64,
        current_version: i64,
        balance: Option<i64>,
        as_of: Date,
        today: Date,
    ) -> Result<Row, BookError> {
        let mut obs = Map::new();
        obs.insert("program_id".to_string(), Value::from(program_id));
        obs.insert(
            "balance".to_string(),
            balance.map_or(Value::Null, Value::from),
        );
        obs.insert("as_of".to_string(), Value::from(as_of.to_string()));
        obs.insert("recorded_at".to_string(), Value::from(now_unix_millis()));
        obs.insert("source".to_string(), Value::from("manual"));
        tx.insert("loyalty_observation", obs).map_err(map_kit_err)?;

        let mut patch = Map::new();
        patch.insert("version".to_string(), Value::from(current_version + 1));
        if as_of >= today {
            patch.insert("last_checked".to_string(), Value::from(today.to_string()));
        }
        tx.update("loyalty_program", &Value::from(program_id), patch)
            .map_err(map_kit_err)
    }

    impl Book {
        /// Creates a loyalty program with owners, optional earner card links, and optional login.
        pub fn create_loyalty_program(
            &mut self,
            input: NewLoyaltyProgram,
        ) -> Result<LoyaltyProgramRow, BookError> {
            if input.name.trim().is_empty()
                || input.unit.trim().is_empty()
                || !LOYALTY_PROGRAM_KINDS.contains(&input.kind.as_str())
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if input.next_expiration_amount.is_some_and(|v| v < 0) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let login_id = upsert_loyalty_login(
                &mut tx,
                None,
                &input.name,
                input.primary_owner_id,
                input.login_url,
                input.login_username,
            )?;

            let mut rec = Map::new();
            rec.insert("name".to_string(), Value::from(input.name.trim()));
            rec.insert("kind".to_string(), Value::from(input.kind));
            rec.insert("unit".to_string(), Value::from(input.unit.trim()));
            rec.insert(
                "expiration_policy".to_string(),
                clean_opt(input.expiration_policy).map_or(Value::Null, Value::from),
            );
            rec.insert(
                "next_expiration_on".to_string(),
                input
                    .next_expiration_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            rec.insert(
                "next_expiration_amount".to_string(),
                input.next_expiration_amount.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            rec.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            rec.insert("version".to_string(), Value::from(1));

            let inserted = tx.insert("loyalty_program", rec).map_err(map_kit_err)?;
            let id = get_i64(&inserted, "id")
                .ok_or_else(|| BookError::Other("loyalty_program id missing".into()))?;
            sync_loyalty_owners(
                &mut tx,
                id,
                input.primary_owner_id,
                &input.additional_owner_ids,
            )?;
            sync_loyalty_card_links(&mut tx, id, &input.linked_account_ids)?;

            let ctx = load_loyalty_context(&tx)?;
            let out = build_program_row(&inserted, &ctx, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing loyalty program with optimistic concurrency (`expected_version`).
        pub fn update_loyalty_program(
            &mut self,
            input: UpdateLoyaltyProgram,
        ) -> Result<LoyaltyProgramRow, BookError> {
            if input.name.trim().is_empty()
                || input.unit.trim().is_empty()
                || !LOYALTY_PROGRAM_KINDS.contains(&input.kind.as_str())
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if input.next_expiration_amount.is_some_and(|v| v < 0) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("loyalty_program", &Value::from(input.id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("loyalty_program {} not found", input.id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let login_id = upsert_loyalty_login(
                &mut tx,
                get_i64(&existing, "login_id"),
                &input.name,
                input.primary_owner_id,
                input.login_url,
                input.login_username,
            )?;

            let mut patch = Map::new();
            patch.insert("name".to_string(), Value::from(input.name.trim()));
            patch.insert("kind".to_string(), Value::from(input.kind));
            patch.insert("unit".to_string(), Value::from(input.unit.trim()));
            patch.insert(
                "expiration_policy".to_string(),
                clean_opt(input.expiration_policy).map_or(Value::Null, Value::from),
            );
            patch.insert(
                "next_expiration_on".to_string(),
                input
                    .next_expiration_on
                    .map_or(Value::Null, |d| Value::from(d.to_string())),
            );
            patch.insert(
                "next_expiration_amount".to_string(),
                input.next_expiration_amount.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "login_id".to_string(),
                login_id.map_or(Value::Null, Value::from),
            );
            patch.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            patch.insert("version".to_string(), Value::from(current_version + 1));

            let updated = tx
                .update("loyalty_program", &Value::from(input.id), patch)
                .map_err(map_kit_err)?;
            sync_loyalty_owners(
                &mut tx,
                input.id,
                input.primary_owner_id,
                &input.additional_owner_ids,
            )?;
            sync_loyalty_card_links(&mut tx, input.id, &input.linked_account_ids)?;

            let ctx = load_loyalty_context(&tx)?;
            let out = build_program_row(&updated, &ctx, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a loyalty program and all its child links, owners, observations, and activities.
        pub fn delete_loyalty_program(&mut self, id: i64) -> Result<(), BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            for table in [
                "loyalty_activity",
                "loyalty_observation",
                "loyalty_card_link",
                "loyalty_program_owner",
            ] {
                for row in tx.all_rows(table).map_err(map_kit_err)? {
                    let matches = get_i64(&row, "program_id") == Some(id)
                        || (table == "loyalty_activity"
                            && get_i64(&row, "counterparty_program_id") == Some(id));
                    if matches {
                        if let Some(rid) = get_i64(&row, "id") {
                            if table == "loyalty_activity"
                                && get_i64(&row, "program_id") != Some(id)
                            {
                                let mut patch = Map::new();
                                patch.insert("counterparty_program_id".to_string(), Value::Null);
                                tx.update("loyalty_activity", &Value::from(rid), patch)
                                    .map_err(map_kit_err)?;
                            } else {
                                tx.delete(table, &Value::from(rid)).map_err(map_kit_err)?;
                            }
                        }
                    }
                }
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "loyalty_program", id)?;
            tx.delete("loyalty_program", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }

        /// Lists all loyalty programs sorted by name, id.
        pub fn list_loyalty_programs(&self) -> Result<Vec<LoyaltyProgramRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let ctx = load_loyalty_context(&tx)?;
            let mut out = Vec::new();
            for row in tx.all_rows("loyalty_program").map_err(map_kit_err)? {
                out.push(build_program_row(&row, &ctx, today));
            }
            out.sort_by(|a, b| (&a.name, a.id).cmp(&(&b.name, b.id)));
            Ok(out)
        }

        /// Loads a single loyalty program by id.
        pub fn get_loyalty_program(&self, id: i64) -> Result<LoyaltyProgramRow, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let tx = db.begin().map_err(map_kit_err)?;
            let row = tx
                .get_by_pk("loyalty_program", &Value::from(id))
                .map_err(map_kit_err)?
                .ok_or_else(|| BookError::Other(format!("loyalty_program {id} not found")))?;
            let ctx = load_loyalty_context(&tx)?;
            Ok(build_program_row(&row, &ctx, today))
        }

        /// Appends a loyalty balance observation (`None` clears to unknown) without changing any
        /// card debt balance or net-worth snapshot (`SPEC.md` section 16).
        pub fn save_loyalty_balance(
            &mut self,
            edit: LoyaltyBalanceEdit,
        ) -> Result<LoyaltyProgramRow, BookError> {
            if edit.balance.is_some_and(|b| b < 0) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("loyalty_program", &Value::from(edit.program_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("loyalty_program {} not found", edit.program_id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != edit.expected_version {
                return Err(BookError::Conflict);
            }

            let updated = insert_loyalty_obs_and_bump(
                &mut tx,
                edit.program_id,
                current_version,
                edit.balance,
                edit.as_of,
                today,
            )?;
            let ctx = load_loyalty_context(&tx)?;
            let out = build_program_row(&updated, &ctx, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Records a single-program activity (`earn`, `redeem`, `expire`, `adjust`) and updates the
        /// program's balance observation in one transaction.
        pub fn record_loyalty_activity(
            &mut self,
            input: LoyaltyActivityInput,
        ) -> Result<LoyaltyProgramRow, BookError> {
            if !matches!(
                input.kind.as_str(),
                "earn" | "redeem" | "expire" | "adjust"
            ) || input.delta_points == 0
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if matches!(input.kind.as_str(), "earn") && input.delta_points < 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            if matches!(input.kind.as_str(), "redeem" | "expire") && input.delta_points > 0 {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let existing = tx
                .get_by_pk("loyalty_program", &Value::from(input.program_id))
                .map_err(map_kit_err)?
                .ok_or_else(|| {
                    BookError::Other(format!("loyalty_program {} not found", input.program_id))
                })?;
            let current_version = get_i64(&existing, "version").unwrap_or(1);
            if current_version != input.expected_version {
                return Err(BookError::Conflict);
            }

            let latest = latest_observation_by_program(&tx)?;
            let current_balance = latest
                .get(&input.program_id)
                .and_then(|(b, _, _, _)| *b)
                .unwrap_or(0);
            let new_balance = (current_balance as i128) + (input.delta_points as i128);
            if new_balance < 0 || new_balance > (i64::MAX as i128) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }

            let mut act = Map::new();
            act.insert("program_id".to_string(), Value::from(input.program_id));
            act.insert(
                "activity_on".to_string(),
                Value::from(input.activity_on.to_string()),
            );
            act.insert("kind".to_string(), Value::from(input.kind));
            act.insert("delta_points".to_string(), Value::from(input.delta_points));
            act.insert("counterparty_program_id".to_string(), Value::Null);
            act.insert(
                "notes".to_string(),
                clean_opt(input.notes).map_or(Value::Null, Value::from),
            );
            tx.insert("loyalty_activity", act).map_err(map_kit_err)?;

            let updated = insert_loyalty_obs_and_bump(
                &mut tx,
                input.program_id,
                current_version,
                Some(new_balance as i64),
                input.activity_on,
                today,
            )?;
            let ctx = load_loyalty_context(&tx)?;
            let out = build_program_row(&updated, &ctx, today);
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Transfers points between two loyalty programs in ONE atomic Kit transaction (`SPEC.md`
        /// section 16, `PLAN.md` Commit 10). Failure stores neither side.
        pub fn transfer_loyalty_points(
            &mut self,
            input: LoyaltyTransferInput,
        ) -> Result<(LoyaltyProgramRow, LoyaltyProgramRow), BookError> {
            if input.from_program_id == input.to_program_id
                || input.from_points <= 0
                || input.to_points <= 0
            {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let today = self.today()?;
            let mut tx = db.begin().map_err(map_kit_err)?;

            let from_row = tx
                .get_by_pk("loyalty_program", &Value::from(input.from_program_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;
            let to_row = tx
                .get_by_pk("loyalty_program", &Value::from(input.to_program_id))
                .map_err(map_kit_err)?
                .ok_or(BookError::InvalidConstraint(ConstraintKind::ForeignKey))?;

            let from_ver = get_i64(&from_row, "version").unwrap_or(1);
            let to_ver = get_i64(&to_row, "version").unwrap_or(1);
            if from_ver != input.expected_from_version || to_ver != input.expected_to_version {
                return Err(BookError::Conflict);
            }

            let latest = latest_observation_by_program(&tx)?;
            let from_bal = latest
                .get(&input.from_program_id)
                .and_then(|(b, _, _, _)| *b)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
            if from_bal < input.from_points {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let to_bal = latest
                .get(&input.to_program_id)
                .and_then(|(b, _, _, _)| *b)
                .unwrap_or(0);
            let next_to_bal = (to_bal as i128) + (input.to_points as i128);
            if next_to_bal > (i64::MAX as i128) {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let next_from_bal = from_bal - input.from_points;

            let clean_notes = clean_opt(input.notes);

            // Side 1: debit source program (`transfer_out`).
            let mut out_act = Map::new();
            out_act.insert(
                "program_id".to_string(),
                Value::from(input.from_program_id),
            );
            out_act.insert(
                "activity_on".to_string(),
                Value::from(input.activity_on.to_string()),
            );
            out_act.insert("kind".to_string(), Value::from("transfer_out"));
            out_act.insert(
                "delta_points".to_string(),
                Value::from(-input.from_points),
            );
            out_act.insert(
                "counterparty_program_id".to_string(),
                Value::from(input.to_program_id),
            );
            out_act.insert(
                "notes".to_string(),
                clean_notes.clone().map_or(Value::Null, Value::from),
            );
            tx.insert("loyalty_activity", out_act).map_err(map_kit_err)?;

            let updated_from = insert_loyalty_obs_and_bump(
                &mut tx,
                input.from_program_id,
                from_ver,
                Some(next_from_bal),
                input.activity_on,
                today,
            )?;

            if self.fail_after_loyalty_transfer_debit {
                drop(tx);
                return Err(BookError::Other(
                    "injected failure after loyalty transfer debit".to_string(),
                ));
            }

            // Side 2: credit destination program (`transfer_in`).
            let mut in_act = Map::new();
            in_act.insert("program_id".to_string(), Value::from(input.to_program_id));
            in_act.insert(
                "activity_on".to_string(),
                Value::from(input.activity_on.to_string()),
            );
            in_act.insert("kind".to_string(), Value::from("transfer_in"));
            in_act.insert("delta_points".to_string(), Value::from(input.to_points));
            in_act.insert(
                "counterparty_program_id".to_string(),
                Value::from(input.from_program_id),
            );
            in_act.insert(
                "notes".to_string(),
                clean_notes.map_or(Value::Null, Value::from),
            );
            tx.insert("loyalty_activity", in_act).map_err(map_kit_err)?;

            let updated_to = insert_loyalty_obs_and_bump(
                &mut tx,
                input.to_program_id,
                to_ver,
                Some(next_to_bal as i64),
                input.activity_on,
                today,
            )?;

            let ctx = load_loyalty_context(&tx)?;
            let out_from = build_program_row(&updated_from, &ctx, today);
            let out_to = build_program_row(&updated_to, &ctx, today);
            tx.commit().map_err(map_kit_err)?;
            Ok((out_from, out_to))
        }

        /// Lists loyalty activity rows, optionally filtered to one `program_id`, newest first.
        pub fn list_loyalty_activities(
            &self,
            program_id: Option<i64>,
        ) -> Result<Vec<LoyaltyActivityRow>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            let mut prog_names = HashMap::new();
            for row in tx.all_rows("loyalty_program").map_err(map_kit_err)? {
                if let Some(id) = get_i64(&row, "id") {
                    prog_names.insert(id, get_str(&row, "name").unwrap_or_default());
                }
            }
            let mut out = Vec::new();
            for row in tx.all_rows("loyalty_activity").map_err(map_kit_err)? {
                let pid = get_i64(&row, "program_id").unwrap_or(0);
                if let Some(filter_pid) = program_id {
                    if pid != filter_pid {
                        continue;
                    }
                }
                let counterparty_program_id = get_i64(&row, "counterparty_program_id");
                out.push(LoyaltyActivityRow {
                    id: get_i64(&row, "id").unwrap_or(0),
                    program_id: pid,
                    program_name: prog_names.get(&pid).cloned().unwrap_or_default(),
                    activity_on: get_date(&row, "activity_on")
                        .unwrap_or_else(|| Date::from_ymd(1970, 1, 1)),
                    kind: get_str(&row, "kind").unwrap_or_default(),
                    delta_points: get_i64(&row, "delta_points").unwrap_or(0),
                    counterparty_program_name: counterparty_program_id
                        .and_then(|cid| prog_names.get(&cid).cloned()),
                    counterparty_program_id,
                    notes: get_str(&row, "notes"),
                });
            }
            out.sort_by(|a, b| b.activity_on.cmp(&a.activity_on).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_loyalty::linked_loyalty_by_account_in_txn;
