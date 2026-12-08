# Contributing to Journal By Anshuman

Thanks for helping! Small fixes and big ideas are both welcome.

## Before you start

- **Bugs:** open an issue with steps to reproduce, your Windows version and the Journal version (Settings → About). Never include note contents, passwords or recovery keys.
- **New features:** open an issue first so we can agree on the approach before you write a lot of code.
- **Security issues:** don't open a public issue. See [SECURITY.md](SECURITY.md).

## Development setup

See *Build from source* in the [README](README.md). Run the app with `npx tauri dev`.

Before opening a pull request:

```powershell
npm run build                         # frontend builds without errors
cd src-tauri; cargo test; cd ..       # Rust tests pass
```

## Guidelines

- **Keep it private:** no network requests, analytics or remote content. The Content-Security-Policy blocks them, and new features shouldn't loosen it.
- **Keep it small:** think twice before adding a dependency, and prefer what Windows, WebView2 or the existing libraries already provide.
- **Keep secrets on the Rust side:** encryption, file access and dialogs belong there. The web UI should only call the narrow commands in `src-tauri/src/main.rs`.
- **Don't break old vaults:** changes to the vault format must keep reading vaults made by older versions.
- Match the existing code style: plain JavaScript with Svelte 5 runes, `rustfmt` defaults for Rust.

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE.txt).
