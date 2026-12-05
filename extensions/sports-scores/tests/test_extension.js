import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {LEAGUES, MLB_PREVIEW_DATA, NFL_PREVIEW_DATA, PGA_PREVIEW_DATA, attachLive, compactSchedule, golfScores, lastPlayText, mlbLive, pendingTeams, recentGames, scheduleExtras, teamScores, withNextGames, wrapLines} from '../extension/sports-scores@local/scores.js';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const file = root.get_child('extension').get_child('sports-scores@local').get_child('widget.js');
const [, bytes] = file.load_contents(null);
const source = new TextDecoder().decode(bytes)
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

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
    remove_child(child) {
        this.children.splice(this.children.indexOf(child), 1);
        child.parent = null;
    }
    get_parent() { return this.parent ?? null; }
    get_children() { return [...this.children]; }
    get_preferred_height() {
        const height = this.naturalHeight ?? (this.vertical ?
            this.children.reduce((sum, child) => sum + child.get_preferred_height()[1], 0) :
            Math.max(0, ...this.children.map(child => child.get_preferred_height()[1])));
        return [height, height];
    }
    hide() { this.visible = false; }
    destroy_all_children() { [...this.children].forEach(child => child.destroy()); }
    destroy() {
        this.parent?.remove_child(this);
        this.destroyed = true;
        this.destroy_all_children();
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
        return new Proxy({}, {get: (target, name) => () => { calls.push(name); }});
    }
    set_position(x, y) { Object.assign(this, {x, y}); }
}
class Session {
    constructor() { this.requests = []; }
    send_and_read_async(message, priority, cancellable, callback) {
        this.requests.push({message, callback});
    }
    send_and_read_finish(result) {
        if (result instanceof Error)
            throw result;
        return {get_data: () => new TextEncoder().encode(JSON.stringify(result))};
    }
    abort() {}
}
const soup = {
    Session,
    Message: {new: (method, url) => ({url, get_status: () => 200})},
    Status: {OK: 200},
};
class Settings {
    constructor(teams = ['Chicago Bears', 'Chicago Cubs', 'Chicago White Sox']) {
        this.teams = teams;
        this.handlers = new Map();
        this.nextHandler = 1;
    }
    get_strv() { return [...this.teams]; }
    set_strv(key, teams) {
        this.teams = [...teams];
        for (const {signal, callback} of this.handlers.values()) {
            if (signal === `changed::${key}`)
                callback();
        }
    }
    connect(signal, callback) {
        const id = this.nextHandler++;
        this.handlers.set(id, {signal, callback});
        return id;
    }
    disconnect(id) { this.handlers.delete(id); }
}
const signalObject = {connect: () => 1, disconnect: () => {}};
class Menu {
    constructor(source, alignment, side) {
        this.source = source;
        this.side = side;
        this.actor = new Actor();
    }
    addAction(label, callback) { this.action = {label, callback}; }
    toggle() { this.open = !this.open; }
    destroy() { this.destroyed = true; this.actor.destroy(); }
}
class MenuManager {
    addMenu(menu) { this.menu = menu; }
}
const main = {
    uiGroup: new Actor(),
    layoutManager: {
        ...signalObject,
        primaryMonitor: {},
        primaryIndex: 0,
        monitors: [{}],
        _backgroundGroup: new Actor(),
    },
};
const shellGlobal = {
    display: signalObject,
    workspace_manager: {get_active_workspace: () => ({
        get_work_area_for_monitor: index => ({x: index * 1000, y: 50, height: 900}),
    })},
};
const timers = {
    PRIORITY_DEFAULT: 0,
    SOURCE_CONTINUE: true,
    timeout_add_seconds: () => 1,
    source_remove: () => {},
    build_filenamev: parts => parts.join('/'),
};
const backendProcesses = [];
class BackendProcess {
    constructor(args) {
        this.args = args;
        backendProcesses.push(this);
    }
    communicate_async(input, cancellable, callback) { this.callback = callback; }
    communicate_finish(result) {
        return [true, {get_data: () => new TextEncoder().encode(result.output ?? '')},
            {get_data: () => new TextEncoder().encode(result.error ?? '')}];
    }
    get_successful() { return this.success; }
    get_if_exited() { return true; }
    get_exit_status() { return 1; }
    force_exit() { this.killed = true; }
    complete(output = '', error = '') {
        this.success = !error;
        this.callback(this, {output, error});
    }
}
const cancellables = {
    Subprocess: {new: args => new BackendProcess(args)},
    SubprocessFlags: {STDOUT_PIPE: 1, STDERR_PIPE: 2},
    BytesIcon: {new: bytes => ({bytes})},
};
const makeExtension = (leagues, teams, nativeRequests = false) => {
    const settings = new Settings(teams);
    const Widget = new Function(
        'Clutter', 'Gio', 'GLib', 'Soup', 'St', 'Extension', 'Main', 'PopupMenu',
        'LEAGUES', 'attachLive', 'compactSchedule', 'lastPlayText', 'mlbLive', 'golfScores', 'teamScores', 'pendingTeams', 'recentGames', 'scheduleExtras', 'withNextGames', 'wrapLines', 'global', source)(
        {ActorAlign: {CENTER: 0}, EVENT_PROPAGATE: false, EVENT_STOP: true}, cancellables, timers, soup,
        {BoxLayout: Actor, Label: Actor, Icon: Actor, Bin: Actor, DrawingArea: Actor, Widget: Actor,
            Side: {LEFT: 1}},
        class {
            getSettings(schema) {
                assert(schema === 'org.gnome.shell.extensions.sports-scores',
                    'Settings must use an explicit schema when extension metadata is cached');
                return settings;
            }
            openPreferences() { this.preferencesOpened = true; }
        }, main, {PopupMenu: Menu, PopupMenuManager: MenuManager},
        leagues, attachLive, compactSchedule, lastPlayText, mlbLive, golfScores, teamScores, pendingTeams, recentGames, scheduleExtras, withNextGames, wrapLines, shellGlobal);
    if (nativeRequests)
        return Widget;
    return class extends Widget {
        enable() {
            this._session = new Session();
            super.enable();
        }
        _request(url, callback) {
            const session = this._session;
            session.send_and_read_async({url}, 0, null, (source, result) => {
                if (!this._enabled || this._session !== session)
                    return;
                let bytes;
                let error;
                try {
                    bytes = source.send_and_read_finish(result);
                } catch (caught) {
                    error = caught;
                }
                callback(error, bytes);
            });
        }
    };
};

