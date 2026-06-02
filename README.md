# OBS Timestamps

A lightweight Electron app for setting timestamped markers during OBS Studio recordings. Markers are captured in real time via OBS WebSocket and can be exported as EDL, chapter lists, or plain text.

## Features

- Global hotkeys for setting markers while OBS is in the foreground
- Multiple marker categories (Highlight, Cut, Scene, Note, Error) with custom colors
- Live timecode display synced to OBS recording state
- Detects recording, pause, and stop states automatically
- Frame-accurate EDL export (CMX 3600) with configurable recording FPS
- YouTube/MKV chapter export and plain-text timestamp list
- First-run onboarding walkthrough
- Crash recovery: unsaved markers are restored after an unexpected exit

## Requirements

- [Node.js](https://nodejs.org/) 18 or later
- [OBS Studio](https://obsproject.com/) 28 or later (built-in WebSocket server)

## Setup

Install all dependencies (root + frontend):

```bash
npm run setup
```

## Development

Start the app with hot reload:

```bash
npm run dev
```

## OBS Configuration

1. Open OBS Studio
2. Go to **Tools > WebSocket Server Settings**
3. Enable **WebSocket Server**
4. Leave the port at `4455` (default)
5. Optionally set a password

## Usage

| Action | Default Hotkey |
|---|---|
| Highlight marker | F9 |
| Cut marker | F10 |
| Marker with label | Type label + Enter |

Hotkeys work globally and are fully remappable in the **Hotkeys** tab.

## Export Formats

| Format | Use case |
|---|---|
| EDL | DaVinci Resolve, Adobe Premiere Pro (CMX 3600, frame-accurate) |
| TXT | Plain timestamp list for notes |
| Chapters | YouTube descriptions and MKV chapter files (`HH:MM:SS Title`) |

For EDL export, set the recording FPS in **Settings > Export** to match your OBS output (e.g. 60 fps). When OBS is connected, the FPS is detected automatically.

## Build

Produce a Windows installer:

```bash
npm run package
```

Output: `dist-app/OBS Timestamps Setup <version>.exe`

## Tech Stack

- [Electron](https://www.electronjs.org/) 29
- [React](https://react.dev/) 18
- [Vite](https://vitejs.dev/) 5
- [obs-websocket-js](https://github.com/obs-websocket-community-projects/obs-websocket-js) 5
