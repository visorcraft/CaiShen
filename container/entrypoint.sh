#!/bin/bash
set -euo pipefail

check_secret() (
    file_var="$1"
    env_var="$2"
    label="$3"
    file_path="${!file_var:-}"
    env_val="${!env_var:-}"

    if [ -n "$file_path" ]; then
        if [ ! -f "$file_path" ] || [ ! -r "$file_path" ]; then
            echo "caishen entrypoint error: unreadable or non-regular $file_var ($label)" >&2
            exit 1
        fi
        byte_len="$(head -c 65537 "$file_path" | wc -c)"
        if [ "$byte_len" -gt 65536 ]; then
            echo "caishen entrypoint error: $file_var ($label) exceeds maximum secret file size of 65536 bytes" >&2
            exit 1
        fi
        cleaned="$(head -c 65536 "$file_path" | tr -d '\r\n[:space:]')"
        if [ -z "$cleaned" ]; then
            echo "caishen entrypoint error: empty $file_var ($label)" >&2
            exit 1
        fi
        exit 0
    fi

    cleaned="$(printf '%s' "$env_val" | tr -d '\r\n[:space:]')"
    if [ -z "$cleaned" ]; then
        echo "caishen entrypoint error: missing or empty $label (set $file_var or $env_var)" >&2
        exit 1
    fi
)

probe_host_health() {
    local status_line=""
    exec 3<>/dev/tcp/127.0.0.1/8080 || return 1
    printf 'GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n' >&3 || {
        exec 3>&- 3<&-
        return 1
    }
    IFS= read -r status_line <&3 || true
    exec 3>&- 3<&-
    case "$status_line" in
        "HTTP/1."*" 200 "*) return 0 ;;
        *) return 1 ;;
    esac
}

# Fail closed before starting caishen host or nginx if either secret is missing or empty.
check_secret CAISHEN_PASSPHRASE_FILE CAISHEN_PASSPHRASE passphrase
check_secret CAISHEN_TOKEN_FILE CAISHEN_TOKEN token

if [ ! -f /run/certs/server.crt ] || [ ! -r /run/certs/server.crt ] || [ ! -f /run/certs/server.key ] || [ ! -r /run/certs/server.key ]; then
    echo "caishen entrypoint error: missing or non-regular TLS certificate/key at /run/certs/server.crt and /run/certs/server.key" >&2
    exit 1
fi

HOST_PID=""
NGINX_PID=""
CLEANED_UP=0
STOPPING=0

cleanup() {
    if [ "$CLEANED_UP" -eq 1 ]; then
        return 0
    fi
    CLEANED_UP=1
    if [ -n "$NGINX_PID" ]; then
        kill -TERM "$NGINX_PID" 2>/dev/null || true
    fi
    if [ -n "$HOST_PID" ]; then
        kill -TERM "$HOST_PID" 2>/dev/null || true
    fi
    if [ -n "$NGINX_PID" ]; then
        wait "$NGINX_PID" 2>/dev/null || true
    fi
    if [ -n "$HOST_PID" ]; then
        wait "$HOST_PID" 2>/dev/null || true
    fi
}

on_signal() {
    STOPPING=1
    cleanup
    exit 0
}

trap on_signal INT TERM
trap cleanup EXIT

# Launch caishen host on loopback only; secrets are passed only via file/env, never CLI args.
/usr/local/bin/caishen host \
    --book-dir "${CAISHEN_BOOK_DIR:-/data/book}" \
    --backup-dir "${CAISHEN_BACKUP_DIR:-/data/backups}" \
    --bind 127.0.0.1:8080 \
    --time-zone "${CAISHEN_TIME_ZONE:-UTC}" &
HOST_PID="$!"

# Immediately remove secret env vars from PID 1 BEFORE waiting or launching nginx so
# neither PID 1 nor nginx retains CAISHEN_PASSPHRASE or CAISHEN_TOKEN.
unset CAISHEN_PASSPHRASE CAISHEN_TOKEN CAISHEN_PASSPHRASE_FILE CAISHEN_TOKEN_FILE

# Wait briefly for caishen host to finish migrations and pass /api/v1/health on 127.0.0.1:8080,
# exiting nonzero immediately on startup error or readiness timeout.
READY=0
i=0
while [ "$i" -lt 300 ]; do
    if ! kill -0 "$HOST_PID" 2>/dev/null; then
        STATUS=0
        wait "$HOST_PID" || STATUS=$?
        if [ "$STATUS" -eq 0 ]; then
            STATUS=1
        fi
        exit "$STATUS"
    fi
    if probe_host_health 2>/dev/null; then
        READY=1
        break
    fi
    sleep 0.1
    i=$((i + 1))
done

if [ "$READY" -ne 1 ]; then
    echo "caishen entrypoint error: caishen host did not pass /api/v1/health on 127.0.0.1:8080 within 30s" >&2
    exit 1
fi

if ! kill -0 "$HOST_PID" 2>/dev/null; then
    STATUS=0
    wait "$HOST_PID" || STATUS=$?
    if [ "$STATUS" -eq 0 ]; then
        STATUS=1
    fi
    exit "$STATUS"
fi

# Validate nginx configuration and TLS files before launching the proxy.
nginx -t -c /etc/caishen/nginx.conf -e /dev/stderr

nginx -c /etc/caishen/nginx.conf -e /dev/stderr -g "daemon off;" &
NGINX_PID="$!"

# Supervise BOTH caishen host and nginx: if either exits or crashes, clean up the peer
# and exit nonzero so container restart policies trigger.
STATUS=0
wait -n "$HOST_PID" "$NGINX_PID" || STATUS=$?
if [ "$STOPPING" -eq 1 ]; then
    exit 0
fi
if [ "$STATUS" -eq 0 ]; then
    STATUS=1
fi
cleanup
exit "$STATUS"
