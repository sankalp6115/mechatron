# Mechatron ⌨

> A minimal, system-wide mechanical keyboard sound simulator for macOS — built with Electron.

Mechatron plays a mechanical keyboard sound on **every keypress, system-wide** — even when the app is in the background or minimised. Switch between sound packs instantly, control volume, and drop in any Mechvibes-compatible pack without touching a line of code.

---

## Screenshots

<!-- ![ss](asset/image/image.png) -->
<img src="asset/image/image.png" alt="A description" height="450">

---

## Features

### 🌐 System-wide key detection
Mechatron captures keypresses at the OS level using a native macOS `CGEventTap` hook via [`iohook-macos`](https://github.com/hcanas/iohook-macos). This means sounds play **regardless of which app is focused** — while you type in VS Code, Terminal, your browser, or anywhere else. When the app window is focused it falls back to DOM events automatically.

### 🎵 Mechvibes-compatible sound packs
Mechatron uses the exact same sound pack format as [**Mechvibes**](https://mechvibes.com) — the original and most popular mechanical keyboard sound simulator. If you already have Mechvibes packs, they work out of the box. The entire Mechvibes community library of hundreds of packs is instantly compatible.

Two pack formats are supported:

| Format | How it works |
|---|---|
| `single` | One audio file per pack. Each key maps to a `[startMs, durationMs]` slice of the file. Zero file overhead, instant loading. |
| `multi` | Multiple audio files per pack. Each key maps to a specific filename. All files are decoded and cached in memory on load for zero-latency playback. |

### 📂 Drop-in pack management
No configuration needed. Drop a folder containing `config.json` and audio file(s) into `asset/audio/` and the app picks it up automatically on next launch. The sound pack selector is populated dynamically by scanning the directory — no hardcoding.

### 🔇 Hold-key suppression
Mechatron plays a sound **once per physical keypress**, not once per OS key-repeat event. Holding down Backspace to delete text won't trigger a rapid-fire sound loop. This is handled separately for both the DOM path (`e.repeat`) and the global hook path (a per-keycode held-state map with a 350ms release timeout).

### 🔊 Audio pipeline
- Web Audio API with a **dynamics compressor** on the master bus — prevents clipping when typing fast
- Per-keypress micro pitch variation (±3%) so rapid same-key presses don't sound robotic
- Volume slider with smooth `setTargetAtTime` ramping

### 🎛 Live stats
- Last key display with pop animation
- Total keystroke counter
- System-wide / window-only mode badge

---

## Getting started

### Prerequisites

- macOS 11+
- Node.js 18+

### Install

```bash
git clone https://github.com/sankalp6115/mechatron
cd mechatron
npm install
npm run rebuild
npm start
```

### Accessibility permission

On first launch, macOS will show a one-time system dialog asking to grant Mechatron **Accessibility** access. This is required for the system-wide keyboard hook. Click **Open System Settings**, find Mechatron in the list, and enable it.

> The permission is remembered by macOS. You will **not** be prompted again on subsequent launches.

If you accidentally denied it:
`System Settings → Privacy & Security → Accessibility → enable Mechatron`

---

## Adding sound packs

### Option A — Mechvibes packs (recommended)

1. Go to **[mechvibes.com/sound-packs](https://mechvibes.com/sound-packs)**
2. Download any pack (hundreds available, most are free)
3. Unzip it — you'll get a folder with `config.json` and one or more audio files
4. Move the folder to `asset/audio/` inside the Mechatron project directory
5. Relaunch the app — the pack appears in the dropdown automatically

### Option B — Make your own

Create a folder in `asset/audio/` with:

**`config.json`** (single-file pack):
```json
{
    "name": "My Pack",
    "key_define_type": "single",
    "sound": "sound.ogg",
    "defines": {
        "28": [1200, 180],
        "57": [2100, 220]
    }
}
```

**`config.json`** (multi-file pack):
```json
{
    "name": "My Pack",
    "key_define_type": "multi",
    "defines": {
        "28": "enter.mp3",
        "57": "space.mp3",
        "14": "backspace.mp3"
    }
}
```

Supported audio formats: `.ogg`, `.mp3`, `.wav`

### Key ID reference

Config keys use **Linux evdev scancodes** for the main keyboard block, and Mechvibes extended IDs for navigation/special keys:

| Key | ID | Key | ID |
|---|---|---|---|
| Escape | 1 | Space | 57 |
| Backspace | 14 | CapsLock | 58 |
| Tab | 15 | LShift | 42 |
| Enter | 28 | RShift | 54 |
| LCtrl | 29 | LAlt | 56 |
| A–Z | 30–38, 44–50, 16–27 | 0–9 | 2–11 |
| Arrow Up | 57416 | Arrow Down | 57424 |
| Arrow Left | 57419 | Arrow Right | 57421 |
| Home | 3655 | End | 3663 |
| Page Up | 3657 | Page Down | 3665 |
| Insert | 3666 | Delete | 3667 |
| LCmd | 3675 | RCmd | 3676 |
| RAlt | 3640 | NumEnter | 3612 |
| F1–F10 | 59–68 | F11–F12 | 87–88 |

---

## Project structure

```
mechatron/
├── main.js          # Electron main process — window, IPC, iohook-macos
├── preload.js       # Context bridge — exposes IPC to renderer safely
├── renderer.js      # All audio logic, keycode mapping, UI state
├── index.html       # App UI
├── style.css        # Styles
├── package.json
├── entitlements.mac.plist   # Required for CGEventTap + hardened runtime
└── asset/
    └── audio/
        ├── cherrymx-black-abs/
        │   ├── config.json
        │   └── sound.ogg
        ├── penumbra/
        │   ├── config.json
        │   ├── gui_type1.ogg
        │   └── gui_type2.ogg
        └── ...
```

---

## Build

```bash
npm run build    # produces dist/Mechatron.dmg
```

Requires the `entitlements.mac.plist` to be present for the `CGEventTap` accessibility entitlement.

---

## How it works

### System-wide key capture
[`iohook-macos`](https://github.com/hcanas/iohook-macos) installs a `CGEventTap` — a macOS Core Graphics event intercept that sits in the event stream at the OS level. It sends raw `keyCode` values (macOS CGKeyCodes) to the Electron main process via a native Node.js addon, which forwards them to the renderer over Electron IPC.

### Keycode translation
macOS CGKeyCodes don't match the Linux evdev scancodes that Mechvibes config files use. Mechatron maintains a complete translation table (`MAC_TO_DEFINE`) mapping every macOS keycode to the correct Linux scancode or Mechvibes extended ID. The DOM fallback path uses `e.code` (physical key strings like `"KeyA"`, `"ShiftLeft"`) which maps directly to Linux scancodes without ambiguity.

### Audio slicing (single packs)
The entire audio file is decoded into an `AudioBuffer` once at load time. On each keypress, `config.defines[keyId]` gives `[startMs, durationMs]`. The renderer converts these to sample indices and copies just those samples into a new short `AudioBuffer`, then plays it via a `BufferSourceNode`. This is instantaneous — no file I/O at playback time.

### Audio lookup (multi packs)
All unique filenames in `config.defines` are decoded in parallel (`Promise.all`) at load time into a `Map<filename, AudioBuffer>`. On each keypress, `config.defines[keyId]` gives the filename, and the pre-decoded buffer is retrieved and played immediately. `null` values in defines mean that key is intentionally silent.

---

## Attribution

### Mechvibes
Mechatron's sound pack format — `config.json` structure, define key IDs, the single/multi pack distinction, and the audio slicing technique — is directly inspired by and compatible with **[Mechvibes](https://mechvibes.com)**, created by [hainguyents13](https://github.com/hainguyents13/mechvibes).

Mechvibes is the original mechanical keyboard sound simulator and has built an incredible community of sound pack creators. If you enjoy Mechatron, please check out Mechvibes and support its community:

- 🌐 **Website**: [mechvibes.com](https://mechvibes.com)
- 💾 **Source**: [github.com/hainguyents13/mechvibes](https://github.com/hainguyents13/mechvibes)
- 🎵 **Sound packs**: [mechvibes.com/sound-packs](https://mechvibes.com/sound-packs)

All sound packs distributed with or used by Mechatron remain the property of their respective creators. Mechatron does not redistribute any sound packs — users supply their own.

### Dependencies

| Package | Purpose |
|---|---|
| [Electron](https://electronjs.org) | Cross-platform desktop app framework |
| [iohook-macos](https://github.com/hcanas/iohook-macos) | System-wide keyboard hook via `CGEventTap` |
| [electron-builder](https://electron.build) | macOS `.dmg` packaging |

---

## License

MIT — see [LICENSE](LICENSE).

Sound packs are not included and are subject to their own licenses. See each pack's `config.json` for author attribution.