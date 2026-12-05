import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {CheckBox} from 'resource:///org/gnome/shell/ui/checkBox.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';

const REFRESH_SECONDS = 15 * 60;

export default class DesktopWeatherExtension extends Extension {
    enable() {
        this._enabled = true;
        this._hasWeather = false;
        this._precipitationAlert = null;
        this._precipitationLocation = null;
        this._colorIcons = false;
        try {
            this._colorIcons = this._loadSettings().colorIcons;
        } catch (error) {
            console.error(`Desktop Weather: Could not load settings: ${error.message}`);
        }
        this._widget = new St.BoxLayout({
            style_class: 'desktop-weather',
            vertical: true,
            reactive: false,
        });
        this._location = new St.Label({style_class: 'desktop-weather-location', text: 'Desktop Weather'});
        this._temperature = new St.Label({
            style_class: 'desktop-weather-temperature',
            text: '--',
            x_expand: true,
        });
        this._conditions = new St.Label({
            style_class: 'desktop-weather-conditions',
            text: 'Loading weather...',
            x_expand: true,
        });
        this._details = new St.BoxLayout({style_class: 'desktop-weather-details', vertical: true, x_expand: true});
        this._stats = {};
        const addRow = stats => {
            const row = new St.BoxLayout({style_class: 'desktop-weather-stat-row', x_expand: true});
            for (const key of stats) {
                const cell = new St.BoxLayout({
                    style_class: 'desktop-weather-stat',
                    vertical: true,
                    x_expand: true,
                    x_align: Clutter.ActorAlign.CENTER,
                });
                const caption = new St.Label({
                    style_class: 'desktop-weather-stat-caption',
                    x_align: Clutter.ActorAlign.CENTER,
                });
                const value = new St.Label({
                    style_class: 'desktop-weather-stat-value',
                    x_align: Clutter.ActorAlign.CENTER,
                });
                cell.add_child(caption);
                cell.add_child(value);
                row.add_child(cell);
                this._stats[key] = {caption, value};
            }
            this._details.add_child(row);
        };
        addRow(['feelsLike', 'humidity', 'wind']);
        this._weatherIcon = new St.Icon({
            icon_name: this._weatherIconForCode(3, 'large'),
            style_class: 'desktop-weather-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._currentText = new St.BoxLayout({
            style_class: 'desktop-weather-current-text',
            vertical: true,
            x_expand: true,
        });
        this._currentText.add_child(this._temperature);
        this._currentText.add_child(this._conditions);
        this._currentWeather = new St.BoxLayout({
            style_class: 'desktop-weather-current',
            x_expand: true,
        });
        this._currentWeather.add_child(this._weatherIcon);
        this._currentWeather.add_child(this._currentText);
        this._status = new St.Label({
            style_class: 'desktop-weather-status',
            text: '',
            x_expand: true,
        });
        for (const actor of [this._location, this._currentWeather, this._details])
            this._widget.add_child(actor);

        this._forecastMode = 'hourly';
        this._forecastTargets = [];
        this._tooltip = new St.Label({
            style_class: 'desktop-weather-tooltip',
            visible: false,
        });
        this._addForecastTarget(this._weatherIcon, 'current', '', -1);
        const forecastTabs = new St.BoxLayout({style_class: 'desktop-weather-forecast-tabs'});
        this._hourlyTabSlot = new St.Widget({width: 72, height: 24});
        this._dailyTabSlot = new St.Widget({width: 72, height: 24});
        forecastTabs.add_child(this._hourlyTabSlot);
        forecastTabs.add_child(this._dailyTabSlot);
        this._widget.add_child(forecastTabs);

        this._hourly = new St.BoxLayout({
            style_class: 'desktop-weather-hourly',
            x_expand: true,
        });
        this._widget.add_child(this._hourly);
        this._daily = new St.BoxLayout({
            style_class: 'desktop-weather-hourly',
            x_expand: true,
            visible: false,
        });
        this._widget.add_child(this._daily);

        this._statusRow = new St.BoxLayout({
            style_class: 'desktop-weather-status-row',
            x_expand: true,
        });
        this._statusRow.add_child(this._status);
        this._settingsButtonSlot = new St.Widget({
            style_class: 'desktop-weather-settings-slot',
            width: 20,
            height: 18,
        });
        this._statusRow.add_child(this._settingsButtonSlot);
        this._widget.add_child(this._statusRow);

        this._settingsButton = new St.Button({
            style_class: 'desktop-weather-settings-button',
            width: 18,
            height: 18,
            can_focus: true,
            reactive: true,
            track_hover: true,
            accessible_name: 'Weather settings',
            child: new St.Icon({
                icon_name: 'preferences-system-symbolic',
                style_class: 'desktop-weather-settings-icon',
            }),
        });
        this._settingsButton.connect('clicked', () => this._openSettings());
        this._hourlyTab = new St.Button({
            label: 'Hourly',
            width: 72,
            height: 24,
            can_focus: true,
            reactive: true,
            track_hover: true,
        });
        this._dailyTab = new St.Button({
            label: 'Daily',
            width: 72,
            height: 24,
            can_focus: true,
            reactive: true,
            track_hover: true,
        });
        this._hourlyTab.connect('clicked', () => this._setForecastMode('hourly'));
        this._dailyTab.connect('clicked', () => this._setForecastMode('daily'));
        this._setForecastMode('hourly');

        // Keep the non-interactive widget with the wallpaper.
        Main.layoutManager._backgroundGroup.add_child(this._widget);
        for (const actor of [this._settingsButton, this._hourlyTab, this._dailyTab, this._tooltip])
            global.window_group.add_child(actor);
        this._restackedId = global.display.connect('restacked', () => this._restackControls());
        this._windowMappedId = global.window_manager.connect_after('map', () => this._restackControls());
        this._restackControls();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => this._position());
        this._workareasChangedId = global.display.connect('workareas-changed', () => this._position());
        this._allocationChangedId = this._widget.connect('notify::allocation', () => this._position());
        for (const slot of [this._settingsButtonSlot, this._hourlyTabSlot, this._dailyTabSlot])
            slot.connect('notify::allocation', () => this._position());
        this._position();
        this._refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _restackControls() {
        let anchor = Main.layoutManager._backgroundGroup;
        for (const actor of global.window_group.get_children()) {
            const window = actor.meta_window;
            if (!window || !actor.mapped)
                continue;
            // Zorin's Wayland desktop windows are tracked by its desktop-icons extension.
            if (window.get_window_type() !== Meta.WindowType.DESKTOP &&
                !window.customJS_ding?.keepAtBottom)
                break;
            anchor = actor;
        }

        const actors = [
            this._settingsButton, this._hourlyTab, this._dailyTab,
            ...this._forecastTargets.map(target => target.actor), this._tooltip,
        ];
        for (const actor of actors) {
            global.window_group.set_child_above_sibling(actor, anchor);
            anchor = actor;
        }
    }

