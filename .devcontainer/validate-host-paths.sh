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

ssh_agent_socket="${SSH_AUTH_SOCK:-}"
if [[ ! -S "$ssh_agent_socket" ]]; then
    echo "tools wrapper: SSH_AUTH_SOCK must point to a host SSH agent socket." >&2
    exit 1
fi

# PyCharm can leave SSH_AUTH_SOCK empty in bind mounts even when this hook sees it.
ssh_agent_dir="${HOME}/.cache/multiroofs-explorer"
ssh_agent_link="${ssh_agent_dir}/ssh-agent"
mkdir -p -m 0700 "$ssh_agent_dir"
if [[ -e "$ssh_agent_link" && ! -L "$ssh_agent_link" ]]; then
    echo "tools wrapper: expected a symbolic link at ${ssh_agent_link}." >&2
    exit 1
fi
if [[ ! "$ssh_agent_link" -ef "$ssh_agent_socket" ]]; then
    if [[ "$ssh_agent_socket" != /* ]]; then
        ssh_agent_socket="${PWD}/${ssh_agent_socket}"
    fi
    ln -sfn "$ssh_agent_socket" "$ssh_agent_link"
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
