import Gio from 'gi://Gio';
import System from 'system';
import {LEAGUES} from '../extension/sports-scores@local/scores.js';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const file = root.get_child('extension').get_child('sports-scores@local').get_child('widget.js');
const source = new TextDecoder().decode(file.load_contents(null)[1])
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
const assert = (condition, message) => {
    if (!condition)
        throw new Error(message);
};

class Actor {
    constructor(properties = {}) {
        Object.assign(this, properties);
        this.children = [];
    }
    add_child(child) {
        child.get_parent()?.remove_child(child);
        this.children.push(child);
        child.parent = this;
    }
    insert_child_above(child, sibling) {
        child.get_parent()?.remove_child(child);
        this.children.splice(this.children.indexOf(sibling) + 1, 0, child);
        child.parent = this;
    }
    remove_child(child) {
        this.children.splice(this.children.indexOf(child), 1);
        child.parent = null;
    }
    get_parent() { return this.parent ?? null; }
    get_children() { return [...this.children]; }
    get_preferred_height() {
        let ancestor = this;
        while (ancestor.parent)
            ancestor = ancestor.parent;
        if (ancestor !== main.layoutManager._backgroundGroup || this.visible === false)
            return [0, 0];
        const heights = this.children.map(child => child.get_preferred_height()[1]);
        const spacing = this.style_class === 'sports-scores' ? 12 :
            this.style_class === 'sports-scores-section' ? 4 : 0;
        const padding = this.style_class === 'sports-scores' ? 12 :
            this.style_class === 'sports-scores-section' ? 16 : 0;
        const height = this.naturalHeight ?? (heights.length ?
            (this.vertical ? heights.reduce((sum, value) => sum + value, 0) +
                spacing * (heights.length - 1) : Math.max(...heights)) + padding : 10);
        return [height, height];
    }
    get_theme_node() {
        return {get_padding: () => 5, get_border_width: () => 1};
    }
    hide() { this.visible = false; }
    destroy() {
        this.parent?.remove_child(this);
        this.destroyed = true;
        [...this.children].forEach(child => child.destroy());
        this.onDestroy?.();
    }
    connect(signal, callback) {
        if (signal === 'destroy')
            this.onDestroy = callback;
        else
            this[signal] = callback;
    }
    get_context() {
        const calls = [];
        this.drawn = calls;
        return new Proxy({}, {get: () => () => calls.push(true)});
    }
    set_position(x, y) { Object.assign(this, {x, y}); }
}
class Settings {
    constructor() {
        this.teams = ['Chicago Bears', 'Chicago Cubs'];
        this.handlers = new Map();
    }
    get_strv() { return [...this.teams]; }
    set_strv(key, teams) {
        this.teams = teams;
        for (const [signal, callback] of this.handlers.values())
            if (signal === `changed::${key}`)
                callback();
    }
    connect(signal, callback) {
        const id = this.handlers.size + 1;
        this.handlers.set(id, [signal, callback]);
        return id;
    }
    disconnect(id) { this.handlers.delete(id); }
}
const settings = new Settings();
const signalObject = {connect: () => 1, disconnect: () => {}};
const main = {
    uiGroup: new Actor(),
    layoutManager: {...signalObject, primaryMonitor: {}, primaryIndex: 0, monitors: [{}],
        _backgroundGroup: new Actor()},
};
const shellGlobal = {
    display: signalObject,
    workspace_manager: {get_active_workspace: () => ({
        get_work_area_for_monitor: index => ({x: index * 1000, y: 50, height: 900}),
    })},
};
class Menu {
    constructor(source) { this.source = source; this.actor = new Actor(); }
    addAction(label, callback) { this.action = {label, callback}; }
    toggle() { this.open = !this.open; }
    destroy() { this.destroyed = true; this.actor.destroy(); }
}
class MenuManager { addMenu(menu) { this.menu = menu; } }
const Widget = new Function(
    'Clutter', 'Gio', 'GLib', 'St', 'Extension', 'Main', 'PopupMenu', 'LEAGUES', 'global', source)(
    {ActorAlign: {CENTER: 0}, EVENT_PROPAGATE: false, EVENT_STOP: true},
    {BytesIcon: {new: bytes => ({bytes})}}, {source_remove: () => {}},
    {BoxLayout: Actor, Label: Actor, Icon: Actor, Bin: Actor, DrawingArea: Actor, Widget: Actor,
        Side: {TOP: 0, LEFT: 1, BOTTOM: 2}},
    class {
        getSettings() { return settings; }
        openPreferences() { this.preferencesOpened = true; }
    }, main, {PopupMenu: Menu, PopupMenuManager: MenuManager}, LEAGUES, shellGlobal);

