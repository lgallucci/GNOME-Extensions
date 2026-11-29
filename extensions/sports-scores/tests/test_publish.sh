#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/sports-scores-publish.XXXXXX")
trap 'rm -rf -- "$test_dir"' EXIT HUP INT TERM
mkdir -p "$test_dir/source" "$test_dir/bin" "$test_dir/data"
cp "$root"/extension/sports-scores@local/* "$test_dir/source/"
cat > "$test_dir/bin/gnome-extensions" <<'EOF'
#!/bin/sh
set -eu
case "$1" in
    info)
        [ "${DISCOVERED:-yes}" = yes ] || exit 1
        printf 'State: %s\n' "$(cat "$TEST_DIR/state")"
        ;;
    disable) echo INACTIVE > "$TEST_DIR/state" ;;
    enable)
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
dir="$XDG_DATA_HOME/gnome-shell/extensions/sports-scores@local"
script="$test_dir/source/publish.sh"

sh "$script"
first=$(cat "$dir/widget-module")
grep -Fq "from './scores-" "$dir/$first"

printf '\n// Updated scores\n' >> "$test_dir/source/scores.js"
sh "$script"
second=$(cat "$dir/widget-module")
[ "$first" != "$second" ] || { echo "Scores changes did not produce a new widget module" >&2; exit 1; }
scores_hash=$(sha256sum "$test_dir/source/scores.js")
scores_hash=${scores_hash%% *}
grep -Fq "from './scores-$scores_hash.js';" "$dir/$second"
cmp "$test_dir/source/scores.js" "$dir/scores-$scores_hash.js"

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
