import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const file = root.get_child('extension').get_child('sports-scores@local').get_child('widget.js');
const source = new TextDecoder().decode(file.load_contents(null)[1])
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
const Widget = new Function('Gio', 'GLib', 'Extension', source)(Gio, GLib, class {});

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
    print('Sports subprocess transport checks passed');
} finally {
    executable.delete(null);
    backend.delete(null);
    directory.delete(null);
}
