pub mod auth;
pub mod config;
pub mod import_store;
pub mod mcp;
pub mod oauth;
pub mod rpc;
pub mod server;

pub use auth::{sha256_bytes, sha256_hex, AuthPrincipal, RateLimitConfig, RateLimiter, TokenRegistry};
pub use config::{
    canonicalize_prospective_path, load_books_config, load_passphrase_and_clear_env,
    load_token_and_clear_env, open_or_create_and_migrate, parse_cli_args, parse_cli_command,
    parse_host_cli_with_options, preflight_books_config, read_bounded_secret_file,
    validate_book_alias, validate_loopback_bind, BookAliasConfig, CliCommand, HostConfig,
    HostRuntimeOptions, LoadedSecrets, McpLocalConfig, McpRemoteConfig, ProxyTrustPolicy,
    SecretSource, DEFAULT_MCP_SESSION_TTL_SECS, ENV_ALLOWED_ORIGINS, ENV_BOOKS_CONFIG,
    ENV_CERT_FILE, ENV_MCP_DEFAULT_SCOPES, ENV_OAUTH_ADMIN_SECRET_FILE, ENV_OAUTH_ISSUER,
    ENV_OAUTH_TOKEN_TTL_SECS, ENV_SESSION_TTL_SECS, ENV_TOKENS_FILE, ENV_TRUST_PROXY_HEADERS,
    MAX_OAUTH_TOKEN_TTL_SECS, MIN_OAUTH_TOKEN_TTL_SECS,
};
pub use import_store::{
    zeroize_import_plan, ImportResolutionOp, ImportSessionStore, ZeroizingImportPlan,
    MAX_IMPORT_SESSIONS,
};
pub use mcp::{
    run_mcp_local_stdio, run_mcp_remote_stdio, HostMcpBackend, McpSessionRegistry,
    HEADER_CAISHEN_TOOLSETS, HEADER_LAST_EVENT_ID, HEADER_MCP_PROTOCOL_VERSION,
    HEADER_MCP_SESSION_ID,
};
pub use oauth::{OAuthConfig, OAuthState, DEFAULT_OAUTH_TOKEN_TTL_SECS};
pub use server::{
    build_router, extract_client_ip_key, run_host_for_test, run_host_with_options_for_test,
    serve_book, serve_book_with_options, HostServerHandle, HostState, UndoHistoryItem, UndoLedger,
    HEADER_SCHEMA_VERSION, HEADER_UNDO_TOKEN,
};
