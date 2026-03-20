'use strict';

// ═══════════════════════════════════════════════════════════════════════════
//  MECHATRON — Renderer
//
//  Sound technique (same as Mechvibes):
//    Each pack ships one audio file (sound.ogg) and a config.json.
//    config.json "defines" maps a key-code → [startMs, durationMs].
//    On each keypress we slice that region out of the decoded AudioBuffer
//    and play just that slice — no separate files needed.
//
//  Key-code translation:
//    The JSON uses Linux/X11 scan codes (what Mechvibes was built on).
//    iohook-macos gives us macOS CGKeyCodes.
//    We map macOS → Linux scan codes so the same config.json works.
// ═══════════════════════════════════════════════════════════════════════════

// ── Audio context ─────────────────────────────────────────────────────────

const AC  = window.AudioContext || window.webkitAudioContext;
const ctx = new AC();

const masterGain = ctx.createGain();
const comp       = ctx.createDynamicsCompressor();
comp.threshold.value = -10;
comp.knee.value      = 6;
comp.ratio.value     = 3;
comp.attack.value    = 0.001;
comp.release.value   = 0.06;
masterGain.connect(comp);
comp.connect(ctx.destination);

let volume = 0.75;
masterGain.gain.value = volume;

const resume = () => { if (ctx.state === 'suspended') ctx.resume(); };
document.addEventListener('keydown', resume, { once: true });
document.addEventListener('click',   resume, { once: true });

// ── Pack state ────────────────────────────────────────────────────────────
//
// Two formats exist in the wild:
//
//  key_define_type = "single"
//    One audio file per pack (config.sound).
//    defines[keyId] = [startMs, durationMs]
//    → slice that region from the single AudioBuffer and play it.
//
//  key_define_type = "multi"
//    Multiple audio files per pack.
//    defines[keyId] = "filename.ogg"  (or null = silent)
//    → load ALL unique filenames upfront into multiBuffers map,
//      then play the right buffer on each keypress.

let currentPackId  = null;
let keyDefineType  = 'single';
let defines        = {};       // raw defines object from config.json

// single mode
let singleBuffer   = null;     // the one decoded AudioBuffer

// multi mode
let multiBuffers   = {};       // filename → decoded AudioBuffer

// Base path for audio fetches — resolved at init time.
// In dev: relative './asset/audio'  |  In packaged app: absolute file:// path
let audioBasePath  = './asset/audio';

// ── Key code translation ─────────────────────────────────────────────────────
//
// Mechvibes defines use Linux/evdev scancodes. Verified from configs:
//   1=Esc, 14=Backspace, 15=Tab, 28=Enter, 29=LCtrl,
//   42=LShift, 54=RShift, 56=LAlt, 57=Space, 58=CapsLock
// Extended keys use Mechvibes own IDs:
//   57416=Up 57424=Down 57419=Left 57421=Right
//   3655=Home 3657=PgUp 3663=End 3665=PgDn 3666=Ins 3667=Del
//   3612=NumEnter 3613=Num-slash 3637=Num-star 3639=NumLock
//   3675=LWin 3676=RWin 3677=Menu 3653=PrintScr 3640=RAlt

