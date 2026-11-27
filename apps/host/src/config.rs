use std::fmt;
use std::fs::{self, File};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use caishen_core::{book_schema, Book, BookError};
use zeroize::Zeroizing;

/// Upper bound on host secret file size (`CAISHEN_PASSPHRASE_FILE` / `CAISHEN_TOKEN_FILE`) to
/// prevent unbounded memory allocation if pointed at a large file or special device.
pub const MAX_SECRET_FILE_BYTES: usize = 64 * 1024;

pub const ENV_PASSPHRASE: &str = "CAISHEN_PASSPHRASE";
pub const ENV_TOKEN: &str = "CAISHEN_TOKEN";
pub const ENV_PASSPHRASE_FILE: &str = "CAISHEN_PASSPHRASE_FILE";
pub const ENV_TOKEN_FILE: &str = "CAISHEN_TOKEN_FILE";
pub const ENV_BOOK_DIR: &str = "CAISHEN_BOOK_DIR";
pub const ENV_BACKUP_DIR: &str = "CAISHEN_BACKUP_DIR";
pub const ENV_BIND: &str = "CAISHEN_BIND";
pub const ENV_TIME_ZONE: &str = "CAISHEN_TIME_ZONE";
pub const ENV_CERT_FILE: &str = "CAISHEN_CERT_FILE";
pub const ENV_TEST_FAIL_MIGRATE: &str = "CAISHEN_TEST_FAIL_MIGRATE";

/// Parsed non-secret configuration for `caishen host`.
///
/// Secrets are never accepted as CLI arguments and never stored in this struct.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HostConfig {
    pub book_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub bind_addr: SocketAddr,
    pub time_zone: String,
    pub fail_migrate_for_test: bool,
}

/// Parsed non-secret configuration for `caishen mcp --book <PATH>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpLocalConfig {
    pub book_dir: PathBuf,
    pub backup_dir: Option<PathBuf>,
    pub time_zone: String,
}

/// Parsed non-secret configuration for `caishen mcp --url <HTTPS_URL>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct McpRemoteConfig {
    pub url: String,
    pub cert_file: Option<PathBuf>,
}

/// Parsed top-level CLI subcommand (`caishen host` or `caishen mcp`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliCommand {
    Host(HostConfig),
    McpLocal(McpLocalConfig),
    McpRemote(McpRemoteConfig),
}

/// Source for loading host secrets (real process environment or isolated test inputs).
#[derive(Clone)]
pub enum SecretSource {
    ProcessEnv,
    ProcessEnvWithVars(Option<String>, Option<String>),
}

impl fmt::Debug for SecretSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SecretSource::ProcessEnv => f.write_str("SecretSource::ProcessEnv"),
            SecretSource::ProcessEnvWithVars(pass, tok) => f
                .debug_tuple("SecretSource::ProcessEnvWithVars")
                .field(&pass.as_ref().map(|_| "[REDACTED]"))
                .field(&tok.as_ref().map(|_| "[REDACTED]"))
                .finish(),
        }
    }
}

/// Validated, zeroizing startup secrets loaded once before opening or creating the book.
pub struct LoadedSecrets {
    passphrase: Zeroizing<String>,
    token: Zeroizing<Vec<u8>>,
}

impl LoadedSecrets {
    /// Reads both passphrase and bearer token from `*_FILE` or env vars, validates both are
    /// present and nonempty, and immediately clears the secret env vars from the process.
    ///
    /// Must be called while the process is still single-threaded (before spawning Tokio workers).
    pub fn load_and_clear_env() -> Result<Self, String> {
        let pass = read_secret_from_env(ENV_PASSPHRASE_FILE, ENV_PASSPHRASE, "passphrase");
        let tok = read_secret_from_env(ENV_TOKEN_FILE, ENV_TOKEN, "token");

        // Always clear secret env vars before returning (success or failure).
        // SAFETY: Called synchronously in `main()` before creating the multi-threaded Tokio runtime.
        unsafe {
            std::env::remove_var(ENV_PASSPHRASE);
            std::env::remove_var(ENV_TOKEN);
            std::env::remove_var(ENV_PASSPHRASE_FILE);
            std::env::remove_var(ENV_TOKEN_FILE);
        }

        let passphrase = pass?;
        let token_str = tok?;
        let token = Zeroizing::new(token_str.as_bytes().to_vec());
        drop(token_str);
        Ok(Self { passphrase, token })
    }