const Extension = makeExtension({
    ...LEAGUES,
    NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
});
const extension = new Extension();
extension.enable();
assert(extension._widget.x === 24 && extension._widget.y === 74,
    'Without a secondary monitor the ticker should use the primary monitor');
main.layoutManager.monitors = [{}, {}, {}];
main.layoutManager.primaryIndex = 1;
extension._position();
assert(extension._widget.x === 24 && extension._widget.y === 74,
    'The ticker should use the first secondary monitor, not the primary');
main.layoutManager.primaryIndex = 0;
extension._position();
assert(extension._widget.x === 1024 && extension._widget.y === 74,
    'The ticker should reposition when the monitor configuration changes');
main.layoutManager.monitors = [{}];
extension._position();
assert(extension._widget.x === 24 && extension._widget.y === 74,
    'The ticker should return to the primary monitor when the secondary is disconnected');
const menu = extension._menu;
assert(extension._widget.reactive && menu.source === extension._widget &&
    extension._menuManager.menu === menu && menu.action.label === 'Settings',
    'The ticker should have a settings context menu');
assert(extension._widget['button-press-event'](extension._widget, {get_button: () => 1}) === false &&
    !menu.open, 'A left click should not open the menu');
assert(extension._widget['button-press-event'](extension._widget, {get_button: () => 3}) === true &&
    menu.open, 'A right click should open the menu');
menu.action.callback();
assert(extension.preferencesOpened, 'The settings action should open extension preferences');
assert(extension._widget.vertical && extension._widget.children.length === 3,
    'Sports sections should be stacked vertically');
extension._availableHeight = 180;
extension._sectionItems.NFL[1].naturalHeight = 90;
extension._sectionItems.NFL.push(new Actor({naturalHeight: 90}));
extension._layout();
assert(!extension._widget.vertical && extension._widget.children.length === 4 &&
    extension._sections.NFL.children.length === 2,
    'Content exceeding the screen height should flow into columns to the right');
extension._availableHeight = 900;
extension._layout();
assert(extension._widget.vertical && extension._widget.children.length === 3 &&
    extension._sections.NFL.children.length === 3,
    'Content should return to a single column when it fits the screen');
