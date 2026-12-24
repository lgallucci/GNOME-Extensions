# Desktop Weather

A weather widget for the GNOME desktop on Zorin OS. A small GNOME Shell
extension displays the widget above the wallpaper and behind application
windows; a short-lived C#/.NET process retrieves and formats the weather and
decides whether to send a precipitation alert. The extension retains only the
small alert state needed for the next update. Configure
the city, temperature units, and weather icon style in the GNOME Extensions
app's Desktop Weather preferences. Tabs switch between hourly and daily
forecasts. Hover over a forecast icon to see its weather description. Clicks outside the
controls and forecast icons pass through to the desktop.
Daily forecast tooltips include expected snowfall totals; the current-weather
tooltip shows today's expected snowfall total.
Application windows cover the widget and its controls.
On X11, exposed portions of controls remain interactive when an application
window partially overlaps them.
Control stacking relies on GNOME Shell internals and Zorin desktop icons'
private window metadata; other desktop configurations may behave differently.

The extension currently targets GNOME Shell 46 (Zorin OS 18). It appears in
the upper-right corner of the first secondary monitor, or the primary monitor
if there is no secondary monitor, and updates every 15 minutes.
It sends a GNOME desktop notification when rain or snow is forecast to start
within the next hour, but not for continuing precipitation. Alerts use
Open-Meteo's 15-minute precipitation forecast and current conditions; timing
is approximate and forecast accuracy and resolution vary by location. Each
precipitation episode is alerted once while the extension is running.
The hourly forecast shows the previous hour, the current hour, and the next
four hours, using the configured location's local time and temperature unit.
Today's local sunrise and sunset are shown with the current weather details.
Current wind direction is shown as a compass abbreviation for where the wind is
blowing toward, alongside wind speed.
The daily forecast shows the next six days, starting tomorrow, with daily highs and lows.
Wind above 25 mph (40.2336 km/h) uses the wind icon, based on the current or
hourly wind speed or the daily maximum; a code 19 tornado icon takes precedence.
Open-Meteo's documented forecast codes do not currently include code 19.
It is not a floating or always-on-top window. Desktop icon extensions may
overlap the widget.

## Requirements

- GNOME Shell 46 on Zorin OS or another GNOME desktop.
- .NET 10 SDK to build and .NET 10 runtime to run.
- Internet access. The free [Open-Meteo API](https://open-meteo.com/)
  requires no API key for non-commercial use; see its
  [terms and limits](https://open-meteo.com/en/terms).

## Install

From the Desktop Weather directory, publish and enable the extension with:

```sh
sh ./extension/desktop-weather@local/publish.sh
```

The script builds the backend, deploys the extension, and disables and
re-enables it. Changes to the widget, stylesheet, and backend take effect
without restarting GNOME Shell. The extension remains enabled across logins.
Disable it with `gnome-extensions disable desktop-weather@local`.

On first installation, GNOME Shell may not discover the extension until you
log out and back in; rerun the script afterward. If upgrading an older version
or changing the stable `extension.js` loader, log out and back in once before
rerunning the script: GNOME Shell caches that loader. The script reports when
it cannot confirm that the new widget module was activated.
When upgrading from a version without extension preferences, log out and back
in before opening them: GNOME Shell caches whether the preferences file exists.

## Location and units

Without a configuration file, the widget displays **London, United Kingdom**
in Celsius. To change it, create `~/.config/desktop-weather/config.json`:

```json
{
  "city": "Chicago, Illinois",
  "unit": "fahrenheit",
  "colorIcons": false
}
```

`unit` must be `celsius` or `fahrenheit`. `colorIcons` is optional and defaults
to `false`; enable it in extension preferences to use GNOME Weather's colored
icons instead of symbolic icons. The city is searched using
[Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api);
the first match is used, so include a state or country to disambiguate.
Wind is shown in km/h for Celsius and mph for Fahrenheit. Changes take effect
when saved in the extension preferences window, which writes the same
configuration file read by the .NET weather backend. If
`XDG_CONFIG_HOME` is set to an absolute path, the configuration lives at
`$XDG_CONFIG_HOME/desktop-weather/config.json` instead.

Weather requests send the configured location to Open-Meteo. Current
conditions and forecasts are model-based rather than necessarily local observations.
If an update fails, the last reading remains visible with an error status.
Failed updates are retried every 30 seconds; successful updates return to the
normal 15-minute schedule.
Inspect details with `journalctl --user -b /usr/bin/gnome-shell`.
The backend can also be run directly to diagnose configuration or network
problems:

```sh
dotnet run --project src/DesktopWeather.Backend
```

## Checks

Run the backend configuration, forecast, and widget checks with:

```sh
dotnet build src/DesktopWeather.Backend -c Release
python3 tests/test_backend.py
dotnet run --project tests/BackendForecastChecks
gjs -m tests/test_reload.js
gjs -m tests/test_hourly.js
gjs -m tests/test_settings.js
sh tests/test_publish.sh
```