const MAC_TO_DEFINE = {
    53:1,   // Escape
    122:59, 120:60, 99:61, 118:62, 96:63, 97:64,  // F1-F6
    98:65,  100:66, 101:67, 109:68, 103:87, 111:88, // F7-F12
    // Number row
    50:41,  // backtick
    18:2, 19:3, 20:4, 21:5, 23:6, 22:7, 26:8, 28:9, 25:10, 29:11,
    27:12,  // minus
    24:13,  // equal
    51:14,  // Backspace
    // Tab row
    48:15,  // Tab
    12:16, 13:17, 14:18, 15:19, 17:20, 16:21, 32:22, 34:23, 31:24, 35:25,
    33:26,  // [
    30:27,  // ]
    42:43,  // backslash
    // Caps row
    57:58,  // CapsLock
    0:30, 1:31, 2:32, 3:33, 5:34, 4:35, 38:36, 40:37, 37:38,
    41:39,  // semicolon
    39:40,  // quote
    36:28,  // Enter
    // Shift row
    56:42,  // LShift
    6:44, 7:45, 8:46, 9:47, 11:48, 45:49, 46:50,
    43:51,  // comma
    47:52,  // period
    44:53,  // slash
    60:54,  // RShift
    // Bottom row
    59:29,    // LCtrl
    55:3675,  // LCmd
    58:56,    // LAlt
    49:57,    // Space
    61:3640,  // RAlt
    54:3676,  // RCmd
    62:97,    // RCtrl
    // Arrows
    126:57416, 125:57424, 123:57419, 124:57421,
    // Nav cluster
    116:3657, 121:3665, 119:3663, 115:3655,
    114:3666, 117:3667, 105:3653, 107:70, 113:119,
    // Numpad
    76:3612, 75:3613, 67:3637, 69:3639,
    78:74, 81:78, 65:83,
    82:82, 83:79, 84:80, 85:81,
    86:75, 87:76, 88:77,
    89:71, 91:72, 92:73,
};

const DOM_CODE_TO_DEFINE = {
    Escape:1, F1:59, F2:60, F3:61, F4:62, F5:63, F6:64,
    F7:65, F8:66, F9:67, F10:68, F11:87, F12:88,
    Backquote:41,
    Digit1:2,Digit2:3,Digit3:4,Digit4:5,Digit5:6,
    Digit6:7,Digit7:8,Digit8:9,Digit9:10,Digit0:11,
    Minus:12, Equal:13, Backspace:14,
    Tab:15,
    KeyQ:16,KeyW:17,KeyE:18,KeyR:19,KeyT:20,
    KeyY:21,KeyU:22,KeyI:23,KeyO:24,KeyP:25,
    BracketLeft:26,BracketRight:27,Backslash:43,
    CapsLock:58,
    KeyA:30,KeyS:31,KeyD:32,KeyF:33,KeyG:34,
    KeyH:35,KeyJ:36,KeyK:37,KeyL:38,
    Semicolon:39,Quote:40,Enter:28,
    ShiftLeft:42,
    KeyZ:44,KeyX:45,KeyC:46,KeyV:47,KeyB:48,
    KeyN:49,KeyM:50,Comma:51,Period:52,Slash:53,
    ShiftRight:54,
    ControlLeft:29, MetaLeft:3675, AltLeft:56,
    Space:57,
    AltRight:3640, MetaRight:3676, ControlRight:97,
    ArrowUp:57416, ArrowDown:57424, ArrowLeft:57419, ArrowRight:57421,
    PageUp:3657, PageDown:3665, End:3663, Home:3655,
    Insert:3666, Delete:3667,
    PrintScreen:3653, ScrollLock:70, Pause:119,
    NumpadEnter:3612, NumpadDivide:3613, NumpadMultiply:3637, NumLock:3639,
    Numpad0:82,Numpad1:79,Numpad2:80,Numpad3:81,
    Numpad4:75,Numpad5:76,Numpad6:77,
    Numpad7:71,Numpad8:72,Numpad9:73,
    NumpadDecimal:83, NumpadSubtract:74, NumpadAdd:78,
};

function domKeyToDefineId(e) {
    return DOM_CODE_TO_DEFINE[e.code] ?? null;
}

// ── Play a key by its define ID ──────────────────────────────────────────

