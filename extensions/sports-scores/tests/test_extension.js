import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {LEAGUES, MLB_PREVIEW_DATA, NFL_PREVIEW_DATA, PGA_PREVIEW_DATA, attachLive, golfScores, lastPlayText, mlbLive, pendingTeams, scheduleExtras, teamScores, withNextGames, wrapLines} from '../extension/sports-scores@local/scores.js';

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
    add_child(child) { this.children.push(child); }
    destroy_all_children() { this.children.forEach(child => child.destroy()); this.children = []; }
    destroy() { this.destroy_all_children(); this.onDestroy?.(); }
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
    set_position() {}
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
const signalObject = {connect: () => 1, disconnect: () => {}};
const main = {layoutManager: {
    ...signalObject,
    primaryMonitor: {},
    primaryIndex: 0,
    _backgroundGroup: new Actor(),
}};
const shellGlobal = {
    display: signalObject,
    workspace_manager: {get_active_workspace: () => ({
        get_work_area_for_monitor: () => ({x: 0, y: 0}),
    })},
};
const timers = {
    PRIORITY_DEFAULT: 0,
    SOURCE_CONTINUE: true,
    timeout_add_seconds: () => 1,
    source_remove: () => {},
};
const cancellables = {
    Cancellable: class { cancel() {} },
    BytesIcon: {new: bytes => ({bytes})},
};
const makeExtension = leagues => new Function(
    'Clutter', 'Gio', 'GLib', 'Soup', 'St', 'Extension', 'Main',
    'LEAGUES', 'attachLive', 'lastPlayText', 'mlbLive', 'golfScores', 'teamScores', 'pendingTeams', 'scheduleExtras', 'withNextGames', 'wrapLines', 'global', source)(
    {ActorAlign: {CENTER: 0}}, cancellables, timers, soup,
    {BoxLayout: Actor, Label: Actor, Icon: Actor, Bin: Actor, DrawingArea: Actor, Widget: Actor}, class {}, main,
    leagues, attachLive, lastPlayText, mlbLive, golfScores, teamScores, pendingTeams, scheduleExtras, withNextGames, wrapLines, shellGlobal);

const Extension = makeExtension({
    ...LEAGUES,
    NFL: {...LEAGUES.NFL, preview: null}, MLB: {...LEAGUES.MLB, preview: null},
    PGA: {...LEAGUES.PGA, preview: null},
});
const extension = new Extension();
extension.enable();
assert(extension._widget.vertical && extension._widget.children.length === 3,
    'Sports sections should be stacked vertically');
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
    competitions: [{
        status: {type: {state: 'pre', shortDetail: '12/6 - 1:00 PM EST'}},
        competitors: [{homeAway: 'home', team: {}}, {homeAway: 'away', team: {}}],
    }],
}]});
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
assert(section.visible && section.children[1].children[0].children[3].child.text === '7' &&
    section.children[2].text.includes('previous scores'),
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
extension.enable();
firstSession.requests[1].callback(firstSession, {events: []});
assert(extension._sections.MLB.children[1].text === 'Loading scores...',
    'An old callback must not modify a newly enabled widget');
extension._session.requests[1].callback(extension._session, new Error('test first update error'));
assert(extension._sections.MLB.children.length === 2 &&
    extension._sections.MLB.children[1].text === 'Update failed',
    'A failed first update should not appear to be an empty scoreboard');
extension.disable();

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
    .callback(formSession, {events: [sched('1', -2, 'post', '24'), sched('2', 5, 'pre')]});
const formNfl = form._sections.NFL;
assert(formNfl.children.length === 3 && formNfl.children[1].children[0].children[3].child.text === '24' &&
    formNfl.children[1].children[2].text.startsWith('Final') && formNfl.children[2].children[0].text === 'Next:',
    'The previous final score should show above the next game');
form.disable();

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
