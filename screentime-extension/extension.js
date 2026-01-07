const St = imports.gi.St;
const Main = imports.ui.main;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const GObject = imports.gi.GObject;
const PanelMenu = imports.ui.panelMenu;
const PopupMenu = imports.ui.popupMenu;
const ExtensionUtils = imports.misc.extensionUtils;
const Me = ExtensionUtils.getCurrentExtension();
const Clutter = imports.gi.Clutter;

let extensionInstance = null;

const ScreentimeIndicator = GObject.registerClass(
    class ScreentimeIndicator extends PanelMenu.Button {
        _init(extension) {
            super._init(0.5, "ScreentimeIndicator");
            this._extension = extension;

            this.label = new St.Label({
                text: "Screentime",
                y_align: Clutter.ActorAlign.CENTER
            });

            this.add_child(this.label);
            this.menu.connect('open-state-changed', () => this._onMenuOpenStateChanged());
        }

        _onMenuOpenStateChanged() {
            if (this.menu.isOpen) {
                this._refreshMenu();
            }
        }

        _refreshMenu() {
            this.menu.removeAll();

            let data = this._extension.getDataForToday();
            if (!data) {
                this.menu.addMenuItem(new PopupMenu.PopupMenuItem("No data for today", { reactive: false }));
                return;
            }

            let { hours, minutes, seconds, appData } = data;

            let totalItem = new PopupMenu.PopupMenuItem(`Total time: ${hours}h ${minutes}m ${seconds}s`, { reactive: false });
            this.menu.addMenuItem(totalItem);

            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

            // Convert appData object to array and sort
            let appList = [];
            for (let key in appData) {
                appList.push(appData[key]);
            }
            appList.sort((a, b) => b[1] - a[1]); // Sort by time (index 1) descending

            let topApps = appList.slice(0, 5);

            for (let [appName, time] of topApps) {
                let h = Math.floor(time / 3600);
                let m = Math.floor((time % 3600) / 60);
                let s = Math.floor(time % 60);
                this.menu.addMenuItem(new PopupMenu.PopupMenuItem(`${appName}: ${h}h ${m}m ${s}s`, { reactive: false }));
            }
        }

        update() {
            // If the menu is open, refresh it to show live counting
            if (this.menu.isOpen) {
                this._refreshMenu();
            }
        }
    }
);

class Extension {
    constructor() {
        this._data = {};
        this._jsonPath = GLib.build_filenamev([Me.path, "data.json"]);
        this._timeoutId = 0;
        this._lastSaveTime = 0;
        this._indicator = null;
    }

    enable() {
        this._loadData();

        this._indicator = new ScreentimeIndicator(this);
        Main.panel.addToStatusArea('screentime-extension', this._indicator);

        // Update loop every second
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }

        this._saveData(); // Force save on disable

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    getDataForToday() {
        let dateKey = this._getDateKey();
        if (!this._data[dateKey]) return null;

        let time = this._data[dateKey].time;
        return {
            hours: Math.floor(time / 3600),
            minutes: Math.floor((time % 3600) / 60),
            seconds: Math.floor(time % 60),
            appData: this._data[dateKey].application
        };
    }

    _getDateKey() {
        let now = GLib.DateTime.new_now_local();
        return now.format("%Y-%m-%d");
    }

    _getActiveAppName() {
        // Try to get the active window from global display
        // global.display is available in GNOME Shell
        let window = global.display.focus_window;

        if (!window) return "Unknown";

        // Prefer the window class (Application name)
        let wmClass = window.get_wm_class();
        if (wmClass) return wmClass;

        // Fallback to parsing title
        let title = window.get_title();
        if (!title) return "Unknown";

        // Original logic: split by - or — and take the last part
        let parts = title.split(/[-—]/).map(s => s.trim());
        return parts[parts.length - 1] || "Unknown";
    }

    _tick() {
        let dateKey = this._getDateKey();

        if (!this._data[dateKey]) {
            this._data[dateKey] = {
                time: 0,
                application: {}
            };
            this._pruneData();
        }

        this._data[dateKey].time++;

        let appName = this._getActiveAppName();
        let appData = this._data[dateKey].application;

        if (!appData[appName]) {
            // [appName, timeSeconds]
            appData[appName] = [appName, 0];
        }
        appData[appName][1]++;

        // Update UI
        if (this._indicator) {
            this._indicator.update();
        }

        // Save periodically (every 60s)
        let now = GLib.get_monotonic_time() / 1000000;
        if (now - this._lastSaveTime > 60) {
            this._saveData();
            this._lastSaveTime = now;
        }
    }

    _pruneData() {
        let keys = Object.keys(this._data).sort();
        // Keep 7 days
        while (keys.length > 7) {
            let toRemove = keys.shift();
            delete this._data[toRemove];
        }
    }

    _loadData() {
        if (!GLib.file_test(this._jsonPath, GLib.FileTest.EXISTS)) {
            this._data = {};
            return;
        }

        try {
            let [success, contents] = GLib.file_get_contents(this._jsonPath);
            if (success) {
                // contents is a byte array (Uint8Array in GJS)
                let decoder = new TextDecoder('utf-8');
                let jsonString = decoder.decode(contents);
                this._data = JSON.parse(jsonString);
            }
        } catch (e) {
            log(`Screentime Extension Error: Failed to load data: ${e}`);
            this._data = {};
        }
    }

    _saveData() {
        try {
            let json = JSON.stringify(this._data, null, 2);
            GLib.file_set_contents(this._jsonPath, json);
        } catch (e) {
            log(`Screentime Extension Error: Failed to save data: ${e}`);
        }
    }
}

function init() {
    // Keep consistent with GNOME Shell Extension standards
}

function enable() {
    extensionInstance = new Extension();
    extensionInstance.enable();
}

function disable() {
    if (extensionInstance) {
        extensionInstance.disable();
        extensionInstance = null;
    }
}