    _monitorIndex() {
        const secondaryIndex = Main.layoutManager.monitors.findIndex(
            (_monitor, index) => index !== Main.layoutManager.primaryIndex);
        return secondaryIndex >= 0 ? secondaryIndex : Main.layoutManager.primaryIndex;
    }

    _position() {
        if (!this._widget || !Main.layoutManager.primaryMonitor)
            return;

        const index = this._monitorIndex();
        const area = global.workspace_manager.get_active_workspace().get_work_area_for_monitor(index);
        const x = Math.max(area.x, area.x + area.width - this._widget.width - 24);
        this._widget.set_position(x, area.y + 24);
        for (const [slot, button] of [
            [this._settingsButtonSlot, this._settingsButton],
            [this._hourlyTabSlot, this._hourlyTab],
            [this._dailyTabSlot, this._dailyTab],
        ]) {
            const [buttonX, buttonY] = slot.get_transformed_position();
            button.set_position(
                buttonX + (slot.width - button.width) / 2,
                buttonY + (slot.height - button.height) / 2);
        }
        for (const target of this._forecastTargets) {
            if (!this._targetShown(target.mode))
                continue;
            const [iconX, iconY] = target.icon.get_transformed_position();
            target.actor.set_position(iconX, iconY);
            target.actor.set_size(target.icon.width, target.icon.height);
        }
        if (this._tooltipTarget)
            this._positionTooltip(this._tooltipTarget);
    }

