import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import {LEAGUES} from '../extension/sports-scores@local/scores.js';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const file = root.get_child('extension').get_child('sports-scores@local').get_child('widget.js');
const source = new TextDecoder().decode(file.load_contents(null)[1])
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
const Widget = new Function('Gio', 'GLib', 'Extension', 'LEAGUES', source)(Gio, GLib, class {}, LEAGUES);

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

const directory = Gio.File.new_for_path(GLib.dir_make_tmp('sports-transport-XXXXXX'));
const backend = directory.get_child('backend');
backend.make_directory(null);
const executable = backend.get_child('SportsScores.Backend');
GLib.file_set_contents(executable.get_path(), `#!/bin/sh
case "$1" in
    success) printf '\\000\\200\\377' ;;
    failure) echo 'backend test error' >&2; exit 1 ;;
    slow) exec sleep 30 ;;
    serve) printf '%s\\n' '{"league":"NFL","results":[],"error":false,"preview":false}'; exec sleep 30 ;;
esac
`);
executable.set_attribute_uint32('unix::mode', 0o700, Gio.FileQueryInfoFlags.NONE, null);

const widget = new Widget();
widget.path = directory.get_path();
widget._enabled = true;
widget._processes = new Set();
widget._requestQueue = [];
const request = url => new Promise(resolve => widget._request(url, (error, bytes) =>
    resolve({error, bytes})));

try {
    const success = await request('success');
    assert(!success.error && [...success.bytes.get_data()].join(',') === '0,128,255',
        'Subprocess transport must preserve binary responses');
    const failure = await request('failure');
    assert(failure.error?.message === 'backend test error',
        'Subprocess transport must surface stderr on failure');

    let delivered = false;
    widget._request('slow', () => { delivered = true; });
    const previous = widget._processes;
    const process = [...previous][0];
    widget._enabled = false;
    process.force_exit();
    widget._processes = new Set();
    widget._enabled = true;
    await new Promise((resolve, reject) => {
        let attempts = 0;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10, () => {
            if (!previous.size) {
                resolve();
                return GLib.SOURCE_REMOVE;
            }
            if (++attempts >= 300) {
                reject(new Error('Cancelled backend did not finish'));
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    });
    assert(!delivered, 'A cancelled process must not update a re-enabled widget');

    widget._settings = {get_strv: () => ['Chicago Bears']};
    let receive;
    const received = new Promise(resolve => { receive = resolve; });
    widget._showBackendView = view => receive(view);
    widget._startBackend();
    const view = await received;
    assert(view.league === 'NFL' && view.results.length === 0,
        'The persistent backend must deliver newline-delimited views through Gio');
    const service = widget._backend.process;
    widget._stopBackend();
    await new Promise(resolve => service.wait_async(null, (process, result) => {
        process.wait_finish(result);
        resolve();
    }));

    const actual = root.get_child('src').get_child('SportsScores.Backend').get_child('bin')
        .get_child('Release').get_child('net10.0').get_child('SportsScores.Backend');
    assert(actual.query_exists(null), 'Build the sports backend in Release before running this check');
    const realProcess = Gio.Subprocess.new([actual.get_path(), 'serve',
        JSON.stringify({teams: [], preview: ['NFL', 'MLB', 'PGA']})], Gio.SubprocessFlags.STDOUT_PIPE);
    widget._backend = {
        process: realProcess,
        stream: new Gio.DataInputStream({base_stream: realProcess.get_stdout_pipe()}),
        cancellable: new Gio.Cancellable(),
        reading: false,
    };
    const views = {};
    let receiveAll;
    const allViews = new Promise(resolve => { receiveAll = resolve; });
    widget._showBackendView = result => {
        views[result.league] = result;
        if (Object.keys(views).length === 3)
            receiveAll();
    };
    widget._readBackend(widget._backend);
    let timeoutId;
    const deadline = new Promise((resolve, reject) => {
        timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            reject(new Error('Timed out waiting for real backend views'));
            return GLib.SOURCE_REMOVE;
        });
    });
    try {
        await Promise.race([allViews, deadline]);
        assert(views.NFL.preview && views.NFL.results[0].details.length > 1 &&
            views.MLB.results[0].atBat[0].startsWith('AB:') &&
            views.PGA.results[0].leaders.length === 10,
        'The real backend must deliver formatted preview views for every league');
    } finally {
        if (GLib.MainContext.default().find_source_by_id(timeoutId))
            GLib.source_remove(timeoutId);
        widget._stopBackend();
        await new Promise(resolve => realProcess.wait_async(null, (child, result) => {
            child.wait_finish(result);
            resolve();
        }));
    }
    print('Sports subprocess transport checks passed');
} finally {
    executable.delete(null);
    backend.delete(null);
    directory.delete(null);
}
