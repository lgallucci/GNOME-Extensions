import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const widgetFile = root.get_child('extension').get_child('desktop-weather@local').get_child('widget.js');
const [, bytes] = widgetFile.load_contents(null);
const source = new TextDecoder().decode(bytes)
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');

class Actor {
    constructor(properties = {}) {
        Object.assign(this, properties);
        this.children = [];
        this.handlers = new Map();
    }

    add_child(child) {
        this.children.push(child);
    }

    connect(signal, callback) {
        this.handlers.set(signal, callback);
        return signal;
    }

    disconnect(signal) {
        this.handlers.delete(signal);
    }

    emit(signal) {
        this.handlers.get(signal)?.();
    }

    destroy() {
        const index = windowGroup.children.indexOf(this);
        if (index >= 0)
            windowGroup.children.splice(index, 1);
        this.destroyed = true;
    }

    destroy_all_children() {
        this.children = [];
    }

    set_style_class_name(name) {
        this.style_class = name;
    }

    set_position(x, y) {
        Object.assign(this, {x, y});
    }

    set_size(width, height) {
        Object.assign(this, {width, height});
    }

    get_transformed_position() {
        return [this.x ?? 0, this.y ?? 0];
    }

    get_transformed_size() {
        return [this.width ?? 0, this.height ?? 0];
    }

    get_preferred_width() {
        return [80, 80];
    }

    get_preferred_height() {
        return [20, 20];
    }
}

const background = new Actor();
const windowGroup = {
    children: [],
    add_child(child) {
        this.children.push(child);
    },
    get_children() {
        return [...this.children];
    },
    set_child_above_sibling(child, sibling) {
        this.children.splice(this.children.indexOf(child), 1);
        this.children.splice(this.children.indexOf(sibling) + 1, 0, child);
    },
};
const layoutManager = {_backgroundGroup: background, primaryIndex: 0, primaryMonitor: {}, monitors: [{}],
    disconnect: () => {}};
const tracked = new Set();
layoutManager.trackChrome = actor => tracked.add(actor);
layoutManager.untrackChrome = actor => tracked.delete(actor);
let wayland = true;
const processes = [];
let failCommunication = false;
class Process {
    communicate_utf8_async(input, cancellable, callback) {
        if (failCommunication)
            throw new Error('Communication failed');
        this.input = input;
        this.callback = callback;
    }
    communicate_utf8_finish(result) {
        if (result instanceof Error)
            throw result;
        return [true, JSON.stringify(result), ''];
    }
    get_successful() { return true; }
    force_exit() { this.killed = true; }
    complete(result) { this.callback(this, result); }
}
const gio = {
    Subprocess: {new: () => { const process = new Process(); processes.push(process); return process; }},
    SubprocessFlags: {STDIN_PIPE: 1, STDOUT_PIPE: 2, STDERR_PIPE: 4},
};
const Widget = new Function('Extension', 'St', 'Clutter', 'Gio', 'GLib', 'Meta', 'Main', 'global', source)(
    class {}, {BoxLayout: Actor, Label: Actor, Icon: Actor, Widget: Actor}, {ActorAlign: {CENTER: 0}}, gio, GLib,
    {WindowType: {DESKTOP: 0}, is_wayland_compositor: () => wayland}, {layoutManager},
    {
        window_group: windowGroup,
        display: {disconnect: () => {}},
        window_manager: {disconnect: () => {}},
        workspace_manager: {get_active_workspace: () => ({
            get_work_area_for_monitor: index => ({x: index * 1000, y: 0, width: 300, height: 200}),
        })},
    });
const widget = new Widget();
widget._hourly = new Actor();
widget._daily = new Actor();
widget._hourlyTab = new Actor();
widget._dailyTab = new Actor();
widget._displaySignalIds = [];
widget._inputRegions = [];
widget._windowSignals = new Map();
widget._controlsReady = false;
widget._forecastTargets = [];
widget._tooltip = new Actor({visible: false});
widget._forecastMode = 'hourly';
widget._widget = new Actor({width: 200});
widget._hourlyTabSlot = new Actor({width: 72, height: 24});
widget._dailyTabSlot = new Actor({width: 72, height: 24});
const assert = (condition, message) => {
    if (!condition)
        throw new Error(message);
};