    _setForecastMode(mode) {
        this._forecastMode = mode;
        this._hourly.visible = mode === 'hourly';
        this._daily.visible = mode === 'daily';
        this._hideForecastTooltip();
        for (const target of this._forecastTargets)
            target.actor.visible = target.mode === 'current' || target.mode === mode;
        this._hourlyTab.set_style_class_name(
            `desktop-weather-forecast-tab${mode === 'hourly' ? ' selected' : ''}`);
        this._dailyTab.set_style_class_name(
            `desktop-weather-forecast-tab${mode === 'daily' ? ' selected' : ''}`);
    }

    _targetShown(mode) {
        return mode === 'current' || mode === this._forecastMode;
    }

    _hideForecastTooltip() {
        this._tooltipTarget = null;
        this._tooltip.visible = false;
    }

    _positionTooltip(target) {
        if (!Main.layoutManager.primaryMonitor)
            return;
        const area = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(this._monitorIndex());
        const [, width] = this._tooltip.get_preferred_width(-1);
        const [, height] = this._tooltip.get_preferred_height(width);
        if (target.mode === 'current') {
            // Beside the widget so it doesn't cover the location or the stats.
            this._tooltip.set_position(
                Math.max(area.x, this._widget.x - width - 8),
                Math.max(area.y, target.actor.y + (target.actor.height - height) / 2));
            return;
        }
        const x = Math.max(area.x, Math.min(target.actor.x + (target.actor.width - width) / 2,
            area.x + area.width - width));
        let y = target.actor.y - height - 4;
        if (y < area.y)
            y = target.actor.y + target.actor.height + 4;
        this._tooltip.set_position(x, Math.max(area.y, Math.min(y, area.y + area.height - height)));
    }

    _addForecastTarget(icon, mode, conditions, weatherCode, isDay = true, isWindy = false) {
        const actor = new St.Widget({
            reactive: true,
            track_hover: true,
            visible: this._targetShown(mode),
            accessible_name: conditions,
        });
        const target = {icon, actor, mode, conditions, weatherCode, isDay, isWindy};
        this._forecastTargets.push(target);
        global.window_group.add_child(actor);
        icon.connect('notify::allocation', () => this._position());
        actor.connect('notify::hover', () => {
            if (actor.hover && actor.visible) {
                this._tooltipTarget = target;
                this._tooltip.text = target.conditions;
                this._tooltip.visible = true;
                this._positionTooltip(target);
            } else if (this._tooltipTarget === target) {
                this._hideForecastTooltip();
            }
        });
    }

    _clearForecastTargets(mode) {
        if (this._tooltipTarget?.mode === mode)
            this._hideForecastTooltip();
        const removed = this._forecastTargets.filter(target => target.mode === mode);
        this._forecastTargets = this._forecastTargets.filter(target => target.mode !== mode);
        for (const target of removed)
            target.actor.destroy();
    }

    _configPath() {
        let configRoot = GLib.getenv('XDG_CONFIG_HOME');
        if (!configRoot || !GLib.path_is_absolute(configRoot))
            configRoot = GLib.build_filenamev([GLib.get_home_dir(), '.config']);
        return GLib.build_filenamev([configRoot, 'desktop-weather', 'config.json']);
    }

    _loadSettings() {
        const path = this._configPath();
        if (!GLib.file_test(path, GLib.FileTest.EXISTS))
            return {city: 'London, United Kingdom', unit: 'celsius', colorIcons: false};

        const [, contents] = GLib.file_get_contents(path);
        const settings = JSON.parse(new TextDecoder().decode(contents));
        if (typeof settings.city !== 'string' || settings.city.trim().length < 2)
            throw new Error('City must contain at least two characters.');
        if (settings.unit !== 'celsius' && settings.unit !== 'fahrenheit')
            throw new Error("Unit must be 'celsius' or 'fahrenheit'.");
        if (settings.colorIcons !== undefined && typeof settings.colorIcons !== 'boolean')
            throw new Error('Color weather icons must be true or false.');
        return {city: settings.city, unit: settings.unit, colorIcons: settings.colorIcons ?? false};
    }

