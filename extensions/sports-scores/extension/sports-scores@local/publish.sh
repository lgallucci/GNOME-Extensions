#!/bin/sh
set -eu

source_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
root=$(CDPATH= cd -- "$source_dir/../.." && pwd)
uuid=sports-scores@local
case "${XDG_DATA_HOME:-}" in
    /*) data_dir=$XDG_DATA_HOME ;;
    *) data_dir="$HOME/.local/share" ;;
esac
extension_dir="$data_dir/gnome-shell/extensions/$uuid"
project="$root/src/SportsScores.Backend/SportsScores.Backend.csproj"
publish_dir="$root/src/SportsScores.Backend/bin/Release/net10.0/publish"

if ! grep -Fq "from './scores.js';" "$source_dir/widget.js"; then
    echo "Could not find the scores module import in widget.js." >&2
    exit 1
fi

dotnet publish "$project" -c Release

mkdir -p "$extension_dir"
restart_required=no
if gnome-extensions info "$uuid" >/dev/null 2>&1; then
    gnome-extensions disable "$uuid"
    count=0
    while :; do
        info=$(LC_ALL=C gnome-extensions info "$uuid")
        case "$info" in
            *"State: INACTIVE"*|*"State: INITIALIZED"*) break ;;
        esac
        case "$info" in
            *"Enabled: No"*"State: ERROR"*|*"State: ERROR"*"Enabled: No"*)
                restart_required=yes
                break ;;
        esac
        count=$((count + 1))
        if [ "$count" -ge 20 ]; then
            echo "Timed out waiting for $uuid to disable." >&2
            exit 1
        fi
        sleep 0.5
    done
fi

scores_hash=$(sha256sum "$source_dir/scores.js")
scores_hash=${scores_hash%% *}
widget_hash=$(sha256sum "$source_dir/widget.js")
widget_hash=${widget_hash%% *}
module_hash=$(printf '%s %s' "$widget_hash" "$scores_hash" | sha256sum)
module_hash=${module_hash%% *}
scores_name="scores-$scores_hash.js"
module_name="widget-$module_hash.js"
cp "$source_dir/metadata.json" "$source_dir/extension.js" "$source_dir/prefs.js" \
    "$source_dir/scores.js" "$source_dir/stylesheet.css" "$extension_dir/"
mkdir -p "$extension_dir/schemas"
glib-compile-schemas --strict --targetdir="$extension_dir/schemas" "$source_dir/schemas"
cp "$source_dir/scores.js" "$extension_dir/$scores_name"
sed "s|from './scores.js'|from './$scores_name'|" "$source_dir/widget.js" > "$extension_dir/$module_name"
mkdir -p "$extension_dir/backend"
cp -a --remove-destination "$publish_dir/." "$extension_dir/backend/"
printf '%s\n' "$module_name" > "$extension_dir/widget-module"
rm -f -- "$extension_dir/active-widget"

if ! gnome-extensions info "$uuid" >/dev/null 2>&1; then
    echo "Extension installed but not yet discovered. Log out and back in, then run this script again." >&2
    exit 1
fi

gnome-extensions enable "$uuid"
if [ "$restart_required" = yes ]; then
    echo "Update installed, but $uuid is in an error state. Log out and back in to activate it." >&2
    exit 1
fi
count=0
while :; do
    info=$(LC_ALL=C gnome-extensions info "$uuid")
    case "$info" in
        *"State: ACTIVE"*) break ;;
        *"State: ERROR"*)
            echo "Failed to enable $uuid; inspect GNOME Shell logs." >&2
            exit 1 ;;
    esac
    count=$((count + 1))
    if [ "$count" -ge 20 ]; then
        echo "Timed out waiting for $uuid to enable; inspect GNOME Shell logs." >&2
        exit 1
    fi
    sleep 0.5
done

if [ ! -f "$extension_dir/active-widget" ] ||
    [ "$(cat "$extension_dir/active-widget")" != "$module_name" ]; then
    echo "The updated loader has not run. Log out and back in, then run this script again." >&2
    exit 1
fi

echo "Sports Scores published and reloaded."
