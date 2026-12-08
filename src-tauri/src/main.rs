// Journal By Anshuman — a fast, private, encrypted notes app.
// Copyright (c) 2026 Anshuman. All rights reserved.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod config;
mod crypto;
mod files;
mod hello;
mod vault;

use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::NewWindowResponse;
use tauri::window::{Effect, EffectsBuilder};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

type R<T> = Result<T, String>;

struct AppState {
    vault: Mutex<vault::Vault>,
    config: Mutex<config::Config>,
    config_path: PathBuf,
    data_dir: PathBuf,
    portable: bool,
    win11: bool,
    last_activity: AtomicU64,
    main_minimized: AtomicBool,
    reminders: Mutex<HashMap<String, (u64, String)>>,
    import_base: Mutex<Option<PathBuf>>,
}

fn lk<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn state(app: &AppHandle) -> &AppState {
    app.state::<AppState>().inner()
}

async fn blocking<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&AppHandle) -> R<T> + Send + 'static) -> R<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || f(&app))
        .await
        .map_err(|e| e.to_string())?
}

fn touch_activity(app: &AppHandle) {
    state(app).last_activity.store(vault::now_ms(), Ordering::Relaxed);
}

fn require_unlocked(app: &AppHandle) -> R<()> {
    if lk(&state(app).vault).is_unlocked() {
        Ok(())
    } else {
        Err("LOCKED".into())
    }
}

fn check_new_password(p: &str) -> R<()> {
    if p.chars().count() < 8 {
        return Err("Use at least 8 characters for your password.".into());
    }
    if p.len() > 1024 {
        return Err("That password is too long.".into());
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Locking, reminders, window effects

fn do_lock(app: &AppHandle) {
    lk(&state(app).vault).lock();
    *lk(&state(app).import_base) = None;
    for (label, w) in app.webview_windows() {
        if label.starts_with("sticky-") {
            let _ = w.close();
        }
    }
    let _ = app.emit("vault-locked", ());
}

fn update_reminder(app: &AppHandle, note: &Value) {
    let Some(id) = note.get("id").and_then(Value::as_str) else { return };
    let mut r = lk(&state(app).reminders);
    let due = note.get("reminder").and_then(Value::as_u64);
    let done = note.get("reminderDone").and_then(Value::as_bool).unwrap_or(false);
    let trashed = note.get("trashedAt").map(|v| !v.is_null()).unwrap_or(false);
    match due {
        Some(t) if !done && !trashed => {
            let title = note.get("title").and_then(Value::as_str).unwrap_or("").trim().to_string();
            r.insert(id.to_string(), (t, if title.is_empty() { "Untitled note".into() } else { title }));
        }
        _ => {
            r.remove(id);
        }
    }
}

fn apply_effects(app: &AppHandle, dark: bool) {
    let s = state(app);
    let Some(w) = app.get_webview_window("main") else { return };
    if s.win11 && lk(&s.config).mica {
        let effect = if dark { Effect::MicaDark } else { Effect::MicaLight };
        let _ = w.set_effects(EffectsBuilder::new().effect(effect).build());
    } else {
        let _ = w.set_effects(None);
    }
}

#[cfg(windows)]
fn is_win11() -> bool {
    use windows::core::w;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ};
    let mut buf = [0u16; 32];
    let mut size = (buf.len() * 2) as u32;
    let ok = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"),
            w!("CurrentBuildNumber"),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr() as *mut _),
            Some(&mut size),
        )
    }
    .is_ok();
    if !ok {
        return false;
    }
    let s = String::from_utf16_lossy(&buf);
    s.trim_end_matches('\0').trim().parse::<u32>().map(|b| b >= 22000).unwrap_or(false)
}

#[cfg(not(windows))]
fn is_win11() -> bool {
    false
}

// ---------------------------------------------------------------------------
// Windows

fn nav_allowed(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => {
            let host = url.host_str().unwrap_or("");
            host == "tauri.localhost" || (cfg!(debug_assertions) && (host == "localhost" || host == "127.0.0.1"))
        }
        _ => false,
    }
}

fn secure_builder<'a>(app: &'a AppHandle, label: &str, view: Value) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let script = format!("window.__JBA_VIEW = {};", view);
    let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .initialization_script(script)
        .on_navigation(nav_allowed)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .disable_drag_drop_handler()
        .decorations(false);
    let s = state(app);
    if s.portable {
        b = b.data_directory(s.data_dir.join("webview"));
    }
    b
}

