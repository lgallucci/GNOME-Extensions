import GLib from 'gi://GLib';

export function configPath() {
    let configRoot = GLib.getenv('XDG_CONFIG_HOME');
    if (!configRoot || !GLib.path_is_absolute(configRoot))
        configRoot = GLib.build_filenamev([GLib.get_home_dir(), '.config']);
    return GLib.build_filenamev([configRoot, 'desktop-weather', 'config.json']);
}

export function loadSettings() {
    const path = configPath();
    if (!GLib.file_test(path, GLib.FileTest.EXISTS))
        return {city: 'London, United Kingdom', unit: 'celsius', colorIcons: false};

    const [, contents] = GLib.file_get_contents(path);
    const settings = JSON.parse(new TextDecoder().decode(contents));
    if (typeof settings?.city !== 'string' || settings.city.trim().length < 2)
        throw new Error('City must contain at least two characters.');
    if (settings.unit !== 'celsius' && settings.unit !== 'fahrenheit')
        throw new Error("Unit must be 'celsius' or 'fahrenheit'.");
    if (settings.colorIcons !== undefined && typeof settings.colorIcons !== 'boolean')
        throw new Error('Color weather icons must be true or false.');
    return {city: settings.city, unit: settings.unit, colorIcons: settings.colorIcons ?? false};
}

export function ensureConfigDirectory() {
    const directory = GLib.path_get_dirname(configPath());
    if (GLib.mkdir_with_parents(directory, 0o700) !== 0)
        throw new Error(`Could not create settings directory: ${directory}`);
    return directory;
}

export function saveSettings(settings) {
    const city = settings.city.trim();
    if (city.length < 2)
        throw new Error('City must contain at least two characters.');
    if (settings.unit !== 'celsius' && settings.unit !== 'fahrenheit')
        throw new Error("Unit must be 'celsius' or 'fahrenheit'.");
    if (typeof settings.colorIcons !== 'boolean')
        throw new Error('Color weather icons must be true or false.');
    ensureConfigDirectory();
    GLib.file_set_contents(configPath(), JSON.stringify({...settings, city}, null, 2));
}
