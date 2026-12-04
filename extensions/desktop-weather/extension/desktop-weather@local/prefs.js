import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {loadSettings, saveSettings} from './settings.js';

export default class DesktopWeatherPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: 'Weather settings'});
        const city = new Adw.EntryRow({title: 'City or location'});
        const unit = new Adw.ComboRow({
            title: 'Temperature units',
            model: Gtk.StringList.new(['Celsius', 'Fahrenheit']),
        });
        const colorIcons = new Adw.SwitchRow({title: 'Use color weather icons'});
        const status = new Adw.ActionRow({visible: false});
        const save = new Gtk.Button({
            label: 'Save',
            valign: Gtk.Align.CENTER,
        });
        const saveRow = new Adw.ActionRow();
        saveRow.add_suffix(save);

        try {
            const settings = loadSettings();
            city.text = settings.city;
            unit.selected = settings.unit === 'fahrenheit' ? 1 : 0;
            colorIcons.active = settings.colorIcons;
        } catch (error) {
            console.error(`Desktop Weather: Could not load settings: ${error.message}`);
            status.title = `Could not load saved settings: ${error.message}`;
            status.visible = true;
        }

        save.connect('clicked', () => {
            try {
                saveSettings({
                    city: city.text,
                    unit: unit.selected === 1 ? 'fahrenheit' : 'celsius',
                    colorIcons: colorIcons.active,
                });
                status.visible = false;
                window.close();
            } catch (error) {
                console.error(`Desktop Weather: Could not save settings: ${error.message}`);
                status.title = `Could not save settings: ${error.message}`;
                status.visible = true;
            }
        });

        for (const row of [city, unit, colorIcons, status, saveRow])
            group.add(row);
        page.add(group);
        window.add(page);
    }
}