fn build_main(app: &AppHandle, hidden: bool) -> R<WebviewWindow> {
    secure_builder(app, "main", json!({ "kind": "main", "hidden": hidden }))
        .title("Journal By Anshuman")
        .inner_size(1240.0, 800.0)
        .min_inner_size(760.0, 500.0)
        .transparent(true)
        .visible(false)
        .center()
        .build()
        .map_err(|e| e.to_string())
        .inspect(|w| {
            // On small screens (e.g. 1366x768 laptops at 125-150% scaling) shrink the window to fit
            // instead of spilling past the screen edges.
            if let Ok(Some(m)) = w.current_monitor() {
                let size = m.size().to_logical::<f64>(m.scale_factor());
                if size.width < 1320.0 || size.height < 880.0 {
                    let fit = tauri::LogicalSize::new((size.width * 0.94).min(1240.0), (size.height * 0.9).min(800.0));
                    let _ = w.set_size(fit);
                    let _ = w.center();
                }
            }
        })
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn open_capture_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("capture") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        let _ = w.emit("capture-open", ());
        return;
    }
    let r = secure_builder(app, "capture", json!({ "kind": "capture" }))
        .title("Quick note — Journal")
        .inner_size(540.0, 380.0)
        .min_inner_size(380.0, 260.0)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true)
        .build();
    if let Err(e) = r {
        eprintln!("capture window: {e}");
    }
}

// ---------------------------------------------------------------------------
// Commands: app & vault

#[tauri::command]
async fn app_info(app: AppHandle) -> R<Value> {
    let s = state(&app);
    let v = lk(&s.vault);
    Ok(json!({
        "vaultExists": v.exists(),
        "unlocked": v.is_unlocked(),
        "helloEnabled": v.hello_enabled(),
        "win11": s.win11,
        "portable": s.portable,
        "version": app.package_info().version.to_string(),
        "dataDir": s.data_dir.to_string_lossy(),
    }))
}

#[tauri::command]
async fn create_vault(app: AppHandle, password: String) -> R<String> {
    let password = Zeroizing::new(password);
    check_new_password(&password)?;
    blocking(&app, move |app| {
        let rec = lk(&state(app).vault).create(&password)?;
        touch_activity(app);
        Ok(rec)
    })
    .await
}

