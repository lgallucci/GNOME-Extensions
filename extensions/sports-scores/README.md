# Sports Scores

A non-interactive, stationary score ticker for GNOME Shell 46. It appears in the
upper-left corner of the primary monitor, behind application windows, with each
sport stacked vertically. Desktop icons may overlap it. Its scorebug-style
cards show team logos and scores for the Chicago Bears, Chicago Cubs, and
Chicago White Sox, plus up to five PGA Tour leaderboard entries per tournament.

Set `PREVIEW_PGA` or `PREVIEW_MLB` to `true` in
`extension/sports-scores@local/scores.js` and republish to show labeled sample
data instead of live scores. Set them to `false` to restore live scores.

Live scores come from ESPN's unofficial public scoreboard endpoints, without an
API key, and refresh every five minutes. These endpoints may change or become
unavailable. The widget shows the games and tournaments returned by each
endpoint's default scoreboard. For NFL and MLB favorites whose game is finished
or absent today, the team's schedule is fetched (cached for one hour) and the
next game is shown as a leading "Next:" label below any finished game, only if it is within three weeks. Sports with nothing to show are
hidden until data appears. PGA tournaments are hidden until they start and have leaderboard
scores. Loading and update errors remain visible; if an update fails, any last
successful result remains visible with an error.
Details are logged to `journalctl --user -b /usr/bin/gnome-shell`.
Team logos are loaded from ESPN when available; a placeholder is shown if a
logo is unavailable. Internet access is required.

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
