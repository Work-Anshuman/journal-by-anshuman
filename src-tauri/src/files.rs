//! Import, export and backup helpers. All paths coming from the UI are treated as
//! untrusted: they are sanitized and confined to the folder the user picked.

use serde::Serialize;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

const TEXT_EXT: &[&str] = &["md", "markdown", "txt", "json", "html", "htm"];
const MAX_TEXT_FILE: u64 = 8 * 1024 * 1024;
const MAX_TEXT_TOTAL: u64 = 400 * 1024 * 1024;
const MAX_FILES: usize = 50_000;
const SKIP_DIRS: &[&str] = &[".obsidian", ".git", ".trash", "node_modules", ".stfolder", ".vscode"];

#[derive(Serialize)]
pub struct ImportFile {
    pub rel: String,
    pub size: u64,
    pub modified: u64,
    pub text: Option<String>,
}

pub fn mime_for(name: &str) -> &'static str {
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream",
    }
}

/// Walks an import folder and returns its files; text files include their content.
pub fn walk(base: &Path) -> Vec<ImportFile> {
    let mut out = Vec::new();
    let mut total_text = 0u64;
    let mut stack = vec![(base.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            if out.len() >= MAX_FILES {
                return out;
            }
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_symlink() {
                continue;
            }
            let path = e.path();
            let name = e.file_name().to_string_lossy().to_string();
            if ft.is_dir() {
                if depth < 16 && !SKIP_DIRS.contains(&name.as_str()) {
                    stack.push((path, depth + 1));
                }
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            let Ok(rel) = path.strip_prefix(base) else { continue };
            let rel = rel.to_string_lossy().replace('\\', "/");
            let ext = path.extension().and_then(|x| x.to_str()).unwrap_or("").to_ascii_lowercase();
            let mut text = None;
            if TEXT_EXT.contains(&ext.as_str()) && meta.len() <= MAX_TEXT_FILE && total_text + meta.len() <= MAX_TEXT_TOTAL {
                if let Ok(bytes) = fs::read(&path) {
                    total_text += bytes.len() as u64;
                    text = Some(String::from_utf8_lossy(&bytes).into_owned());
                }
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(ImportFile { rel, size: meta.len(), modified, text });
        }
    }
    out
}

/// Resolves `rel` inside `base`, refusing anything that escapes it.
pub fn resolve_inside(base: &Path, rel: &str) -> Option<PathBuf> {
    let rel = rel.replace('\\', "/");
    let rp = Path::new(&rel);
    if rp.components().any(|c| !matches!(c, Component::Normal(_))) {
        return None;
    }
    let full = base.join(rp).canonicalize().ok()?;
    let base = base.canonicalize().ok()?;
    if full.starts_with(&base) && full.is_file() {
        Some(full)
    } else {
        None
    }
}

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1",
    "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Makes one path segment safe as a Windows file name.
pub fn sanitize_segment(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect();
    out = out.trim().trim_end_matches(['.', ' ']).to_string();
    if out.is_empty() || out == "." || out == ".." {
        out = "Untitled".into();
    }
    let stem = out.split('.').next().unwrap_or("").to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        out = format!("_{out}");
    }
    if out.chars().count() > 120 {
        out = out.chars().take(120).collect();
    }
    out
}

/// Turns an untrusted relative path into a safe relative path.
pub fn sanitize_rel(rel: &str) -> PathBuf {
    let mut p = PathBuf::new();
    for seg in rel.split(['/', '\\']).filter(|s| !s.is_empty() && *s != "." && *s != "..").take(12) {
        p.push(sanitize_segment(seg));
    }
    if p.as_os_str().is_empty() {
        p.push("Untitled");
    }
    p
}

/// Returns a path that does not exist yet by appending " (2)", " (3)", ...
pub fn unique_path(p: PathBuf) -> PathBuf {
    if !p.exists() {
        return p;
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let ext = p.extension().map(|s| format!(".{}", s.to_string_lossy())).unwrap_or_default();
    let parent = p.parent().map(Path::to_path_buf).unwrap_or_default();
    for i in 2..10_000 {
        let c = parent.join(format!("{stem} ({i}){ext}"));
        if !c.exists() {
            return c;
        }
    }
    p
}

// ---- Backup archive --------------------------------------------------------
// The vault files are already encrypted, so the backup is a simple container:
// MAGIC, then repeated [u16 path len][path][u64 data len][data].

const MAGIC: &[u8; 8] = b"JBABAK1\0";

fn allowed_backup_entry(rel: &str) -> bool {
    if rel == "vault.json" {
        return true;
    }
    let (dir, file) = match rel.split_once('/') {
        Some(x) => x,
        None => return false,
    };
    let (id, ext) = match file.rsplit_once('.') {
        Some(x) => x,
        None => return false,
    };
    crate::vault::valid_id(id)
        && matches!((dir, ext), ("notes", "jn") | ("attachments", "ja") | ("inbox", "jq"))
}

pub fn write_backup(vault_dir: &Path, dest: &Path) -> Result<usize, String> {
    let tmp = dest.with_extension("partial~");
    let mut f = std::io::BufWriter::new(fs::File::create(&tmp).map_err(|e| e.to_string())?);
    f.write_all(MAGIC).map_err(|e| e.to_string())?;
    let mut count = 0;
    let mut entries = vec!["vault.json".to_string()];
    for d in ["notes", "attachments", "inbox"] {
        if let Ok(rd) = fs::read_dir(vault_dir.join(d)) {
            for e in rd.flatten() {
                let rel = format!("{d}/{}", e.file_name().to_string_lossy());
                if allowed_backup_entry(&rel) {
                    entries.push(rel);
                }
            }
        }
    }
    for rel in entries {
        let data = fs::read(vault_dir.join(&rel)).map_err(|e| format!("Could not read {rel}: {e}"))?;
        f.write_all(&(rel.len() as u16).to_le_bytes()).map_err(|e| e.to_string())?;
        f.write_all(rel.as_bytes()).map_err(|e| e.to_string())?;
        f.write_all(&(data.len() as u64).to_le_bytes()).map_err(|e| e.to_string())?;
        f.write_all(&data).map_err(|e| e.to_string())?;
        count += 1;
    }
    f.flush().map_err(|e| e.to_string())?;
    f.get_ref().sync_all().map_err(|e| e.to_string())?;
    drop(f);
    if dest.exists() {
        fs::remove_file(dest).map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, dest).map_err(|e| e.to_string())?;
    Ok(count)
}

/// Extracts a backup into `out_dir` (which must not exist yet). Validates every entry.
pub fn read_backup(src: &Path, out_dir: &Path) -> Result<usize, String> {
    let bad = || "This is not a valid Journal backup file.".to_string();
    let mut f = std::io::BufReader::new(fs::File::open(src).map_err(|e| e.to_string())?);
    let mut magic = [0u8; 8];
    f.read_exact(&mut magic).map_err(|_| bad())?;
    if &magic != MAGIC {
        return Err(bad());
    }
    for d in ["notes", "attachments", "inbox"] {
        fs::create_dir_all(out_dir.join(d)).map_err(|e| e.to_string())?;
    }
    let total = fs::metadata(src).map(|m| m.len()).unwrap_or(0);
    let mut count = 0;
    let mut has_header = false;
    loop {
        let mut l2 = [0u8; 2];
        match f.read_exact(&mut l2) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(_) => return Err(bad()),
        }
        let pl = u16::from_le_bytes(l2) as usize;
        let mut pb = vec![0u8; pl];
        f.read_exact(&mut pb).map_err(|_| bad())?;
        let rel = String::from_utf8(pb).map_err(|_| bad())?;
        if !allowed_backup_entry(&rel) {
            return Err(bad());
        }
        let mut l8 = [0u8; 8];
        f.read_exact(&mut l8).map_err(|_| bad())?;
        let dl = u64::from_le_bytes(l8);
        if dl > total {
            return Err(bad());
        }
        let mut data = vec![0u8; dl as usize];
        f.read_exact(&mut data).map_err(|_| bad())?;
        if rel == "vault.json" {
            serde_json::from_slice::<crate::vault::Header>(&data).map_err(|_| bad())?;
            has_header = true;
        }
        fs::write(out_dir.join(&rel), &data).map_err(|e| e.to_string())?;
        count += 1;
    }
    if !has_header {
        return Err(bad());
    }
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizing() {
        assert_eq!(sanitize_segment("a/b:c*"), "a_b_c_");
        assert_eq!(sanitize_segment("CON.md"), "_CON.md");
        assert_eq!(sanitize_segment("  .. "), "Untitled");
        assert_eq!(sanitize_rel("../../etc/passwd"), PathBuf::from("etc").join("passwd"));
        assert_eq!(sanitize_rel("C:\\Windows\\x"), PathBuf::from("C_").join("Windows").join("x"));
    }

    #[test]
    fn backup_entries() {
        assert!(allowed_backup_entry("vault.json"));
        assert!(allowed_backup_entry("notes/abc-1.jn"));
        assert!(!allowed_backup_entry("notes/../x.jn"));
        assert!(!allowed_backup_entry("notes/a.exe"));
        assert!(!allowed_backup_entry("../vault.json"));
    }

    #[test]
    fn confine() {
        let base = std::env::temp_dir().join(format!("jba-imp-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(base.join("sub")).unwrap();
        fs::write(base.join("sub/a.png"), b"x").unwrap();
        assert!(resolve_inside(&base, "sub/a.png").is_some());
        assert!(resolve_inside(&base, "../a.png").is_none());
        assert!(resolve_inside(&base, "C:/Windows/win.ini").is_none());
        fs::remove_dir_all(base).ok();
    }
}
