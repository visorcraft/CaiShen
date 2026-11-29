use std::process::ExitCode;

use caishen_host::{
    load_passphrase_and_clear_env, load_token_and_clear_env, open_or_create_and_migrate,
    parse_cli_command, preflight_books_config, run_mcp_local_stdio, run_mcp_remote_stdio,
    serve_book_with_options, CliCommand, LoadedSecrets,
};

fn main() -> ExitCode {
    let command = match parse_cli_command(std::env::args()) {
        Ok(cmd) => cmd,
        Err(msg) => {
            eprintln!("caishen error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    match command {
        CliCommand::Help(text) | CliCommand::Version(text) => {
            println!("{text}");
            return ExitCode::SUCCESS;
        }
        CliCommand::Host(cfg, options) => {
            if let Some(ref path) = options.books_config {
                if let Err(msg) = preflight_books_config(&cfg.book_dir, path) {
                    eprintln!("caishen host error: {msg}");
                    return ExitCode::FAILURE;
                }
            }
            let allow_missing_legacy =
                options.tokens_file.is_some() || options.oauth_issuer.is_some();
            // Synchronously load secrets from files or env vars and clear env vars BEFORE
            // spawning Tokio threads or touching the book directory.
            let (passphrase, legacy_token) =
                match LoadedSecrets::load_host_secrets_and_clear_env(allow_missing_legacy) {
                    Ok(pair) => pair,
                    Err(msg) => {
                        eprintln!("caishen host error: {msg}");
                        return ExitCode::FAILURE;
                    }
                };

            // Open or create encrypted book, drop/zeroize passphrase, and apply Kit migrations
            // BEFORE binding the listener.
            let mut book = match open_or_create_and_migrate(&cfg, passphrase) {
                Ok(b) => b,
                Err(msg) => {
                    eprintln!("caishen host error: {msg}");
                    return ExitCode::FAILURE;
                }
            };

            let rt = match tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
            {
                Ok(r) => r,
                Err(err) => {
                    book.lock();
                    eprintln!("caishen host runtime error: {err}");
                    return ExitCode::FAILURE;
                }
            };

            if let Err(msg) = rt.block_on(serve_book_with_options(cfg, options, book, legacy_token))
            {
                eprintln!("caishen host error: {msg}");
                return ExitCode::FAILURE;
            }
        }
        CliCommand::McpLocal(cfg) => {
            let passphrase = match load_passphrase_and_clear_env() {
                Ok(p) => p,
                Err(msg) => {
                    eprintln!("caishen mcp error: {msg}");
                    return ExitCode::FAILURE;
                }
            };
            if let Err(msg) = run_mcp_local_stdio(cfg, passphrase) {
                eprintln!("caishen mcp error: {msg}");
                return ExitCode::FAILURE;
            }
        }
        CliCommand::McpRemote(cfg) => {
            let token = match load_token_and_clear_env() {
                Ok(t) => t,
                Err(msg) => {
                    eprintln!("caishen mcp error: {msg}");
                    return ExitCode::FAILURE;
                }
            };
            if let Err(msg) = run_mcp_remote_stdio(cfg, token) {
                eprintln!("caishen mcp error: {msg}");
                return ExitCode::FAILURE;
            }
        }
    }

    ExitCode::SUCCESS
}
