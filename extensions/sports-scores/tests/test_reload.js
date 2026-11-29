import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

const root = Gio.File.new_for_path(System.programInvocationName).get_parent().get_parent();
const loaderFile = root.get_child('extension').get_child('sports-scores@local').get_child('extension.js');
const [, bytes] = loaderFile.load_contents(null);
const source = new TextDecoder().decode(bytes)
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'return class');
const Loader = new Function('GLib', 'Extension', source)(GLib, class {
    constructor(metadata) {
        this.metadata = metadata;
        this.dir = metadata.dir;
    }
});

const directory = Gio.File.new_for_path(GLib.dir_make_tmp('sports-scores-test-XXXXXX'));
const first = `widget-${'a'.repeat(64)}.js`;
const second = `widget-${'b'.repeat(64)}.js`;
const files = [first, second, 'scores-1.js', 'scores-2.js', 'widget-module', 'active-widget'];
const write = (name, contents) => GLib.file_set_contents(directory.get_child(name).get_path(), contents);
const assert = (condition, message) => {
    if (!condition)
        throw new Error(message);
};

try {
    for (const [name, version] of [[first, 1], [second, 2]]) {
        write(`scores-${version}.js`, `export const version = ${version};`);
        write(name, `import {version} from './scores-${version}.js';
            export default class {
                enable() { globalThis.testSportsVersion = version; }
                disable() { globalThis.testSportsVersion = 0; }
            }`);
    }
    const loader = new Loader({dir: directory});
    for (const [name, version] of [[first, 1], [second, 2]]) {
        write('widget-module', name);
        await loader.enable();
        assert(globalThis.testSportsVersion === version, 'Widget or scores module did not reload');
        const [, active] = directory.get_child('active-widget').load_contents(null);
        assert(new TextDecoder().decode(active) === name, 'Active module was not recorded');
        loader.disable();
    }
    write('widget-module', '../invalid.js');
    let rejected = false;
    try {
        await loader.enable();
    } catch (error) {
        rejected = error.message.includes('Invalid Sports Scores widget module name');
    }
    assert(rejected, 'Invalid module name was not rejected');
    print('Sports widget reload checks passed');
} finally {
    for (const name of files) {
        const file = directory.get_child(name);
        if (file.query_exists(null))
            file.delete(null);
    }
    directory.delete(null);
}