    _openSettings() {
        if (!this._settingsDialog) {
            this._settingsDialog = this._createSettingsDialog();
        }
        if (this._settingsOpen)
            return;

        let settings = {city: 'London, United Kingdom', unit: 'celsius', colorIcons: false};
        this._settingsError.text = '';
        try {
            settings = this._loadSettings();
        } catch (error) {
            console.error(`Desktop Weather: Could not load settings: ${error.message}`);
            this._settingsError.text = `Could not load saved settings: ${error.message}`;
        }

        this._cityEntry.set_text(settings.city);
        this._unit = settings.unit;
        this._colorIconsCheck.checked = settings.colorIcons;
        this._updateUnitButtons();
        this._settingsOpen = this._settingsDialog.open();
        if (!this._settingsOpen)
            console.error('Desktop Weather: Could not open settings dialog.');
    }

    _createSettingsDialog() {
        const dialog = new ModalDialog.ModalDialog({
            styleClass: 'desktop-weather-settings-dialog',
            destroyOnClose: false,
        });
        dialog.contentLayout.add_style_class_name('desktop-weather-settings-content');
        dialog.contentLayout.add_child(new St.Label({
            style_class: 'desktop-weather-settings-title',
            text: 'Weather settings',
        }));
        dialog.contentLayout.add_child(new St.Label({
            style_class: 'desktop-weather-settings-label',
            text: 'City or location',
        }));
        this._cityEntry = new St.Entry({
            style_class: 'desktop-weather-settings-entry',
            hint_text: 'e.g. Chicago, Illinois',
            can_focus: true,
        });
        dialog.contentLayout.add_child(this._cityEntry);

        dialog.contentLayout.add_child(new St.Label({
            style_class: 'desktop-weather-settings-label',
            text: 'Temperature units',
        }));
        const unitRow = new St.BoxLayout({style_class: 'desktop-weather-unit-row'});
        this._celsiusButton = new St.Button({
            label: 'Celsius',
            style_class: 'desktop-weather-unit-button',
            can_focus: true,
            reactive: true,
        });
        this._fahrenheitButton = new St.Button({
            label: 'Fahrenheit',
            style_class: 'desktop-weather-unit-button',
            can_focus: true,
            reactive: true,
        });
        this._celsiusButton.connect('clicked', () => {
            this._unit = 'celsius';
            this._updateUnitButtons();
        });
        this._fahrenheitButton.connect('clicked', () => {
            this._unit = 'fahrenheit';
            this._updateUnitButtons();
        });
        unitRow.add_child(this._celsiusButton);
        unitRow.add_child(this._fahrenheitButton);
        dialog.contentLayout.add_child(unitRow);
        this._colorIconsCheck = new CheckBox('Use color weather icons');
        dialog.contentLayout.add_child(this._colorIconsCheck);
        this._settingsError = new St.Label({style_class: 'desktop-weather-settings-error', text: ''});
        dialog.contentLayout.add_child(this._settingsError);

        dialog.setButtons([
            {label: 'Cancel', action: () => this._closeSettings(), key: Clutter.KEY_Escape},
            {label: 'Save', action: () => this._saveSettings(), default: true},
        ]);
        return dialog;
    }

    _updateUnitButtons() {
        this._celsiusButton.set_style_class_name(
            `desktop-weather-unit-button${this._unit === 'celsius' ? ' selected' : ''}`);
        this._fahrenheitButton.set_style_class_name(
            `desktop-weather-unit-button${this._unit === 'fahrenheit' ? ' selected' : ''}`);
    }

    _saveSettings() {
        const city = this._cityEntry.get_text().trim();
        const colorIcons = this._colorIconsCheck.checked;
        if (city.length < 2) {
            this._settingsError.text = 'City must contain at least two characters.';
            return;
        }

        try {
            const path = this._configPath();
            const directory = GLib.path_get_dirname(path);
            GLib.mkdir_with_parents(directory, 0o700);
            GLib.file_set_contents(path, JSON.stringify({city, unit: this._unit, colorIcons}, null, 2));
            this._setColorIcons(colorIcons);
            this._closeSettings();
            if (this._process) {
                this._process.force_exit();
                this._process = null;
            }
            this._refresh();
        } catch (error) {
            console.error(`Desktop Weather: Could not save settings: ${error.message}`);
            this._settingsError.text = `Could not save settings: ${error.message}`;
        }
    }