widget._position();
assert(widget._widget.x === 76, 'Weather should use the primary monitor when it is the only one');
layoutManager.monitors = [{}, {}, {}];
layoutManager.primaryIndex = 1;
widget._position();
assert(widget._widget.x === 76, 'Weather should use the first monitor that is not primary');
layoutManager.primaryIndex = 0;
widget._position();
assert(widget._widget.x === 1076, 'Weather should reposition on the secondary monitor');
const tooltipTarget = {mode: 'hourly', actor: new Actor({x: 1290, y: 40, width: 20, height: 20})};
widget._positionTooltip(tooltipTarget);
assert(widget._tooltip.x === 1220, 'Weather tooltips should be constrained to the selected monitor');
layoutManager.monitors = [{}];
widget._position();
assert(widget._widget.x === 76, 'Weather should return to primary when the secondary is disconnected');

const hiddenApp = {mapped: false, meta_window: {get_window_type: () => 1}};
const desktop = {mapped: true, meta_window: {get_window_type: () => 1, customJS_ding: {keepAtBottom: true}}};
const secondDesktop = {mapped: true, meta_window: {get_window_type: () => 1, customJS_ding: {keepAtBottom: true}}};
const desktopWindow = {mapped: true, meta_window: {get_window_type: () => 0}};
const application = {mapped: true, meta_window: {get_window_type: () => 1}};
const controls = [widget._hourlyTab, widget._dailyTab, widget._tooltip];
windowGroup.children = [background, hiddenApp, desktop, secondDesktop, desktopWindow, application, ...controls];
widget._restackControls();
assert(windowGroup.children.indexOf(desktopWindow) < windowGroup.children.indexOf(widget._hourlyTab) &&
    windowGroup.children.indexOf(widget._dailyTab) < windowGroup.children.indexOf(application),
    'Controls must be above all desktop windows and below applications, even with hidden windows');
windowGroup.children = [background, desktop, application, ...controls];
widget._restackControls();
assert(windowGroup.children.indexOf(desktop) < windowGroup.children.indexOf(widget._hourlyTab) &&
    windowGroup.children.indexOf(widget._dailyTab) < windowGroup.children.indexOf(application),
    'Controls must be restacked after desktop windows change');
windowGroup.children = [background, application, ...controls];
widget._restackControls();
assert(windowGroup.children.indexOf(background) < windowGroup.children.indexOf(widget._hourlyTab) &&
    windowGroup.children.indexOf(widget._dailyTab) < windowGroup.children.indexOf(application),
    'Controls must stay below applications when there is no desktop window');

wayland = false;
widget._controlsReady = true;
Object.assign(widget._hourlyTab, {x: 0, y: 0, width: 20, height: 20, visible: true});
Object.assign(widget._dailyTab, {x: 30, y: 0, width: 20, height: 20, visible: true});
const frame = {x: 10, y: 0, width: 30, height: 20};
const coveringWindow = new Actor({mapped: true, meta_window: {
    get_window_type: () => 1,
    get_frame_rect: () => frame,
}});
windowGroup.children = [background, desktop, coveringWindow, ...controls];
widget._restackControls();
const inputRects = () => [...tracked].map(({x, y, width, height}) => ({x, y, width, height}));
assert(JSON.stringify(inputRects()) === JSON.stringify([
    {x: 0, y: 0, width: 10, height: 20},
    {x: 40, y: 0, width: 10, height: 20},
]), 'X11 input must cover exposed parts of controls without intercepting application clicks');
Object.assign(frame, {x: 5, y: 5, width: 10, height: 10});
coveringWindow.emit('notify::allocation');
assert(JSON.stringify(inputRects().slice(0, 4)) === JSON.stringify([
    {x: 0, y: 0, width: 20, height: 5},
    {x: 0, y: 15, width: 20, height: 5},
    {x: 0, y: 5, width: 5, height: 10},
    {x: 15, y: 5, width: 5, height: 10},
]), 'A partially covered control must retain input on every exposed side');
frame.x = 0;
frame.y = 0;
frame.width = 20;
frame.height = 20;
coveringWindow.emit('notify::allocation');
assert(JSON.stringify(inputRects()) === JSON.stringify([{x: 30, y: 0, width: 20, height: 20}]),
    'Moving a window must update the X11 input regions');
