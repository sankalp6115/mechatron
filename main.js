const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs   = require('fs');

let mainWindow;
let iohook;

try {
    iohook = require('iohook-macos');
} catch (e) {
    console.warn('[mechatron] iohook-macos not available:', e.message);
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 500,
        height: 520,
        minWidth: 460,
        minHeight: 480,
        titleBarStyle: 'hiddenInset',
        backgroundColor: '#ffffff',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js')
        }
    });
    mainWindow.loadFile('index.html');
    mainWindow.webContents.on('did-finish-load', startGlobalHook);
}

// ── IPC: scan sound packs ──────────────────────────────────────────────────
// Returns array of { id, name } objects — one per valid sound pack directory.
// A valid pack has both config.json and sound.ogg (or .mp3/.wav).

ipcMain.handle('get-sound-packs', () => {
    const soundsDir = path.join(__dirname, 'asset', 'audio_16k');
    const result    = [];

    console.log('[mechatron] Scanning:', soundsDir);

    if (!fs.existsSync(soundsDir)) {
        console.warn('[mechatron] Directory not found:', soundsDir);
        return result;
    }

    const entries = fs.readdirSync(soundsDir, { withFileTypes: true });
    console.log('[mechatron] Entries:', entries.map(e => e.name + (e.isDirectory() ? '/' : '')).join(', '));

    for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dir        = path.join(soundsDir, entry.name);
        const configPath = path.join(dir, 'config.json');

        if (!fs.existsSync(configPath)) {
            console.warn('[mechatron] SKIP "' + entry.name + '" — no config.json');
            continue;
        }

        let config;
        try {
            config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        } catch (e) {
            console.warn('[mechatron] SKIP "' + entry.name + '" — bad config.json:', e.message);
            continue;
        }

        // Check audio file — trust config.json sound field first,
        // then scan for any audio file in the folder.
        const dirFiles  = fs.readdirSync(dir);
        const audioExts = ['.ogg', '.mp3', '.wav', '.flac'];
        const candidates = [
            config.sound,
            ...dirFiles.filter(f => audioExts.includes(path.extname(f).toLowerCase()))
        ].filter(Boolean);

        const audioFile = candidates.find(f => fs.existsSync(path.join(dir, f)));

        if (!audioFile) {
            console.warn('[mechatron] SKIP "' + entry.name + '" — no audio file. Dir:', dirFiles.join(', '));
            continue;
        }

        console.log('[mechatron] OK   "' + entry.name + '" name="' + config.name + '" audio=' + audioFile);
        result.push({ id: entry.name, name: config.name || entry.name, audioFile });
    }

    console.log('[mechatron] Total:', result.length, 'packs');
    return result;
});

// ── Global key hook ────────────────────────────────────────────────────────

function startGlobalHook() {
    if (!iohook) {
        mainWindow.webContents.send('hook-status', { ok: false, reason: 'module-missing' });
        return;
    }

    // Check first — never call requestAccessibilityPermissions() if already granted.
    // Calling request() when permission is already granted is what triggers the
    // repeated system prompt on every launch.
    const perms = iohook.checkAccessibilityPermissions();

    if (perms.hasPermissions) {
        // Already granted — attach immediately, no prompt
        attachHook();
        return;
    }

    // Not yet granted — show our in-app notice, then open System Settings once.
    // Do NOT call requestAccessibilityPermissions() on subsequent launches if
    // the user previously denied; only call it the first time (perms === false).
    mainWindow.webContents.send('hook-status', { ok: false, needsPermission: true });
    iohook.requestAccessibilityPermissions(); // opens System Settings pane once

    // Poll until granted (user may grant without restarting app)
    const t = setInterval(() => {
        if (iohook.checkAccessibilityPermissions().hasPermissions) {
            clearInterval(t);
            attachHook();
            mainWindow.webContents.send('hook-status', { ok: true });
        }
    }, 2000);
}

function attachHook() {
    iohook.on('keyDown', ({ keyCode }) => {
        if (mainWindow && !mainWindow.isDestroyed())
            mainWindow.webContents.send('global-keydown', { keyCode });
    });
    iohook.startMonitoring();
    mainWindow.webContents.send('hook-status', { ok: true });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
    try { if (iohook) iohook.stopMonitoring(); } catch (_) {}
    if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
});