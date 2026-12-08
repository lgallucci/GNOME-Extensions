import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {LEAGUES} from './scores.js';

const DOT_SPACING = 14;
const DOT_COLORS = {
    B: [0.3, 0.8, 0.4, 1], S: [1, 0.8, 0.2, 1], O: [1, 0.35, 0.3, 1], base: [1, 0.8, 0.2, 1],
};
const MAX_CACHED_LOGOS = 128;
const MAX_BACKEND_PROCESSES = 4;

export default class SportsScoresExtension extends Extension {
    enable() {
        this._enabled = true;
        this._settings = this.getSettings('org.gnome.shell.extensions.sports-scores');
        this._processes = new Set();
        this._requestQueue = [];
        this._views = {};
        this._previews = {};
        this._logos = new Map();
        this._widget = new St.BoxLayout({
            style_class: 'sports-scores',
            vertical: true,
            reactive: true,
        });
        this._availableHeight = Infinity;
        this._sectionItems = {};
        this._sectionVisible = {};
        this._layoutSections = [];
        this._menu = new PopupMenu.PopupMenu(this._widget, 0, St.Side.LEFT);
        this._menu.addAction('Settings', () => this.openPreferences());
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();
        this._menuManager = new PopupMenu.PopupMenuManager(this._widget);
        this._menuManager.addMenu(this._menu);
        this._widget.connect('button-press-event', (_actor, event) => {
            if (event.get_button() !== 3)
                return Clutter.EVENT_PROPAGATE;
            this._menu.toggle();
            return Clutter.EVENT_STOP;
        });
        this._sections = {};
        Main.layoutManager._backgroundGroup.add_child(this._widget);
        for (const name of Object.keys(LEAGUES)) {
            this._sectionItems[name] = [];
            this._sectionVisible[name] = false;
            this._render(name, null);
        }
        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed',
            () => this._position());
        this._workareasChangedId = global.display.connect('workareas-changed',
            () => this._position());
        this._position();
        this._settingsChangedId = this._settings.connect('changed::teams', () => this._updateTeams());
        this._startBackend();
    }

    _position() {
        if (!Main.layoutManager.primaryMonitor)
            return;
        const secondaryIndex = Main.layoutManager.monitors.findIndex(
            (_monitor, index) => index !== Main.layoutManager.primaryIndex);
        const index = secondaryIndex >= 0 ? secondaryIndex : Main.layoutManager.primaryIndex;
        const area = global.workspace_manager.get_active_workspace()
            .get_work_area_for_monitor(index);
        this._availableHeight = Math.max(1, area.height - 48);
        this._widget.set_position(area.x + 24, area.y + 24);
        this._layout();
    }

    _updateTeams() {
        this._stopBackend();
        delete this._views.NFL;
        delete this._views.MLB;
        for (const name of ['NFL', 'MLB']) {
            const selected = LEAGUES[name].teams.some(team => this._settings.get_strv('teams').includes(team));
            this._render(name, selected || LEAGUES[name].preview ? null : []);
        }
        this._startBackend();
    }

    _startBackend() {
        let process;
        try {
            const executable = GLib.build_filenamev([this.path, 'backend', 'SportsScores.Backend']);
            const settings = {
                teams: this._settings.get_strv('teams'),
                preview: Object.keys(LEAGUES).filter(name => LEAGUES[name].preview),
            };
            process = Gio.Subprocess.new([executable, 'serve', JSON.stringify(settings)],
                Gio.SubprocessFlags.STDOUT_PIPE);
            const stream = new Gio.DataInputStream({base_stream: process.get_stdout_pipe()});
            this._backend = {process, stream, cancellable: new Gio.Cancellable(), reading: false};
            this._readBackend(this._backend);
        } catch (error) {
            if (process && !this._backend)
                process.force_exit();
            this._backendFailed(error);
        }
    }

    _readBackend(backend) {
        backend.reading = true;
        try {
            backend.stream.read_line_async(GLib.PRIORITY_DEFAULT, backend.cancellable, (stream, result) => {
            backend.reading = false;
            try {
                const [line] = stream.read_line_finish_utf8(result);
                if (!this._enabled || this._backend !== backend)
                    return;
                if (line === null)
                    throw new Error('Backend stopped unexpectedly');
                const view = JSON.parse(line);
                this._showBackendView(view);
                this._readBackend(backend);
            } catch (error) {
                if (this._enabled && this._backend === backend)
                    this._backendFailed(error);
            } finally {
                if (this._backend !== backend)
                    stream.close(null);
            }
            });
        } catch (error) {
            backend.reading = false;
            throw error;
        }
    }

    _showBackendView(view) {
        const strings = values => Array.isArray(values) && values.every(value => typeof value === 'string');
        const team = value => value && typeof value.abbreviation === 'string' &&
            (value.logo == null || typeof value.logo === 'string') &&
            (value.score === null || typeof value.score === 'string');
        const game = value => value && team(value.away) && team(value.home) &&
            typeof value.status === 'string' &&
            (value.atBat == null || strings(value.atBat)) &&
            (value.details == null || strings(value.details)) &&
            (value.situation == null || (value.situation.kind === 'football' &&
                typeof value.situation.downDistance === 'string' && typeof value.situation.spot === 'string') ||
                (value.situation.kind === 'baseball' && Array.isArray(value.situation.bases) &&
                    value.situation.bases.length === 3 && value.situation.bases.every(base => typeof base === 'boolean') &&
                    ['balls', 'strikes', 'outs'].every(key => Number.isInteger(value.situation[key]))));
        const tournament = value => value && typeof value.name === 'string' && typeof value.status === 'string' &&
            Array.isArray(value.leaders) && value.leaders.every(leader => leader &&
                typeof leader.name === 'string' && typeof leader.score === 'string' && typeof leader.thru === 'string');
        if (!view || !Object.hasOwn(LEAGUES, view.league) ||
            typeof view.error !== 'boolean' || typeof view.preview !== 'boolean' ||
            (view.results !== null && (!Array.isArray(view.results) ||
                !view.results.every(view.league === 'PGA' ? tournament : game))))
            throw new Error('Backend returned an invalid sports view');
        this._previews[view.league] = view.preview;
        const results = view.error && view.results === null ?
            this._views[view.league] ?? null : view.results;
        this._views[view.league] = results;
        this._render(view.league, results, view.error);
    }

    _backendFailed(error) {
        console.error(`Sports Scores: backend failed: ${error.message}`);
        this._stopBackend();
        for (const name of Object.keys(LEAGUES))
            this._render(name, this._views[name] ?? null, true);
        this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
            this._retryId = 0;
            this._startBackend();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopBackend() {
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
        const backend = this._backend;
        this._backend = null;
        if (backend) {
            backend.cancellable.cancel();
            backend.process.force_exit();
            if (!backend.reading)
                backend.stream.close(null);
        }
    }

    _request(url, callback) {
        this._requestQueue.push({url, callback});
        this._startRequests();
    }

    _startRequests() {
        const processes = this._processes;
        while (this._enabled && processes.size < MAX_BACKEND_PROCESSES && this._requestQueue.length) {
            const {url, callback} = this._requestQueue.shift();
            let process;
            try {
                const executable = GLib.build_filenamev([this.path, 'backend', 'SportsScores.Backend']);
                process = Gio.Subprocess.new([executable, url],
                    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
                processes.add(process);
                process.communicate_async(null, null, (source, result) => {
                    let bytes;
                    let error;
                    try {
                        const [, stdout, stderr] = source.communicate_finish(result);
                        if (!this._enabled || this._processes !== processes)
                            return;
                        if (!source.get_successful()) {
                            const status = source.get_if_exited() ?
                                `status ${source.get_exit_status()}` : `signal ${source.get_term_sig()}`;
                            throw new Error(new TextDecoder().decode(stderr.get_data()).trim() ||
                                `Backend terminated with ${status}`);
                        }
                        bytes = stdout;
                    } catch (caught) {
                        error = caught;
                    } finally {
                        processes.delete(process);
                    }
                    if (this._enabled && this._processes === processes) {
                        try {
                            callback(error, bytes);
                        } finally {
                            this._startRequests();
                        }
                    }
                });
            } catch (error) {
                if (processes.delete(process))
                    process.force_exit();
                callback(error, null);
            }
        }
    }

    _label(parent, text, style, xAlign = Clutter.ActorAlign.FILL) {
        const label = new St.Label({
            style_class: style,
            text,
            x_align: xAlign,
            y_align: Clutter.ActorAlign.CENTER,
        });
        parent.add_child(label);
        return label;
    }

    _wrapped(parent, lines, style) {
        for (const line of lines)
            this._label(parent, line, `${style} sports-scores-wrapped`, Clutter.ActorAlign.CENTER);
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

    _logo(team, size) {
        const icon = new St.Icon({
            icon_name: 'image-missing-symbolic',
            fallback_icon_name: 'image-missing-symbolic',
            icon_size: size,
            style_class: 'sports-scores-logo',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._loadLogo(team.logo, icon);
        return icon;
    }

    _upcoming(parent, game) {
        const line = new St.BoxLayout({style_class: 'sports-scores-game sports-scores-upcoming'});
        if (game.next)
            this._label(line, 'Next:', 'sports-scores-location');
        line.add_child(this._logo(game.away, 18));
        this._label(line, game.away.abbreviation, 'sports-scores-abbreviation');
        this._label(line, '@', 'sports-scores-location');
        line.add_child(this._logo(game.home, 18));
        this._label(line, game.home.abbreviation, 'sports-scores-abbreviation');
        this._label(line, game.status, 'sports-scores-status');
        parent.add_child(line);
    }

    _dots(parent, label, count, total) {
        const row = new St.BoxLayout({style_class: 'sports-scores-count'});
        this._label(row, label, 'sports-scores-location');
        const area = new St.DrawingArea({width: total * DOT_SPACING, height: DOT_SPACING,
            y_align: Clutter.ActorAlign.CENTER});
        area.connect('repaint', () => {
            const cr = area.get_context();
            for (let i = 0; i < total; i++) {
                cr.arc(DOT_SPACING * (i + 0.5), DOT_SPACING / 2, DOT_SPACING / 2 - 2, 0, 2 * Math.PI);
                if (i < count) {
                    cr.setSourceRGBA(...DOT_COLORS[label]);
                    cr.fill();
                } else {
                    cr.setSourceRGBA(1, 1, 1, 0.25);
                    cr.setLineWidth(1);
                    cr.stroke();
                }
            }
            cr.$dispose();
        });
        row.add_child(area);
        parent.add_child(row);
    }

    _diamond(parent, bases) {
        const size = 40;
        const area = new St.DrawingArea({width: size, height: size, x_align: Clutter.ActorAlign.CENTER});
        // Bases in order: first (right), second (top), third (left).
        const centers = [[size - 11, size / 2], [size / 2, 11], [11, size / 2]];
        area.connect('repaint', () => {
            const cr = area.get_context();
            bases.forEach((occupied, index) => {
                const [x, y] = centers[index];
                cr.moveTo(x, y - 8);
                cr.lineTo(x + 8, y);
                cr.lineTo(x, y + 8);
                cr.lineTo(x - 8, y);
                cr.closePath();
                if (occupied) {
                    cr.setSourceRGBA(...DOT_COLORS.base);
                    cr.fill();
                } else {
                    cr.setSourceRGBA(1, 1, 1, 0.3);
                    cr.setLineWidth(1.5);
                    cr.stroke();
                }
            });
            cr.$dispose();
        });
        parent.add_child(area);
    }

    _divider(parent) {
        parent.add_child(new St.Widget({style_class: 'sports-scores-divider'}));
    }

    _football(parent, situation) {
        const row = new St.BoxLayout({style_class: 'sports-scores-situation', x_expand: true});
        const cell = (text, style) => {
            this._label(row, text, style, Clutter.ActorAlign.CENTER).x_expand = true;
        };
        cell(situation.downDistance, 'sports-scores-down');
        cell(situation.spot, 'sports-scores-spot');
        if (situation.redZone)
            cell('RED ZONE', 'sports-scores-redzone');
        parent.add_child(row);
    }

    _ball(parent) {
        const area = new St.DrawingArea({width: 16, height: 16, y_align: Clutter.ActorAlign.CENTER});
        area.connect('repaint', () => {
            const cr = area.get_context();
            cr.save();
            cr.translate(8, 8);
            cr.scale(1, 0.6);
            cr.arc(0, 0, 7, 0, 2 * Math.PI);
            cr.restore();
            cr.setSourceRGBA(0.65, 0.35, 0.15, 1);
            cr.fill();
            cr.setSourceRGBA(1, 1, 1, 0.9);
            cr.setLineWidth(1);
            cr.moveTo(5, 8);
            cr.lineTo(11, 8);
            cr.stroke();
            cr.$dispose();
        });
        parent.add_child(area);
    }

    _situation(parent, situation, status) {
        if (situation.kind === 'football') {
            this._label(parent, status, 'sports-scores-status', Clutter.ActorAlign.CENTER);
            this._divider(parent);
            this._football(parent, situation);
            this._divider(parent);
            return;
        }
        const row = new St.BoxLayout({style_class: 'sports-scores-situation', x_expand: true});
        const left = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._diamond(left, situation.bases);
        this._label(left, status, 'sports-scores-inning', Clutter.ActorAlign.CENTER);
        row.add_child(left);
        const counts = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dots(counts, 'B', Math.min(situation.balls, 3), 3);
        this._dots(counts, 'S', Math.min(situation.strikes, 2), 2);
        this._dots(counts, 'O', Math.min(situation.outs, 2), 2);
        row.add_child(counts);
        parent.add_child(row);
        this._divider(parent);
    }

    _team(parent, team, location, hasBall = false) {
        const box = new St.BoxLayout({style_class: 'sports-scores-team'});
        box.add_child(this._logo(team, 24));
        box.add_child(new St.Label({
            style_class: 'sports-scores-abbreviation',
            text: team.abbreviation,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        if (hasBall)
            this._ball(box);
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
        const needsRequest = !entry;
        if (!entry) {
            entry = {icons: new Set()};
            this._logos.set(url, entry);
        }
        entry.icons.add(icon);
        icon.connect('destroy', () => entry.icons.delete(icon));
        if (needsRequest) {
            this._request(url, (error, bytes) => {
                try {
                    if (error)
                        throw error;
                    entry.bytes = bytes;
                    for (const waiting of entry.icons)
                        waiting.gicon = Gio.BytesIcon.new(bytes);
                    entry.icons.clear();
                    while (this._logos.size > MAX_CACHED_LOGOS) {
                        const oldest = [...this._logos].find(([, value]) => value.bytes);
                        if (!oldest)
                            break;
                        this._logos.delete(oldest[0]);
                    }
                } catch (error) {
                    this._logos.delete(url);
                    entry.icons.clear();
                    console.error(`Sports Scores: team logo update failed: ${error.message}`);
                }
            });
        }
    }

    _render(name, results, error = false) {
        this._clearLayout();
        for (const child of this._sectionItems[name])
            child.destroy();
        const section = new St.BoxLayout({
            style_class: 'sports-scores-section',
            vertical: true,
            visible: true,
        });
        section.visible = results === null || results.length > 0 || error;
        this._sectionVisible[name] = section.visible;
        if (!section.visible) {
            this._sectionItems[name] = [];
            section.destroy();
            this._layout();
            return;
        }
        this._label(section, this._previews[name] ? `${name} - PREVIEW` : name,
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
                    if (leader.thru)
                        this._label(row, leader.thru, 'sports-scores-status');
                    this._score(row, leader.score);
                    card.add_child(row);
                }
                section.add_child(card);
            }
        } else {
            for (const game of results) {
                if (game.away.score === null && game.home.score === null) {
                    this._upcoming(section, game);
                    continue;
                }
                const matchup = new St.BoxLayout({
                    style_class: 'sports-scores-game',
                    vertical: true,
                });
                const ball = game.situation?.possession;
                this._team(matchup, game.away, 'AWAY', ball === game.away.abbreviation);
                this._team(matchup, game.home, 'HOME', ball === game.home.abbreviation);
                if (game.atBat?.length) {
                    this._wrapped(matchup, game.atBat, 'sports-scores-status');
                    this._divider(matchup);
                }
                if (game.situation)
                    this._situation(matchup, game.situation, game.status);
                else
                    this._label(matchup, game.status, 'sports-scores-status');
                this._wrapped(matchup, game.details ?? [], 'sports-scores-status');
                section.add_child(matchup);
            }
        }
        if (error)
            section.add_child(new St.Label({
                style_class: 'sports-scores-error',
                text: results?.length ?
                    'Update failed; showing previous scores' : 'Update failed',
            }));
        this._sectionItems[name] = section.get_children();
        for (const child of this._sectionItems[name])
            section.remove_child(child);
        section.destroy();
        this._layout();
    }

    _clearLayout() {
        for (const items of Object.values(this._sectionItems)) {
            for (const item of items) {
                const parent = item.get_parent();
                if (parent)
                    parent.remove_child(item);
            }
        }
        for (const section of this._layoutSections) {
            const parent = section.get_parent();
            if (parent)
                parent.remove_child(section);
            section.destroy();
        }
        this._layoutSections = [];
    }

    _layout() {
        this._clearLayout();
        this._sections = {};
        const visibleNames = Object.keys(this._sectionVisible)
            .filter(name => this._sectionVisible[name]);
        this._widget.vertical = true;
        this._widget.visible = visibleNames.length > 0;

        for (const name of visibleNames) {
            const section = new St.BoxLayout({
                style_class: 'sports-scores-section',
                vertical: true,
                visible: true,
            });
            this._widget.add_child(section);
            for (const item of this._sectionItems[name])
                section.add_child(item);
            this._layoutSections.push(section);
            this._sections[name] = section;
        }

        if (visibleNames.length && this._widget.get_preferred_height(-1)[1] > this._availableHeight) {
            this._widget.vertical = false;
            const theme = this._widget.get_theme_node();
            const maxSectionHeight = this._availableHeight -
                theme.get_padding(St.Side.TOP) - theme.get_padding(St.Side.BOTTOM) -
                theme.get_border_width(St.Side.TOP) - theme.get_border_width(St.Side.BOTTOM);

            for (const name of visibleNames) {
                let section = this._sections[name];
                if (section.get_preferred_height(-1)[1] <= maxSectionHeight)
                    continue;

                const [header, ...content] = this._sectionItems[name];
                for (const item of content)
                    section.remove_child(item);
                for (const item of content) {
                    section.add_child(item);
                    if (section.get_children().length > 2 &&
                        section.get_preferred_height(-1)[1] > maxSectionHeight) {
                        section.remove_child(item);
                        const next = new St.BoxLayout({
                            style_class: 'sports-scores-section',
                            vertical: true,
                            visible: true,
                        });
                        this._widget.insert_child_above(next, section);
                        this._layoutSections.push(next);
                        next.add_child(new St.Label({
                            style_class: 'sports-scores-league',
                            text: header.text,
                        }));
                        next.add_child(item);
                        section = next;
                    }
                }
            }
        }
        for (const name of Object.keys(this._sectionVisible)) {
            if (!this._sectionVisible[name]) {
                const section = new St.BoxLayout({
                    style_class: 'sports-scores-section',
                    vertical: true,
                    visible: false,
                });
                this._sections[name] = section;
                this._layoutSections.push(section);
            }
        }
    }

    disable() {
        this._enabled = false;
        this._settings.disconnect(this._settingsChangedId);
        this._stopBackend();
        this._requestQueue = [];
        for (const process of this._processes)
            process.force_exit();
        this._processes.clear();
        Main.layoutManager.disconnect(this._monitorsChangedId);
        global.display.disconnect(this._workareasChangedId);
        this._menu.destroy();
        this._widget.destroy();
        this._logos.clear();
        this._views = {};
        this._sectionItems = {};
        this._layoutSections = [];
        this._sections = {};
        this._sectionVisible = {};
        this._widget = null;
        this._menu = null;
        this._menuManager = null;
    }
}