    /// Pure/testable secret loader validating non-empty passphrase and token.
    pub fn load_from_source(source: SecretSource) -> Result<Self, String> {
        match source {
            SecretSource::ProcessEnv => Self::load_and_clear_env(),
            SecretSource::ProcessEnvWithVars(pass, tok) => {
                let p = validate_nonempty_secret(pass.map(Zeroizing::new), "passphrase")?;
                let t = validate_nonempty_secret(tok.map(Zeroizing::new), "token")?;
                let token = Zeroizing::new(t.as_bytes().to_vec());
                drop(t);
                Ok(Self {
                    passphrase: p,
                    token,
                })
            }
        }
    }

    pub fn from_raw(passphrase: &str, token: &str) -> Result<Self, String> {
        Self::load_from_source(SecretSource::ProcessEnvWithVars(
            Some(passphrase.to_string()),
            Some(token.to_string()),
        ))
    }

    pub fn token_bytes(&self) -> &[u8] {
        &self.token
    }

    /// Splits into `(passphrase, token)` so the caller can drop/zeroize `passphrase` immediately
    /// after opening or creating the book while retaining only `token` for bearer auth.
    pub fn into_parts(self) -> (Zeroizing<String>, Zeroizing<Vec<u8>>) {
        (self.passphrase, self.token)
    }
}

fn trim_secret_file_in_place(raw: &mut Zeroizing<String>) {
    while raw.ends_with(['\r', '\n']) {
        raw.pop();
    }
}

fn validate_nonempty_secret(
    raw: Option<Zeroizing<String>>,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    let val = raw.ok_or_else(|| format!("missing required host {label}"))?;
    if val.trim().is_empty() {
        return Err(format!("empty host {label} is rejected"));
    }
    Ok(val)
}

fn read_bounded_secret_file(
    path: &Path,
    file_var: &str,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    let file =
        File::open(path).map_err(|e| format!("unable to read {file_var} ({label}): {e}"))?;
    let meta = file
        .metadata()
        .map_err(|e| format!("unable to stat {file_var} ({label}): {e}"))?;
    if meta.is_dir() {
        return Err(format!("{file_var} ({label}) points to a directory"));
    }
    let mut raw = Zeroizing::new(Vec::new());
    file.take((MAX_SECRET_FILE_BYTES + 1) as u64)
        .read_to_end(&mut raw)
        .map_err(|e| format!("unable to read {file_var} ({label}): {e}"))?;
    if raw.len() > MAX_SECRET_FILE_BYTES {
        return Err(format!(
            "{file_var} ({label}) exceeds maximum secret file size of {MAX_SECRET_FILE_BYTES} bytes"
        ));
    }
    let bytes = std::mem::take(&mut *raw);
    let mut content = Zeroizing::new(
        String::from_utf8(bytes)
            .map_err(|_| format!("{file_var} ({label}) is not valid UTF-8"))?,
    );
    trim_secret_file_in_place(&mut content);
    validate_nonempty_secret(Some(content), label)
}

fn read_secret_from_env(
    file_var: &str,
    env_var: &str,
    label: &str,
) -> Result<Zeroizing<String>, String> {
    if let Ok(path_str) = std::env::var(file_var) {
        let trimmed = path_str.trim();
        if trimmed.is_empty() {
            return Err(format!("empty {file_var} path for host {label}"));
        }
        return read_bounded_secret_file(Path::new(trimmed), file_var, label);
    }
    let env_val = std::env::var(env_var).ok().map(Zeroizing::new);
    validate_nonempty_secret(env_val, label)
}

fn clear_all_secret_env_vars() {
    // SAFETY: Called synchronously in `main()` before creating any multi-threaded runtime.
    unsafe {
        std::env::remove_var(ENV_PASSPHRASE);
        std::env::remove_var(ENV_TOKEN);
        std::env::remove_var(ENV_PASSPHRASE_FILE);
        std::env::remove_var(ENV_TOKEN_FILE);
    }
}

