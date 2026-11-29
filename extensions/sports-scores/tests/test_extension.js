import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {LEAGUES, golfScores, teamScores} from '../extension/sports-scores@local/scores.js';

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
    destroy_all_children() { this.children = []; }
    destroy() {}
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
const cancellables = {Cancellable: class { cancel() {} }};
const Extension = new Function('Gio', 'GLib', 'Soup', 'St', 'Extension', 'Main',
    'LEAGUES', 'golfScores', 'teamScores', 'global', source)(
    cancellables, timers, soup, {BoxLayout: Actor, Label: Actor}, class {}, main,
    LEAGUES, golfScores, teamScores, shellGlobal);

const extension = new Extension();
extension.enable();
const firstSession = extension._session;
assert(firstSession.requests.length === 3, 'Each league should start one request');
extension._refresh();
assert(firstSession.requests.length === 3, 'Refresh should not overlap pending requests');
const request = firstSession.requests[0];
request.callback(firstSession, {events: []});
assert(extension._sections.NFL.children[1].text.includes('No favorite-team'),
    'Successful results should be displayed');
extension._refresh();
const retry = firstSession.requests[3];
retry.callback(firstSession, new Error('test network error'));
assert(extension._sections.NFL.children[1].text.includes('No favorite-team') &&
    extension._sections.NFL.children[2].text.includes('previous scores'),
'Failed refresh should retain the last successful result');
extension.disable();
extension.enable();
firstSession.requests[1].callback(firstSession, {events: []});
assert(extension._sections.MLB.children[1].text === 'Loading scores...',
    'An old callback must not modify a newly enabled widget');
extension.disable();
print('Sports extension lifecycle checks passed');