const firstSession = extension._session;
assert(firstSession.requests.length === 3, 'Each league should start one request');
extension._refresh();
assert(firstSession.requests.length === 3, 'Refresh should not overlap pending requests');
const lastRequest = (session, url) =>
    session.requests.findLast(item => item.message.url === url);
lastRequest(firstSession, LEAGUES.NFL.url).callback(firstSession, {events: []});
assert(!extension._sections.NFL.visible && extension._widget.visible,
    'An empty scoreboard should hide its sport until a next game is known');
const bearsSchedule = LEAGUES.NFL.schedules['Chicago Bears'];
lastRequest(firstSession, bearsSchedule).callback(firstSession, {events: [{
    id: '9', date: new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString(), shortName: 'JAX @ CHI',
    unused: 'large response field',
    competitions: [{
        status: {type: {state: 'pre', shortDetail: '12/6 - 1:00 PM EST'}},
        competitors: [{homeAway: 'home', team: {}}, {homeAway: 'away', team: {}}],
    }],
}]});
assert(!('unused' in extension._schedules.get(bearsSchedule).data.events[0]),
    'Schedule cache should not retain unused response fields');
const nextCard = extension._sections.NFL.children[1];
assert(extension._sections.NFL.visible && nextCard.children[0].text === 'Next:' && nextCard.children[2].text === 'JAX' &&
    nextCard.children[5].text === 'CHI' && nextCard.children.length === 7,
    'A team without a game today should show its next scheduled game');
extension._refresh();
lastRequest(firstSession, LEAGUES.NFL.url).callback(firstSession, {events: []});
assert(firstSession.requests.filter(item => item.message.url === bearsSchedule).length === 1 &&
    extension._sections.NFL.children[1].children[0].text === 'Next:',
    'A recently loaded schedule should be reused');
extension._refresh();
lastRequest(firstSession, LEAGUES.NFL.url).callback(firstSession, new Error('test network error'));
assert(extension._sections.NFL.children[1].children[0].text === 'Next:' &&
    extension._sections.NFL.children[2].text.includes('previous scores'),
    'A failed refresh should retain the last successful result');
const expiredDate = new Date();
expiredDate.setHours(0, 0, 0, 0);
expiredDate.setDate(expiredDate.getDate() - 2);
extension._render('NFL', [{
    state: 'post', date: expiredDate.toISOString(),
    away: {abbreviation: 'CHI', score: '7'}, home: {abbreviation: 'OTH', score: '3'},
    status: 'Final',
}], true);
assert(extension._sections.NFL.children.length === 2 &&
    extension._sections.NFL.children[1].text === 'Update failed',
    'Expired cached finals must not reappear after an update failure');
const game = {events: [{competitions: [{
    status: {type: {state: 'in', shortDetail: 'Q2'}},
    competitors: [
        {homeAway: 'away', team: {
            displayName: 'Chicago Bears', abbreviation: 'CHI',
            logo: 'https://a.espncdn.com/bears.png',
        }, score: '7'},
        {homeAway: 'home', team: {displayName: 'Other', abbreviation: 'OTH'}, score: '3'},
    ],
}]}]};
extension._refresh();
lastRequest(firstSession, LEAGUES.NFL.url).callback(firstSession, game);
const section = extension._sections.NFL;
const matchup = section.children[1];
const logo = matchup.children[0].children[0];
assert(section.visible && matchup.children[0].children[1].text === 'CHI' &&
    matchup.children[0].children[2].text === 'AWAY' &&
    matchup.children[0].children[3].child.text === '7' &&
    matchup.children[1].children[1].text === 'OTH' &&
    matchup.children[1].children[2].text === 'HOME' &&
    matchup.children[1].children[3].child.text === '3' && matchup.children[2].text === 'Q2',
    'A game should render separate away and home score rows and a status');
assert(logo.icon_name === 'image-missing-symbolic', 'A missing logo should have a placeholder');
const logoRequest = lastRequest(firstSession, 'https://a.espncdn.com/bears.png');
assert(logoRequest, 'A team logo should be requested');
logoRequest.callback(firstSession, {image: true});
assert(logo.gicon !== undefined, 'A successful logo request should update the icon');
const requestCount = firstSession.requests.length;
extension._render('NFL', extension._results.NFL);
assert(firstSession.requests.length === requestCount &&
    extension._sections.NFL.children[1].children[0].children[0].gicon !== undefined,
    'A cached logo should be reused when results are rendered again');