function playDefine(defineId) {
    const entry = defines[String(defineId)];
    // undefined = key not in this pack's defines; null = explicitly silent
    if (entry === undefined || entry === null) return;

    resume();

    if (keyDefineType === 'multi') {
        // entry is a filename string, e.g. "gui_type2.ogg"
        const buf = multiBuffers[entry];
        if (!buf) return;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(masterGain);
        src.start(ctx.currentTime);

    } else {
        // entry is [startMs, durationMs] — slice from singleBuffer
        if (!singleBuffer) return;
        const [startMs, durationMs] = entry;
        const sr          = singleBuffer.sampleRate;
        const startSample = Math.floor((startMs   / 1000) * sr);
        const lenSamples  = Math.floor((durationMs / 1000) * sr);
        if (lenSamples <= 0) return;

        const channels = singleBuffer.numberOfChannels;
        const slice    = ctx.createBuffer(channels, lenSamples, sr);
        for (let ch = 0; ch < channels; ch++) {
            const src  = singleBuffer.getChannelData(ch);
            const dest = slice.getChannelData(ch);
            for (let i = 0; i < lenSamples; i++) dest[i] = src[startSample + i] ?? 0;
        }

        const src = ctx.createBufferSource();
        src.buffer = slice;
        src.connect(masterGain);
        src.start(ctx.currentTime);
    }
}

// ── Load a sound pack ─────────────────────────────────────────────────────

async function fetchBuffer(url) {
    try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const ab = await res.arrayBuffer();
        return await ctx.decodeAudioData(ab);
    } catch { return null; }
}

async function loadPack(packId) {
    const base = `${audioBasePath}/${packId}`;

    // Reset state
    singleBuffer  = null;
    multiBuffers  = {};
    defines       = {};
    keyDefineType = 'single';
    currentPackId = null;

    // Load config
    let config;
    try {
        const res = await fetch(`${base}/config.json`);
        config = await res.json();
    } catch (e) {
        console.error('[mechatron] Failed to load config.json for', packId, e);
        return false;
    }

    defines       = config.defines || {};
    keyDefineType = config.key_define_type || 'single';

    if (keyDefineType === 'multi') {
        // Collect every unique non-null filename referenced in defines
        const filenames = [...new Set(
            Object.values(defines).filter(v => typeof v === 'string')
        )];
        console.log(`[mechatron] multi pack — loading ${filenames.length} audio files`);

        // Load all in parallel
        const results = await Promise.all(
            filenames.map(async (filename) => {
                const buf = await fetchBuffer(`${base}/${filename}`);
                if (!buf) console.warn('[mechatron] Could not load:', filename);
                return [filename, buf];
            })
        );
        for (const [filename, buf] of results) {
            if (buf) multiBuffers[filename] = buf;
        }
        const loaded = Object.keys(multiBuffers).length;
        console.log(`[mechatron] Loaded ${loaded}/${filenames.length} audio files for "${config.name}"`);

    } else {
        // single mode — one audio file, sliced per keypress
        const candidates = [...new Set([
            config.sound,
            'sound.ogg', 'sound.mp3', 'sound.wav',
        ].filter(Boolean))];

        for (const filename of candidates) {
            singleBuffer = await fetchBuffer(`${base}/${filename}`);
            if (singleBuffer) {
                console.log(`[mechatron] single pack — loaded "${filename}" for "${config.name}"`);
                break;
            }
        }
        if (!singleBuffer) {
            console.error('[mechatron] No audio file found for', packId);
            return false;
        }
    }

    currentPackId = packId;
    console.log(`[mechatron] Pack ready: "${config.name}" (${keyDefineType}, ${Object.keys(defines).length} keys)`);
    // Update type badge in editor bar
    const typeEl = document.getElementById('packType');
    if (typeEl) typeEl.textContent = keyDefineType;
    return true;
}

// ── Hold suppression ──────────────────────────────────────────────────────
// Same dual-strategy as before:
//   DOM path  → e.repeat + heldDom set + keyup clear
//   Global hook → heldGlobal map with 350ms release timeout

const HOLD_MS    = 50;
const heldDom    = new Set();
const heldGlobal = new Map();

