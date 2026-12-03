#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

temp_dir=$(mktemp -d)
working_dir="$temp_dir/working directory's"
mkdir "$working_dir"
trap 'rm -rf "$temp_dir"' EXIT
export REMOTE_TEST_CALLS="$temp_dir/calls"
export PATH="$temp_dir:$PATH"

cat > "$temp_dir/ssh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$@" > "$REMOTE_TEST_CALLS"
for arg in "$@"; do
  command=$arg
done
exec sh -c "$command"
EOF
chmod +x "$temp_dir/ssh"

expect_failure() {
  local status=0
  bash scripts/remote.sh "$@" > "$temp_dir/actual" 2> "$temp_dir/err" || status=$?
  [[ "$status" -eq 2 ]] || { printf 'Expected validation failure: %s\n' "$*" >&2; exit 1; }
  [[ ! -e "$REMOTE_TEST_CALLS" ]] || { printf 'Invalid input invoked SSH\n' >&2; exit 1; }
}

expect_failure
expect_failure -oProxyCommand=bad -- true
expect_failure example --cwd relative -- true
expect_failure example --cwd
expect_failure example --unknown -- true
expect_failure example --
expect_failure example -- ''
expect_failure example --write -- true
expect_failure example --confirm-write -- true
expect_failure example --timeout -- true
expect_failure example --timeout 0 -- true
expect_failure example --timeout 1s -- true

bash run.sh remote example --dry-run -- printf '%s' test > "$temp_dir/actual" 2> "$temp_dir/err"
[[ ! -e "$REMOTE_TEST_CALLS" ]]
grep -q 'StrictHostKeyChecking=yes' "$temp_dir/err"

args=("space here" "apostrophe's" '' '; exit 99' '$(exit 99)' '*' $'two\nlines')
printf '<%s>\n' "${args[@]}" > "$temp_dir/expected"
bash run.sh remote example -- printf '<%s>\n' "${args[@]}" > "$temp_dir/actual" 2> "$temp_dir/err"
cmp "$temp_dir/expected" "$temp_dir/actual"
for option in BatchMode=yes StrictHostKeyChecking=yes ClearAllForwardings=yes PermitLocalCommand=no ConnectTimeout=10; do
  grep -qx "$option" "$REMOTE_TEST_CALLS"
done
grep -qx -- '-a' "$REMOTE_TEST_CALLS"
grep -qx -- '-T' "$REMOTE_TEST_CALLS"

# /tmp is available in both the development container and POSIX remote hosts.
bash scripts/remote.sh example --cwd /tmp -- pwd > "$temp_dir/actual" 2> "$temp_dir/err"
[[ "$(cat "$temp_dir/actual")" == /tmp ]]
bash scripts/remote.sh example --cwd "$working_dir" -- pwd > "$temp_dir/actual" 2> "$temp_dir/err"
[[ "$(cat "$temp_dir/actual")" == "$working_dir" ]]
status=0
bash scripts/remote.sh example --cwd "/missing directory's" -- true > "$temp_dir/actual" 2> "$temp_dir/err" || status=$?
[[ "$status" -ne 0 ]]

bash scripts/remote.sh example --write --confirm-write -- printf approved > "$temp_dir/actual" 2> "$temp_dir/err"
[[ "$(cat "$temp_dir/actual")" == approved ]]
status=0
bash scripts/remote.sh example -- sh -c 'exit 37' > "$temp_dir/actual" 2> "$temp_dir/err" || status=$?
[[ "$status" -eq 37 ]]
bash scripts/remote.sh example --timeout 5 -- printf bounded > "$temp_dir/actual" 2> "$temp_dir/err"
[[ "$(cat "$temp_dir/actual")" == bounded ]]
grep -q "exec timeout 5 'printf'" "$REMOTE_TEST_CALLS"
status=0
bash scripts/remote.sh example --timeout 1 -- sleep 5 > "$temp_dir/actual" 2> "$temp_dir/err" || status=$?
[[ "$status" -eq 124 ]]
printf 'Remote wrapper tests passed (mock SSH; no network access).\n'