coveringWindow.mapped = false;
coveringWindow.emit('notify::mapped');
assert(tracked.size === 2, 'Unmapping an application must restore input for both controls');
widget._dailyTab.visible = false;
widget._syncInputRegions();
assert(tracked.size === 1, 'Hidden controls must not reserve an X11 input region');
const icon = new Actor();
widget._addForecastTarget(icon, 'hourly', 'Clear sky', 'weather-clear');
const x11Target = widget._forecastTargets[0].actor;
Object.assign(x11Target, {x: 60, y: 0, width: 10, height: 10});
x11Target.emit('notify::allocation');
assert(tracked.size === 2, 'Forecast hover targets must reserve an X11 input region');
widget._setForecastMode('daily');
assert(tracked.size === 1, 'Switching forecasts must remove hidden targets from the input region');
widget._clearForecastTargets('hourly');
widget._setForecastMode('hourly');
widget._controlsReady = false;
for (const proxy of widget._inputRegions) {
    layoutManager.untrackChrome(proxy);
    proxy.destroy();
}
widget._inputRegions = [];
widget._windowSignals.clear();
widget._dailyTab.visible = true;
windowGroup.children = [background, application, ...controls];
wayland = true;

const hours = Array.from({length: 6}, (_, i) => ({
    time: `${String(i).padStart(2, '0')}:00`,
    temperature: `${i - 2}°`,
    tooltip: i === 1 ? 'Slight rain' : i === 2 ? 'Mainly clear' :
        i === 3 ? 'Heavy rain · Wind 25.1 mph' : 'Clear sky',
    icon: i === 1 ? 'weather-showers' : i === 2 ? 'weather-few-clouds-night' :
        i === 3 ? 'weather-windy' : 'weather-clear',
    accessibleName: 'Forecast',
}));
widget._updateHourly(hours);
assert(widget._hourly.children.length === 6, 'Expected six hourly forecast columns');
const rain = widget._hourly.children[1];
assert(rain.children[0].text === '01:00', 'Hour label is incorrect');
assert(rain.children[1].icon_name === 'weather-showers-symbolic', 'Forecast icon is incorrect');
assert(rain.children[2].text === '-1°', 'Forecast temperature is incorrect');
assert(widget._hourly.children[2].children[1].icon_name === 'weather-few-clouds-night-symbolic',
    'Mainly clear nighttime forecast must use the night icon');
assert(widget._hourly.children[3].children[1].icon_name === 'weather-windy-symbolic' &&
    widget._forecastTargets[3].actor.accessible_name === 'Heavy rain · Wind 25.1 mph',
    'Hourly wind above 25 mph must use the wind icon and explain it');
const hourlyTarget = widget._forecastTargets[1];
assert(hourlyTarget.actor.reactive && hourlyTarget.actor.visible, 'Hourly icon must have a hover target');
assert(windowGroup.children.indexOf(hourlyTarget.actor) < windowGroup.children.indexOf(application) &&
    windowGroup.children.indexOf(widget._tooltip) < windowGroup.children.indexOf(application),
    'Forecast targets and tooltip must remain below application windows');
Object.assign(hourlyTarget.icon, {x: 290, y: 40, width: 20, height: 20});
hourlyTarget.icon.emit('notify::allocation');
assert(hourlyTarget.actor.x === 290 && hourlyTarget.actor.y === 40 &&
    hourlyTarget.actor.width === 20 && hourlyTarget.actor.height === 20,
    'Hover target must follow the forecast icon allocation');
hourlyTarget.actor.hover = true;
hourlyTarget.actor.emit('notify::hover');
assert(widget._tooltip.visible && widget._tooltip.text === 'Slight rain' && widget._tooltip.x === 220,
    'Hourly tooltip must show the forecast and fit within the work area');
hourlyTarget.actor.hover = false;
hourlyTarget.actor.emit('notify::hover');
assert(!widget._tooltip.visible, 'Tooltip must hide when the pointer leaves');
hourlyTarget.actor.hover = true;
hourlyTarget.actor.emit('notify::hover');
widget._updateHourly(hours);
assert(widget._hourly.children.length === 6 && hourlyTarget.actor.destroyed && !widget._tooltip.visible &&
    widget._forecastTargets.length === 6, 'Refreshing must replace hover targets and hide stale tooltips');