    _closeSettings() {
        this._settingsDialog.close();
        this._settingsOpen = false;
    }

    _refresh() {
        if (this._process)
            return;

        try {
            const executable = GLib.build_filenamev([this.path, 'backend', 'DesktopWeather.Backend']);
            const process = Gio.Subprocess.new([executable],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            this._process = process;
            process.communicate_utf8_async(null, null, (source, result) => {
                try {
                    const [, stdout, stderr] = source.communicate_utf8_finish(result);
                    if (!this._enabled || this._process !== process)
                        return;
                    if (!source.get_successful())
                        throw new Error(stderr.trim() || `Backend exited with status ${source.get_exit_status()}`);

                    const weather = JSON.parse(stdout);
                    if (!Array.isArray(weather.hourly) || weather.hourly.length !== 6 ||
                        weather.hourly.some(hour => typeof hour?.time !== 'string' ||
                            typeof hour.temperature !== 'number' || !Number.isFinite(hour.temperature) ||
                            typeof hour.conditions !== 'string' || !Number.isInteger(hour.weatherCode) ||
                            typeof hour.isDay !== 'boolean' || !Number.isFinite(hour.windSpeed) ||
                            hour.windSpeed < 0))
                        throw new Error('Backend returned an invalid hourly forecast');
                    if (!Array.isArray(weather.daily) || weather.daily.length !== 6 ||
                        weather.daily.some(day => typeof day?.date !== 'string' ||
                            !/^\d{4}-\d{2}-\d{2}$/.test(day.date) ||
                            typeof day.sunrise !== 'string' || typeof day.sunset !== 'string' ||
                            !Number.isFinite(day.high) || !Number.isFinite(day.low) ||
                            typeof day.conditions !== 'string' || !Number.isInteger(day.weatherCode) ||
                            !Number.isFinite(day.windSpeedMax) || day.windSpeedMax < 0))
                        throw new Error('Backend returned an invalid daily forecast');
                    if (typeof weather.isDay !== 'boolean')
                        throw new Error('Backend returned invalid current day/night status');
                    if (!Number.isInteger(weather.weatherCode))
                        throw new Error('Backend returned an invalid current weather code');
                    if (typeof weather.sunrise !== 'string' || typeof weather.sunset !== 'string')
                        throw new Error('Backend returned invalid sunrise or sunset data');
                    if (!Number.isFinite(weather.windSpeed) || weather.windSpeed < 0 ||
                        !['mph', 'km/h'].includes(weather.windUnit))
                        throw new Error('Backend returned invalid wind data');
                    if (!Number.isInteger(weather.windDirection) ||
                        weather.windDirection < 0 || weather.windDirection > 360)
                        throw new Error('Backend returned invalid wind direction');
                    const precipitation = weather.precipitation;
                    if (typeof weather.location !== 'string' ||
                        typeof precipitation?.isPrecipitating !== 'boolean' ||
                        !Array.isArray(precipitation.periods) || precipitation.periods.length !== 5 ||
                        precipitation.periods.some((period, index) =>
                            !Number.isSafeInteger(period?.startTime) ||
                            typeof period.rain !== 'boolean' || typeof period.snow !== 'boolean' ||
                            (index > 0 && period.startTime - precipitation.periods[index - 1].startTime !== 900)))
                        throw new Error('Backend returned an invalid precipitation forecast');
                    this._location.text = weather.location;
                    this._temperature.text = `${Math.round(weather.temperature)}°${weather.temperatureUnit}`;
                    this._conditions.text = weather.conditions;
                    this._currentIsDay = weather.isDay;
                    this._currentWeatherCode = weather.weatherCode;
                    this._currentIsWindy = this._isWindy(weather.windSpeed, weather.windUnit);
                    this._weatherIcon.icon_name = this._weatherIconForCode(
                        weather.weatherCode, 'large', weather.isDay, this._currentIsWindy);
                    const roundedWind = Math.round(weather.windSpeed);
                    const displayedWind = this._currentIsWindy && !this._isWindy(roundedWind, weather.windUnit)
                        ? weather.windSpeed : roundedWind;
                    const stats = {
                        feelsLike: ['FEELS LIKE', `${Math.round(weather.feelsLike)}°`],
                        humidity: ['HUMIDITY', `${weather.humidity}%`],
                        wind: [`WIND TO ${this._windDirectionForDegrees(weather.windDirection)}`,
                            `${displayedWind} ${weather.windUnit}`],
                    };
                    this._forecastTargets.find(target => target.mode === 'current').conditions =
                        `Sunrise ${weather.sunrise}\nSunset ${weather.sunset}`;
                    for (const [key, [caption, value]] of Object.entries(stats)) {
                        this._stats[key].caption.text = caption;
                        this._stats[key].value.text = value;
                    }
                    this._updateHourly(weather.hourly, weather.windUnit);
                    this._updateDaily(weather.daily, weather.windUnit);
                    this._status.text = 'Open-Meteo · Updated ' +
                        GLib.DateTime.new_now_local().format('%I:%M %p');
                    this._hasWeather = true;
                    this._checkPrecipitationAlert(weather.location, precipitation);
                } catch (error) {
                    if (this._enabled && this._process === process)
                        this._showError(error);
                } finally {
                    if (this._process === process)
                        this._process = null;
                }
            });
        } catch (error) {
            this._showError(error);
        }
    }

    _checkPrecipitationAlert(location, forecast, now = Date.now() / 1000) {
        if (this._precipitationLocation !== location) {
            this._precipitationLocation = location;
            this._precipitationAlert = null;
        }

        const wet = forecast.isPrecipitating;
        const periods = forecast.periods.filter(period => period.startTime <= now + 3600 &&
            period.startTime + 900 > now);
        let alert = this._precipitationAlert;
        if (alert) {
            if (!wet && alert.sawWet)
                alert = null;
            else if (!wet)
                alert.sawDry = true;
            else if (alert.sawDry)
                alert.sawWet = true;
            if (!wet && !periods.some(period => period.rain || period.snow))
                alert = null;
        }
        this._precipitationAlert = alert;

        let previousWet = wet;
        for (const period of periods) {
            const periodWet = period.rain || period.snow;
            if (!previousWet && periodWet && !alert) {
                const kind = period.rain && period.snow ? 'Rain and snow' : period.snow ? 'Snow' : 'Rain';
                this._notifyAlert(`${kind} expected`, `${kind} may start in ${location} within the next hour.`);
                this._precipitationAlert = {sawDry: !wet, sawWet: false};
                break;
            }
            previousWet = periodWet;
        }
    }

    _notifyAlert(title, body) {
        Main.notify(title, body);
    }

    _updateHourly(hours, windUnit) {
        this._clearForecastTargets('hourly');
        this._hourly.destroy_all_children();
        for (const hour of hours) {
            const isWindy = this._isWindy(hour.windSpeed, windUnit);
            const conditions = isWindy
                ? `${hour.conditions} · Wind ${hour.windSpeed} ${windUnit}` : hour.conditions;
            const column = new St.BoxLayout({
                style_class: 'desktop-weather-hour',
                vertical: true,
                x_expand: true,
                accessible_name: `${hour.time}, ${conditions}, ${Math.round(hour.temperature)} degrees`,
            });
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: hour.time,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            const icon = new St.Icon({
                style_class: 'desktop-weather-hour-icon',
                icon_name: this._weatherIconForCode(hour.weatherCode, 'small', hour.isDay, isWindy),
                x_align: Clutter.ActorAlign.CENTER,
            });
            column.add_child(icon);
            this._addForecastTarget(icon, 'hourly', conditions, hour.weatherCode, hour.isDay, isWindy);
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-temperature',
                text: `${Math.round(hour.temperature)}°`,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._hourly.add_child(column);
        }

        this._restackControls();
    }

    _windDirectionForDegrees(degrees) {
        const directions = [
            'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
            'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
        ];
        return directions[Math.round(((degrees + 180) % 360) / 22.5) % directions.length];
    }

    _updateDaily(days, windUnit) {
        this._clearForecastTargets('daily');
        this._daily.destroy_all_children();
        for (const day of days) {
            const isWindy = this._isWindy(day.windSpeedMax, windUnit);
            const conditions = isWindy
                ? `${day.conditions} · Max wind ${day.windSpeedMax} ${windUnit}` : day.conditions;
            const [year, month, date] = day.date.split('-').map(Number);
            const label = GLib.DateTime.new_utc(year, month, date, 12, 0, 0).format('%a %d');
            const high = Math.round(day.high);
            const low = Math.round(day.low);
            const column = new St.BoxLayout({
                style_class: 'desktop-weather-hour',
                vertical: true,
                x_expand: true,
                accessible_name: `${day.date}, ${conditions}, high ${high} degrees, low ${low} degrees`,
            });
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: label,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            const icon = new St.Icon({
                style_class: 'desktop-weather-hour-icon',
                icon_name: this._weatherIconForCode(day.weatherCode, 'small', true, isWindy),
                x_align: Clutter.ActorAlign.CENTER,
            });
            column.add_child(icon);
            this._addForecastTarget(icon, 'daily', conditions, day.weatherCode, true, isWindy);
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-temperature',
                text: `${high}°`,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: `${low}°`,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._daily.add_child(column);
        }
        this._restackControls();
    }

    _isWindy(windSpeed, windUnit) {
        return windSpeed > (windUnit === 'mph' ? 25 : 25 * 1.609344);
    }

    _weatherIconForCode(weatherCode, size = 'small', isDay = true, isWindy = false) {
        let icon;
        if (weatherCode === 19)
            icon = 'weather-tornado';
        else if (isWindy)
            icon = 'weather-windy';
        else if (weatherCode === 0)
            icon = isDay ? 'weather-clear' : 'weather-clear-night';
        else if (weatherCode === 1 || weatherCode === 2)
            icon = isDay ? 'weather-few-clouds' : 'weather-few-clouds-night';
        else if (weatherCode === 3)
            icon = 'weather-overcast';
        else if (weatherCode === 45 || weatherCode === 48)
            icon = 'weather-fog';
        else if ([51, 53, 55, 56, 57].includes(weatherCode))
            icon = 'weather-showers-scattered';
        else if ([61, 63, 65, 66, 67, 80, 81, 82].includes(weatherCode))
            icon = 'weather-showers';
        else if ([71, 73, 75, 77, 85, 86].includes(weatherCode))
            icon = 'weather-snow';
        else if (weatherCode === 95 || weatherCode === 96 || weatherCode === 97 || weatherCode === 99)
            icon = 'weather-storm';
        else
            icon = 'weather-severe-alert';

        return this._colorIcons ? `${icon}-${size}` : `${icon}-symbolic`;
    }

    _setColorIcons(enabled) {
        this._colorIcons = enabled;
        if (this._weatherIcon)
            this._weatherIcon.icon_name = this._weatherIconForCode(
                this._currentWeatherCode ?? -1, 'large', this._currentIsDay ?? true,
                this._currentIsWindy ?? false);
        for (const target of this._forecastTargets) {
            if (target.mode !== 'current')
                target.icon.icon_name = this._weatherIconForCode(
                    target.weatherCode, 'small', target.isDay, target.isWindy);
        }
    }

    _showError(error) {
        console.error(`Desktop Weather: ${error.message}`);
        if (!this._hasWeather) {
            this._conditions.text = 'Weather unavailable';
            this._currentWeatherCode = -1;
            this._currentIsWindy = false;
            this._weatherIcon.icon_name = this._weatherIconForCode(this._currentWeatherCode, 'large');
        }
        this._status.text = 'Update failed; see GNOME Shell logs';
    }

    disable() {
        this._enabled = false;
        if (this._settingsDialog) {
            if (this._settingsOpen)
                this._settingsDialog.close();
            this._settingsDialog.destroy();
            this._settingsDialog = null;
        }
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        if (this._process) {
            this._process.force_exit();
            this._process = null;
        }
        Main.layoutManager.disconnect(this._monitorsChangedId);
        global.display.disconnect(this._workareasChangedId);
        global.display.disconnect(this._restackedId);
        global.window_manager.disconnect(this._windowMappedId);
        this._widget.disconnect(this._allocationChangedId);
        for (const target of this._forecastTargets)
            target.actor.destroy();
        for (const actor of [this._settingsButton, this._hourlyTab, this._dailyTab, this._tooltip])
            actor.destroy();
        this._widget.destroy();
        this._widget = null;
    }
}
