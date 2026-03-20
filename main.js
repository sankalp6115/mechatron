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

// ── Path resolution ────────────────────────────────────────────────────────
// In dev:   __dirname = project root → asset/audio is at __dirname/asset/audio
// In build: __dirname = inside .app/Contents/Resources/app/
//           extraResources copies asset/audio → .app/Contents/Resources/audio
//           app.getPath('exe') points at the binary; process.resourcesPath is
//           the Resources folder — the correct root for packaged assets.

function getAudioDir() {
    if (app.isPackaged) {
        // Built app: extraResources puts audio/ directly in Resources/
        return path.join(process.resourcesPath, 'audio');
    }
    // Dev: audio lives at project root under asset/audio
    return path.join(__dirname, 'asset', 'audio');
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

    mainWindow.loadFile(path.join(__dirname, 'index.html'));
    mainWindow.webContents.on('did-finish-load', startGlobalHook);
}

// ── IPC: scan sound packs ──────────────────────────────────────────────────

ipcMain.handle('get-sound-packs', () => {
    const soundsDir = getAudioDir();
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

// ── IPC: resolve audio base URL for renderer fetch() calls ─────────────────
// In dev the renderer fetches ./asset/audio/<pack>/<file> relative to index.html.
// In a packaged app we need to tell the renderer the correct absolute path so
// it can construct a file:// URL to fetch from.

ipcMain.handle('get-audio-base-path', () => {
    return getAudioDir();
});

// ── Global key hook ────────────────────────────────────────────────────────

function startGlobalHook() {
    if (!iohook) {
        mainWindow.webContents.send('hook-status', { ok: false, reason: 'module-missing' });
        return;
    }

    // macOS sometimes returns hasPermissions=false on the very first check after
    // launch even when the app IS in the Accessibility list and toggled on —
    // the trust DB hasn't propagated to the new process yet.
    // Strategy: retry up to 5 times over 2 seconds before concluding we
    // genuinely don't have permission. Only call requestAccessibilityPermissions()
    // (which opens System Settings) if we still don't have it after all retries.

    let attempts = 0;
    const MAX_ATTEMPTS = 5;
    const RETRY_MS     = 400;

    function tryAttach() {
        attempts++;
        const perms = iohook.checkAccessibilityPermissions();

        if (perms.hasPermissions) {
            // Got it — attach immediately
            console.log('[mechatron] Accessibility granted (attempt ' + attempts + ')');
            attachHook();
            return;
        }

        if (attempts < MAX_ATTEMPTS) {
            // Not yet — wait and retry (handles the macOS trust DB propagation delay)
            setTimeout(tryAttach, RETRY_MS);
            return;
        }

        // Exhausted retries — genuinely not granted yet.
        // Show in-app notice but do NOT call requestAccessibilityPermissions() —
        // that opens System Settings every single launch which is what caused the
        // repeated prompt. Let the user grant it manually from the notice.
        console.warn('[mechatron] Accessibility not granted after ' + MAX_ATTEMPTS + ' attempts');
        mainWindow.webContents.send('hook-status', { ok: false, needsPermission: true });

        // Keep polling silently in the background — if the user grants it while
        // the app is open, it will activate without needing a restart.
        const poll = setInterval(() => {
            if (iohook.checkAccessibilityPermissions().hasPermissions) {
                clearInterval(poll);
                attachHook();
                mainWindow.webContents.send('hook-status', { ok: true });
            }
        }, 2000);
    }

    tryAttach();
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