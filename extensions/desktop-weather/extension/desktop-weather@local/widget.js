import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {configPath, ensureConfigDirectory, loadSettings} from './settings.js';

const REFRESH_SECONDS = 15 * 60;
const RETRY_SECONDS = 30;

export default class DesktopWeatherExtension extends Extension {
    enable() {
        this._enabled = true;
        this._hasWeather = false;
        this._precipitationAlert = null;
        this._colorIcons = false;
        this._settingsInvalid = false;
        this._inputRegions = [];
        this._windowSignals = new Map();
        this._controlsReady = false;
        try {
            this._settings = loadSettings();
            this._colorIcons = this._settings.colorIcons;
        } catch (error) {
            this._settingsInvalid = true;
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
            icon_name: this._iconName('weather-overcast', 'large'),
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
        this._addForecastTarget(this._weatherIcon, 'current', '', 'weather-overcast');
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
        this._widget.add_child(this._statusRow);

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
        for (const actor of [this._hourlyTab, this._dailyTab])
            actor.connect('notify::allocation', () => this._syncInputRegions());
        this._setForecastMode('hourly');

        // Keep the non-interactive widget with the wallpaper.
        Main.layoutManager._backgroundGroup.add_child(this._widget);
        for (const actor of [this._hourlyTab, this._dailyTab, this._tooltip])
            global.window_group.add_child(actor);
        this._controlsReady = true;
        this._restackedId = global.display.connect('restacked', () => this._restackControls());
        this._windowMappedId = global.window_manager.connect_after('map', () => this._restackControls());
        this._displaySignalIds = ['in-fullscreen-changed', 'window-entered-monitor', 'window-left-monitor']
            .map(name => global.display.connect(name, () => this._refreshControls()));
        this._restackControls();
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => this._position());
        this._workareasChangedId = global.display.connect('workareas-changed', () => this._position());
        this._allocationChangedId = this._widget.connect('notify::allocation', () => this._position());
        for (const slot of [this._hourlyTabSlot, this._dailyTabSlot])
            slot.connect('notify::allocation', () => this._position());
        this._position();
        this._watchSettings();
        this._refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Controls can stop receiving input after a fullscreen window moves between monitors.
    _refreshControls() {
        this._restackControls();
        this._position();
        for (const actor of [this._hourlyTab, this._dailyTab])
            actor.reactive = true;
    }

    _restackControls() {
        let anchor = Main.layoutManager._backgroundGroup;
        let foundApplication = false;
        for (const actor of global.window_group.get_children()) {
            const window = actor.meta_window;
            if (!window)
                continue;
            const desktop = window.get_window_type() === Meta.WindowType.DESKTOP ||
                window.customJS_ding?.keepAtBottom;
            if (!desktop && !Meta.is_wayland_compositor() && !this._windowSignals.has(actor)) {
                const update = () => this._syncInputRegions();
                this._windowSignals.set(actor, [
                    actor.connect('notify::allocation', update),
                    actor.connect('notify::mapped', update),
                    actor.connect('destroy', () => {
                        this._windowSignals.delete(actor);
                        this._syncInputRegions();
                    }),
                ]);
            }
            if (!actor.mapped)
                continue;
            if (!foundApplication && desktop)
                anchor = actor;
            else if (!desktop)
                foundApplication = true;
        }

        const actors = [
            this._hourlyTab, this._dailyTab,
            ...this._forecastTargets.map(target => target.actor), this._tooltip,
        ];
        for (const actor of actors) {
            global.window_group.set_child_above_sibling(actor, anchor);
            anchor = actor;
        }
        this._syncInputRegions();
    }

    _syncInputRegions() {
        if (!this._controlsReady || Meta.is_wayland_compositor())
            return;

        const windows = [...this._windowSignals.keys()]
            .filter(actor => actor.mapped)
            .map(actor => actor.meta_window.get_frame_rect());
        const controls = [this._hourlyTab, this._dailyTab,
            ...this._forecastTargets.map(target => target.actor)];
        const regions = [];
        for (const actor of controls) {
            if (!actor.visible)
                continue;
            const [x, y] = actor.get_transformed_position();
            const [width, height] = actor.get_transformed_size();
            if (width <= 0 || height <= 0)
                continue;
            let remaining = [{x, y, width, height}];
            for (const window of windows) {
                remaining = remaining.flatMap(rect => {
                    const left = Math.max(rect.x, window.x);
                    const top = Math.max(rect.y, window.y);
                    const right = Math.min(rect.x + rect.width, window.x + window.width);
                    const bottom = Math.min(rect.y + rect.height, window.y + window.height);
                    if (left >= right || top >= bottom)
                        return [rect];
                    return [
                        {x: rect.x, y: rect.y, width: rect.width, height: top - rect.y},
                        {x: rect.x, y: bottom, width: rect.width, height: rect.y + rect.height - bottom},
                        {x: rect.x, y: top, width: left - rect.x, height: bottom - top},
                        {x: right, y: top, width: rect.x + rect.width - right, height: bottom - top},
                    ].filter(part => part.width > 0 && part.height > 0);
                });
            }
            regions.push(...remaining);
        }

        // X11 routes input through the shell only within its tracked chrome regions.
        while (this._inputRegions.length < regions.length) {
            const proxy = new St.Widget();
            global.window_group.add_child(proxy);
            Main.layoutManager.trackChrome(proxy);
            this._inputRegions.push(proxy);
        }
        while (this._inputRegions.length > regions.length) {
            const proxy = this._inputRegions.pop();
            Main.layoutManager.untrackChrome(proxy);
            proxy.destroy();
        }
        for (const [index, region] of regions.entries()) {
            this._inputRegions[index].set_position(region.x, region.y);
            this._inputRegions[index].set_size(region.width, region.height);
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
        this._syncInputRegions();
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
        this._syncInputRegions();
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

    _addForecastTarget(icon, mode, conditions, iconName) {
        const actor = new St.Widget({
            reactive: true,
            track_hover: true,
            visible: this._targetShown(mode),
            accessible_name: conditions,
        });
        const target = {icon, actor, mode, conditions, iconName};
        this._forecastTargets.push(target);
        global.window_group.add_child(actor);
        actor.connect('notify::allocation', () => this._syncInputRegions());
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
        this._syncInputRegions();
    }

    _watchSettings() {
        try {
            const directory = Gio.File.new_for_path(ensureConfigDirectory());
            this._settingsMonitor = directory.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._settingsMonitor.connect('changed', (_monitor, file, otherFile) => {
                if (file.get_path() !== configPath() && otherFile?.get_path() !== configPath())
                    return;
                if (this._settingsChangeId)
                    GLib.source_remove(this._settingsChangeId);
                this._settingsChangeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
                    this._settingsChangeId = 0;
                    this._reloadSettings();
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (error) {
            console.error(`Desktop Weather: Could not watch settings: ${error.message}`);
        }
    }

    _reloadSettings() {
        try {
            const settings = loadSettings();
            if (!this._settingsInvalid && JSON.stringify(settings) === JSON.stringify(this._settings))
                return;
            this._settings = settings;
            this._settingsInvalid = false;
            this._setColorIcons(settings.colorIcons);
            if (this._process) {
                this._process.force_exit();
                this._process = null;
            }
            this._refresh();
        } catch (error) {
            this._settingsInvalid = true;
            this._showError(error);
        }
    }

    _refresh() {
        if (this._process)
            return;
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;

        try {
            const executable = GLib.build_filenamev([this.path, 'backend', 'DesktopWeather.Backend']);
            const process = Gio.Subprocess.new([executable],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            this._process = process;
            process.communicate_utf8_async(JSON.stringify(this._precipitationAlert), null, (source, result) => {
                try {
                    const [, stdout, stderr] = source.communicate_utf8_finish(result);
                    if (!this._enabled || this._process !== process)
                        return;
                    if (!source.get_successful())
                        throw new Error(stderr.trim() || `Backend exited with status ${source.get_exit_status()}`);

                    const weather = JSON.parse(stdout);
                    const strings = (value, keys) => value && keys.every(key => typeof value[key] === 'string');
                    if (!strings(weather, ['location', 'temperature', 'conditions', 'icon', 'currentTooltip', 'status']) ||
                        !['feelsLike', 'humidity', 'wind'].every(key => strings(weather[key], ['caption', 'value'])) ||
                        !Array.isArray(weather.hourly) || weather.hourly.length !== 6 ||
                        !weather.hourly.every(hour => strings(hour, ['time', 'temperature', 'tooltip', 'accessibleName', 'icon'])) ||
                        !Array.isArray(weather.daily) || weather.daily.length !== 6 ||
                        !weather.daily.every(day => strings(day, ['time', 'high', 'low', 'tooltip', 'accessibleName', 'icon'])) ||
                        !strings(weather.alertState, ['location']) ||
                        ![null, true, false].includes(weather.alertState.sawDry) ||
                        ![null, true, false].includes(weather.alertState.sawWet) ||
                        (weather.alert !== null && !strings(weather.alert, ['title', 'body'])))
                        throw new Error('Backend returned an invalid weather view');
                    this._location.text = weather.location;
                    this._temperature.text = weather.temperature;
                    this._conditions.text = weather.conditions;
                    this._currentIcon = weather.icon;
                    this._weatherIcon.icon_name = this._iconName(weather.icon, 'large');
                    this._forecastTargets.find(target => target.mode === 'current').conditions =
                        weather.currentTooltip;
                    for (const key of ['feelsLike', 'humidity', 'wind']) {
                        this._stats[key].caption.text = weather[key].caption;
                        this._stats[key].value.text = weather[key].value;
                    }
                    this._updateHourly(weather.hourly);
                    this._updateDaily(weather.daily);
                    this._status.text = weather.status;
                    this._hasWeather = true;
                    this._precipitationAlert = weather.alertState;
                    if (weather.alert)
                        this._notifyAlert(weather.alert.title, weather.alert.body);
                } catch (error) {
                    if (this._enabled && this._process === process) {
                        this._showError(error);
                        this._scheduleRetry();
                    }
                } finally {
                    if (this._process === process)
                        this._process = null;
                }
            });
        } catch (error) {
            if (this._process) {
                this._process.force_exit();
                this._process = null;
            }
            this._showError(error);
            this._scheduleRetry();
        }
    }

    _scheduleRetry() {
        if (!this._enabled || this._retryId)
            return;
        this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_SECONDS, () => {
            this._retryId = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _notifyAlert(title, body) {
        Main.notify(title, body);
    }

    _updateHourly(hours) {
        this._clearForecastTargets('hourly');
        this._hourly.destroy_all_children();
        for (const hour of hours) {
            const column = new St.BoxLayout({
                style_class: 'desktop-weather-hour',
                vertical: true,
                x_expand: true,
                accessible_name: hour.accessibleName,
            });
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: hour.time,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            const icon = new St.Icon({
                style_class: 'desktop-weather-hour-icon',
                icon_name: this._iconName(hour.icon, 'small'),
                x_align: Clutter.ActorAlign.CENTER,
            });
            column.add_child(icon);
            this._addForecastTarget(icon, 'hourly', hour.tooltip, hour.icon);
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-temperature',
                text: hour.temperature,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._hourly.add_child(column);
        }

        this._restackControls();
    }

    _updateDaily(days) {
        this._clearForecastTargets('daily');
        this._daily.destroy_all_children();
        for (const day of days) {
            const column = new St.BoxLayout({
                style_class: 'desktop-weather-hour',
                vertical: true,
                x_expand: true,
                accessible_name: day.accessibleName,
            });
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: day.time,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            const icon = new St.Icon({
                style_class: 'desktop-weather-hour-icon',
                icon_name: this._iconName(day.icon, 'small'),
                x_align: Clutter.ActorAlign.CENTER,
            });
            column.add_child(icon);
            this._addForecastTarget(icon, 'daily', day.tooltip, day.icon);
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-temperature',
                text: day.high,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            column.add_child(new St.Label({
                style_class: 'desktop-weather-hour-time',
                text: day.low,
                x_align: Clutter.ActorAlign.CENTER,
            }));
            this._daily.add_child(column);
        }
        this._restackControls();
    }

    _iconName(icon, size) {
        return this._colorIcons ? `${icon}-${size}` : `${icon}-symbolic`;
    }

    _setColorIcons(enabled) {
        this._colorIcons = enabled;
        if (this._weatherIcon)
            this._weatherIcon.icon_name = this._iconName(this._currentIcon ?? 'weather-severe-alert', 'large');
        for (const target of this._forecastTargets) {
            if (target.mode !== 'current')
                target.icon.icon_name = this._iconName(target.iconName, 'small');
        }
    }

    _showError(error) {
        console.error(`Desktop Weather: ${error.message}`);
        if (!this._hasWeather) {
            this._conditions.text = 'Weather unavailable';
            this._currentIcon = 'weather-severe-alert';
            this._weatherIcon.icon_name = this._iconName(this._currentIcon, 'large');
        }
        this._status.text = 'Update failed; see GNOME Shell logs';
    }

    disable() {
        this._enabled = false;
        this._controlsReady = false;
        if (this._settingsMonitor)
            this._settingsMonitor.cancel();
        this._settingsMonitor = null;
        if (this._settingsChangeId)
            GLib.source_remove(this._settingsChangeId);
        this._settingsChangeId = 0;
        if (this._timerId)
            GLib.source_remove(this._timerId);
        this._timerId = 0;
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
        if (this._process) {
            this._process.force_exit();
            this._process = null;
        }
        Main.layoutManager.disconnect(this._monitorsChangedId);
        global.display.disconnect(this._workareasChangedId);
        global.display.disconnect(this._restackedId);
        for (const id of this._displaySignalIds)
            global.display.disconnect(id);
        global.window_manager.disconnect(this._windowMappedId);
        for (const [actor, signals] of this._windowSignals) {
            for (const signal of signals)
                actor.disconnect(signal);
        }
        this._windowSignals.clear();
        for (const proxy of this._inputRegions) {
            Main.layoutManager.untrackChrome(proxy);
            proxy.destroy();
        }
        this._inputRegions = [];
        this._widget.disconnect(this._allocationChangedId);
        for (const target of this._forecastTargets)
            target.actor.destroy();
        this._forecastTargets = [];
        this._tooltipTarget = null;
        this._precipitationAlert = null;
        for (const actor of [this._hourlyTab, this._dailyTab, this._tooltip])
            actor.destroy();
        this._widget.destroy();
        this._widget = null;
        this._location = this._temperature = this._conditions = this._details = null;
        this._weatherIcon = this._currentText = this._currentWeather = null;
        this._hourly = this._daily = this._hourlyTab = this._dailyTab = null;
        this._hourlyTabSlot = this._dailyTabSlot = this._tooltip = null;
        this._status = this._statusRow = this._stats = this._settings = null;
        this._currentIcon = null;
    }
}
