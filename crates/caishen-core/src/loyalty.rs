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

/// Stored historical loyalty balance observation (`loyalty_observation`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoyaltyObservationRecord {
    pub id: i64,
    pub program_id: i64,
    pub balance: Option<i64>,
    pub as_of: Date,
    pub recorded_at: i64,
    pub source: String,
}

#[cfg(feature = "engine")]
mod engine_loyalty {
    use std::collections::{BTreeSet, HashMap};

    use mongreldb_kit::{Row, Transaction};
    use serde_json::{Map, Value};

    use crate::book::map_kit_err;
    use crate::row_util::{
        build_owner_summaries, clean_opt, load_owner_entries, load_owner_summaries_for_parent,
        load_people_display, next_recorded_at_for, next_version, row_i64 as get_i64,
        row_opt_date as get_date, row_opt_str as get_str, row_str_or_empty,
        upsert_institution_by_name, OwnerEntriesByParent,
    };
    use crate::schema::LOYALTY_PROGRAM_KINDS;
    use crate::staleness::staleness;
    use crate::time::Date;
    use crate::{Book, BookError, ConstraintKind};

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

        let mut existing_by_person: HashMap<i64, (i64, Option<i64>)> = HashMap::new();
        for row in tx.all_rows("loyalty_program_owner").map_err(map_kit_err)? {
            if get_i64(&row, "program_id") == Some(program_id) {
                if let (Some(id), Some(pid)) = (get_i64(&row, "id"), get_i64(&row, "person_id")) {
                    existing_by_person.insert(pid, (id, get_i64(&row, "position")));
                }
            }
        }
        let desired_set: BTreeSet<i64> = desired_order.iter().copied().collect();
        for (&pid, &(row_id, _)) in &existing_by_person {
            if !desired_set.contains(&pid) {
                tx.delete("loyalty_program_owner", &Value::from(row_id))
                    .map_err(map_kit_err)?;
            }
        }
        for (pos, pid) in desired_order.into_iter().enumerate() {
            let desired_pos = pos as i64;
            if let Some(&(row_id, existing_pos)) = existing_by_person.get(&pid) {
                if existing_pos != Some(desired_pos) {
                    let mut patch = Map::new();
                    patch.insert("position".to_string(), Value::from(desired_pos));
                    tx.update("loyalty_program_owner", &Value::from(row_id), patch)
                        .map_err(map_kit_err)?;
                }
            } else {
                let mut rec = Map::new();
                rec.insert("program_id".to_string(), Value::from(program_id));
                rec.insert("person_id".to_string(), Value::from(pid));
                rec.insert("position".to_string(), Value::from(desired_pos));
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
        as_of_limit: Date,
    ) -> Result<HashMap<i64, LatestLoyaltyObs>, BookError> {
        let mut latest: HashMap<i64, LatestLoyaltyObs> = HashMap::new();
        for row in tx.all_rows("loyalty_observation").map_err(map_kit_err)? {
            let (Some(id), Some(prog_id), Some(as_of)) = (
                get_i64(&row, "id"),
                get_i64(&row, "program_id"),
                get_date(&row, "as_of"),
            ) else {
                continue;
            };
            if as_of > as_of_limit {
                continue;
            }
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

    fn latest_observation_for_program(
        tx: &Transaction<'_>,
        program_id: i64,
        as_of_limit: Date,
    ) -> Result<Option<LatestLoyaltyObs>, BookError> {
        let mut best: Option<LatestLoyaltyObs> = None;
        for row in tx.all_rows("loyalty_observation").map_err(map_kit_err)? {
            if get_i64(&row, "program_id") != Some(program_id) {
                continue;
            }
            let (Some(id), Some(as_of)) = (get_i64(&row, "id"), get_date(&row, "as_of")) else {
                continue;
            };
            if as_of > as_of_limit {
                continue;
            }
            let recorded_at = get_i64(&row, "recorded_at").unwrap_or(0);
            let balance = get_i64(&row, "balance");
            let replace = match best {
                None => true,
                Some((_, prev_as_of, prev_rec, prev_id)) => {
                    (as_of, recorded_at, id) > (prev_as_of, prev_rec, prev_id)
                }
            };
            if replace {
                best = Some((balance, as_of, recorded_at, id));
            }
        }
        Ok(best)
    }

    fn latest_observations_for_pair(
        tx: &Transaction<'_>,
        prog_a: i64,
        prog_b: i64,
        as_of_limit: Date,
    ) -> Result<(Option<LatestLoyaltyObs>, Option<LatestLoyaltyObs>), BookError> {
        let mut best_a: Option<LatestLoyaltyObs> = None;
        let mut best_b: Option<LatestLoyaltyObs> = None;
        for row in tx.all_rows("loyalty_observation").map_err(map_kit_err)? {
            let pid = get_i64(&row, "program_id");
            let slot = if pid == Some(prog_a) {
                &mut best_a
            } else if pid == Some(prog_b) {
                &mut best_b
            } else {
                continue;
            };
            let (Some(id), Some(as_of)) = (get_i64(&row, "id"), get_date(&row, "as_of")) else {
                continue;
            };
            if as_of > as_of_limit {
                continue;
            }
            let recorded_at = get_i64(&row, "recorded_at").unwrap_or(0);
            let balance = get_i64(&row, "balance");
            let replace = match *slot {
                None => true,
                Some((_, prev_as_of, prev_rec, prev_id)) => {
                    (as_of, recorded_at, id) > (prev_as_of, prev_rec, prev_id)
                }
            };
            if replace {
                *slot = Some((balance, as_of, recorded_at, id));
            }
        }
        Ok((best_a, best_b))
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

    /// Loads the linked loyalty program summary for one `account_id` without scanning all programs
    /// or all observations (used by `Book::set_card_extras`).
    pub(crate) fn linked_loyalty_for_account_in_txn(
        tx: &Transaction<'_>,
        account_id: i64,
        as_of: Date,
    ) -> Result<Option<CardLoyaltySummary>, BookError> {
        let mut matched_prog_id = None;
        for link in tx.all_rows("loyalty_card_link").map_err(map_kit_err)? {
            if get_i64(&link, "account_id") == Some(account_id) {
                if let Some(pid) = get_i64(&link, "program_id") {
                    matched_prog_id = Some(pid);
                }
            }
        }
        let Some(prog_id) = matched_prog_id else {
            return Ok(None);
        };
        let Some(prog) = tx
            .get_by_pk("loyalty_program", &Value::from(prog_id))
            .map_err(map_kit_err)?
        else {
            return Ok(None);
        };
        let balance = latest_observation_for_program(tx, prog_id, as_of)?.and_then(|(b, _, _, _)| b);
        Ok(Some(CardLoyaltySummary {
            program_id: prog_id,
            program_name: row_str_or_empty(&prog, "name"),
            unit: row_str_or_empty(&prog, "unit"),
            balance,
            version: get_i64(&prog, "version").unwrap_or(1),
        }))
    }

    /// Loads linked loyalty program summaries keyed by `account_id` for `Book::list_cards`.
    pub(crate) fn linked_loyalty_by_account_in_txn(
        tx: &Transaction<'_>,
        as_of: Date,
    ) -> Result<HashMap<i64, CardLoyaltySummary>, BookError> {
        let links = tx.all_rows("loyalty_card_link").map_err(map_kit_err)?;
        if links.is_empty() {
            return Ok(HashMap::new());
        }
        let latest = latest_observation_by_program(tx, as_of)?;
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
        people: HashMap<i64, (String, Option<String>)>,
        logins: HashMap<i64, (Option<String>, Option<String>)>,
        owners_by_prog: OwnerEntriesByParent,
        links_by_prog: HashMap<i64, Vec<LinkedAccountSummary>>,
        latest_obs: HashMap<i64, LatestLoyaltyObs>,
        fresh_days: i64,
        aging_days: i64,
    }

    fn load_loyalty_context(tx: &Transaction<'_>, as_of: Date) -> Result<LoyaltyContext, BookError> {
        let people = load_people_display(tx)?;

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

        let owners_by_prog = load_owner_entries(tx, "loyalty_program_owner", "program_id")?;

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

        let latest_obs = latest_observation_by_program(tx, as_of)?;
        let (fresh_days, aging_days) = load_staleness_thresholds(tx)?;

        Ok(LoyaltyContext {
            people,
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
        let owner_entries = ctx
            .owners_by_prog
            .get(&id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        let (owner_ids, owners, is_joint) = build_owner_summaries(owner_entries, &ctx.people);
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
        let recorded_at = next_recorded_at_for(tx, "loyalty_observation")?;
        let mut obs = Map::new();
        obs.insert("program_id".to_string(), Value::from(program_id));
        obs.insert(
            "balance".to_string(),
            balance.map_or(Value::Null, Value::from),
        );
        obs.insert("as_of".to_string(), Value::from(as_of.to_string()));
        obs.insert("recorded_at".to_string(), Value::from(recorded_at));
        obs.insert("source".to_string(), Value::from("manual"));
        tx.insert("loyalty_observation", obs).map_err(map_kit_err)?;

        let mut patch = Map::new();
        patch.insert(
            "version".to_string(),
            Value::from(next_version(current_version)?),
        );
        if as_of == today {
            patch.insert("last_checked".to_string(), Value::from(today.to_string()));
        }
        tx.update("loyalty_program", &Value::from(program_id), patch)
            .map_err(map_kit_err)
    }

    fn validate_loyalty_program_fields(
        name: &str,
        unit: &str,
        kind: &str,
        next_expiration_amount: Option<i64>,
    ) -> Result<(), BookError> {
        if name.trim().is_empty()
            || unit.trim().is_empty()
            || !LOYALTY_PROGRAM_KINDS.contains(&kind)
            || next_expiration_amount.is_some_and(|v| v < 0)
        {
            return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
        }
        Ok(())
    }

    fn build_single_loyalty_program_row_in_txn(
        tx: &Transaction<'_>,
        row: &Row,
        today: Date,
        precomputed_latest: Option<Option<(Option<i64>, Date)>>,
    ) -> Result<LoyaltyProgramRow, BookError> {
        let id = get_i64(row, "id").unwrap_or(0);
        let (balance, balance_as_of) = match precomputed_latest {
            Some(Some((b, d))) => (b, Some(d)),
            Some(None) => (None, None),
            None => latest_observation_for_program(tx, id, today)?
                .map(|(b, d, _, _)| (b, Some(d)))
                .unwrap_or((None, None)),
        };
        let (fresh_days, aging_days) = load_staleness_thresholds(tx)?;
        let last_checked = get_date(row, "last_checked");
        let row_staleness = staleness(
            balance.is_some(),
            last_checked.map(|d| today.days_since(d)),
            fresh_days,
            aging_days,
        );
        let login_id = get_i64(row, "login_id");
        let (login_username, login_url) = match login_id {
            Some(lid) => match tx.get_by_pk("login", &Value::from(lid)).map_err(map_kit_err)? {
                Some(ref l) => (get_str(l, "username").filter(|s| !s.is_empty()), get_str(l, "url")),
                None => (None, None),
            },
            None => (None, None),
        };
        let (owner_ids, owners, is_joint) =
            load_owner_summaries_for_parent(tx, "loyalty_program_owner", "program_id", id)?;
        let mut linked_accounts = Vec::new();
        for link in tx.all_rows("loyalty_card_link").map_err(map_kit_err)? {
            if get_i64(&link, "program_id") != Some(id) {
                continue;
            }
            if let Some(acc_id) = get_i64(&link, "account_id") {
                let (account_name, account_kind) = match tx
                    .get_by_pk("account", &Value::from(acc_id))
                    .map_err(map_kit_err)?
                {
                    Some(ref acc) => (row_str_or_empty(acc, "name"), row_str_or_empty(acc, "kind")),
                    None => (String::new(), String::new()),
                };
                linked_accounts.push(LinkedAccountSummary {
                    account_id: acc_id,
                    account_name,
                    account_kind,
                });
            }
        }
        linked_accounts
            .sort_by(|a, b| (&a.account_name, a.account_id).cmp(&(&b.account_name, b.account_id)));

        Ok(LoyaltyProgramRow {
            id,
            name: row_str_or_empty(row, "name"),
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
        })
    }

    impl Book {
        /// Creates a loyalty program with owners, optional earner card links, and optional login.
        pub fn create_loyalty_program(
            &mut self,
            input: NewLoyaltyProgram,
        ) -> Result<LoyaltyProgramRow, BookError> {
            validate_loyalty_program_fields(
                &input.name,
                &input.unit,
                &input.kind,
                input.next_expiration_amount,
            )?;
            let _write_guard = self.backup_gate.enter_write();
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

            let out =
                build_single_loyalty_program_row_in_txn(&tx, &inserted, today, Some(None))?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Updates an existing loyalty program with optimistic concurrency (`expected_version`).
        pub fn update_loyalty_program(
            &mut self,
            input: UpdateLoyaltyProgram,
        ) -> Result<LoyaltyProgramRow, BookError> {
            validate_loyalty_program_fields(
                &input.name,
                &input.unit,
                &input.kind,
                input.next_expiration_amount,
            )?;
            let _write_guard = self.backup_gate.enter_write();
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
            patch.insert(
                "version".to_string(),
                Value::from(next_version(current_version)?),
            );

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

            let out = build_single_loyalty_program_row_in_txn(&tx, &updated, today, None)?;
            tx.commit().map_err(map_kit_err)?;
            Ok(out)
        }

        /// Deletes a loyalty program and all its child links, owners, observations, and activities.
        pub fn delete_loyalty_program(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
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
            let ctx = load_loyalty_context(&tx, today)?;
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
            build_single_loyalty_program_row_in_txn(&tx, &row, today, None)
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
            let _write_guard = self.backup_gate.enter_write();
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
            let out = build_single_loyalty_program_row_in_txn(&tx, &updated, today, None)?;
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

            let _write_guard = self.backup_gate.enter_write();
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

            let base_obs =
                latest_observation_for_program(&tx, input.program_id, input.activity_on)?;
            let current_balance = base_obs.and_then(|(b, _, _, _)| b).unwrap_or(0);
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
            let out = build_single_loyalty_program_row_in_txn(&tx, &updated, today, None)?;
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
            let _write_guard = self.backup_gate.enter_write();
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

            let (latest_from, latest_to) = latest_observations_for_pair(
                &tx,
                input.from_program_id,
                input.to_program_id,
                input.activity_on,
            )?;
            let from_bal = latest_from
                .and_then(|(b, _, _, _)| b)
                .ok_or(BookError::InvalidConstraint(ConstraintKind::Validation))?;
            if from_bal < input.from_points {
                return Err(BookError::InvalidConstraint(ConstraintKind::Validation));
            }
            let to_bal = latest_to.and_then(|(b, _, _, _)| b).unwrap_or(0);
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

            let out_from = build_single_loyalty_program_row_in_txn(&tx, &updated_from, today, None)?;
            let out_to = build_single_loyalty_program_row_in_txn(&tx, &updated_to, today, None)?;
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
            let mut prog_names: HashMap<i64, String> = HashMap::new();
            let mut lookup_prog_name = |pid: i64| -> Result<String, BookError> {
                match prog_names.entry(pid) {
                    std::collections::hash_map::Entry::Occupied(e) => Ok(e.get().clone()),
                    std::collections::hash_map::Entry::Vacant(e) => {
                        let name = tx
                            .get_by_pk("loyalty_program", &Value::from(pid))
                            .map_err(map_kit_err)?
                            .map(|p| row_str_or_empty(&p, "name"))
                            .unwrap_or_default();
                        Ok(e.insert(name).clone())
                    }
                }
            };
            let mut out = Vec::new();
            for row in tx.all_rows("loyalty_activity").map_err(map_kit_err)? {
                let pid = get_i64(&row, "program_id").unwrap_or(0);
                if let Some(filter_pid) = program_id {
                    if pid != filter_pid {
                        continue;
                    }
                }
                let program_name = lookup_prog_name(pid)?;
                let counterparty_program_id = get_i64(&row, "counterparty_program_id");
                let counterparty_program_name = match counterparty_program_id {
                    Some(cid) => {
                        let name = lookup_prog_name(cid)?;
                        if name.is_empty() { None } else { Some(name) }
                    }
                    None => None,
                };
                out.push(LoyaltyActivityRow {
                    id: get_i64(&row, "id").unwrap_or(0),
                    program_id: pid,
                    program_name,
                    activity_on: get_date(&row, "activity_on")
                        .unwrap_or_else(|| Date::from_ymd(1970, 1, 1)),
                    kind: get_str(&row, "kind").unwrap_or_default(),
                    delta_points: get_i64(&row, "delta_points").unwrap_or(0),
                    counterparty_program_name,
                    counterparty_program_id,
                    notes: get_str(&row, "notes"),
                });
            }
            out.sort_by(|a, b| b.activity_on.cmp(&a.activity_on).then_with(|| b.id.cmp(&a.id)));
            Ok(out)
        }

        /// Lists historical loyalty balance observations for `program_id`, newest first.
        pub fn list_loyalty_observations(
            &self,
            program_id: i64,
            limit: Option<usize>,
        ) -> Result<Vec<super::LoyaltyObservationRecord>, BookError> {
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("loyalty_program", &Value::from(program_id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!(
                    "loyalty_program {program_id} not found"
                )));
            }
            if limit == Some(0) {
                return Ok(Vec::new());
            }
            let mut out = Vec::new();
            for row in tx.all_rows("loyalty_observation").map_err(map_kit_err)? {
                if get_i64(&row, "program_id") != Some(program_id) {
                    continue;
                }
                let Some(as_of) = get_date(&row, "as_of") else {
                    continue;
                };
                out.push(super::LoyaltyObservationRecord {
                    id: get_i64(&row, "id").unwrap_or(0),
                    program_id,
                    balance: get_i64(&row, "balance"),
                    as_of,
                    recorded_at: get_i64(&row, "recorded_at").unwrap_or(0),
                    source: get_str(&row, "source").unwrap_or_else(|| "manual".to_string()),
                });
            }
            out.sort_by(|a, b| {
                b.as_of
                    .cmp(&a.as_of)
                    .then_with(|| b.recorded_at.cmp(&a.recorded_at))
                    .then_with(|| b.id.cmp(&a.id))
            });
            if let Some(lim) = limit {
                out.truncate(lim);
            }
            Ok(out)
        }

        /// Deletes a single loyalty activity entry by id (plus any attached sidecars).
        pub fn delete_loyalty_activity(&mut self, id: i64) -> Result<(), BookError> {
            let _write_guard = self.backup_gate.enter_write();
            let db = self.db.as_ref().ok_or(BookError::Locked)?;
            let mut tx = db.begin().map_err(map_kit_err)?;
            if tx
                .get_by_pk("loyalty_activity", &Value::from(id))
                .map_err(map_kit_err)?
                .is_none()
            {
                return Err(BookError::Other(format!("loyalty_activity {id} not found")));
            }
            crate::custom::delete_record_sidecars_in_txn(&mut tx, "loyalty_activity", id)?;
            tx.delete("loyalty_activity", &Value::from(id))
                .map_err(map_kit_err)?;
            tx.commit().map_err(map_kit_err)
        }
    }
}

#[cfg(feature = "engine")]
pub(crate) use engine_loyalty::{
    linked_loyalty_by_account_in_txn, linked_loyalty_for_account_in_txn, CardLoyaltySummary,
};
