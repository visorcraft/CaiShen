#!/bin/bash
set -eu

check_secret() {
    file_var="$1"
    env_var="$2"
    label="$3"
    file_path="$(eval "printf '%s' \"\${$file_var:-}\"")"
    env_val="$(eval "printf '%s' \"\${$env_var:-}\"")"

    if [ -n "$file_path" ]; then
        if [ ! -r "$file_path" ]; then
            echo "caishen entrypoint error: unreadable $file_var ($label)" >&2
            exit 1
        fi
        cleaned="$(tr -d '\r\n[:space:]' < "$file_path")"
        if [ -z "$cleaned" ]; then
            echo "caishen entrypoint error: empty $file_var ($label)" >&2
            exit 1
        fi
        return 0
    fi

    cleaned="$(printf '%s' "$env_val" | tr -d '\r\n[:space:]')"
    if [ -z "$cleaned" ]; then
        echo "caishen entrypoint error: missing or empty $label (set $file_var or $env_var)" >&2
        exit 1
    fi
}

# Fail closed before starting caishen host or nginx if either secret is missing or empty.
check_secret CAISHEN_PASSPHRASE_FILE CAISHEN_PASSPHRASE passphrase
check_secret CAISHEN_TOKEN_FILE CAISHEN_TOKEN token

if [ ! -r /run/certs/server.crt ] || [ ! -r /run/certs/server.key ]; then
    echo "caishen entrypoint error: missing TLS certificate/key at /run/certs/server.crt and /run/certs/server.key" >&2
    exit 1
fi

HOST_PID=""
NGINX_PID=""

cleanup() {
    if [ -n "$NGINX_PID" ]; then
        kill -TERM "$NGINX_PID" 2>/dev/null || true
    fi
    if [ -n "$HOST_PID" ]; then
        kill -TERM "$HOST_PID" 2>/dev/null || true
        wait "$HOST_PID" 2>/dev/null || true
    fi
}
trap cleanup INT TERM

# Launch caishen host on loopback only; secrets are passed only via file/env, never CLI args.
/usr/local/bin/caishen host \
    --book-dir "${CAISHEN_BOOK_DIR:-/data/book}" \
    --backup-dir "${CAISHEN_BACKUP_DIR:-/data/backups}" \
    --bind 127.0.0.1:8080 \
    --time-zone "${CAISHEN_TIME_ZONE:-UTC}" &
HOST_PID="$!"

# Wait briefly for caishen host to finish migrations and bind 127.0.0.1:8080,
# exiting immediately with its status if startup fails closed.
i=0
while [ "$i" -lt 300 ]; do
    if ! kill -0 "$HOST_PID" 2>/dev/null; then
        wait "$HOST_PID"
        exit "$?"
    fi
    if (echo > /dev/tcp/127.0.0.1/8080) 2>/dev/null; then
        break
    fi
    sleep 0.1
    i=$((i + 1))
done

if ! kill -0 "$HOST_PID" 2>/dev/null; then
    wait "$HOST_PID"
    exit "$?"
fi

nginx -c /etc/caishen/nginx.conf -g "daemon off;" &
NGINX_PID="$!"

wait "$NGINX_PID"
STATUS="$?"
cleanup
exit "$STATUS"
