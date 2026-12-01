#!/usr/bin/env bash
set -euo pipefail

required_paths=(
    "${HOME}/.codex"
    "${HOME}/.claude"
)

missing=()
for path in "${required_paths[@]}"; do
    if [[ ! -d "$path" ]]; then
        missing+=("$path")
    fi
done

if (( ${#missing[@]} > 0 )); then
    {
        echo "tools wrapper: required host directories are missing:"
        printf '  - %s\n' "${missing[@]}"
        echo "Create them or remove the corresponding mount before launching this wrapper."
    } >&2
    exit 1
fi

if [[ ! -S "${SSH_AUTH_SOCK:-}" ]]; then
    echo "tools wrapper: SSH_AUTH_SOCK must point to a host SSH agent socket." >&2
    exit 1
fi

mkdir -p -m 0700 "${HOME}/.vibe"

# Seed the directory-mounted config once so Claude can replace it atomically.
legacy_config="${HOME}/.claude.json"
claude_config="${HOME}/.claude/.claude.json"
if [[ -f "$legacy_config" && ! -e "$claude_config" ]]; then
    staged_config="$(mktemp "${claude_config}.XXXXXX")"
    trap 'rm -f "$staged_config"' EXIT
    cat "$legacy_config" > "$staged_config"
    if ! ln "$staged_config" "$claude_config" 2>/dev/null && [[ ! -f "$claude_config" ]]; then
        echo "tools wrapper: could not initialize ${claude_config}." >&2
        exit 1
    fi
fi