extension._render('NFL', extension._results.NFL, true);
const updatedSection = extension._sections.NFL;
assert(updatedSection.visible && updatedSection.children[1].children[0].children[3].child.text === '7' &&
    updatedSection.children[2].text.includes('previous scores'),
    'A failed refresh should retain the last nonempty result and show an error');
const waitingIcon = new Actor();
const anotherIcon = new Actor();
extension._loadLogo('https://a.espncdn.com/other.png', waitingIcon);
extension._loadLogo('https://a.espncdn.com/other.png', anotherIcon);
assert(firstSession.requests.length === requestCount + 1, 'Concurrent logo requests should be shared');
waitingIcon.destroy();
lastRequest(firstSession, 'https://a.espncdn.com/other.png').callback(firstSession, new Error('test logo error'));
assert(!waitingIcon.gicon && !anotherIcon.gicon, 'A failed logo should retain the placeholder');
extension._loadLogo('https://a.espncdn.com/other.png', anotherIcon);
assert(firstSession.requests.length === requestCount + 2, 'A failed logo should be retried on a later render');
const destroyedIcon = new Actor();
extension._loadLogo('https://a.espncdn.com/other.png', destroyedIcon);
destroyedIcon.destroy();
lastRequest(firstSession, 'https://a.espncdn.com/other.png').callback(firstSession, {image: true});
assert(anotherIcon.gicon !== undefined && destroyedIcon.gicon === undefined,
    'A completed shared request should update only surviving icons');
extension._loadLogo('https://example.com/logo.png', new Actor());
assert(firstSession.requests.length === requestCount + 2, 'Logos from unexpected hosts should not be fetched');
firstSession.requests[2].callback(firstSession, {events: [{
    name: 'Upcoming', competitions: [{status: {type: {state: 'pre'}}}],
}]});
assert(!extension._sections.PGA.visible, 'A scheduled PGA event should hide its tile');
extension._refresh();
const pgaRequest = firstSession.requests.findLast(request => request.message.url === LEAGUES.PGA.url);
pgaRequest.callback(firstSession, {events: [{
    name: 'Tournament', competitions: [{
        status: {type: {state: 'in', shortDetail: 'Round 1'}},
        competitors: [{athlete: {displayName: 'Player'}, score: '-1'}],
    }],
}]});
assert(extension._sections.PGA.visible &&
    extension._sections.PGA.children[1].children[2].children[1].child.text === '-1',
    'The PGA tile should reappear once leaderboard scores are available');
for (const name of ['NFL', 'MLB', 'PGA'])
    extension._render(name, []);
assert(!extension._widget.visible, 'The widget should hide when all sports are empty');
extension._render('PGA', [{
    name: 'Tournament', status: 'Final', leaders: [{name: 'Player', score: '-5'}],
}]);
const golfCard = extension._sections.PGA.children[1];
assert(extension._widget.visible && extension._sections.PGA.visible &&
    golfCard.children[0].text === 'Tournament' && golfCard.children[1].text === 'Final' &&
    golfCard.children[2].children[0].text === 'Player' &&
    golfCard.children[2].children[1].child.text === '-5',
    'The golf ticker should show the event, player, and score');
extension._render('NFL', [{
    away: {abbreviation: 'CHI', score: null},
    home: {abbreviation: 'OTH', score: null},
    status: 'Dec 1, 7:00 PM',
}]);
const upcomingCard = extension._sections.NFL.children[1];
assert(upcomingCard.children.length === 6 && upcomingCard.children[1].text === 'CHI' &&
    upcomingCard.children[4].text === 'OTH' && upcomingCard.children[5].text === 'Dec 1, 7:00 PM',
    'Upcoming games should fit on one line without placeholder scores');
extension.disable();
assert(menu.destroyed && menu.actor.destroyed, 'Disabling should remove the context menu');
assert(extension._schedules.size === 0 && extension._logos.size === 0 &&
    Object.keys(extension._results).length === 0,
    'Disabling should release cached response data');
extension.enable();
firstSession.requests[1].callback(firstSession, {events: []});
assert(extension._sections.MLB.children[1].text === 'Loading scores...',
    'An old callback must not modify a newly enabled widget');
extension._session.requests[1].callback(extension._session, new Error('test first update error'));
assert(extension._sections.MLB.children.length === 2 &&
    extension._sections.MLB.children[1].text === 'Update failed',
    'A failed first update should not appear to be an empty scoreboard');
