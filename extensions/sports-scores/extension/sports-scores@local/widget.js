import Clutter from 'gi://Clutter';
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
        this._logos = new Map();
        this._widget = new St.BoxLayout({
            style_class: 'sports-scores',
            vertical: true,
            reactive: false,
        });
        this._sections = {};
        for (const name of Object.keys(LEAGUES)) {
            const section = new St.BoxLayout({
                style_class: 'sports-scores-section',
                vertical: true,
            });
            this._widget.add_child(section);
            this._sections[name] = section;
            this._render(name, null);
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

    _label(parent, text, style) {
        parent.add_child(new St.Label({
            style_class: style,
            text,
            y_align: Clutter.ActorAlign.CENTER,
        }));
    }

    _score(parent, score) {
        parent.add_child(new St.Bin({
            style_class: 'sports-scores-score-cell',
            child: new St.Label({
                style_class: 'sports-scores-score',
                text: String(score),
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            }),
        }));
    }

    _team(parent, team, location) {
        const box = new St.BoxLayout({style_class: 'sports-scores-team'});
        const icon = new St.Icon({
            icon_name: 'image-missing-symbolic',
            fallback_icon_name: 'image-missing-symbolic',
            icon_size: 24,
            style_class: 'sports-scores-logo',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(icon);
        this._loadLogo(team.logo, icon);
        box.add_child(new St.Label({
            style_class: 'sports-scores-abbreviation',
            text: team.abbreviation,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._label(box, location, 'sports-scores-location');
        if (team.score !== null)
            this._score(box, team.score);
        parent.add_child(box);
    }

    _loadLogo(url, icon) {
        if (typeof url !== 'string' || !/^https:\/\/a\.espncdn\.com\//.test(url))
            return;
        let entry = this._logos.get(url);
        if (entry?.bytes) {
            icon.gicon = Gio.BytesIcon.new(entry.bytes);
            return;
        }
        if (!entry) {
            entry = {icons: new Set()};
            this._logos.set(url, entry);
            const message = Soup.Message.new('GET', url);
            const cancellable = this._cancellable;
            this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT,
                cancellable, (session, result) => {
                    if (!this._enabled || cancellable !== this._cancellable)
                        return;
                    try {
                        const bytes = session.send_and_read_finish(result);
                        if (message.get_status() !== Soup.Status.OK)
                            throw new Error(`HTTP ${message.get_status()}`);
                        entry.bytes = bytes;
                        for (const waiting of entry.icons)
                            waiting.gicon = Gio.BytesIcon.new(bytes);
                        entry.icons.clear();
                    } catch (error) {
                        this._logos.delete(url);
                        console.error(`Sports Scores: team logo update failed: ${error.message}`);
                    }
                });
        }
        entry.icons.add(icon);
        icon.connect('destroy', () => entry.icons.delete(icon));
    }

    _render(name, results, error = false) {
        const section = this._sections[name];
        section.destroy_all_children();
        section.visible = results === null || results.length > 0 || error;
        this._widget.visible = Object.values(this._sections).some(item => item.visible);
        if (!section.visible)
            return;
        this._label(section, LEAGUES[name].preview ? `${name} - PREVIEW` : name,
            'sports-scores-league');
        if (results === null) {
            if (!error)
                this._label(section, 'Loading scores...', 'sports-scores-line');
        } else if (name === 'PGA') {
            for (const tournament of results) {
                const card = new St.BoxLayout({
                    style_class: 'sports-scores-game',
                    vertical: true,
                });
                this._label(card, tournament.name, 'sports-scores-event');
                this._label(card, tournament.status, 'sports-scores-status');
                for (const leader of tournament.leaders) {
                    const row = new St.BoxLayout({style_class: 'sports-scores-leader'});
                    const player = new St.Label({
                        text: leader.name,
                        style_class: 'sports-scores-line',
                        x_expand: true,
                        y_align: Clutter.ActorAlign.CENTER,
                    });
                    row.add_child(player);
                    this._score(row, leader.score);
                    card.add_child(row);
                }
                section.add_child(card);
            }
        } else {
            for (const game of results) {
                const matchup = new St.BoxLayout({
                    style_class: 'sports-scores-game',
                    vertical: true,
                });
                this._team(matchup, game.away, 'AWAY');
                this._team(matchup, game.home, 'HOME');
                this._label(matchup, game.status, 'sports-scores-status');
                section.add_child(matchup);
            }
        }
        if (error)
            section.add_child(new St.Label({
                style_class: 'sports-scores-error',
                text: this._results[name]?.length ?
                    'Update failed; showing previous scores' : 'Update failed',
            }));
    }

    _refresh() {
        for (const [name, league] of Object.entries(LEAGUES)) {
            if (league.preview) {
                this._results[name] = league.preview;
                this._render(name, league.preview);
                continue;
            }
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
                        const results = name === 'PGA' ? golfScores(data) :
                            teamScores(data, league.teams);
                        this._results[name] = results;
                        this._render(name, results);
                    } catch (error) {
                        console.error(`Sports Scores: ${name} update failed: ${error.message}`);
                        this._render(name, this._results[name] ?? null, true);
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