/// Reads the book passphrase for `caishen mcp --book` from `CAISHEN_PASSPHRASE_FILE` or
/// `CAISHEN_PASSPHRASE` and clears all secret env vars before returning.
pub fn load_passphrase_and_clear_env() -> Result<Zeroizing<String>, String> {
    let pass = read_secret_from_env(ENV_PASSPHRASE_FILE, ENV_PASSPHRASE, "passphrase");
    clear_all_secret_env_vars();
    pass
}

/// Reads the remote bearer token for `caishen mcp --url` from `CAISHEN_TOKEN_FILE` or
/// `CAISHEN_TOKEN` and clears all secret env vars before returning.
pub fn load_token_and_clear_env() -> Result<Zeroizing<String>, String> {
    let tok = read_secret_from_env(ENV_TOKEN_FILE, ENV_TOKEN, "token");
    clear_all_secret_env_vars();
    tok
}

/// Validates that `bind_addr` is strictly IPv4 loopback (`127.0.0.1`).
pub fn validate_loopback_bind(addr: SocketAddr) -> Result<SocketAddr, String> {
    if addr.ip() != IpAddr::V4(Ipv4Addr::LOCALHOST) {
        return Err(format!(
            "caishen host refuses non-loopback bind address {addr}; bind 127.0.0.1 only"
        ));
    }
    Ok(addr)
}

fn take_flag_value<'a>(
    items: &'a [String],
    idx: &mut usize,
    flag: &str,
    inline: Option<&'a str>,
) -> Result<&'a str, String> {
    let val = match inline {
        Some(v) => v,
        None => {
            *idx += 1;
            items
                .get(*idx)
                .map(String::as_str)
                .ok_or_else(|| format!("missing value for {flag}"))?
        }
    };
    if val.trim().is_empty() {
        return Err(format!("empty value for {flag}"));
    }
    Ok(val)
}

/// Parses CLI arguments for `caishen host`. Rejects `--passphrase`, `--token`, and unknown flags.
pub fn parse_cli_args<I, S>(args: I) -> Result<HostConfig, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let items: Vec<String> = args.into_iter().map(Into::into).collect();
    if items.len() < 2 || items[1] != "host" {
        return Err("usage: caishen host --book-dir <PATH> [--backup-dir <PATH>] [--bind 127.0.0.1:PORT] [--time-zone TZ]".to_string());
    }

    let mut book_dir: Option<PathBuf> = std::env::var(ENV_BOOK_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut backup_dir: Option<PathBuf> = std::env::var(ENV_BACKUP_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut bind_str: String = std::env::var(ENV_BIND)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "127.0.0.1:8080".to_string());
    let mut time_zone: String = std::env::var(ENV_TIME_ZONE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "UTC".to_string());

    let mut idx = 2usize;
    while idx < items.len() {
        let arg = &items[idx];
        let (flag_name, inline_val) = match arg.split_once('=') {
            Some((k, v)) => (k, Some(v)),
            None => (arg.as_str(), None),
        };
        // Explicitly reject any attempt to pass secrets on the command line without echoing values.
        if matches!(flag_name, "--passphrase" | "--token") {
            return Err(format!(
                "secret CLI flag '{flag_name}' is forbidden; use CAISHEN_PASSPHRASE_FILE/CAISHEN_TOKEN_FILE or env vars"
            ));
        }
        match flag_name {
            "--book-dir" => {
                let val = take_flag_value(&items, &mut idx, "--book-dir", inline_val)?;
                book_dir = Some(PathBuf::from(val));
            }
            "--backup-dir" => {
                let val = take_flag_value(&items, &mut idx, "--backup-dir", inline_val)?;
                backup_dir = Some(PathBuf::from(val));
            }
            "--bind" => {
                let val = take_flag_value(&items, &mut idx, "--bind", inline_val)?;
                bind_str = val.to_string();
            }
            "--time-zone" => {
                let val = take_flag_value(&items, &mut idx, "--time-zone", inline_val)?;
                time_zone = val.to_string();
            }
            _ => {
                return Err(format!("unknown argument: {arg}"));
            }
        }
        idx += 1;
    }

    let book_dir = book_dir.ok_or_else(|| {
        "missing book directory; pass --book-dir <PATH> or set CAISHEN_BOOK_DIR".to_string()
    })?;
    let time_zone = time_zone.trim().to_string();
    if time_zone.is_empty() || time_zone.chars().any(char::is_control) {
        return Err("invalid time zone value".to_string());
    }
    let bind_trimmed = bind_str.trim();
    let parsed_addr: SocketAddr = bind_trimmed
        .parse()
        .map_err(|e| format!("invalid bind address '{bind_trimmed}': {e}"))?;
    let bind_addr = validate_loopback_bind(parsed_addr)?;
    let fail_migrate_for_test = std::env::var(ENV_TEST_FAIL_MIGRATE)
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    Ok(HostConfig {
        book_dir,
        backup_dir,
        bind_addr,
        time_zone,
        fail_migrate_for_test,
    })
}