const days = Array.from({length: 6}, (_, i) => ({
    time: `Day ${String(i + 1).padStart(2, '0')}`,
    high: `${i + 10}°`,
    low: `${i - 2}°`,
    tooltip: i === 1 ? 'Slight rain · Snowfall 0.5 in' :
        i === 2 ? 'Clear sky · Snowfall 1 in · Max wind 41 km/h' : 'Clear sky',
    icon: i === 1 ? 'weather-showers' : i === 2 ? 'weather-windy' : 'weather-clear',
    accessibleName: 'Forecast',
}));
widget._updateDaily(days);
assert(widget._daily.children.length === 6, 'Expected six daily forecast columns');
const rainyDay = widget._daily.children[1];
assert(rainyDay.children[0].text.includes('02'), 'Daily date label is incorrect');
assert(rainyDay.children[1].icon_name === 'weather-showers-symbolic', 'Daily icon is incorrect');
assert(rainyDay.children[2].text === '11°' && rainyDay.children[3].text === '-1°',
    'Daily high and low are incorrect');
assert(widget._daily.children[2].children[1].icon_name === 'weather-windy-symbolic' &&
    widget._forecastTargets[8].actor.accessible_name === 'Clear sky · Snowfall 1 in · Max wind 41 km/h',
    'Daily wind icon must use the daily maximum wind speed');
widget._weatherIcon = new Actor();
widget._currentIcon = 'weather-tornado';
widget._setColorIcons(true);
assert(widget._weatherIcon.icon_name === 'weather-tornado-large' &&
    widget._hourly.children[1].children[1].icon_name === 'weather-showers-small' &&
    widget._hourly.children[2].children[1].icon_name === 'weather-few-clouds-night-small' &&
    widget._hourly.children[3].children[1].icon_name === 'weather-windy-small' &&
    rainyDay.children[1].icon_name === 'weather-showers-small',
    'Enabling color icons must update current and forecast icons');
widget._setColorIcons(false);
assert(widget._weatherIcon.icon_name === 'weather-tornado-symbolic' &&
    widget._hourly.children[1].children[1].icon_name === 'weather-showers-symbolic' &&
    widget._hourly.children[2].children[1].icon_name === 'weather-few-clouds-night-symbolic' &&
    widget._hourly.children[3].children[1].icon_name === 'weather-windy-symbolic' &&
    rainyDay.children[1].icon_name === 'weather-showers-symbolic',
    'Disabling color icons must restore symbolic icons');
widget._setForecastMode('daily');
assert(widget._daily.visible && !widget._hourly.visible && widget._dailyTab.style_class.includes('selected'),
    'Daily tab did not switch views');
const dailyTarget = widget._forecastTargets.find(target => target.mode === 'daily' && target.icon === rainyDay.children[1]);
assert(dailyTarget.actor.visible && widget._forecastTargets.filter(target => target.mode === 'hourly')
    .every(target => !target.actor.visible), 'Only daily hover targets should be visible');
Object.assign(dailyTarget.actor, {x: 10, y: 5, width: 20, height: 20, hover: true});
dailyTarget.actor.emit('notify::hover');
assert(widget._tooltip.visible &&
    widget._tooltip.text === 'Slight rain · Snowfall 0.5 in' && widget._tooltip.y === 29,
    'Daily tooltip must show its forecast below an icon near the top edge');
const windyTarget = widget._forecastTargets[8];
windyTarget.actor.hover = true;
windyTarget.actor.emit('notify::hover');
assert(widget._tooltip.text === 'Clear sky · Snowfall 1 in · Max wind 41 km/h',
    'Windy daily tooltip must retain snowfall and maximum wind without sunrise or sunset');
widget._setForecastMode('hourly');
assert(!widget._tooltip.visible && !dailyTarget.actor.visible, 'Switching tabs must hide the daily tooltip');
widget._setForecastMode('daily');
widget._updateDaily(days);
assert(widget._daily.visible && widget._daily.children.length === 6 && dailyTarget.actor.destroyed &&
    widget._forecastTargets.length === 12, 'Refreshing must replace daily hover targets');
widget._setForecastMode('hourly');
assert(widget._hourly.visible && !widget._daily.visible && widget._hourlyTab.style_class.includes('selected'),
    'Hourly tab did not switch views');

widget.path = '/extension';
widget._enabled = true;
widget._precipitationAlert = null;
widget._location = new Actor();
widget._temperature = new Actor();
widget._conditions = new Actor();
widget._status = new Actor();
widget._stats = Object.fromEntries(['feelsLike', 'humidity', 'wind'].map(key =>
    [key, {caption: new Actor(), value: new Actor()}]));
