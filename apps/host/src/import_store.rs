use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use caishen_core::{ImportPlan, ImportRowPayload, ImportRowState, LoginConflictResolution, Uuid};
use serde::Deserialize;
use serde_json::{json, Value};
use zeroize::Zeroize;

use crate::rpc::RpcError;

/// Maximum unredacted import plans kept concurrently in server memory.
pub const MAX_IMPORT_SESSIONS: usize = 16;

/// Default idle TTL for stored server-side import plans (30 minutes).
pub const IMPORT_SESSION_TTL: Duration = Duration::from_secs(30 * 60);

/// Zeroizes every secret string field stored inside an [`ImportPlan`] before memory is freed.
pub fn zeroize_import_plan(plan: &mut ImportPlan) {
    for row in &mut plan.rows {
        if let ImportRowState::Conflict {
            resolution: Some(LoginConflictResolution::UsePassword { password }),
            ..
        } = &mut row.state
        {
            password.zeroize();
        }
        match &mut row.payload {
            ImportRowPayload::Card(c) => {
                if let Some(ref mut s) = c.full_number {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.expiration {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.cvv {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.score_secret_note {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.login_password {
                    s.zeroize();
                }
                if let Some(LoginConflictResolution::UsePassword { ref mut password }) =
                    c.login_resolution
                {
                    password.zeroize();
                }
            }
            ImportRowPayload::Cash(c) => {
                if let Some(ref mut s) = c.account_number {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.member_number {
                    s.zeroize();
                }
                if let Some(ref mut s) = c.login_password {
                    s.zeroize();
                }
                if let Some(LoginConflictResolution::UsePassword { ref mut password }) =
                    c.login_resolution
                {
                    password.zeroize();
                }
            }
            ImportRowPayload::TaxPayment(t) => {
                if let Some(ref mut s) = t.confirmation_number {
                    s.zeroize();
                }
                if let Some(ref mut s) = t.eft_number {
                    s.zeroize();
                }
            }
            _ => {}
        }
    }
}

/// Wrapper ensuring any stored [`ImportPlan`] is explicitly zeroized when dropped.
pub struct ZeroizingImportPlan {
    plan: ImportPlan,
}

impl ZeroizingImportPlan {
    pub fn new(plan: ImportPlan) -> Self {
        Self { plan }
    }

    pub fn inner(&self) -> &ImportPlan {
        &self.plan
    }

    pub fn inner_mut(&mut self) -> &mut ImportPlan {
        &mut self.plan
    }

    /// Consumes the wrapper and returns a clone for commit while zeroizing the wrapper on drop.
    pub fn clone_for_commit(&self) -> ImportPlan {
        self.plan.clone()
    }
}

impl Drop for ZeroizingImportPlan {
    fn drop(&mut self) {
        zeroize_import_plan(&mut self.plan);
    }
}

/// One explicit resolution applied to a server-side stored [`ImportPlan`].
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ImportResolutionOp {
    AssignKind {
        row_index: usize,
        kind: String,
    },
    SetCurrencyScale {
        currency: String,
        scale: u32,
    },
    DropRow {
        row_index: usize,
    },
    ResolveLoginConflict {
        conflict_key: String,
        resolution: LoginConflictResolution,
    },
}

struct SessionEntry {
    plan: ZeroizingImportPlan,
    last_touched: Instant,
}

/// Bounded, zeroized, server-side store holding unredacted [`ImportPlan`] sessions between
/// `preview_import` -> `resolve_import_plan` -> `commit_import_plan` so secrets and raw balance
/// strings are preserved without ever leaving the server or getting lost to redaction.
pub struct ImportSessionStore {
    inner: Mutex<StoreInner>,
    ttl: Duration,
}

struct StoreInner {
    entries: HashMap<Uuid, SessionEntry>,
    order: VecDeque<Uuid>,
}

impl Default for ImportSessionStore {
    fn default() -> Self {
        Self::new()
    }
}

impl ImportSessionStore {
    pub fn new() -> Self {
        Self::with_ttl(IMPORT_SESSION_TTL)
    }

    pub fn with_ttl(ttl: Duration) -> Self {
        Self {
            inner: Mutex::new(StoreInner {
                entries: HashMap::new(),
                order: VecDeque::new(),
            }),
            ttl,
        }
    }

    fn purge_expired(inner: &mut StoreInner, ttl: Duration) {
        let now = Instant::now();
        let expired: Vec<Uuid> = inner
            .entries
            .iter()
            .filter(|(_, e)| now.saturating_duration_since(e.last_touched) > ttl)
            .map(|(id, _)| *id)
            .collect();
        for id in expired {
            inner.entries.remove(&id);
            if let Some(pos) = inner.order.iter().position(|x| *x == id) {
                inner.order.remove(pos);
            }
        }
    }

    fn summarize(plan_id: Uuid, plan: &ImportPlan) -> Value {
        let mut mapped = 0usize;
        let mut needs_kind = 0usize;
        let mut needs_currency_scale = 0usize;
        let mut conflicts = 0usize;
        let mut invalid = 0usize;
        let mut dropped = 0usize;
        for row in &plan.rows {
            match &row.state {
                ImportRowState::Mapped => mapped += 1,
                ImportRowState::NeedsKind { .. } => needs_kind += 1,
                ImportRowState::NeedsCurrencyScale { .. } => needs_currency_scale += 1,
                ImportRowState::Conflict { .. } => conflicts += 1,
                ImportRowState::Invalid { .. } => invalid += 1,
                ImportRowState::Dropped => dropped += 1,
            }
        }
        let unresolved = needs_kind + needs_currency_scale + conflicts + invalid;
        json!({
            "plan_id": plan_id.to_string(),
            "ready_to_commit": unresolved == 0,
            "counts": {
                "total": plan.rows.len(),
                "mapped": mapped,
                "needs_kind": needs_kind,
                "needs_currency_scale": needs_currency_scale,
                "conflict": conflicts,
                "invalid": invalid,
                "dropped": dropped,
                "unresolved": unresolved,
            },
            "plan": plan.redacted(),
        })
    }

    /// Inserts a fresh unredacted [`ImportPlan`], returning its opaque `plan_id` and redacted preview.
    pub fn insert(&self, plan: ImportPlan) -> Value {
        let plan_id = Uuid::new_v4();
        let summary = Self::summarize(plan_id, &plan);
        let mut guard = self.inner.lock().expect("import store lock poisoned");
        Self::purge_expired(&mut guard, self.ttl);
        while guard.entries.len() >= MAX_IMPORT_SESSIONS {
            if let Some(oldest) = guard.order.pop_front() {
                guard.entries.remove(&oldest);
            } else {
                break;
            }
        }
        guard.entries.insert(
            plan_id,
            SessionEntry {
                plan: ZeroizingImportPlan::new(plan),
                last_touched: Instant::now(),
            },
        );
        guard.order.push_back(plan_id);
        summary
    }

    /// Applies one or more explicit resolution ops to a stored plan and returns the updated redacted preview.
    pub fn resolve(
        &self,
        plan_id: Uuid,
        resolutions: &[ImportResolutionOp],
    ) -> Result<Value, RpcError> {
        let mut guard = self.inner.lock().expect("import store lock poisoned");
        Self::purge_expired(&mut guard, self.ttl);
        let entry = guard.entries.get_mut(&plan_id).ok_or_else(|| {
            RpcError::bad_request(
                "import_plan_not_found",
                "unknown or expired import plan_id; run preview_import again",
            )
        })?;
        entry.last_touched = Instant::now();
        let plan = entry.plan.inner_mut();
        for op in resolutions {
            match op {
                ImportResolutionOp::AssignKind { row_index, kind } => {
                    plan.assign_kind(*row_index, kind)
                        .map_err(RpcError::from_book)?;
                }
                ImportResolutionOp::SetCurrencyScale { currency, scale } => {
                    plan.set_currency_scale(currency, *scale)
                        .map_err(RpcError::from_book)?;
                }
                ImportResolutionOp::DropRow { row_index } => {
                    plan.drop_row(*row_index).map_err(RpcError::from_book)?;
                }
                ImportResolutionOp::ResolveLoginConflict {
                    conflict_key,
                    resolution,
                } => {
                    plan.resolve_login_conflict(conflict_key, resolution.clone());
                }
            }
        }
        let summary = Self::summarize(plan_id, plan);
        if let Some(pos) = guard.order.iter().position(|x| *x == plan_id) {
            guard.order.remove(pos);
        }
        guard.order.push_back(plan_id);
        Ok(summary)
    }

    /// Clones a stored plan for commit (keeping it in the store until [`Self::remove`] is called on
    /// commit success so unresolved conflict errors can still be resolved without re-uploading).
    pub fn clone_for_commit(&self, plan_id: Uuid) -> Result<ImportPlan, RpcError> {
        let mut guard = self.inner.lock().expect("import store lock poisoned");
        Self::purge_expired(&mut guard, self.ttl);
        let entry = guard.entries.get_mut(&plan_id).ok_or_else(|| {
            RpcError::bad_request(
                "import_plan_not_found",
                "unknown or expired import plan_id; run preview_import again",
            )
        })?;
        entry.last_touched = Instant::now();
        Ok(entry.plan.clone_for_commit())
    }

    /// Removes and zeroizes a stored plan (called after successful commit or explicit cancel).
    pub fn remove(&self, plan_id: Uuid) -> bool {
        let mut guard = self.inner.lock().expect("import store lock poisoned");
        if let Some(pos) = guard.order.iter().position(|x| *x == plan_id) {
            guard.order.remove(pos);
        }
        guard.entries.remove(&plan_id).is_some()
    }

    pub fn len(&self) -> usize {
        self.inner.lock().expect("import store lock poisoned").entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