/// Parses CLI arguments for either `caishen host` or `caishen mcp`.
///
/// Strictly rejects `--passphrase` and `--token` CLI flags on every subcommand.
pub fn parse_cli_command<I, S>(args: I) -> Result<CliCommand, String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let items: Vec<String> = args.into_iter().map(Into::into).collect();
    let Some(subcmd) = items.get(1).map(String::as_str) else {
        return Err(
            "usage: caishen <host|mcp> ...\n  caishen host --book-dir <PATH> [--backup-dir <PATH>] [--bind 127.0.0.1:PORT] [--time-zone TZ]\n  caishen mcp --book <PATH> [--backup-dir <PATH>] [--time-zone TZ]\n  caishen mcp --url <https://...> [--cert-file <PATH>]"
                .to_string(),
        );
    };
    match subcmd {
        "host" => parse_cli_args(items).map(CliCommand::Host),
        "mcp" => parse_mcp_args(&items),
        other => Err(format!(
            "unknown subcommand '{other}'; expected 'host' or 'mcp'"
        )),
    }
}

fn parse_mcp_args(items: &[String]) -> Result<CliCommand, String> {
    let mut book_dir: Option<PathBuf> = None;
    let mut backup_dir: Option<PathBuf> = std::env::var(ENV_BACKUP_DIR)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
    let mut time_zone: String = std::env::var(ENV_TIME_ZONE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "UTC".to_string());
    let mut url: Option<String> = None;
    let mut cert_file: Option<PathBuf> = std::env::var(ENV_CERT_FILE)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);

    let mut idx = 2usize;
    while idx < items.len() {
        let arg = &items[idx];
        let (flag_name, inline_val) = match arg.split_once('=') {
            Some((k, v)) => (k, Some(v)),
            None => (arg.as_str(), None),
        };
        if matches!(flag_name, "--passphrase" | "--token") {
            return Err(format!(
                "secret CLI flag '{flag_name}' is forbidden; use CAISHEN_PASSPHRASE_FILE/CAISHEN_TOKEN_FILE or env vars"
            ));
        }
        match flag_name {
            "--book" | "--book-dir" => {
                let val = take_flag_value(items, &mut idx, flag_name, inline_val)?;
                book_dir = Some(PathBuf::from(val));
            }
            "--backup-dir" => {
                let val = take_flag_value(items, &mut idx, "--backup-dir", inline_val)?;
                backup_dir = Some(PathBuf::from(val));
            }
            "--time-zone" => {
                let val = take_flag_value(items, &mut idx, "--time-zone", inline_val)?;
                time_zone = val.to_string();
            }
            "--url" => {
                let val = take_flag_value(items, &mut idx, "--url", inline_val)?;
                url = Some(val.trim().to_string());
            }
            "--cert-file" => {
                let val = take_flag_value(items, &mut idx, "--cert-file", inline_val)?;
                cert_file = Some(PathBuf::from(val));
            }
            _ => {
                return Err(format!("unknown argument for 'caishen mcp': {arg}"));
            }
        }
        idx += 1;
    }

    if book_dir.is_some() && url.is_some() {
        return Err("specify either --book <PATH> OR --url <HTTPS_URL>, not both".to_string());
    }

    if let Some(remote_url) = url {
        if !remote_url.starts_with("https://") {
            return Err("caishen mcp --url requires an https:// endpoint".to_string());
        }
        return Ok(CliCommand::McpRemote(McpRemoteConfig {
            url: remote_url,
            cert_file,
        }));
    }

    let resolved_book_dir = book_dir.or_else(|| {
        std::env::var(ENV_BOOK_DIR)
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
    });
    let Some(book_dir) = resolved_book_dir else {
        return Err(
            "usage: caishen mcp --book <PATH> [--backup-dir <PATH>] [--time-zone TZ] | caishen mcp --url <https://...> [--cert-file <PATH>]"
                .to_string(),
        );
    };
    let time_zone = time_zone.trim().to_string();
    if time_zone.is_empty() || time_zone.chars().any(char::is_control) {
        return Err("invalid time zone value".to_string());
    }
    Ok(CliCommand::McpLocal(McpLocalConfig {
        book_dir,
        backup_dir,
        time_zone,
    }))
}