class TestWidget extends Widget {
    _startBackend() { this.started = (this.started ?? 0) + 1; }
    _stopBackend() { this.stopped = (this.stopped ?? 0) + 1; }
    _request(url, callback) { this.requests.push({url, callback}); }
    enable() { this.requests = []; super.enable(); }
}

const widget = new TestWidget();
widget.enable();
assert(widget.started === 1 && widget._widget.x === 24 && widget._widget.y === 74,
    'Enabling should start the backend and position the widget on the primary monitor');
main.layoutManager.monitors = [{}, {}];
widget._position();
assert(widget._widget.x === 1024, 'Widget should move to a secondary monitor');
main.layoutManager.monitors = [{}];
widget._position();
const menu = widget._menu;
assert(widget._widget['button-press-event'](widget._widget, {get_button: () => 3}) && menu.open,
    'Right click should open the settings menu');
menu.action.callback();
assert(widget.preferencesOpened, 'The settings menu should open preferences');

const game = {
    away: {abbreviation: 'GB', logo: 'https://a.espncdn.com/gb.png', score: '14'},
    home: {abbreviation: 'CHI', logo: null, score: '17'},
    status: 'Q2',
    situation: {kind: 'football', downDistance: '2nd & 7', spot: 'GB 18', possession: 'CHI', redZone: true},
    atBat: null,
    details: ['A long play', 'wrapped by the backend'],
};
widget._showBackendView({league: 'NFL', results: [game], error: false, preview: false});
const firstCard = widget._sections.NFL.children[1];
assert(firstCard.children[0].children[1].text === 'GB' && firstCard.children[1].children.length === 5 &&
    firstCard.children[4].children[0].text === '2nd & 7' &&
    firstCard.children.at(-1).text === 'wrapped by the backend',
    'Formatted NFL views should render possession, situation and pre-wrapped details');
const logo = firstCard.children[0].children[0];
assert(widget.requests.length === 1, 'A logo should be fetched once');
widget.requests[0].callback(null, {bytes: true});
assert(logo.gicon, 'The logo response should update its icon');
widget._showBackendView({league: 'NFL', results: [game], error: false, preview: false});
assert(firstCard.destroyed && widget.requests.length === 1,
    'Replacing a view must destroy old actors and reuse the bounded logo cache');
widget._showBackendView({league: 'NFL', results: null, error: true, preview: false});
assert(widget._sections.NFL.children.at(-1).text.includes('previous scores'),
    'A backend failure should keep the last displayed data and show an error');

const baseball = {
    away: {abbreviation: 'CHC', score: '2'}, home: {abbreviation: 'OTH', score: '0'},
    status: 'Bottom 7th', situation: {kind: 'baseball', bases: [false, true, false],
        balls: 0, strikes: 1, outs: 2},
    atBat: ['AB: Batter · P: Pitcher'], details: ['Last play'],
};
widget._showBackendView({league: 'MLB', results: [baseball], error: false, preview: true});
assert(widget._sections.MLB.children[0].text === 'MLB - PREVIEW' &&
    widget._sections.MLB.children[1].children.at(-1).text === 'Last play',
    'Formatted preview and live MLB data must render');
