<p align="center">
  <img src="app-icon.svg" width="96" alt="Journal By Anshuman logo">
</p>

<h1 align="center">Journal By Anshuman</h1>

<p align="center">
  A fast, private, encrypted note-taking app for Windows.<br>
  Block editor, linked notes, tasks, sticky notes and quick capture, all in a ~3 MB installer.
</p>

<p align="center">
  <a href="https://github.com/Work-Anshuman/journal-by-anshuman/releases/latest"><img alt="Download" src="https://img.shields.io/github/v/release/Work-Anshuman/journal-by-anshuman?label=download&color=8b5cf6"></a>
  <a href="LICENSE.txt"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-ec4899"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-f97316">
</p>

![Journal main window](docs/screenshots/main.png)

## Why Journal

- **Private by design.** Every note and attachment is encrypted on your PC with a password only you know. No account, no cloud, no telemetry. The app never connects to the internet.
- **Small and quick.** Built with [Tauri](https://tauri.app) and Rust. It uses the WebView2 engine that's already in Windows, so the installer is about 3 MB and the app opens quickly.
- **Feels like Windows 11.** Fluent design, Mica window material, light and dark themes, 7 accent colors.

## Features

**Writing**
- Block editor with Markdown shortcuts (`#`, `-`, `[]`, `>`, `` ``` ``) and a `/` command menu
- Checklists with due dates, tables, code blocks with syntax highlighting, math (KaTeX), quotes and dividers
- Images and file attachments (encrypted), by paste, drag-and-drop or the `/` menu

**Organizing**
- Pages inside pages (notebooks), drag and drop in the sidebar
- Tags, pins, note colors, archive, and trash that empties after 30 days
- List view or colorful card grid

**Connecting**
- `[[Wiki links]]` between notes, with backlinks
- Graph view of how your notes connect
- Daily notes (Ctrl+D) and templates
- Full-text search and command palette (Ctrl+K)

**Getting things done**
- Tasks view that collects every checkbox from every note, grouped by due date
- Reminders with Windows notifications

**Windows integration**
- **Quick note from anywhere:** press Ctrl+Alt+J (you can change it). Works even while Journal is locked; the note is encrypted as soon as you save it.
- **Sticky notes:** pop any note out as an always-on-top desktop sticky
- Tray icon, start with Windows, close to tray
- Portable mode: run from a USB stick with your notes next to the exe

**Import and export**
- Import Markdown folders, Obsidian vaults, Joplin exports and Google Keep (Takeout)
- Export to Markdown or HTML, print or save as PDF
- Encrypted one-file backups (`.jbackup`) and restore

<table>
  <tr>
    <td><img src="docs/screenshots/cards.png" alt="Card view"></td>
    <td><img src="docs/screenshots/graph.png" alt="Graph view"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/editor.png" alt="Editor with links, checklist and code"></td>
    <td><img src="docs/screenshots/lock.png" alt="Password setup"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/quick-note.png" alt="Quick note window"></td>
    <td><img src="docs/screenshots/sticky.png" alt="Sticky note"></td>
  </tr>
</table>

## Download and install

Get the latest version from **[Releases](https://github.com/Work-Anshuman/journal-by-anshuman/releases/latest)**:

| File | What it is |
|---|---|
| `Journal.By.Anshuman_<version>_x64-setup.exe` | Installer (recommended). Installs for your Windows account; no admin rights needed. |
| `Journal.By.Anshuman.<version>.Portable.exe` | No install. Notes go in a `Journal Data` folder next to the exe. Keep "Portable" in the file name, because that switches on portable mode. |

Requires 64-bit Windows 10 or 11. Windows 11 already has WebView2; the installer adds it on Windows 10 if it's missing.

> **"Windows protected your PC"?** The releases aren't code-signed yet, so SmartScreen warns about them. Click **More info → Run anyway**.
> If **Smart App Control** is on (Windows 11), it blocks unsigned apps and there's no "Run anyway" option. Until the app is signed, you'd need to turn Smart App Control off in *Windows Security → App & browser control*.
> You can check a download against `SHA256SUMS.txt` in the release using `Get-FileHash <file>`.

## Security

| | |
|---|---|
| Note encryption | AES-256-GCM, a separate random nonce for every file; each file is bound to its note ID |
| Password | Argon2id (64 MB memory, 3 passes) protects the random vault key; changing the password re-wraps the key only |
| Recovery key | 256-bit random key shown once at setup; resets the password if you forget it |
| Windows Hello | Optional: unlock with face, fingerprint or PIN, using a key held by Windows Hello |
| Quick capture while locked | Notes are sealed to the vault's public key (X25519), so capturing never needs the vault to be open |
| Locking | Auto-lock after idle time, on minimize, or Ctrl+L; locking clears decrypted data from memory |
| App sandbox | Strict Content-Security-Policy (no network access), navigation and new windows blocked, minimal Tauri permissions; all file and crypto work happens in Rust |

**If you lose both your password and your recovery key, your notes can't be recovered by anyone, including the developer.**

Found a security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Where your data lives

- Installed: `%APPDATA%\com.anshuman.journal\vault`
- Portable: `Journal Data\vault` next to the exe

Settings → **Import & backup** has an encrypted backup, export, and a button to open the data folder.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| Ctrl+N | New note |
| Ctrl+K | Search notes |
| Ctrl+Shift+P | Commands |
| Ctrl+D | Today's daily note |
| Ctrl+Shift+T / G | Tasks / Graph |
| Ctrl+L | Lock now |
| Ctrl+\\ | Show or hide sidebar |
| Ctrl+P | Print / save as PDF |
| F11 | Focus mode |
| Alt+← / → | Back / forward |
| Ctrl+Alt+J | Quick note from anywhere in Windows |

## Build from source

You need [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable, MSVC) and Visual Studio Build Tools with the "Desktop development with C++" workload.

```powershell
git clone https://github.com/Work-Anshuman/journal-by-anshuman.git
cd journal-by-anshuman
npm install
npx tauri dev          # run in development mode
npx tauri build        # build the installer
```

The installer is written to `src-tauri/target/release/bundle/nsis/`, and the portable exe is `src-tauri/target/release/Journal.exe`.

- If the build fails with a linker error about file paths, set a shorter target folder first: `$env:CARGO_TARGET_DIR="$env:LOCALAPPDATA\jba-target"`.
- `src-tauri/sign-local.ps1` and `src-tauri/tauri.selfsign.conf.json` are an optional helper. They sign your own builds with a self-signed certificate that only your PC trusts.

**Making a release:** update `version` in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, commit, then push a tag. GitHub Actions builds and publishes the installer, portable exe and checksums.

```powershell
git tag v1.0.1
git push origin v1.0.1
```

### Project layout

```
src/                  Svelte 5 frontend (UI, editor, import/export)
  components/         Windows, views and dialogs
  lib/                State, editor setup, Markdown conversion, API wrappers
src-tauri/src/
  main.rs             Windows, tray, hotkey, commands, auto-lock, reminders
  vault.rs            Encrypted note storage
  crypto.rs           AES-GCM, Argon2id, HKDF, X25519, recovery-key encoding
  hello.rs            Windows Hello integration
  files.rs            Import/export file handling and backup format
  config.rs           Settings
```

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE.txt) © 2026 Anshuman.

Built with Tauri, Svelte, TipTap/ProseMirror, KaTeX, highlight.js/lowlight, marked, Turndown, the RustCrypto crates, x25519-dalek and windows-rs. Each is used under its own open-source license.