widget._addForecastTarget(widget._weatherIcon, 'current', '', 'weather-clear');
const notifications = [];
widget._notifyAlert = (title, body) => notifications.push({title, body});
const weatherView = {
    location: 'City', temperature: '10°F', conditions: 'Slight rain', icon: 'weather-showers',
    currentTooltip: 'Sunrise 6:30 AM\nSunset 6:45 PM\nSnowfall today 0.5 in', status: 'Updated',
    feelsLike: {caption: 'FEELS LIKE', value: '9°'}, humidity: {caption: 'HUMIDITY', value: '50%'},
    wind: {caption: 'WIND TO NE', value: '5 mph'}, hourly: hours, daily: days,
    alertState: {location: 'City', sawDry: true, sawWet: false},
    alert: {title: 'Rain expected', body: 'Rain may start soon.'},
};
widget._refresh();
assert(processes[0].input === 'null', 'The backend must receive the current alert state');
processes[0].complete(weatherView);
assert(widget._temperature.text === '10°F' && widget._weatherIcon.icon_name === 'weather-showers-symbolic' &&
    widget._stats.wind.caption.text === 'WIND TO NE' && notifications[0].title === 'Rain expected',
    'A formatted backend view must be displayed and its alert delivered');
const currentTarget = widget._forecastTargets.find(target => target.mode === 'current');
currentTarget.actor.hover = true;
currentTarget.actor.emit('notify::hover');
assert(widget._tooltip.visible && widget._tooltip.text === weatherView.currentTooltip,
    'Current-weather tooltip must show today expected snowfall');
widget._refresh();
assert(JSON.parse(processes[1].input).sawDry, 'The next refresh must send the previous alert state');
widget._process = null;
processes[1].complete({...weatherView, temperature: 'outdated'});
assert(widget._temperature.text === '10°F', 'A stale backend response must not update the widget');
let refreshError = null;
widget._showError = error => { refreshError = error; };
widget._refresh();
processes[2].complete(new Error('Network unavailable'));
assert(refreshError?.message === 'Network unavailable' && widget._process === null,
    'An asynchronous backend failure must be reported and release the process');
assert(widget._retryId && GLib.MainContext.default().find_source_by_id(widget._retryId),
    'A failed update must schedule a retry');
GLib.MainContext.default().find_source_by_id(widget._retryId).set_ready_time(0);
GLib.MainContext.default().iteration(false);
assert(processes.length === 4 && widget._process === processes[3] && !widget._retryId,
    'The scheduled retry must start another backend');
processes[3].complete({...weatherView, temperature: 'recovered'});
assert(widget._temperature.text === 'recovered' && !widget._retryId,
    'A successful retry must display weather without scheduling another retry');
failCommunication = true;
widget._refresh();
assert(refreshError?.message === 'Communication failed' && processes[4].killed && widget._process === null,
    'A communication setup failure must stop the process and allow another refresh');
const retryId = widget._retryId;
assert(retryId, 'A subsequent failure must schedule a retry');
failCommunication = false;
widget._refresh();
assert(!GLib.MainContext.default().find_source_by_id(retryId) && !widget._retryId,
    'A refresh started before the retry must cancel the pending timer');
let monitorCancelled = false;
widget._settingsMonitor = {cancel: () => { monitorCancelled = true; }};
const temperature = widget._temperature;
widget._scheduleRetry();
const disableRetryId = widget._retryId;
wayland = false;
widget._controlsReady = true;
windowGroup.children[windowGroup.children.indexOf(application)] = coveringWindow;
widget._restackControls();
assert(tracked.size > 0 && coveringWindow.handlers.has('notify::allocation'),
    'X11 input regions and window listeners must be active before disabling');
widget.disable();
assert(monitorCancelled && processes[5].killed && widget._forecastTargets.length === 0 &&
    widget._widget === null && widget._temperature === null && widget._hourly === null &&
    widget._stats === null && widget._precipitationAlert === null &&
    tracked.size === 0 && coveringWindow.handlers.size === 0 &&
    !GLib.MainContext.default().find_source_by_id(disableRetryId),
    'Disabling must stop the backend and release forecast actors and state');
processes[5].complete({...weatherView, temperature: 'after disable'});
assert(temperature.text === 'recovered', 'A response after disable must not update the widget');

print('Forecast widget checks passed');
