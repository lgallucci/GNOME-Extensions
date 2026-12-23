# Sports Scores

A stationary score ticker for GNOME Shell 46. It appears in the upper-left
corner of the first secondary monitor, or the primary monitor if there is no
secondary monitor, behind application windows, with each sport stacked
vertically until it would exceed the available screen height, then flowing into
columns to the right. Sections split between cards; an individual card taller
than the available height still extends below the screen. Desktop icons may
overlap it. Its scorebug-style cards show team logos and scores for selected
NFL and MLB teams, plus up to ten PGA Tour leaderboard entries per tournament.
By default, the Chicago Bears, Chicago Cubs, and Chicago White Sox are selected.

Set `PREVIEW_NFL`, `PREVIEW_PGA` or `PREVIEW_MLB` to `true` in
`extension/sports-scores@local/scores.js` and republish to show labeled sample
data instead of live scores. Set them to `false` to restore live scores.

Live scores come from ESPN's unofficial public scoreboard endpoints, without an
API key, and refresh every five minutes. While an MLB game is in progress, the
unofficial MLB Stats API is also polled every 30 seconds to show the inning,
outs, count, runners, batter, pitcher and the previous at-bat's result. While an NFL game is in progress, the NFL scoreboard is also re-read every 30 seconds to show the possession ball, down and distance, field position, red zone and last play. These endpoints may change or become
unavailable. The widget shows the games and tournaments returned by each
endpoint's default scoreboard, except NFL and MLB games over three weeks away.
For NFL and MLB favorites without a game in
progress, the team's schedule is fetched (cached for one hour) to show the
previous final score and, below it, the next game with a leading "Next:" label.
Finished games are shown only for today and yesterday in the local time zone;
upcoming games are shown within three weeks. A team's game in progress replaces
its schedule results. Live games appear first within each sport. Sports with nothing to show are
hidden until data appears. PGA tournaments are hidden until they start and have leaderboard
scores, and their results are removed two days after the event ends. Loading
and update errors remain visible; if an update fails, any last
successful result remains visible with an error.
Failed league and schedule updates are retried every 30 seconds.
Details are logged to `journalctl --user -b /usr/bin/gnome-shell`.
Team logos are loaded from ESPN when available; a placeholder is shown if a
logo is unavailable. Internet access is required. A long-lived .NET backend
fetches and formats scores, manages refreshes, and keeps schedules in a
one-hour in-memory cache. GNOME Shell receives only display-ready views; logo
downloads use short-lived backend processes. The extension destroys replaced
actors, bounds its logo cache, and stops its backend processes when disabled.
GNOME Shell controls garbage collection, so its reported memory may not
immediately decrease.

## Install

The .NET 10 SDK is required to build the backend. From the Sports Scores
directory, publish and enable the extension:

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
If the extension is already in an error state, the script installs the update
and enables it for the next login; log out and back in to activate it.

Right-click the ticker and choose Settings to select any NFL or MLB teams to
follow. The selection is saved automatically and applies without republishing.
If the ticker is hidden or covered, preferences are also available in the
Extensions app.

## Checks

```sh
dotnet build src/SportsScores.Backend -c Release
gjs -m tests/test_extension.js
gjs -m tests/test_reload.js
gjs -m tests/test_transport.js
dotnet run --project tests/BackendChecks
sh tests/test_publish.sh
```
