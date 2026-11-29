# Sports Scores

A non-interactive desktop widget for GNOME Shell 46. It appears in the
upper-left corner of the primary monitor, behind application windows. Desktop
icons may overlap it. It follows the Chicago Bears, Chicago Cubs, and Chicago
White Sox, and shows up to five PGA Tour leaderboard entries per tournament.

Scores come from ESPN's unofficial public scoreboard endpoints, without an API
key, and refresh every five minutes. These endpoints may change or become
unavailable. The widget shows the games and tournaments returned by each
endpoint's default scoreboard; it does not search for past or future games.
If an update fails, the last successful result remains visible with an error.
Details are logged to `journalctl --user -b /usr/bin/gnome-shell`.
Internet access is required.

## Install

From the Sports Scores directory, publish and enable the extension:

```sh
sh ./extension/sports-scores@local/publish.sh
```

The script deploys the extension and disables and re-enables it. Changes to the
widget, scores module, and stylesheet take effect without restarting GNOME
Shell. The extension remains enabled across logins. Disable it with
`gnome-extensions disable sports-scores@local`.

On first installation, GNOME Shell may not discover the extension until you
log out and back in; rerun the script afterward. If upgrading an installation
created before this publish script, or changing the stable `extension.js`
loader, log out and back in once before rerunning the script: GNOME Shell
caches that loader. The script reports when it cannot confirm the updated
widget was activated.

The favorites are defined in `extension/sports-scores@local/scores.js`.
Edit the team names there and republish to change them.

## Checks

```sh
gjs -m tests/test_scores.js
gjs -m tests/test_extension.js
gjs -m tests/test_reload.js
sh tests/test_publish.sh
```
