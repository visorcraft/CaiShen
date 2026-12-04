use serde::{Deserialize, Serialize};

use crate::backend::McpBackendError;

/// Total number of tools in the consolidated `core` MCP catalog.
pub const CORE_TOOL_COUNT: usize = caishen_core::MCP_TOOL_COUNT;

/// Number of tools in the `daily` MCP toolset profile.
pub const DAILY_TOOL_COUNT: usize = 16;

/// Number of tools in the `readonly` MCP toolset profile.
pub const READONLY_TOOL_COUNT: usize = 14;

/// Number of static MCP resources exposed by CaiShen.
pub const STATIC_RESOURCE_COUNT: usize = caishen_core::MCP_RESOURCE_COUNT;

/// Number of dynamic MCP resource templates exposed by CaiShen.
pub const RESOURCE_TEMPLATE_COUNT: usize = caishen_core::MCP_RESOURCE_TEMPLATE_COUNT;

/// Number of MCP prompts exposed by CaiShen.
pub const PROMPT_COUNT: usize = caishen_core::MCP_PROMPT_COUNT;

/// Default safe AI agent scopes (read + non-destructive write; secrets, deletes, and admin OFF).
pub const DEFAULT_MCP_SCOPES: &[&str] = &["ledger:read", "ledger:write"];

/// Opt-in privileged scopes disabled by default unless explicitly granted.
pub const OPT_IN_MCP_SCOPES: &[&str] = &["ledger:secrets", "ledger:delete", "ledger:admin"];

/// All recognized MCP permission scopes.
pub const ALL_MCP_SCOPES: &[&str] = &[
    "ledger:read",
    "ledger:write",
    "ledger:delete",
    "ledger:secrets",
    "ledger:admin",
];

/// RFC 9728 OAuth 2.1 protected resource discovery path on `caishen host`.
pub const OAUTH_DISCOVERY_PATH: &str = "/.well-known/oauth-protected-resource";

/// Granular MCP authorization scope.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum McpScope {
    LedgerRead,
    LedgerWrite,
    LedgerDelete,
    LedgerSecrets,
    LedgerAdmin,
}

impl McpScope {
    /// Returns the canonical `ledger:*` scope string used on the wire and in token files.
    pub fn as_str(self) -> &'static str {
        match self {
            McpScope::LedgerRead => "ledger:read",
            McpScope::LedgerWrite => "ledger:write",
            McpScope::LedgerDelete => "ledger:delete",
            McpScope::LedgerSecrets => "ledger:secrets",
            McpScope::LedgerAdmin => "ledger:admin",
        }
    }

    /// Parses a canonical `ledger:*` name or its short alias, case-insensitively and trimmed.
    ///
    /// Returns an actionable error listing the accepted scope names for unknown values.
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ledger:read" | "read" => Ok(McpScope::LedgerRead),
            "ledger:write" | "write" => Ok(McpScope::LedgerWrite),
            "ledger:delete" | "delete" => Ok(McpScope::LedgerDelete),
            "ledger:secrets" | "secrets" => Ok(McpScope::LedgerSecrets),
            "ledger:admin" | "admin" => Ok(McpScope::LedgerAdmin),
            other => Err(format!(
                "unknown MCP scope '{other}'; expected one of ledger:read, ledger:write, ledger:delete, ledger:secrets, ledger:admin"
            )),
        }
    }
}

/// Active MCP toolset profile exposed in `tools/list`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolsetProfile {
    /// Complete consolidated CaiShen catalog (38 tools, 100% capability).
    #[default]
    Core,
    /// Focused daily check-in workflow (16 tools).
    Daily,
    /// Strictly read-only subset (14 tools).
    Readonly,
}

impl ToolsetProfile {
    /// Returns the canonical profile name used in `enable_toolset` arguments and token files.
    pub fn as_str(self) -> &'static str {
        match self {
            ToolsetProfile::Core => "core",
            ToolsetProfile::Daily => "daily",
            ToolsetProfile::Readonly => "readonly",
        }
    }

    /// Parses a profile name case-insensitively and trimmed; an empty value means [`Self::Core`].
    ///
    /// Accepts `read_only` and `read-only` as aliases for `readonly`.
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "core" | "" => Ok(ToolsetProfile::Core),
            "daily" => Ok(ToolsetProfile::Daily),
            "readonly" | "read_only" | "read-only" => Ok(ToolsetProfile::Readonly),
            other => Err(format!(
                "unknown MCP toolset '{other}'; expected core, daily, or readonly"
            )),
        }
    }
}

