pub mod config;
pub mod mcp;
pub mod rpc;
pub mod server;

pub use config::{
    load_passphrase_and_clear_env, load_token_and_clear_env, open_or_create_and_migrate,
    parse_cli_args, parse_cli_command, validate_loopback_bind, CliCommand, HostConfig,
    LoadedSecrets, McpLocalConfig, McpRemoteConfig, SecretSource, ENV_CERT_FILE,
};
pub use mcp::{
    run_mcp_local_stdio, run_mcp_remote_stdio, HostMcpBackend, McpSessionRegistry,
    HEADER_MCP_SESSION_ID,
};
pub use server::{
    build_router, run_host_for_test, serve_book, HostServerHandle, HostState, UndoLedger,
    HEADER_SCHEMA_VERSION, HEADER_UNDO_TOKEN,
};