extension.disable();

const SelectionExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
}, ['Chicago Cubs']);
const selection = new SelectionExtension();
selection.enable();
assert(!selection._session.requests.some(request => request.message.url === LEAGUES.NFL.url) &&
    selection._session.requests.some(request => request.message.url === LEAGUES.MLB.url),
    'Only selected teams should trigger their league scoreboard');
selection._settings.set_strv('teams', ['Green Bay Packers']);
assert(!selection._sections.MLB.visible &&
    selection._session.requests.some(request => request.message.url === LEAGUES.NFL.url),
    'Changing teams should hide unselected leagues and load the selected league');
lastRequest(selection._session, LEAGUES.NFL.url).callback(selection._session, {events: []});
assert(lastRequest(selection._session, LEAGUES.NFL.schedules['Green Bay Packers']),
    'A newly selected team should load its schedule');
selection._schedules.set(LEAGUES.NFL.schedules['Green Bay Packers'], {time: 0, data: {events: []}});
selection._refresh();
assert(selection._schedules.size === 0, 'Expired schedule responses should be released');
selection._schedules.set(LEAGUES.NFL.schedules['Green Bay Packers'], {time: Date.now(), data: {events: []}});
selection._settings.set_strv('teams', []);
lastRequest(selection._session, LEAGUES.NFL.schedules['Green Bay Packers'])
    .callback(selection._session, {events: []});
assert(selection._schedules.size === 0, 'Schedules for deselected teams should be released');
for (let i = 0; i < 128; i++)
    selection._logos.set(`old-${i}`, {bytes: {}, icons: new Set()});
selection._loadLogo('https://a.espncdn.com/new.png', new Actor());
lastRequest(selection._session, 'https://a.espncdn.com/new.png')
    .callback(selection._session, {image: true});
assert(selection._logos.size === 128 && !selection._logos.has('old-0'),
    'Completed logo cache entries should be bounded and old entries evicted');
selection.disable();

const OffseasonExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
}, ['Chicago Cubs']);
const offseason = new OffseasonExtension();
offseason.enable();
const offseasonSession = offseason._session;
const distantDate = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
lastRequest(offseasonSession, LEAGUES.MLB.url).callback(offseasonSession, {events: [{
    id: 'spring', date: distantDate, competitions: [{
        status: {type: {state: 'pre', shortDetail: 'TBD'}},
        competitors: [
            {homeAway: 'away', team: {displayName: 'Chicago Cubs', abbreviation: 'CHC'}},
            {homeAway: 'home', team: {displayName: 'Other', abbreviation: 'OTH'}},
        ],
    }],
}]});
assert(!offseason._sections.MLB.visible &&
    lastRequest(offseasonSession, LEAGUES.MLB.schedules['Chicago Cubs']),
    'A distant scoreboard game should be hidden while the favorite schedule is checked');
lastRequest(offseasonSession, LEAGUES.MLB.schedules['Chicago Cubs']).callback(
    offseasonSession, {events: []});
assert(!offseason._sections.MLB.visible, 'MLB should remain hidden without a nearby game');
offseason.disable();

const PreferencesSource = new TextDecoder().decode(root.get_child('extension')
    .get_child('sports-scores@local').get_child('prefs.js').load_contents(null)[1])
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
const preferenceSettings = new Settings();
class PreferencesGroup extends Actor {
    add(child) { this.add_child(child); }
}
const Preferences = new Function('Adw', 'ExtensionPreferences', 'LEAGUES', PreferencesSource)(
    {PreferencesPage: PreferencesGroup, PreferencesGroup, SwitchRow: Actor},
    class { getSettings() { return preferenceSettings; } }, LEAGUES);
const window = new PreferencesGroup();
new Preferences().fillPreferencesWindow(window);
const groups = window.children[0].children;
assert(groups.length === 2 && groups[0].title === 'NFL' && groups[0].children.length === 32 &&
    groups[1].title === 'MLB' && groups[1].children.length === 30,
    'Preferences should list all teams grouped by league');
const packersRow = groups[0].children.find(row => row.title === 'Green Bay Packers');
const athleticsRow = groups[1].children.find(row => row.title === 'Athletics');
packersRow.active = true;
packersRow['notify::active']();
athleticsRow.active = true;
athleticsRow['notify::active']();
assert(preferenceSettings.teams.includes('Green Bay Packers') &&
    preferenceSettings.teams.includes('Athletics') && preferenceSettings.teams.includes('Chicago Cubs'),
    'Selecting teams from either league should preserve existing selections');

const PreviewExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: MLB_PREVIEW_DATA},
    PGA: {...LEAGUES.PGA, preview: null},
});
const preview = new PreviewExtension();
preview.enable();
const previewCard = preview._sections.MLB.children[1];
assert(preview._sections.MLB.children[0].text === 'MLB - PREVIEW' &&
    previewCard.children[0].children[1].text === 'CHC' &&
    previewCard.children[0].children[3].child.text === '4' &&
    previewCard.children[1].children[1].text === 'CWS' &&
    previewCard.children[1].children[3].child.text === '3' &&
    previewCard.children[2].text.startsWith('AB:') &&
    previewCard.children[4].children[0].children[1].text === 'Bottom 7th' &&
    previewCard.children[4].children.length === 2 && previewCard.children[6].text.startsWith('Ian Happ doubles'),
    'MLB preview should show clearly labeled sample scores, status and live details');
assert(!preview._session.requests.some(request => request.message.url === LEAGUES.MLB.url) &&
    preview._session.requests.some(request => request.message.url === LEAGUES.NFL.url) &&
    preview._session.requests.some(request => request.message.url === LEAGUES.PGA.url),
    'Preview should replace only MLB scoreboard requests');
preview._refresh();
assert(preview._sections.MLB.children[1].children[0].children[3].child.text === '4' &&
    !preview._session.requests.some(request => request.message.url === LEAGUES.MLB.url),
    'Refreshing should preserve the MLB preview');
preview.disable();

const LiveExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null}, PGA: {...LEAGUES.PGA, preview: null},
});
const liveWidget = new LiveExtension();
liveWidget.enable();
const liveSession = liveWidget._session;
const requestFor = url => liveSession.requests.findLast(item => item.message.url === url);
assert(!requestFor(LEAGUES.MLB.liveUrl), 'No live details should be requested before a game is live');
const cubsGame = {events: [{id: '5', competitions: [{
    status: {type: {state: 'in', shortDetail: 'Bot 7th'}},
    competitors: [
        {homeAway: 'away', team: {displayName: 'Chicago Cubs', abbreviation: 'CHC'}, score: '1'},
        {homeAway: 'home', team: {displayName: 'Other', abbreviation: 'OTH'}, score: '0'},
    ],
}]}]};
requestFor(LEAGUES.MLB.url).callback(liveSession, cubsGame);
assert(requestFor(LEAGUES.MLB.liveUrl), 'A live MLB game should request live details');
requestFor(LEAGUES.MLB.liveUrl).callback(liveSession, {dates: [{games: [{
    gamePk: 77, status: {abstractGameState: 'Live'},
    teams: {away: {team: {name: 'Chicago Cubs'}, score: 2}, home: {team: {name: 'Other'}, score: 0}},
    linescore: {currentInningOrdinal: '7th', inningState: 'Bottom', outs: 2, balls: 0, strikes: 0,
        offense: {second: {}}},
}]}]});
const playRequest = requestFor(LEAGUES.MLB.playUrl(77));
assert(playRequest, 'A live MLB game should request its last play');
playRequest.callback(liveSession, {liveData: {plays: {allPlays: [
    {result: {description: 'Ian Happ singles.'}, about: {isComplete: true}},
]}}});
const liveCard = liveWidget._sections.MLB.children[1];
assert(liveCard.children.at(-1).text === 'Ian Happ singles.',
    'The last MLB play should appear beneath the card');
assert(liveCard.children[0].children[3].child.text === '2' &&
    liveCard.children[2].children[0].children[1].text === 'Bottom 7th',
    'Live MLB details should be shown on the game card');
const fills = area => {
    area.repaint();
    return area.drawn.filter(call => call === 'fill').length;
};
const situation = liveCard.children[2];
const [left, counts] = situation.children;
const diamond = left.children[0];
assert(fills(diamond) === 1, 'Only the occupied base should be filled');
assert(fills(counts.children[0].children[1]) === 0 && fills(counts.children[1].children[1]) === 0 &&
    fills(counts.children[2].children[1]) === 2,
    'The ball, strike and out indicators should fill one dot per count');