/// Effective permission policy enforced on BOTH `tools/list` and `tools/call` + `resources/read`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpPermissions {
    /// `ledger:read` - read-only ledger, register, and report access.
    pub read: bool,
    /// `ledger:write` - non-destructive creates and updates.
    pub write: bool,
    /// `ledger:delete` - destructive deletes (opt-in, OFF by default).
    pub delete: bool,
    /// `ledger:secrets` - `reveal_secret` access (opt-in, OFF by default).
    pub secrets: bool,
    /// `ledger:admin` - backup, compaction, rekey, and book lifecycle ops (opt-in, OFF by default).
    pub admin: bool,
    /// Enables local filesystem read/write paths (attachments, CSV export, spreadsheet import).
    /// Strictly local-stdio opt-in; MUST remain `false` on hosted HTTP servers.
    #[serde(default)]
    pub allow_local_paths: bool,
    /// Optional restriction on which toolset profiles this session/token may activate.
    #[serde(default)]
    pub allowed_toolsets: Option<Vec<ToolsetProfile>>,
}

impl Default for McpPermissions {
    fn default() -> Self {
        Self::default_safe()
    }
}

impl McpPermissions {
    /// Safe-by-default AI agent permissions: read + non-destructive write ONLY.
    /// Secret reveals, destructive deletes, admin ops, and local paths are OFF by default.
    pub fn default_safe() -> Self {
        Self {
            read: true,
            write: true,
            delete: false,
            secrets: false,
            admin: false,
            allow_local_paths: false,
            allowed_toolsets: None,
        }
    }

    /// Strictly read-only permissions.
    pub fn readonly() -> Self {
        Self {
            read: true,
            write: false,
            delete: false,
            secrets: false,
            admin: false,
            allow_local_paths: false,
            allowed_toolsets: None,
        }
    }

    /// Full opt-in permissions (all 5 scopes enabled, `allow_local_paths` still explicit).
    pub fn full_access() -> Self {
        Self {
            read: true,
            write: true,
            delete: true,
            secrets: true,
            admin: true,
            allow_local_paths: false,
            allowed_toolsets: None,
        }
    }

    /// Parses an explicit list of scope names into an [`McpPermissions`] policy.
    pub fn from_scope_strings<I, S>(scopes: I) -> Result<Self, String>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<str>,
    {
        let mut perms = Self {
            read: false,
            write: false,
            delete: false,
            secrets: false,
            admin: false,
            allow_local_paths: false,
            allowed_toolsets: None,
        };
        let mut any = false;
        for raw in scopes {
            let trimmed = raw.as_ref().trim();
            if trimmed.is_empty() {
                continue;
            }
            any = true;
            match McpScope::parse(trimmed)? {
                McpScope::LedgerRead => perms.read = true,
                McpScope::LedgerWrite => perms.write = true,
                McpScope::LedgerDelete => perms.delete = true,
                McpScope::LedgerSecrets => perms.secrets = true,
                McpScope::LedgerAdmin => perms.admin = true,
            }
        }
        if !any {
            return Err("scope list must contain at least one valid scope".to_string());
        }
        Ok(perms)
    }

    /// Parses comma- or whitespace-separated scope strings.
    pub fn from_scopes_csv(raw: &str) -> Result<Self, String> {
        let parts: Vec<&str> = raw
            .split(|c: char| c == ',' || c.is_ascii_whitespace())
            .filter(|s| !s.trim().is_empty())
            .collect();
        Self::from_scope_strings(parts)
    }

    pub fn to_scope_strings(&self) -> Vec<String> {
        let mut out = Vec::new();
        if self.read {
            out.push(McpScope::LedgerRead.as_str().to_string());
        }
        if self.write {
            out.push(McpScope::LedgerWrite.as_str().to_string());
        }
        if self.delete {
            out.push(McpScope::LedgerDelete.as_str().to_string());
        }
        if self.secrets {
            out.push(McpScope::LedgerSecrets.as_str().to_string());
        }
        if self.admin {
            out.push(McpScope::LedgerAdmin.as_str().to_string());
        }
        out
    }

    pub fn has(&self, scope: McpScope) -> bool {
        match scope {
            McpScope::LedgerRead => self.read,
            McpScope::LedgerWrite => self.write,
            McpScope::LedgerDelete => self.delete,
            McpScope::LedgerSecrets => self.secrets,
            McpScope::LedgerAdmin => self.admin,
        }
    }

    /// Returns `true` when this policy permits ONLY read-only operations.
    pub fn is_readonly(&self) -> bool {
        self.read && !self.write && !self.delete && !self.secrets && !self.admin
    }

