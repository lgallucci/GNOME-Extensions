import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {LEAGUES, golfScores, teamScores} from './scores.js';

const REFRESH_SECONDS = 5 * 60;

export default class SportsScoresExtension extends Extension {
    enable() {
        this._enabled = true;
        this._cancellable = new Gio.Cancellable();
        this._session = new Soup.Session({timeout: 20});
        this._pending = new Set();
        this._results = {};
        this._widget = new St.BoxLayout({
            style_class: 'sports-scores',
            vertical: true,
            reactive: false,
        });
        this._widget.add_child(new St.Label({
            style_class: 'sports-scores-title',
            text: 'Sports Scores',
        }));
        this._sections = {};
        for (const name of Object.keys(LEAGUES)) {
            const section = new St.BoxLayout({
                style_class: 'sports-scores-section',
                vertical: true,
            });
            this._widget.add_child(section);
            this._sections[name] = section;
            this._render(name, ['Loading scores...']);
        }
        Main.layoutManager._backgroundGroup.add_child(this._widget);
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed',
            () => this._position());
        this._workareasChangedId = global.display.connect('workareas-changed',
            () => this._position());
        this._position();
        this._refresh();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _position() {
        if (!Main.layoutManager.primaryMonitor)
            return;
        const area = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(Main.layoutManager.primaryIndex);
        this._widget.set_position(area.x + 24, area.y + 24);
    }

    _render(name, lines, error = false) {
        const section = this._sections[name];
        section.destroy_all_children();
        section.add_child(new St.Label({style_class: 'sports-scores-league', text: name}));
        for (const line of lines)
            section.add_child(new St.Label({style_class: 'sports-scores-line', text: line}));
        if (error)
            section.add_child(new St.Label({
                style_class: 'sports-scores-error',
                text: this._results[name] ? 'Update failed; showing previous scores' : 'Update failed',
            }));
    }

    _refresh() {
        for (const [name, league] of Object.entries(LEAGUES)) {
            if (this._pending.has(name))
                continue;
            this._pending.add(name);
            const message = Soup.Message.new('GET', league.url);
            const cancellable = this._cancellable;
            this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT,
                cancellable, (session, result) => {
                    if (!this._enabled || cancellable !== this._cancellable)
                        return;
                    this._pending.delete(name);
                    try {
                        const bytes = session.send_and_read_finish(result);
                        if (message.get_status() !== Soup.Status.OK)
                            throw new Error(`HTTP ${message.get_status()}`);
                        const data = JSON.parse(new TextDecoder().decode(bytes.get_data()));
                        const lines = name === 'PGA' ? golfScores(data) :
                            teamScores(data, league.teams);
                        this._results[name] = lines;
                        this._render(name, lines);
                    } catch (error) {
                        console.error(`Sports Scores: ${name} update failed: ${error.message}`);
                        this._render(name, this._results[name] ?? [], true);
                    }
                });
        }
    }

    disable() {
        this._enabled = false;
        this._cancellable.cancel();
        this._session.abort();
        GLib.source_remove(this._timerId);
        Main.layoutManager.disconnect(this._monitorsChangedId);
        global.display.disconnect(this._workareasChangedId);
        this._widget.destroy();
    }
}
