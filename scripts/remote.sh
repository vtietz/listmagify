#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: remote.sh HOST [--cwd /absolute/path] [--timeout SECONDS] [--dry-run]
                     [--write --confirm-write] -- PROGRAM [ARG...]

Run one command using a trusted SSH-config host alias and your local ssh-agent.
Print the complete SSH invocation before execution. No passwords are requested.
Use --dry-run to preview without connecting. Exit status comes from SSH.

For changes, obtain human approval of the exact command, then pass both
--write and --confirm-write on that invocation. These flags record intent;
they do NOT enforce read-only access or provide an authorization boundary.
Remote permissions are those of the SSH account, not a Compose stack.

--timeout wraps the program in the remote `timeout` utility (coreutils).
The remote login shell must be POSIX-compatible (not fish or csh/tcsh).

Configure keys and verify the host fingerprint manually first (see .claude/skills/remote-debug/README.md).
Never put secrets in arguments. Output is NOT automatically redacted.
EOF
}

fail() {
  printf 'remote: %s\n' "$*" >&2
  exit 2
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  usage
  exit 0
fi

[[ $# -gt 0 ]] || fail "An SSH-config host alias is required. Use --help."
host=$1
shift
[[ "$host" =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]*$ ]] || fail "Use an SSH-config host alias, not SSH options or user@host."

cwd=
timeout_seconds=
dry_run=false
write=false
confirmed=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --cwd)
      [[ $# -ge 2 && "$2" == /* ]] || fail "--cwd requires an absolute remote path."
      cwd=$2
      shift 2
      ;;
    --timeout)
      [[ $# -ge 2 && "$2" =~ ^[1-9][0-9]*$ ]] || fail "--timeout requires a positive integer number of seconds."
      timeout_seconds=$2
      shift 2
      ;;
    --dry-run) dry_run=true; shift ;;
    --write) write=true; shift ;;
    --confirm-write) confirmed=true; shift ;;
    --) shift; break ;;
    *) fail "Unknown option: $1. Put -- before the remote program." ;;
  esac
done

[[ $# -gt 0 && -n "$1" && "$1" != -* ]] || fail "A remote program is required after --."
[[ "$write" == "$confirmed" ]] || fail "Changes require both --write and --confirm-write after human approval."

# Single-quote one argument for a POSIX remote shell. A loop rather than
# ${var//\'/...} because bash 3.2 (macOS /bin/bash) keeps the backslashes in
# that replacement, producing broken quoting.
quote_remote() {
  local rest=$1 quoted=
  while [[ "$rest" == *"'"* ]]; do
    quoted+="${rest%%"'"*}'\\''"
    rest=${rest#*"'"}
  done
  printf "'%s'" "$quoted$rest"
}

remote_command=
if [[ -n "$cwd" ]]; then
  remote_command="cd $(quote_remote "$cwd") && "
fi
remote_command+="exec"
if [[ -n "$timeout_seconds" ]]; then
  remote_command+=" timeout $timeout_seconds"
fi
for arg in "$@"; do
  remote_command+=" $(quote_remote "$arg")"
done

ssh_command=(
  ssh -n -T -a -x
  -o BatchMode=yes
  -o StrictHostKeyChecking=yes
  -o ClearAllForwardings=yes
  -o PermitLocalCommand=no
  -o ConnectTimeout=10
  -o ServerAliveInterval=15
  -o ServerAliveCountMax=2
  "$host" "$remote_command"
)

if [[ "$write" == true ]]; then
  printf '[remote] Change marked approved for this invocation.\n' >&2
else
  printf '[remote] Diagnostic intent only; remote permissions are NOT restricted.\n' >&2
fi
printf '[remote] Command:' >&2
printf ' %q' "${ssh_command[@]}" >&2
printf '\n' >&2

if [[ "$dry_run" == true ]]; then
  exit 0
fi
exec "${ssh_command[@]}"
