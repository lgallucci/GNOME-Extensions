#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/extensions-publish.XXXXXX")
trap 'rm -rf -- "$test_dir"' EXIT HUP INT TERM
mkdir -p "$test_dir/extensions/sports-scores/extension/sports-scores@local"
mkdir -p "$test_dir/extensions/desktop-weather/extension/desktop-weather@local"
cp "$root/publish" "$test_dir/publish"
printf 'echo sports\n' > "$test_dir/extensions/sports-scores/extension/sports-scores@local/publish.sh"
printf 'echo weather\nexit 7\n' > "$test_dir/extensions/desktop-weather/extension/desktop-weather@local/publish.sh"

cd /
[ "$(sh "$test_dir/publish" sports)" = sports ]
status=0
output=$(sh "$test_dir/publish" weather) || status=$?
[ "$output" = weather ] && [ "$status" -eq 7 ]
for args in '' 'unknown' 'sports extra'; do
    status=0
    # These test cases intentionally exercise shell argument splitting.
    # shellcheck disable=SC2086
    sh "$test_dir/publish" $args > "$test_dir/output" 2>&1 || status=$?
    [ "$status" -eq 2 ]
    grep -q 'Usage:' "$test_dir/output"
done
echo "Publish dispatcher checks passed"