widget._showBackendView({league: 'PGA', error: false, preview: false, results: [{
    name: 'Tournament', status: 'Round 1',
    leaders: Array.from({length: 10}, (_, index) =>
        ({name: `Player ${index + 1}`, score: '-1', thru: 'Thru 3'})),
}]});
assert(widget._sections.PGA.children[1].children.length === 12 &&
    widget._sections.PGA.children[1].children[2].children[1].text === 'Thru 3' &&
    widget._sections.PGA.children[1].children[11].children[0].text === 'Player 10',
    'All ten leaderboard entries and their labels must be rendered as formatted by the backend');
let invalid = false;
try {
    widget._showBackendView({league: 'NFL', results: [{}], error: false, preview: false});
} catch (error) {
    invalid = error.message.includes('invalid sports view');
}
assert(invalid, 'Malformed backend data must be rejected');

widget._showBackendView({league: 'MLB', results: [], error: false, preview: false});
widget._showBackendView({league: 'NFL', results: Array(5).fill(game), error: false, preview: false});
for (const card of widget._sectionItems.NFL.slice(1))
    card.naturalHeight = 90;
widget._sectionItems.PGA[1].naturalHeight = 100;
widget._availableHeight = Infinity;
widget._layout();
const stackedHeight = widget._widget.get_preferred_height(-1)[1];
widget._availableHeight = stackedHeight;
widget._layout();
assert(widget._widget.vertical, 'A layout that fits exactly should remain stacked');
widget._availableHeight = stackedHeight - 1;
widget._layout();
assert(!widget._widget.vertical, 'Styled padding and spacing must count toward overflow');

widget._availableHeight = 250;
widget._layout();
const columns = widget._widget.get_children();
assert(!widget._widget.vertical && columns.length === 4 &&
    columns.map(section => section.children[0].text).join(',') === 'NFL,NFL,NFL,PGA' &&
    columns.slice(0, 3).map(section => section.children.length).join(',') === '3,3,2' &&
    widget._widget.get_preferred_height(-1)[1] <= widget._availableHeight,
    'Oversized sports must split between cards with repeated headings and fit within the work area');
widget._sectionItems.NFL[1].naturalHeight = 300;
widget._layout();
assert(widget._widget.children[0].children.length === 2 &&
    widget._widget.children[0].children[1] === widget._sectionItems.NFL[1],
    'A card taller than the work area must remain intact without an empty column');
widget._sectionItems.NFL[1].naturalHeight = 90;
widget._availableHeight = Infinity;
widget._layout();
assert(widget._widget.vertical && widget._widget.children.length === 2 &&
    widget._sections.NFL.children.length === 6,
    'Increasing the available height must restore the original stacked sections');
settings.set_strv('teams', ['Green Bay Packers']);
assert(widget.stopped === 1 && widget.started === 2 && !widget._sections.MLB.visible,
    'Changing teams must restart the backend and clear deselected views');
widget.disable();
assert(menu.destroyed && widget._widget === null && widget._logos.size === 0 &&
    Object.keys(widget._views).length === 0, 'Disabling must release view and actor references');

const preferenceSource = new TextDecoder().decode(root.get_child('extension')
    .get_child('sports-scores@local').get_child('prefs.js').load_contents(null)[1])
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
class Group extends Actor { add(child) { this.add_child(child); } }
const Preferences = new Function('Adw', 'ExtensionPreferences', 'LEAGUES', preferenceSource)(
    {PreferencesPage: Group, PreferencesGroup: Group, SwitchRow: Actor},
    class { getSettings() { return settings; } }, LEAGUES);
const window = new Group();
new Preferences().fillPreferencesWindow(window);
const groups = window.children[0].children;
assert(groups.length === 2 && groups[0].children.length === 32 && groups[1].children.length === 30,
    'Preferences should list all NFL and MLB teams');
const cubs = groups[1].children.find(row => row.title === 'Chicago Cubs');
cubs.active = true;
cubs['notify::active']();
assert(settings.teams.includes('Chicago Cubs') && settings.teams.includes('Green Bay Packers'),
    'Changing a team selection must preserve other selections');
print('Sports extension lifecycle checks passed');
