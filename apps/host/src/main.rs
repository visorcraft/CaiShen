use std::process::ExitCode;

use caishen_host::{open_or_create_and_migrate, parse_cli_args, serve_book, LoadedSecrets};

fn main() -> ExitCode {
    // Step 1: Parse non-secret CLI arguments (rejects --passphrase, --token, non-loopback bind).
    let cfg = match parse_cli_args(std::env::args()) {
        Ok(cfg) => cfg,
        Err(msg) => {
            eprintln!("caishen host error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    // Step 2: Synchronously load BOTH secrets from files or env vars and clear env vars BEFORE
    // spawning Tokio threads or touching the book directory.
    let secrets = match LoadedSecrets::load_and_clear_env() {
        Ok(s) => s,
        Err(msg) => {
            eprintln!("caishen host error: {msg}");
            return ExitCode::FAILURE;
        }
    };
    let (passphrase, token) = secrets.into_parts();

    // Step 3: Open or create encrypted book (never Database::create), drop/zeroize passphrase,
    // and apply pending Kit migrations BEFORE binding the listener.
    let book = match open_or_create_and_migrate(&cfg, passphrase) {
        Ok(b) => b,
        Err(msg) => {
            eprintln!("caishen host error: {msg}");
            return ExitCode::FAILURE;
        }
    };

    // Step 4: Start multi-threaded Tokio runtime and bind strictly to 127.0.0.1.
    let rt = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(r) => r,
        Err(err) => {
            eprintln!("caishen host runtime error: {err}");
            return ExitCode::FAILURE;
        }
    };

    if let Err(msg) = rt.block_on(serve_book(cfg, book, token)) {
        eprintln!("caishen host error: {msg}");
        return ExitCode::FAILURE;
    }

    ExitCode::SUCCESS
}