function globalKeyDown(keyCode) {
    if (heldGlobal.has(keyCode)) {
        clearTimeout(heldGlobal.get(keyCode));
        heldGlobal.set(keyCode, setTimeout(() => heldGlobal.delete(keyCode), HOLD_MS));
        return;
    }
    heldGlobal.set(keyCode, setTimeout(() => heldGlobal.delete(keyCode), HOLD_MS));

    const defineId = MAC_TO_DEFINE[keyCode];
    // DEBUG — logs every keypress so you can verify the mapping
    // Remove once confirmed working
    console.log(`[key] macOS:${keyCode} → defineId:${defineId ?? 'UNMAPPED'} → defines entry:${JSON.stringify(defines[String(defineId)])}`);

    if (defineId !== undefined) {
        playDefine(defineId);
    }
    bumpUI(null, keyCode);
}

// ── System-wide IPC ───────────────────────────────────────────────────────

let isGlobal = false;

if (window.mechatron) {
    window.mechatron.onGlobalKeydown(({ keyCode }) => globalKeyDown(keyCode));
    window.mechatron.onHookStatus(({ ok, needsPermission }) => {
        isGlobal = ok;
        setStatus(ok, needsPermission);
    });
}

// ── DOM fallback ──────────────────────────────────────────────────────────

document.addEventListener('keydown', (e) => {
    if (isGlobal)          return;
    if (e.repeat)          return;
    if (heldDom.has(e.code)) return;
    heldDom.add(e.code);

    playDefine(domKeyToDefineId(e));
    bumpUI(e.key, null);
}, true);

document.addEventListener('keyup', (e) => {
    heldDom.delete(e.code);
}, true);

// ── UI ────────────────────────────────────────────────────────────────────

let totalKS = 0;
const lastKeyEl   = document.getElementById('lastKey');
const ksStat      = document.getElementById('keystrokeStat');
const statusDot   = document.getElementById('statusDot');
const statusLabel = document.getElementById('statusLabel');
const modeBadge   = document.getElementById('modeStat');
const switchSel   = document.getElementById('switchSel');
const packStatus  = document.getElementById('packStatus');

const KC_LABEL = {
    49:'SPC', 36:'↵', 76:'↵', 51:'⌫', 117:'DEL', 48:'⇥',
    53:'ESC', 57:'CAPS', 63:'FN',
    54:'⌘', 55:'⌘', 56:'⇧', 60:'⇧', 58:'⌥', 61:'⌥', 59:'⌃', 62:'⌃',
    123:'←', 124:'→', 125:'↓', 126:'↑',
    0:'A',1:'S',2:'D',3:'F',4:'H',5:'G',6:'Z',7:'X',8:'C',9:'V',
    11:'B',12:'Q',13:'W',14:'E',15:'R',16:'Y',17:'T',
    31:'O',32:'U',34:'I',35:'P',37:'L',38:'J',40:'K',45:'N',46:'M',
};

function bumpUI(domKey, kc) {
    totalKS++;
    if (ksStat) ksStat.textContent = `${totalKS} keystrokes`;

    let label;
    if (kc !== null) {
        label = KC_LABEL[kc] ?? '·';
    } else {
        const MAP = {
            ' ':'SPC','Enter':'↵','Backspace':'⌫','Tab':'⇥','Escape':'ESC',
            'Meta':'⌘','Control':'⌃','Alt':'⌥','Shift':'⇧','CapsLock':'CAPS',
            'Delete':'DEL','ArrowLeft':'←','ArrowRight':'→','ArrowUp':'↑','ArrowDown':'↓',
        };
        label = MAP[domKey] ?? (domKey?.length === 1 ? domKey.toUpperCase() : '·');
    }

    if (lastKeyEl) {
        lastKeyEl.textContent = label;
        lastKeyEl.classList.remove('pop');
        void lastKeyEl.offsetWidth;
        lastKeyEl.classList.add('pop');
    }

    if (statusDot) {
        statusDot.classList.add('flash');
        clearTimeout(statusDot._t);
        statusDot._t = setTimeout(() => {
            statusDot.classList.remove('flash');
            if (isGlobal) statusDot.classList.add('ok');
        }, 110);
    }
}