liveWidget._refreshLastPlay('MLB', LEAGUES.MLB, 77);
const stalePlay = requestFor(LEAGUES.MLB.playUrl(77));
liveWidget._refreshLeague('MLB', liveWidget._leagues.MLB);
requestFor(LEAGUES.MLB.url).callback(liveSession, {events: []});
stalePlay.callback(liveSession, {liveData: {plays: {allPlays: [
    {result: {description: 'Outdated play'}, about: {isComplete: true}},
]}}});
assert(Object.keys(liveWidget._lastPlays).length === 0,
    'Completed games must release last plays and ignore late play responses');
const nflRequests = () => liveSession.requests.filter(item => item.message.url === LEAGUES.NFL.url).length;
requestFor(LEAGUES.NFL.url).callback(liveSession, {events: [{id: '7', competitions: [{
    status: {type: {state: 'in', shortDetail: 'Q1'}},
    competitors: [
        {homeAway: 'away', team: {displayName: 'Chicago Bears', abbreviation: 'CHI'}, score: '0'},
        {homeAway: 'home', team: {displayName: 'Other', abbreviation: 'OTH'}, score: '0'},
    ],
}]}]});
const before = nflRequests();
liveWidget._refreshLive();
assert(nflRequests() === before, 'A scoreboard refresh must not trigger another one by itself');
liveWidget._refreshLive(true);
assert(nflRequests() === before + 1, 'A live football game should re-read the scoreboard from the timer');
liveWidget.disable();

const OtherLiveExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
}, ['Athletics']);
const otherLive = new OtherLiveExtension();
otherLive.enable();
const otherSession = otherLive._session;
lastRequest(otherSession, LEAGUES.MLB.url).callback(otherSession, {events: [{id: '8', competitions: [{
    status: {type: {state: 'in', shortDetail: 'Top 2nd'}},
    competitors: [
        {homeAway: 'away', team: {displayName: 'Athletics', abbreviation: 'ATH'}, score: '0'},
        {homeAway: 'home', team: {displayName: 'Other', abbreviation: 'OTH'}, score: '0'},
    ],
}]}]});
const liveStatsGame = (team, gamePk) => ({
    gamePk, status: {abstractGameState: 'Live'},
    teams: {away: {team: {name: team}, score: 2}, home: {team: {name: 'Other'}, score: 0}},
    linescore: {currentInningOrdinal: '2nd', inningState: 'Top'},
});
lastRequest(otherSession, LEAGUES.MLB.liveUrl).callback(otherSession, {dates: [{games: [
    liveStatsGame('Athletics', 88), liveStatsGame('Chicago Cubs', 99),
]}]});
assert(otherLive._sections.MLB.children[1].children[0].children[3].child.text === '2' &&
    lastRequest(otherSession, LEAGUES.MLB.playUrl(88)) &&
    !lastRequest(otherSession, LEAGUES.MLB.playUrl(99)),
    'Non-Chicago favorites should receive live details without fetching unrelated plays');
otherLive.disable();

const FormExtension = makeExtension({
    ...LEAGUES, NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
});
const form = new FormExtension();
form.enable();
const formSession = form._session;
const day = 24 * 3600 * 1000;
const sched = (id, offset, state, score) => ({
    id, date: new Date(Date.now() + offset * day).toISOString(), shortName: 'GB @ CHI',
    competitions: [{
        status: {type: {state, shortDetail: state === 'post' ? 'Final' : '12/6'}},
        competitors: [
            {homeAway: 'home', team: {}, score: {displayValue: score}},
            {homeAway: 'away', team: {}, score: {displayValue: score}},
        ],
    }],
});
formSession.requests.findLast(item => item.message.url === LEAGUES.NFL.url)
    .callback(formSession, {events: []});
formSession.requests.findLast(item => item.message.url === LEAGUES.NFL.schedules['Chicago Bears'])
    .callback(formSession, {events: [sched('1', -1, 'post', '24'), sched('2', 5, 'pre')]});
const formNfl = form._sections.NFL;
assert(formNfl.children.length === 3 && formNfl.children[1].children[0].children[3].child.text === '24' &&
    formNfl.children[1].children[2].text.startsWith('Final') && formNfl.children[2].children[0].text === 'Next:',
    'The previous final score should show above the next game');
form.disable();

