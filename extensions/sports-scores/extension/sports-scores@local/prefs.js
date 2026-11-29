import Adw from 'gi://Adw';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {LEAGUES} from './scores.js';

export default class SportsScoresPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings('org.gnome.shell.extensions.sports-scores');
        const page = new Adw.PreferencesPage();
        const rows = [];

        for (const [name, league] of Object.entries(LEAGUES)) {
            if (!league.teams)
                continue;
            const group = new Adw.PreferencesGroup({title: name});
            for (const team of league.teams) {
                const row = new Adw.SwitchRow({title: team});
                row.active = settings.get_strv('teams').includes(team);
                row.connect('notify::active', () => {
                    const selected = rows.filter(item => item.row.active).map(item => item.team);
                    settings.set_strv('teams', selected);
                });
                rows.push({team, row});
                group.add(row);
            }
            page.add(group);
        }

        window.add(page);
    }
}