function setStatus(ok, needsPermission) {
    if (ok) {
        if (statusDot)   statusDot.className     = 'dot ok';
        if (statusLabel) statusLabel.textContent  = 'system-wide';
        if (modeBadge)   { modeBadge.textContent  = 'system-wide'; modeBadge.classList.add('global'); }
        // Hide permission notice if previously shown
        const n = document.getElementById('notice');
        if (n) n.hidden = true;
    } else if (needsPermission) {
        if (statusDot)   statusDot.className     = 'dot warn';
        if (statusLabel) statusLabel.textContent  = 'needs permission';
        const n = document.getElementById('notice');
        if (n) n.hidden = false;
    } else {
        if (statusDot)   statusDot.className     = 'dot warn';
        if (statusLabel) statusLabel.textContent  = 'window only';
    }
}

setTimeout(() => {he
    if (!isGlobal) {
        if (statusDot)   statusDot.className    = 'dot ok';
        if (statusLabel) statusLabel.textContent = 'ready';
        if (modeBadge)   modeBadge.textContent   = 'window only';
    }
}, 900);

// ── Volume control ────────────────────────────────────────────────────────

const volRange = document.getElementById('volRange');
const volNum   = document.getElementById('volNum');
if (volRange) volRange.addEventListener('input', () => {
    volume = volRange.value / 100;
    masterGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
    if (volNum) volNum.textContent = volRange.value;
});

const noticeDismiss = document.getElementById('noticeDismiss');
if (noticeDismiss) noticeDismiss.addEventListener('click', () => {
    const n = document.getElementById('notice');
    if (n) n.hidden = true;
});

// ── Dynamic pack list + init ──────────────────────────────────────────────

async function init() {
    // packsMap: id → pack object (includes audioFile resolved by main process)
    const packsMap = {};

    // Resolve the correct audio base path for this environment.
    // In dev: use relative path. In packaged app: use absolute file:// path
    // so fetch() can reach files inside the .app bundle's Resources folder.
    if (window.mechatron) {
        try {
            const absPath = await window.mechatron.getAudioBasePath();
            if (absPath) {
                // Convert OS path to a file:// URL that fetch() understands
                audioBasePath = 'file://' + absPath.replace(/ /g, '%20');
            }
        } catch (e) {
            console.warn('[mechatron] Could not resolve audio base path, using default');
        }
    }

    if (window.mechatron && switchSel) {
        const packs = await window.mechatron.getSoundPacks();

        if (packs.length === 0) {
            const opt = document.createElement('option');
            opt.value = '';
            opt.textContent = 'No packs found in asset/audio/';
            switchSel.appendChild(opt);
            if (packStatus) { packStatus.textContent = 'no packs found'; packStatus.className = 'pack-status missing'; }
        } else {
            for (const pack of packs) {
                packsMap[pack.id] = pack;
                const opt = document.createElement('option');
                opt.value       = pack.id;
                opt.textContent = pack.name;
                switchSel.appendChild(opt);
            }

            // Load first pack by default
            const first = packs[0];
            switchSel.value = first.id;
            const ok = await loadPack(first.id);
            if (packStatus) {
                packStatus.textContent = ok ? `${packs.length} pack${packs.length > 1 ? 's' : ''} found ✓` : 'load error';
                packStatus.className   = ok ? 'pack-status loaded' : 'pack-status missing';
            }
        }
    }

    switchSel?.addEventListener('change', async (e) => {
        const id = e.target.value;
        if (!id) return;
        if (packStatus) { packStatus.textContent = 'loading…'; packStatus.className = 'pack-status'; }
        heldGlobal.forEach(t => clearTimeout(t));
        heldGlobal.clear();
        heldDom.clear();
        const pack = packsMap[id];
        const ok   = await loadPack(id);
        if (packStatus) {
            packStatus.textContent = ok ? 'loaded ✓' : 'load error';
            packStatus.className   = ok ? 'pack-status loaded' : 'pack-status missing';
        }
    });

    const editor = document.getElementById('editor');
    if (editor) editor.focus();
}

init();