const BackendExtension = makeExtension(LEAGUES, [], true);
const backendWidget = new BackendExtension();
backendWidget.path = '/extension';
backendWidget._enabled = true;
backendWidget._processes = new Set();
backendWidget._requestQueue = [];
const backendResults = [];
for (let i = 0; i < 5; i++)
    backendWidget._request(`request-${i}`, (error, bytes) =>
        backendResults.push(error ? error.message : new TextDecoder().decode(bytes.get_data())));
assert(backendProcesses.length === 4 && backendWidget._requestQueue.length === 1,
    'Backend concurrency should be limited and excess requests queued');
backendProcesses[0].complete('response');
assert(backendResults[0] === 'response' && backendProcesses.length === 5 &&
    backendWidget._requestQueue.length === 0,
    'A finished request should deliver bytes and start the next queued request');
backendProcesses[1].complete('', 'backend failed');
assert(backendResults[1] === 'backend failed', 'Backend errors should be delivered to the caller');
const oldProcesses = backendWidget._processes;
backendWidget._enabled = false;
backendWidget._processes = new Set();
backendWidget._enabled = true;
backendProcesses[2].complete('stale');
assert(backendResults.length === 2 && !oldProcesses.has(backendProcesses[2]),
    'An old backend completion should be reaped without updating a re-enabled widget');
const cancellableWidget = new BackendExtension();
cancellableWidget.path = '/extension';
cancellableWidget.enable();
for (let i = 0; i < 5; i++)
    cancellableWidget._request(`queued-${i}`, () => { throw new Error('Cancelled request was delivered'); });
const running = [...cancellableWidget._processes];
assert(running.length === 4 && cancellableWidget._requestQueue.length === 2,
    'Requests should queue when backend processes are busy');
cancellableWidget.disable();
assert(running.every(process => process.killed) && cancellableWidget._processes.size === 0 &&
    cancellableWidget._requestQueue.length === 0,
    'Disabling must terminate child processes and discard queued requests');
for (const process of running)
    process.complete();

const NflPreviewExtension = makeExtension({
    ...LEAGUES, MLB: {...LEAGUES.MLB, preview: null}, PGA: {...LEAGUES.PGA, preview: null},
    NFL: {...LEAGUES.NFL, preview: NFL_PREVIEW_DATA},
});
const nflPreview = new NflPreviewExtension();
nflPreview.enable();
const nflCard = nflPreview._sections.NFL.children[1];
// Rows: away (no ball), home (with ball), status, down and distance, last play.
assert(nflPreview._sections.NFL.children[0].text === 'NFL - PREVIEW' &&
    nflCard.children[0].children.length === 4 && nflCard.children[1].children.length === 5 &&
    nflCard.children[4].children[0].text === '2nd & 7' &&
    nflCard.children[4].children[1].text === 'GB 18' &&
    nflCard.children[4].children[2].text === 'RED ZONE' &&
    nflCard.children[6].text.includes('D.Moore') && nflCard.children.length === 8,
    'NFL preview should show the possession ball, down and distance, red zone, and last play');
nflPreview.disable();

const GolfPreviewExtension = makeExtension({
    ...LEAGUES,
    NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: PGA_PREVIEW_DATA},
});
const golfPreview = new GolfPreviewExtension();
golfPreview.enable();
const previewGolfCard = golfPreview._sections.PGA.children[1];
assert(golfPreview._sections.PGA.children[0].text === 'PGA - PREVIEW' &&
    previewGolfCard.children[0].text === 'Sample Invitational' &&
    previewGolfCard.children[1].text === 'Round 3' &&
    previewGolfCard.children.length === 7 &&
    previewGolfCard.children[2].children[0].text === 'Alex Parker' &&
    previewGolfCard.children[2].children[1].child.text === '-12' &&
    previewGolfCard.children[6].children[1].child.text === '-4',
    'PGA preview should show a clearly labeled five-player leaderboard');
assert(!golfPreview._session.requests.some(request => request.message.url === LEAGUES.PGA.url) &&
    golfPreview._session.requests.some(request => request.message.url === LEAGUES.NFL.url) &&
    golfPreview._session.requests.some(request => request.message.url === LEAGUES.MLB.url),
    'Golf preview should replace only PGA scoreboard requests');
golfPreview._refresh();
assert(golfPreview._sections.PGA.children[1].children.length === 7 &&
    !golfPreview._session.requests.some(request => request.message.url === LEAGUES.PGA.url),
    'Refreshing should preserve the PGA preview');
golfPreview.disable();
print('Sports extension lifecycle checks passed');