fn dir_has_existing_book(path: &Path) -> bool {
    path.join("_meta").exists() || path.join("kit_schema.json").exists()
}

fn dir_is_absent_or_empty(path: &Path) -> Result<bool, String> {
    if !path.exists() {
        return Ok(true);
    }
    if !path.is_dir() {
        return Err(format!("book path {} is not a directory", path.display()));
    }
    let mut entries = fs::read_dir(path).map_err(|e| e.to_string())?;
    Ok(entries.next().is_none())
}

/// Opens an existing encrypted book or creates a new encrypted book in an empty directory,
/// zeroizes the passphrase immediately afterward, and runs `Book::migrate()` before returning.
///
/// Never calls `Database::create`.
pub fn open_or_create_and_migrate(
    cfg: &HostConfig,
    passphrase: Zeroizing<String>,
) -> Result<Book, String> {
    if passphrase.trim().is_empty() {
        return Err("empty passphrase rejected before open/create".to_string());
    }

    let mut book = if dir_has_existing_book(&cfg.book_dir) {
        Book::open(&cfg.book_dir, &passphrase).map_err(|e| format!("open_encrypted failed: {e}"))?
    } else if dir_is_absent_or_empty(&cfg.book_dir)? {
        if !cfg.book_dir.exists() {
            fs::create_dir_all(&cfg.book_dir)
                .map_err(|e| format!("failed to create book directory: {e}"))?;
        }
        Book::create(
            &cfg.book_dir,
            &book_schema(),
            &passphrase,
            &passphrase,
            true,
            &cfg.time_zone,
        )
        .map_err(|e| format!("create_encrypted failed: {e}"))?
    } else {
        Book::open(&cfg.book_dir, &passphrase).map_err(|e| format!("open_encrypted failed: {e}"))?
    };

    // Immediately drop and zeroize the passphrase buffer after Kit open/create.
    drop(passphrase);

    if cfg.fail_migrate_for_test {
        let _ = book.close();
        return Err(BookError::Migration("injected test migration failure".to_string()).to_string());
    }

    if let Err(err) = book.migrate() {
        let _ = book.close();
        return Err(format!("migration failed before listen: {err}"));
    }

    Ok(book)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_secret_file_reads_valid_and_rejects_oversized_empty_and_dir() {
        let tmp = tempfile::tempdir().unwrap();

        let ok_path = tmp.path().join("pass.txt");
        fs::write(&ok_path, "super-secret-passphrase\r\n").unwrap();
        let loaded =
            read_bounded_secret_file(&ok_path, ENV_PASSPHRASE_FILE, "passphrase").unwrap();
        assert_eq!(loaded.as_str(), "super-secret-passphrase");

        let huge_path = tmp.path().join("huge.txt");
        fs::write(&huge_path, vec![b'a'; MAX_SECRET_FILE_BYTES + 1]).unwrap();
        let err =
            read_bounded_secret_file(&huge_path, ENV_PASSPHRASE_FILE, "passphrase").unwrap_err();
        assert!(err.contains("exceeds maximum secret file size"), "{err}");

        let empty_path = tmp.path().join("empty.txt");
        fs::write(&empty_path, "   \n").unwrap();
        assert!(read_bounded_secret_file(&empty_path, ENV_TOKEN_FILE, "token").is_err());

        assert!(read_bounded_secret_file(tmp.path(), ENV_TOKEN_FILE, "token").is_err());
    }

    #[test]
    fn parse_cli_args_supports_inline_equals_and_rejects_empty_or_secret_flags() {
        let cfg = parse_cli_args([
            "caishen",
            "host",
            "--book-dir=/tmp/caishen-book",
            "--backup-dir=/tmp/caishen-backups",
            "--bind=127.0.0.1:9090",
            "--time-zone=America/Chicago",
        ])
        .unwrap();
        assert_eq!(cfg.book_dir, PathBuf::from("/tmp/caishen-book"));
        assert_eq!(cfg.backup_dir, Some(PathBuf::from("/tmp/caishen-backups")));
        assert_eq!(cfg.bind_addr, "127.0.0.1:9090".parse::<SocketAddr>().unwrap());
        assert_eq!(cfg.time_zone, "America/Chicago");

        for bad_args in [
            vec!["caishen", "host", "--book-dir="],
            vec!["caishen", "host", "--book-dir", "   "],
            vec!["caishen", "host", "--book-dir=/tmp/b", "--backup-dir="],
            vec!["caishen", "host", "--book-dir=/tmp/b", "--time-zone="],
            vec!["caishen", "host", "--book-dir=/tmp/b", "--time-zone=UTC\nBAD"],
            vec!["caishen", "host", "--book-dir=/tmp/b", "--bind=0.0.0.0:8080"],
        ] {
            assert!(
                parse_cli_args(bad_args.clone()).is_err(),
                "expected error for {bad_args:?}"
            );
        }

        let trimmed = parse_cli_args([
            "caishen",
            "host",
            "--book-dir=/tmp/b",
            "--bind",
            " 127.0.0.1:8081 ",
            "--time-zone",
            " UTC ",
        ])
        .unwrap();
        assert_eq!(trimmed.bind_addr, "127.0.0.1:8081".parse::<SocketAddr>().unwrap());
        assert_eq!(trimmed.time_zone, "UTC");

        let secret_err =
            parse_cli_args(["caishen", "host", "--passphrase=do-not-echo-secret"]).unwrap_err();
        assert!(secret_err.contains("--passphrase"));
        assert!(!secret_err.contains("do-not-echo-secret"));

        let tok_err =
            parse_cli_args(["caishen", "host", "--token=do-not-echo-token"]).unwrap_err();
        assert!(tok_err.contains("--token"));
        assert!(!tok_err.contains("do-not-echo-token"));

        let local_cmd = parse_cli_command([
            "caishen",
            "mcp",
            "--book=/tmp/caishen-mcp-book",
            "--backup-dir=/tmp/caishen-mcp-backups",
            "--time-zone=UTC",
        ])
        .unwrap();
        assert!(matches!(
            local_cmd,
            CliCommand::McpLocal(ref c)
                if c.book_dir == Path::new("/tmp/caishen-mcp-book")
                    && c.backup_dir.as_deref() == Some(Path::new("/tmp/caishen-mcp-backups"))
        ));

        let remote_cmd = parse_cli_command([
            "caishen",
            "mcp",
            "--url=https://ledger.example.invalid:8443",
            "--cert-file=/tmp/server.crt",
        ])
        .unwrap();
        assert!(matches!(
            remote_cmd,
            CliCommand::McpRemote(ref c)
                if c.url == "https://ledger.example.invalid:8443"
                    && c.cert_file.as_deref() == Some(Path::new("/tmp/server.crt"))
        ));

        assert!(parse_cli_command(["caishen", "mcp", "--url=http://127.0.0.1:8080"]).is_err());
        assert!(parse_cli_command([
            "caishen",
            "mcp",
            "--book=/tmp/b",
            "--url=https://ledger.example.invalid:8443",
        ])
        .is_err());
        assert!(parse_cli_command(["caishen", "mcp", "--passphrase=bad"]).is_err());
        assert!(parse_cli_command(["caishen", "mcp", "--token=bad"]).is_err());
    }
}
