#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
test_dir=$(mktemp -d "${TMPDIR:-/tmp}/desktop-weather-publish.XXXXXX")
trap 'rm -rf -- "$test_dir"' EXIT HUP INT TERM
source_dir="$test_dir/extension/desktop-weather@local"
mkdir -p "$source_dir" "$test_dir/bin" "$test_dir/data" \
    "$test_dir/src/DesktopWeather.Backend/bin/Release/net10.0/publish"
cp "$root"/extension/desktop-weather@local/* "$source_dir/"
printf 'backend\n' > "$test_dir/src/DesktopWeather.Backend/bin/Release/net10.0/publish/backend"
cat > "$test_dir/bin/dotnet" <<'EOF'
#!/bin/sh
exit 0
EOF
cat > "$test_dir/bin/gnome-extensions" <<'EOF'
#!/bin/sh
set -eu
case "$1" in
    info) printf 'State: %s\n' "$(cat "$TEST_DIR/state")" ;;
    disable) echo INACTIVE > "$TEST_DIR/state" ;;
    enable)
        echo ACTIVE > "$TEST_DIR/state"
        dir="$XDG_DATA_HOME/gnome-shell/extensions/desktop-weather@local"
        cp "$dir/widget-module" "$dir/active-widget"
        ;;
esac
EOF
chmod +x "$test_dir/bin/dotnet" "$test_dir/bin/gnome-extensions"
export TEST_DIR="$test_dir" XDG_DATA_HOME="$test_dir/data" PATH="$test_dir/bin:$PATH"
echo INACTIVE > "$test_dir/state"
dir="$XDG_DATA_HOME/gnome-shell/extensions/desktop-weather@local"

sh "$source_dir/publish.sh"
first=$(cat "$dir/widget-module")
[ -f "$dir/prefs.js" ] && [ -f "$dir/settings.js" ] || {
    echo "Preferences files were not published" >&2
    exit 1
}
settings_hash=$(sha256sum "$source_dir/settings.js")
settings_hash=${settings_hash%% *}
grep -Fq "from './settings-$settings_hash.js';" "$dir/$first"
cmp "$source_dir/settings.js" "$dir/settings-$settings_hash.js"
printf '\n// Updated settings\n' >> "$source_dir/settings.js"
sh "$source_dir/publish.sh"
second=$(cat "$dir/widget-module")
[ "$first" != "$second" ] || {
    echo "Settings changes did not produce a new widget module" >&2
    exit 1
}
echo "Weather publish checks passed"