#[tauri::command]
async fn unlock_password(app: AppHandle, password: String) -> R<()> {
    let password = Zeroizing::new(password);
    blocking(&app, move |app| {
        let failed = lk(&state(app).vault).failed_attempts;
        if failed >= 3 {
            let secs = (1u64 << (failed - 3).min(5)).min(30);
            std::thread::sleep(std::time::Duration::from_secs(secs));
        }
        lk(&state(app).vault).unlock_password(&password)?;
        touch_activity(app);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn unlock_recovery(app: AppHandle, recovery: String, new_password: String) -> R<()> {
    let recovery = Zeroizing::new(recovery);
    let new_password = Zeroizing::new(new_password);
    check_new_password(&new_password)?;
    blocking(&app, move |app| {
        let failed = lk(&state(app).vault).failed_attempts;
        if failed >= 3 {
            std::thread::sleep(std::time::Duration::from_secs((1u64 << (failed - 3).min(5)).min(30)));
        }
        lk(&state(app).vault).unlock_recovery(&recovery, &new_password)?;
        touch_activity(app);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn hello_available(app: AppHandle) -> R<bool> {
    blocking(&app, |_| Ok(hello::available())).await
}

#[tauri::command]
async fn unlock_hello(app: AppHandle) -> R<()> {
    blocking(&app, |app| {
        let challenge = lk(&state(app).vault).hello_challenge().ok_or("Windows Hello is not set up")?;
        let sig = Zeroizing::new(hello::sign(&challenge, false)?);
        lk(&state(app).vault).unlock_hello(&sig)?;
        touch_activity(app);
        Ok(())
    })
    .await
}

#[tauri::command]
async fn hello_enable(app: AppHandle, password: String) -> R<()> {
    let password = Zeroizing::new(password);
    blocking(&app, move |app| {
        require_unlocked(app)?;
        lk(&state(app).vault).check_password(&password).map_err(|_| "Wrong password.".to_string())?;
        let challenge = crypto::random_bytes::<32>();
        let sig = Zeroizing::new(hello::sign(&challenge, true)?);
        // Verify the signature is reproducible before relying on it.
        let again = Zeroizing::new(hello::sign(&challenge, false)?);
        if sig[..] != again[..] {
            hello::delete();
            return Err("This device's Windows Hello key cannot be used for unlocking.".into());
        }
        lk(&state(app).vault).set_hello(&challenge, &sig)
    })
    .await
}

#[tauri::command]
async fn hello_disable(app: AppHandle) -> R<()> {
    blocking(&app, |app| {
        require_unlocked(app)?;
        lk(&state(app).vault).clear_hello()?;
        hello::delete();
        Ok(())
    })
    .await
}

#[tauri::command]
async fn change_password(app: AppHandle, old_password: String, new_password: String) -> R<()> {
    let old = Zeroizing::new(old_password);
    let new = Zeroizing::new(new_password);
    check_new_password(&new)?;
    blocking(&app, move |app| {
        require_unlocked(app)?;
        let mut v = lk(&state(app).vault);
        v.check_password(&old).map_err(|_| "Your current password is not correct.".to_string())?;
        v.set_password(&new)
    })
    .await
}

#[tauri::command]
async fn new_recovery_key(app: AppHandle, password: String) -> R<String> {
    let password = Zeroizing::new(password);
    blocking(&app, move |app| {
        require_unlocked(app)?;
        let mut v = lk(&state(app).vault);
        v.check_password(&password).map_err(|_| "Wrong password.".to_string())?;
        v.new_recovery_key()
    })
    .await
}

#[tauri::command]
async fn lock(app: AppHandle) -> R<()> {
    do_lock(&app);
    Ok(())
}

#[tauri::command]
async fn touch(app: AppHandle) -> R<()> {
    touch_activity(&app);
    Ok(())
}

// ---------------------------------------------------------------------------
// Commands: settings & windows

#[tauri::command]
async fn get_config(app: AppHandle) -> R<config::Config> {
    Ok(lk(&state(&app).config).clone())
}

fn register_hotkey(app: &AppHandle, hotkey: &str) -> R<()> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if hotkey.trim().is_empty() {
        return Ok(());
    }
    gs.register(hotkey)
        .map_err(|_| format!("The shortcut {hotkey} is not available. It may be used by another app."))
}

#[tauri::command]
async fn set_config(app: AppHandle, patch: Value) -> R<config::Config> {
    let s = state(&app);
    let old = lk(&s.config).clone();
    let new = old.merge(&patch)?;
    if new.capture_hotkey != old.capture_hotkey {
        if let Err(e) = register_hotkey(&app, &new.capture_hotkey) {
            let _ = register_hotkey(&app, &old.capture_hotkey);
            return Err(e);
        }
    }
    new.save(&s.config_path)?;
    *lk(&s.config) = new.clone();
    let _ = app.emit("config-changed", &new);
    Ok(new)
}

#[tauri::command]
async fn set_window_theme(app: AppHandle, dark: bool) -> R<bool> {
    apply_effects(&app, dark);
    let s = state(&app);
    let on = s.win11 && lk(&s.config).mica;
    Ok(on)
}

#[tauri::command]
async fn get_autostart(app: AppHandle) -> R<bool> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_autostart(app: AppHandle, enabled: bool) -> R<bool> {
    let al = app.autolaunch();
    if enabled { al.enable() } else { al.disable() }.map_err(|e| e.to_string())?;
    al.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
async fn show_main(app: AppHandle) -> R<()> {
    show_main_window(&app);
    Ok(())
}

#[tauri::command]
async fn open_capture(app: AppHandle) -> R<()> {
    open_capture_window(&app);
    Ok(())
}

#[tauri::command]
async fn open_sticky(app: AppHandle, id: String, title: String) -> R<()> {
    if !vault::valid_id(&id) {
        return Err("Invalid note".into());
    }
    require_unlocked(&app)?;
    let label = format!("sticky-{id}");
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let title: String = title.chars().take(80).collect();
    secure_builder(&app, &label, json!({ "kind": "sticky", "id": id }))
        .title(if title.is_empty() { "Sticky note".to_string() } else { title })
        .inner_size(340.0, 380.0)
        .min_inner_size(220.0, 160.0)
        .always_on_top(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn quit_app(app: AppHandle) -> R<()> {
    do_lock(&app);
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn open_external(app: AppHandle, url: String) -> R<()> {
    let parsed = Url::parse(&url).map_err(|_| "Invalid link".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https" | "mailto") {
        return Err("Only web and email links can be opened.".into());
    }
    app.opener().open_url(parsed.as_str(), None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
async fn reveal_data_dir(app: AppHandle) -> R<()> {
    let dir = state(&app).data_dir.clone();
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Commands: notes

#[tauri::command]
async fn list_notes(app: AppHandle) -> R<Value> {
    blocking(&app, |app| {
        let (notes, broken) = lk(&state(app).vault).list_notes()?;
        lk(&state(app).reminders).clear();
        for n in &notes {
            update_reminder(app, n);
        }
        touch_activity(app);
        Ok(json!({ "notes": notes, "broken": broken }))
    })
    .await
}

#[tauri::command]
async fn get_note(app: AppHandle, id: String) -> R<Value> {
    blocking(&app, move |app| lk(&state(app).vault).get_note(&id)).await
}

#[tauri::command]
async fn save_note(app: AppHandle, note: Value, source: String) -> R<()> {
    blocking(&app, move |app| {
        lk(&state(app).vault).save_note(&note)?;
        update_reminder(app, &note);
        touch_activity(app);
        let _ = app.emit("note-saved", json!({ "note": note, "source": source }));
        Ok(())
    })
    .await
}

#[tauri::command]
async fn save_notes(app: AppHandle, notes: Vec<Value>, source: String) -> R<usize> {
    blocking(&app, move |app| {
        let mut ids = Vec::new();
        {
            let v = lk(&state(app).vault);
            for n in &notes {
                ids.push(v.save_note(n)?);
            }
        }
        for n in &notes {
            update_reminder(app, n);
        }
        touch_activity(app);
        let _ = app.emit("notes-saved", json!({ "ids": ids, "source": source }));
        Ok(ids.len())
    })
    .await
}

#[tauri::command]
async fn delete_notes(app: AppHandle, ids: Vec<String>, source: String) -> R<()> {
    blocking(&app, move |app| {
        {
            let v = lk(&state(app).vault);
            for id in &ids {
                v.delete_note(id)?;
            }
        }
        let mut r = lk(&state(app).reminders);
        for id in &ids {
            r.remove(id);
        }
        drop(r);
        for id in &ids {
            if let Some(w) = app.get_webview_window(&format!("sticky-{id}")) {
                let _ = w.close();
            }
        }
        let _ = app.emit("notes-deleted", json!({ "ids": ids, "source": source }));
        Ok(())
    })
    .await
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
async fn save_attachment(app: AppHandle, request: tauri::ipc::Request<'_>) -> R<Value> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Invalid file data".into());
    };
    let data = data.clone();
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default();
    let name: String = h("x-name").chars().take(200).collect();
    let mut mime = h("x-mime");
    if mime.is_empty() || mime.len() > 100 {
        mime = files::mime_for(&name).to_string();
    }
    blocking(&app, move |app| {
        let id = lk(&state(app).vault).save_attachment(&name, &mime, &data)?;
        touch_activity(app);
        Ok(json!({ "id": id, "name": name, "mime": mime, "size": data.len() }))
    })
    .await
}

#[tauri::command]
async fn export_attachment(app: AppHandle, id: String) -> R<Option<String>> {
    blocking(&app, move |app| {
        let (meta, bytes) = lk(&state(app).vault).read_attachment(&id)?;
        let name = files::sanitize_segment(meta.get("name").and_then(Value::as_str).unwrap_or("attachment"));
        let Some(path) = app.dialog().file().set_title("Save attachment").set_file_name(&name).blocking_save_file() else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, &bytes[..]).map_err(|e| format!("Could not save file: {e}"))?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
async fn gc_attachments(app: AppHandle, keep: Vec<String>) -> R<usize> {
    blocking(&app, move |app| {
        let keep: HashSet<String> = keep.into_iter().collect();
        lk(&state(app).vault).gc_attachments(&keep)
    })
    .await
}

#[tauri::command]
async fn capture_note(app: AppHandle, title: String, text: String) -> R<()> {
    blocking(&app, move |app| {
        let entry = json!({ "title": title, "text": text, "created": vault::now_ms() });
        lk(&state(app).vault).capture(&entry)?;
        let _ = app.emit("inbox-updated", ());
        Ok(())
    })
    .await
}

#[tauri::command]
async fn drain_inbox(app: AppHandle) -> R<Vec<Value>> {
    blocking(&app, |app| lk(&state(app).vault).drain_inbox()).await
}

// ---------------------------------------------------------------------------
// Commands: import / export / backup

#[tauri::command]
async fn import_pick(app: AppHandle, mode: String) -> R<Option<Value>> {
    blocking(&app, move |app| {
        require_unlocked(app)?;
        let (base, list) = if mode == "files" {
            let Some(picked) = app
                .dialog()
                .file()
                .set_title("Choose notes to import")
                .add_filter("Notes", &["md", "markdown", "txt", "json", "html", "htm"])
                .blocking_pick_files()
            else {
                return Ok(None);
            };
            let paths: Vec<PathBuf> = picked.into_iter().filter_map(|p| p.into_path().ok()).collect();
            let Some(base) = paths.first().and_then(|p| p.parent()).map(PathBuf::from) else { return Ok(None) };
            let all = files::walk(&base);
            let names: HashSet<String> =
                paths.iter().filter_map(|p| p.file_name()).map(|n| n.to_string_lossy().to_string()).collect();
            // Keep picked text files plus every non-text file (images that notes may reference).
            let list: Vec<_> = all.into_iter().filter(|f| f.text.is_none() || names.contains(&f.rel)).collect();
            (base, list)
        } else {
            let Some(picked) = app.dialog().file().set_title("Choose a folder to import").blocking_pick_folder() else {
                return Ok(None);
            };
            let base = picked.into_path().map_err(|e| e.to_string())?;
            let list = files::walk(&base);
            (base, list)
        };
        let name = base.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        *lk(&state(app).import_base) = Some(base);
        Ok(Some(json!({ "name": name, "files": list })))
    })
    .await
}

#[tauri::command]
async fn import_attachment(app: AppHandle, rel: String) -> R<Option<Value>> {
    blocking(&app, move |app| {
        let base = lk(&state(app).import_base).clone().ok_or("No import in progress")?;
        let Some(path) = files::resolve_inside(&base, &rel) else { return Ok(None) };
        let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(u64::MAX);
        if size > vault::MAX_ATTACHMENT_BYTES as u64 {
            return Ok(None);
        }
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        let mime = files::mime_for(&name).to_string();
        let id = lk(&state(app).vault).save_attachment(&name, &mime, &bytes)?;
        Ok(Some(json!({ "id": id, "name": name, "mime": mime })))
    })
    .await
}

#[tauri::command]
async fn import_end(app: AppHandle) -> R<()> {
    *lk(&state(&app).import_base) = None;
    Ok(())
}

#[derive(Deserialize)]
struct ExportFile {
    path: String,
    content: String,
}

#[derive(Deserialize)]
struct ExportAtt {
    id: String,
    path: String,
}

#[tauri::command]
async fn export_to_folder(app: AppHandle, folder_name: String, files: Vec<ExportFile>, attachments: Vec<ExportAtt>) -> R<Option<String>> {
    blocking(&app, move |app| {
        require_unlocked(app)?;
        let Some(picked) = app.dialog().file().set_title("Choose where to export").blocking_pick_folder() else {
            return Ok(None);
        };
        let root = picked.into_path().map_err(|e| e.to_string())?;
        let target = files::unique_path(root.join(files::sanitize_segment(&folder_name)));
        std::fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        for f in &files {
            let p = files::unique_path(target.join(files::sanitize_rel(&f.path)));
            if let Some(parent) = p.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&p, f.content.as_bytes()).map_err(|e| format!("Could not write file: {e}"))?;
        }
        for a in &attachments {
            let Ok((_, bytes)) = lk(&state(app).vault).read_attachment(&a.id) else { continue };
            let p = target.join(files::sanitize_rel(&a.path));
            if let Some(parent) = p.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&p, &bytes[..]).map_err(|e| format!("Could not write file: {e}"))?;
        }
        let _ = app.opener().open_path(target.to_string_lossy(), None::<&str>);
        Ok(Some(target.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
async fn export_file(app: AppHandle, name: String, content: String, ext: String) -> R<Option<String>> {
    blocking(&app, move |app| {
        let ext: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect();
        let name = files::sanitize_segment(&name);
        let Some(path) = app
            .dialog()
            .file()
            .set_title("Save as")
            .set_file_name(&name)
            .add_filter(ext.to_uppercase(), &[ext.as_str()])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        std::fs::write(&path, content.as_bytes()).map_err(|e| format!("Could not save file: {e}"))?;
        Ok(Some(path.to_string_lossy().to_string()))
    })
    .await
}

#[tauri::command]
async fn backup_create(app: AppHandle) -> R<Option<String>> {
    blocking(&app, |app| {
        require_unlocked(app)?;
        let Some(path) = app
            .dialog()
            .file()
            .set_title("Save encrypted backup")
            .set_file_name("Journal Backup.jbackup")
            .add_filter("Journal backup", &["jbackup"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        let path = path.into_path().map_err(|e| e.to_string())?;
        let dir = lk(&state(app).vault).dir.clone();
        let n = files::write_backup(&dir, &path)?;
        Ok(Some(format!("{} ({n} items)", path.to_string_lossy())))
    })
    .await
}

#[tauri::command]
async fn backup_restore(app: AppHandle) -> R<bool> {
    blocking(&app, |app| {
        let Some(picked) = app
            .dialog()
            .file()
            .set_title("Choose a Journal backup to restore")
            .add_filter("Journal backup", &["jbackup"])
            .blocking_pick_file()
        else {
            return Ok(false);
        };
        let src = picked.into_path().map_err(|e| e.to_string())?;
        let s = state(app);
        let vault_dir = lk(&s.vault).dir.clone();
        let tmp = s.data_dir.join("vault.restore~");
        let _ = std::fs::remove_dir_all(&tmp);
        if let Err(e) = files::read_backup(&src, &tmp) {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(e);
        }
        do_lock(app);
        let mut v = lk(&s.vault);
        if vault_dir.exists() {
            let old = s.data_dir.join(format!("vault.before-restore-{}", vault::now_ms()));
            std::fs::rename(&vault_dir, &old).map_err(|e| format!("Could not move the current vault aside: {e}"))?;
        }
        std::fs::rename(&tmp, &vault_dir).map_err(|e| format!("Could not restore: {e}"))?;
        v.reload_header();
        lk(&s.reminders).clear();
        Ok(true)
    })
    .await
}

// ---------------------------------------------------------------------------

fn main() {
    // WebView2 reads these from the environment. In release builds, ignore them so nothing
    // can attach a debugger to the window (and read unlocked notes) or swap the browser runtime.
    #[cfg(not(debug_assertions))]
    for var in [
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",
        "WEBVIEW2_USER_DATA_FOLDER",
        "WEBVIEW2_RELEASE_CHANNEL_PREFERENCE",
        "WEBVIEW2_PIPE_FOR_SCRIPT_DEBUGGER",
    ] {
        std::env::remove_var(var);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        open_capture_window(app);
                    }
                })
                .build(),
        )
        .register_asynchronous_uri_scheme_protocol("att", |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || {
                let id = req.uri().path().trim_start_matches('/').to_string();
                let found = {
                    let s = app.state::<AppState>();
                    let v = lk(&s.vault);
                    v.read_attachment(&id).ok()
                };
                let resp = match found {
                    Some((meta, bytes)) => {
                        let mime = meta.get("mime").and_then(Value::as_str).unwrap_or("");
                        let safe = if mime.starts_with("image/") || mime.starts_with("audio/") || mime.starts_with("video/") {
                            mime.to_string()
                        } else {
                            "application/octet-stream".to_string()
                        };
                        tauri::http::Response::builder()
                            .status(200)
                            .header("Content-Type", safe)
                            .header("X-Content-Type-Options", "nosniff")
                            .header("Cache-Control", "no-store")
                            .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
                            .body(bytes.to_vec())
                            .unwrap()
                    }
                    None => tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(),
                };
                responder.respond(resp);
            });
        })
        .setup(|app| {
            let handle = app.handle().clone();
            let exe = std::env::current_exe().ok();
            let portable = exe
                .as_ref()
                .and_then(|p| p.file_name())
                .map(|n| n.to_string_lossy().to_ascii_lowercase().contains("portable"))
                .unwrap_or(false);
            let data_dir = if portable {
                exe.as_ref().and_then(|p| p.parent()).map(|d| d.join("Journal Data")).ok_or("no exe dir")?
            } else {
                app.path().app_data_dir()?
            };
            std::fs::create_dir_all(&data_dir)?;
            let config_path = data_dir.join("config.json");
            let cfg = config::Config::load(&config_path);
            let hotkey = cfg.capture_hotkey.clone();
            app.manage(AppState {
                vault: Mutex::new(vault::Vault::new(data_dir.join("vault"))),
                config: Mutex::new(cfg),
                config_path,
                data_dir,
                portable,
                win11: is_win11(),
                last_activity: AtomicU64::new(vault::now_ms()),
                main_minimized: AtomicBool::new(false),
                reminders: Mutex::new(HashMap::new()),
                import_base: Mutex::new(None),
            });

            let hidden = std::env::args().any(|a| a == "--minimized");
            build_main(&handle, hidden)?;
            let _ = register_hotkey(&handle, &hotkey);

            // Tray
            let open_i = MenuItem::with_id(app, "open", "Open Journal", true, None::<&str>)?;
            let quick_i = MenuItem::with_id(app, "quick", "New quick note", true, None::<&str>)?;
            let lock_i = MenuItem::with_id(app, "lock", "Lock now", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit Journal", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_i, &quick_i, &lock_i, &sep, &quit_i])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("Journal By Anshuman")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, e| match e.id.as_ref() {
                    "open" => show_main_window(app),
                    "quick" => open_capture_window(app),
                    "lock" => do_lock(app),
                    "quit" => {
                        do_lock(app);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                        show_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            // Auto-lock watcher
            let h = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(5));
                let s = h.state::<AppState>();
                let minutes = lk(&s.config).auto_lock_minutes as u64;
                if minutes == 0 || !lk(&s.vault).is_unlocked() {
                    continue;
                }
                let idle = vault::now_ms().saturating_sub(s.last_activity.load(Ordering::Relaxed));
                if idle > minutes * 60_000 {
                    do_lock(&h);
                }
            });

            // Reminder scheduler
            let h = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(10));
                let now = vault::now_ms();
                let due: Vec<(String, String)> = {
                    let s = h.state::<AppState>();
                    let mut r = lk(&s.reminders);
                    let ids: Vec<String> = r.iter().filter(|(_, (t, _))| *t <= now).map(|(k, _)| k.clone()).collect();
                    ids.into_iter().filter_map(|id| r.remove(&id).map(|(_, title)| (id, title))).collect()
                };
                for (id, title) in due {
                    let _ = h.notification().builder().title("Reminder").body(&title).show();
                    let _ = h.emit("reminder-fired", json!({ "id": id }));
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    if lk(&state(app).config).close_to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    } else {
                        do_lock(app);
                        app.exit(0);
                    }
                }
                WindowEvent::Resized(_) => {
                    // Lock only at the moment the window becomes minimized, not on every later
                    // resize event while it stays minimized or hidden in the tray.
                    let now_min = window.is_minimized().unwrap_or(false) && window.is_visible().unwrap_or(false);
                    let was_min = state(app).main_minimized.swap(now_min, Ordering::Relaxed);
                    if now_min && !was_min && lk(&state(app).config).lock_on_minimize && lk(&state(app).vault).is_unlocked() {
                        do_lock(app);
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            create_vault,
            unlock_password,
            unlock_recovery,
            hello_available,
            unlock_hello,
            hello_enable,
            hello_disable,
            change_password,
            new_recovery_key,
            lock,
            touch,
            get_config,
            set_config,
            set_window_theme,
            get_autostart,
            set_autostart,
            show_main,
            open_capture,
            open_sticky,
            quit_app,
            open_external,
            reveal_data_dir,
            list_notes,
            get_note,
            save_note,
            save_notes,
            delete_notes,
            save_attachment,
            export_attachment,
            gc_attachments,
            capture_note,
            drain_inbox,
            import_pick,
            import_attachment,
            import_end,
            export_to_folder,
            export_file,
            backup_create,
            backup_restore,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Journal By Anshuman");
}
