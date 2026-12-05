#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/sports-scores-publish.XXXXXX")
trap 'rm -rf -- "$test_dir"' EXIT HUP INT TERM
mkdir -p "$test_dir/project/extension/sports-scores@local" "$test_dir/project/src/SportsScores.Backend" "$test_dir/bin" "$test_dir/data"
cp -R "$root"/extension/sports-scores@local/* "$test_dir/project/extension/sports-scores@local/"
cp "$root"/src/SportsScores.Backend/*.cs "$root"/src/SportsScores.Backend/*.csproj \
    "$test_dir/project/src/SportsScores.Backend/"
cat > "$test_dir/bin/gnome-extensions" <<'EOF'
#!/bin/sh
set -eu
case "$1" in
    info)
        [ "${DISCOVERED:-yes}" = yes ] || exit 1
        printf 'Enabled: %s\nState: %s\n' "$(cat "$TEST_DIR/enabled")" "$(cat "$TEST_DIR/state")"
        ;;
    disable)
        echo No > "$TEST_DIR/enabled"
        if [ "$(cat "$TEST_DIR/state")" != ERROR ]; then
            echo INACTIVE > "$TEST_DIR/state"
        fi
        ;;
    enable)
        echo Yes > "$TEST_DIR/enabled"
        [ "$(cat "$TEST_DIR/state")" != ERROR ] || exit 0
        echo ACTIVE > "$TEST_DIR/state"
        if [ "${ACTIVATE:-yes}" = yes ]; then
            dir="$XDG_DATA_HOME/gnome-shell/extensions/sports-scores@local"
            cp "$dir/widget-module" "$dir/active-widget"
        fi
        ;;
esac
EOF
chmod +x "$test_dir/bin/gnome-extensions"
export TEST_DIR="$test_dir" XDG_DATA_HOME="$test_dir/data" PATH="$test_dir/bin:$PATH"
echo INACTIVE > "$test_dir/state"
echo No > "$test_dir/enabled"
dir="$XDG_DATA_HOME/gnome-shell/extensions/sports-scores@local"
source_dir="$test_dir/project/extension/sports-scores@local"
script="$source_dir/publish.sh"

sh "$script"
first=$(cat "$dir/widget-module")
grep -Fq "from './scores-" "$dir/$first"
[ -f "$dir/prefs.js" ] && [ -f "$dir/schemas/gschemas.compiled" ] ||
    { echo "Preferences or settings schema was not published" >&2; exit 1; }
[ -x "$dir/backend/SportsScores.Backend" ] ||
    { echo "Sports backend was not published" >&2; exit 1; }

printf '\n// Updated scores\n' >> "$source_dir/scores.js"
sh "$script"
second=$(cat "$dir/widget-module")
[ "$first" != "$second" ] || { echo "Scores changes did not produce a new widget module" >&2; exit 1; }
scores_hash=$(sha256sum "$source_dir/scores.js")
scores_hash=${scores_hash%% *}
grep -Fq "from './scores-$scores_hash.js';" "$dir/$second"
cmp "$source_dir/scores.js" "$dir/scores-$scores_hash.js"

echo ERROR > "$test_dir/state"
echo No > "$test_dir/enabled"
printf '\n// Update after error\n' >> "$source_dir/widget.js"
if sh "$script" > "$test_dir/output" 2>&1; then
    echo "Publish accepted an error state as active" >&2
    exit 1
fi
grep -Fq 'Update installed' "$test_dir/output"
grep -Fq 'Log out and back in' "$test_dir/output"
[ "$(cat "$test_dir/enabled")" = Yes ] || { echo "Extension not enabled for next login" >&2; exit 1; }
[ "$(cat "$dir/widget-module")" != "$second" ] || { echo "Update not installed after error" >&2; exit 1; }
echo INACTIVE > "$test_dir/state"

if ACTIVATE=no sh "$script" > "$test_dir/output" 2>&1; then
    echo "Publish accepted a loader that did not activate" >&2
    exit 1
fi
grep -Fq 'updated loader has not run' "$test_dir/output"
if DISCOVERED=no sh "$script" > "$test_dir/output" 2>&1; then
    echo "Publish accepted an undiscovered extension" >&2
    exit 1
fi
grep -Fq 'not yet discovered' "$test_dir/output"
echo "Sports publish checks passed"