    pub fn allows_toolset(&self, profile: ToolsetProfile) -> bool {
        match &self.allowed_toolsets {
            None => true,
            Some(list) => list.contains(&profile),
        }
    }

    /// Returns an actionable [`McpBackendError`] when `scope` is not granted.
    pub fn check(&self, scope: McpScope) -> Result<(), McpBackendError> {
        if self.has(scope) {
            return Ok(());
        }
        let (code, msg) = match scope {
            McpScope::LedgerSecrets => (
                "scope_denied_secrets",
                "Secret reveals require explicit opt-in (ledger:secrets scope / --allow-secrets).",
            ),
            McpScope::LedgerDelete => (
                "scope_denied_delete",
                "Destructive deletes require explicit opt-in (ledger:delete scope / --allow-delete).",
            ),
            McpScope::LedgerWrite => (
                "scope_denied_write",
                "Write operations require ledger:write scope (this session is read-only).",
            ),
            McpScope::LedgerAdmin => (
                "scope_denied_admin",
                "Administrative book operations require explicit opt-in (ledger:admin scope / --allow-admin).",
            ),
            McpScope::LedgerRead => (
                "scope_denied_read",
                "Read access requires ledger:read scope.",
            ),
        };
        Err(McpBackendError::new(403, code, msg))
    }

    /// Intersects two permission sets (useful when a CLI flag or header narrows token permissions).
    pub fn intersect(&self, other: &Self) -> Self {
        let allowed_toolsets = match (&self.allowed_toolsets, &other.allowed_toolsets) {
            (Some(a), Some(b)) => Some(a.iter().copied().filter(|p| b.contains(p)).collect()),
            (Some(a), None) => Some(a.clone()),
            (None, Some(b)) => Some(b.clone()),
            (None, None) => None,
        };
        Self {
            read: self.read && other.read,
            write: self.write && other.write,
            delete: self.delete && other.delete,
            secrets: self.secrets && other.secrets,
            admin: self.admin && other.admin,
            allow_local_paths: self.allow_local_paths && other.allow_local_paths,
            allowed_toolsets,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_safe_blocks_secrets_delete_admin_and_local_paths() {
        let perms = McpPermissions::default_safe();
        assert!(perms.has(McpScope::LedgerRead));
        assert!(perms.has(McpScope::LedgerWrite));
        assert!(!perms.has(McpScope::LedgerDelete));
        assert!(!perms.has(McpScope::LedgerSecrets));
        assert!(!perms.has(McpScope::LedgerAdmin));
        assert!(!perms.allow_local_paths);

        let sec_err = perms.check(McpScope::LedgerSecrets).unwrap_err();
        assert_eq!(sec_err.status, 403);
        assert!(sec_err.message.contains("ledger:secrets"));
        assert!(sec_err.message.contains("--allow-secrets"));

        let del_err = perms.check(McpScope::LedgerDelete).unwrap_err();
        assert_eq!(del_err.status, 403);
        assert!(del_err.message.contains("ledger:delete"));
        assert!(del_err.message.contains("--allow-delete"));
    }

    #[test]
    fn scope_and_profile_parse_accept_aliases_and_name_the_legal_values() {
        assert_eq!(
            McpScope::parse("  LEDGER:READ ").unwrap(),
            McpScope::LedgerRead
        );
        assert_eq!(McpScope::parse("secrets").unwrap(), McpScope::LedgerSecrets);
        let scope_err = McpScope::parse("nope").unwrap_err();
        assert!(scope_err.contains("ledger:read"));
        assert!(scope_err.contains("ledger:admin"));

        assert_eq!(ToolsetProfile::parse("").unwrap(), ToolsetProfile::Core);
        assert_eq!(
            ToolsetProfile::parse(" Read-Only ").unwrap(),
            ToolsetProfile::Readonly
        );
        assert_eq!(
            ToolsetProfile::parse("read_only").unwrap(),
            ToolsetProfile::Readonly
        );
        assert!(ToolsetProfile::parse("all").unwrap_err().contains("readonly"));
    }

    #[test]
    fn scopes_csv_parsing_accepts_short_and_prefixed_names() {
        let perms = McpPermissions::from_scopes_csv("read, ledger:write, secrets").unwrap();
        assert!(perms.read && perms.write && perms.secrets);
        assert!(!perms.delete && !perms.admin);
        assert!(McpPermissions::from_scopes_csv("unknown:scope").is_err());
        assert!(McpPermissions::from_scopes_csv("   ").is_err());
    }
}
