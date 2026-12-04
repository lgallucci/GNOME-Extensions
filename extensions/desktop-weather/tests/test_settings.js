import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {configPath, ensureConfigDirectory, loadSettings, saveSettings} from '../extension/desktop-weather@local/settings.js';

const assert = (condition, message) => {
    if (!condition)
        throw new Error(message);
};
const directory = GLib.dir_make_tmp('desktop-weather-settings-XXXXXX');
const previousConfigHome = GLib.getenv('XDG_CONFIG_HOME');
GLib.setenv('XDG_CONFIG_HOME', directory, true);
const extensionDir = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent()
    .get_child('extension').get_child('desktop-weather@local');
const sourceFor = name => {
    const [, bytes] = extensionDir.get_child(name).load_contents(null);
    return new TextDecoder().decode(bytes)
        .replace(/^import .*;$/gm, '')
        .replace('export default class', 'return class');
};

class Row {
    constructor(properties = {}) {
        Object.assign(this, properties);
        this.rows = [];
    }

    add(row) { this.rows.push(row); }
    add_suffix(row) { this.rows.push(row); }
    connect(_signal, callback) { this.clicked = callback; }
}

const Preferences = new Function('Adw', 'Gtk', 'ExtensionPreferences', 'loadSettings', 'saveSettings',
    sourceFor('prefs.js'))(
    {PreferencesPage: Row, PreferencesGroup: Row, EntryRow: Row, ComboRow: Row, SwitchRow: Row, ActionRow: Row},
    {StringList: {new: values => values}, Button: Row, Align: {CENTER: 0}},
    class {}, loadSettings, saveSettings);
const Widget = new Function('Gio', 'GLib', 'Extension', 'configPath', 'ensureConfigDirectory', 'loadSettings',
    sourceFor('widget.js'))(Gio, GLib, class {}, configPath, ensureConfigDirectory, loadSettings);
let launch;
let notification;
const launcherGio = {
    DBusCallFlags: {NONE: 0},
    DBus: {session: {call: (...args) => { launch = args; }}},
};
const Launcher = new Function('Gio', 'GLib', 'Extension', 'Main', sourceFor('widget.js'))(
    launcherGio, GLib, class {}, {notifyError: (...args) => { notification = args; }});
const wait = milliseconds => new Promise(resolve => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    });
});

try {
    const launcher = new Launcher();
    launcher.uuid = 'desktop-weather@local';
    launcher._openPreferences();
    assert(launch[0] === 'org.gnome.Shell.Extensions' &&
        launch[3] === 'OpenExtensionPrefs' &&
        launch[4].deep_unpack()[0] === launcher.uuid,
    'Gear button should request the GNOME preferences service directly');
    launch[9]({call_finish: () => { throw new Error('Service unavailable'); }}, {});
    assert(notification[1] === 'Service unavailable', 'Launch errors should be reported');

    assert(loadSettings().city === 'London, United Kingdom', 'Missing settings should use defaults');
    const widget = new Widget();
    widget._settings = loadSettings();
    widget._setColorIcons = enabled => { widget.colorIcons = enabled; };
    widget._refresh = () => { widget.refreshes = (widget.refreshes ?? 0) + 1; };
    widget._showError = error => { widget.error = error.message; };
    let terminated = false;
    widget._process = {force_exit: () => { terminated = true; }};
    widget._watchSettings();
    assert(widget._settingsMonitor, 'Settings monitor should start');

    const window = new Row();
    window.close = () => { window.closed = true; };
    new Preferences().fillPreferencesWindow(window);
    const [city, unit, colorIcons, status, saveRow] = window.rows[0].rows[0].rows;
    assert(city.text === 'London, United Kingdom' && unit.selected === 0 && !colorIcons.active,
        'Preferences should display current settings');
    city.text = 'X';
    saveRow.rows[0].clicked();
    assert(status.visible && !window.closed && !GLib.file_test(configPath(), GLib.FileTest.EXISTS),
        'Invalid city should report an error without saving or closing');
    city.text = ' Chicago, Illinois ';
    unit.selected = 1;
    colorIcons.active = true;
    saveRow.rows[0].clicked();
    assert(window.closed && !status.visible, 'Successful save should close preferences');
    assert(loadSettings().city === 'Chicago, Illinois' && loadSettings().unit === 'fahrenheit' &&
        loadSettings().colorIcons, 'Preferences should save all settings');
    await wait(600);
    assert(terminated && widget.refreshes === 1 && widget.colorIcons,
        'Saving should update icons and restart the weather refresh once');
    saveSettings(loadSettings());
    await wait(600);
    assert(widget.refreshes === 1, 'Unchanged settings should not restart the backend');

    GLib.file_set_contents(configPath(), '{"city":"X","unit":"celsius"}');
    await wait(600);
    assert(widget.error?.includes('City must contain') && widget.refreshes === 1,
        'Invalid external changes should be reported without refreshing');
    saveSettings({city: 'Chicago, Illinois', unit: 'fahrenheit', colorIcons: true});
    await wait(600);
    assert(widget.refreshes === 2, 'Restoring the previous settings should recover from an error');
    saveSettings({city: 'Paris', unit: 'celsius', colorIcons: false});
    await wait(600);
    assert(widget.refreshes === 3 && !widget.colorIcons, 'An external change should refresh');
    widget._settingsMonitor.cancel();
    if (widget._settingsChangeId)
        GLib.source_remove(widget._settingsChangeId);
    print('Weather settings checks passed');
} finally {
    if (previousConfigHome === null)
        GLib.unsetenv('XDG_CONFIG_HOME');
    else
        GLib.setenv('XDG_CONFIG_HOME', previousConfigHome, true);
    const config = Gio.File.new_for_path(GLib.build_filenamev([directory, 'desktop-weather', 'config.json']));
    if (config.query_exists(null))
        config.delete(null);
    const configDirectory = config.get_parent();
    if (configDirectory.query_exists(null))
        configDirectory.delete(null);
    Gio.File.new_for_path(directory).delete(null);
}
