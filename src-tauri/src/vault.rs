//! The encrypted vault on disk.
//!
//! ```text
//! vault/
//!   vault.json            header: KDF params + the data key wrapped by password,
//!                         recovery key and (optionally) Windows Hello
//!   notes/<id>.jn         AES-256-GCM(note JSON), AAD = "note:<id>"
//!   attachments/<id>.ja   AES-256-GCM(meta + bytes), AAD = "att:<id>"
//!   inbox/<id>.jq         sealed box from quick capture while locked
//! ```

use crate::crypto::{self, Key};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

pub const FORMAT: u32 = 1;
const AAD_PW: &[u8] = b"dek:password";
const AAD_RECOVERY: &[u8] = b"dek:recovery";
const AAD_HELLO: &[u8] = b"dek:hello";
const AAD_INBOX: &[u8] = b"inbox-secret";
const MAX_NOTE_BYTES: usize = 64 * 1024 * 1024;
pub const MAX_ATTACHMENT_BYTES: usize = 256 * 1024 * 1024;

#[derive(Serialize, Deserialize, Clone)]
pub struct Kdf {
    pub alg: String,
    pub m: u32,
    pub t: u32,
    pub p: u32,
    pub salt: String,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Header {
    pub format: u32,
    pub app: String,
    pub created: u64,
    pub kdf: Kdf,
    pub wrap_password: String,
    pub wrap_recovery: String,
    pub recovery_salt: String,
    #[serde(default)]
    pub wrap_hello: Option<String>,
    #[serde(default)]
    pub hello_challenge: Option<String>,
    pub inbox_public: String,
    pub inbox_secret: String,
}

pub struct Vault {
    pub dir: PathBuf,
    pub header: Option<Header>,
    dek: Option<Key>,
    inbox_secret: Option<Key>,
    pub failed_attempts: u32,
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Writes a file atomically (temp file + flush + rename).
pub fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp~");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

fn b64d(s: &str) -> Result<Vec<u8>, String> {
    B64.decode(s).map_err(|_| "Vault header is damaged".to_string())
}

fn key32(v: &[u8]) -> Result<Key, String> {
    if v.len() != 32 {
        return Err("Vault header is damaged".into());
    }
    let mut k = Zeroizing::new([0u8; 32]);
    k.copy_from_slice(v);
    Ok(k)
}

impl Vault {
    pub fn new(dir: PathBuf) -> Self {
        let mut v = Vault { dir, header: None, dek: None, inbox_secret: None, failed_attempts: 0 };
        v.reload_header();
        v
    }

    pub fn reload_header(&mut self) {
        self.header = fs::read(self.dir.join("vault.json"))
            .ok()
            .and_then(|b| serde_json::from_slice::<Header>(&b).ok());
    }

    pub fn exists(&self) -> bool {
        self.header.is_some()
    }

    pub fn is_unlocked(&self) -> bool {
        self.dek.is_some()
    }

    pub fn hello_enabled(&self) -> bool {
        self.header.as_ref().map(|h| h.wrap_hello.is_some()).unwrap_or(false)
    }

    fn notes_dir(&self) -> PathBuf {
        self.dir.join("notes")
    }
    fn att_dir(&self) -> PathBuf {
        self.dir.join("attachments")
    }
    pub fn inbox_dir(&self) -> PathBuf {
        self.dir.join("inbox")
    }

    fn save_header(&self) -> Result<(), String> {
        let h = self.header.as_ref().ok_or("No vault")?;
        let json = serde_json::to_vec_pretty(h).map_err(|e| e.to_string())?;
        write_atomic(&self.dir.join("vault.json"), &json).map_err(|e| format!("Could not save vault: {e}"))
    }

    fn dek(&self) -> Result<&Key, String> {
        self.dek.as_ref().ok_or_else(|| "LOCKED".to_string())
    }

    pub fn lock(&mut self) {
        // Zeroizing wipes the key bytes on drop.
        self.dek = None;
        self.inbox_secret = None;
    }

    /// Creates a new vault and returns the formatted recovery key.
    pub fn create(&mut self, password: &str) -> Result<String, String> {
        if self.exists() {
            return Err("A vault already exists".into());
        }
        for d in ["notes", "attachments", "inbox"] {
            fs::create_dir_all(self.dir.join(d)).map_err(|e| format!("Could not create vault folder: {e}"))?;
        }
        let dek = crypto::random_key();
        let salt = crypto::random_bytes::<16>();
        let (m, t, p) = (65536, 3, 4);
        let pw_key = crypto::argon2id(password.as_bytes(), &salt, m, t, p)?;
        let recovery = Zeroizing::new(crypto::random_bytes::<32>());
        let rec_salt = crypto::random_bytes::<16>();
        let rec_key = crypto::hkdf(recovery.as_ref(), &rec_salt, b"journal-by-anshuman/recovery/v1");
        let (inbox_sk, inbox_pk) = crypto::inbox_keypair();

        self.header = Some(Header {
            format: FORMAT,
            app: "Journal By Anshuman".into(),
            created: now_ms(),
            kdf: Kdf { alg: "argon2id".into(), m, t, p, salt: B64.encode(salt) },
            wrap_password: B64.encode(crypto::seal(&pw_key, AAD_PW, dek.as_ref())),
            wrap_recovery: B64.encode(crypto::seal(&rec_key, AAD_RECOVERY, dek.as_ref())),
            recovery_salt: B64.encode(rec_salt),
            wrap_hello: None,
            hello_challenge: None,
            inbox_public: B64.encode(inbox_pk),
            inbox_secret: B64.encode(crypto::seal(&dek, AAD_INBOX, inbox_sk.as_ref())),
        });
        self.save_header()?;
        self.dek = Some(dek);
        self.inbox_secret = Some(inbox_sk);
        Ok(crypto::encode_recovery(&recovery))
    }

    fn finish_unlock(&mut self, dek: Key) -> Result<(), String> {
        let h = self.header.as_ref().ok_or("No vault")?;
        let sk = crypto::open(&dek, AAD_INBOX, &b64d(&h.inbox_secret)?).map_err(|_| "Vault header is damaged")?;
        self.inbox_secret = Some(key32(&sk)?);
        self.dek = Some(dek);
        self.failed_attempts = 0;
        Ok(())
    }

    fn password_key(&self, password: &str) -> Result<Key, String> {
        let h = self.header.as_ref().ok_or("No vault")?;
        if h.kdf.alg != "argon2id" {
            return Err("Unsupported vault format".into());
        }
        crypto::argon2id(password.as_bytes(), &b64d(&h.kdf.salt)?, h.kdf.m, h.kdf.t, h.kdf.p)
    }

    /// Returns the data key if the password is right (does not unlock).
    pub fn check_password(&self, password: &str) -> Result<Key, String> {
        let h = self.header.as_ref().ok_or("No vault")?;
        let k = self.password_key(password)?;
        let dek = crypto::open(&k, AAD_PW, &b64d(&h.wrap_password)?).map_err(|_| "WRONG_PASSWORD".to_string())?;
        key32(&dek)
    }

    pub fn unlock_password(&mut self, password: &str) -> Result<(), String> {
        match self.check_password(password) {
            Ok(dek) => self.finish_unlock(dek),
            Err(e) => {
                if e == "WRONG_PASSWORD" {
                    self.failed_attempts += 1;
                }
                Err(e)
            }
        }
    }

    /// Unlocks with the recovery key and sets a new password.
    pub fn unlock_recovery(&mut self, recovery: &str, new_password: &str) -> Result<(), String> {
        let raw = crypto::decode_recovery(recovery).ok_or("That recovery key is not valid. Check for typos.")?;
        let h = self.header.as_ref().ok_or("No vault")?;
        let salt = b64d(&h.recovery_salt)?;
        let rec_key = crypto::hkdf(raw.as_ref(), &salt, b"journal-by-anshuman/recovery/v1");
        let dek = match crypto::open(&rec_key, AAD_RECOVERY, &b64d(&h.wrap_recovery)?) {
            Ok(d) => key32(&d)?,
            Err(_) => {
                self.failed_attempts += 1;
                return Err("That recovery key does not match this vault.".into());
            }
        };
        self.finish_unlock(dek)?;
        self.set_password(new_password)
    }

    /// Re-wraps the data key with a new password (vault must be unlocked).
    pub fn set_password(&mut self, new_password: &str) -> Result<(), String> {
        let dek = self.dek()?.clone();
        let salt = crypto::random_bytes::<16>();
        let h = self.header.as_mut().ok_or("No vault")?;
        let pw_key = crypto::argon2id(new_password.as_bytes(), &salt, h.kdf.m, h.kdf.t, h.kdf.p)?;
        // The recovery wrap has its own salt, so the recovery key keeps working.
        h.kdf.salt = B64.encode(salt);
        h.wrap_password = B64.encode(crypto::seal(&pw_key, AAD_PW, dek.as_ref()));
        self.save_header()
    }

    pub fn new_recovery_key(&mut self) -> Result<String, String> {
        let dek = self.dek()?.clone();
        let h = self.header.as_mut().ok_or("No vault")?;
        let salt = crypto::random_bytes::<16>();
        let recovery = Zeroizing::new(crypto::random_bytes::<32>());
        h.recovery_salt = B64.encode(salt);
        let rec_key = crypto::hkdf(recovery.as_ref(), &salt, b"journal-by-anshuman/recovery/v1");
        h.wrap_recovery = B64.encode(crypto::seal(&rec_key, AAD_RECOVERY, dek.as_ref()));
        self.save_header()?;
        Ok(crypto::encode_recovery(&recovery))
    }

    // ---- Windows Hello -------------------------------------------------------

    pub fn hello_challenge(&self) -> Option<Vec<u8>> {
        self.header.as_ref()?.hello_challenge.as_ref().and_then(|c| B64.decode(c).ok())
    }

    pub fn set_hello(&mut self, challenge: &[u8], signature: &[u8]) -> Result<(), String> {
        let dek = self.dek()?.clone();
        let k = crypto::hkdf(signature, challenge, b"journal-by-anshuman/hello/v1");
        let h = self.header.as_mut().ok_or("No vault")?;
        h.hello_challenge = Some(B64.encode(challenge));
        h.wrap_hello = Some(B64.encode(crypto::seal(&k, AAD_HELLO, dek.as_ref())));
        self.save_header()
    }

    pub fn clear_hello(&mut self) -> Result<(), String> {
        let h = self.header.as_mut().ok_or("No vault")?;
        h.hello_challenge = None;
        h.wrap_hello = None;
        self.save_header()
    }

    pub fn unlock_hello(&mut self, signature: &[u8]) -> Result<(), String> {
        let h = self.header.as_ref().ok_or("No vault")?;
        let challenge = self.hello_challenge().ok_or("Windows Hello is not set up")?;
        let wrap = h.wrap_hello.as_ref().ok_or("Windows Hello is not set up")?;
        let k = crypto::hkdf(signature, &challenge, b"journal-by-anshuman/hello/v1");
        let dek = crypto::open(&k, AAD_HELLO, &b64d(wrap)?)
            .map_err(|_| "Windows Hello could not unlock this vault. Use your password.".to_string())?;
        let dek = key32(&dek)?;
        self.finish_unlock(dek)
    }

    // ---- Notes ---------------------------------------------------------------

    pub fn list_notes(&self) -> Result<(Vec<Value>, usize), String> {
        let dek = self.dek()?;
        let mut out = Vec::new();
        let mut broken = 0;
        let rd = match fs::read_dir(self.notes_dir()) {
            Ok(r) => r,
            Err(_) => return Ok((out, 0)),
        };
        for entry in rd.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jn") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()).map(str::to_string) else { continue };
            if !valid_id(&id) {
                continue;
            }
            let parsed = fs::read(&path)
                .ok()
                .and_then(|data| crypto::open(dek, format!("note:{id}").as_bytes(), &data).ok())
                .and_then(|plain| serde_json::from_slice::<Value>(&plain).ok());
            match parsed {
                Some(v) if v.get("id").and_then(Value::as_str) == Some(id.as_str()) => out.push(v),
                _ => broken += 1,
            }
        }
        Ok((out, broken))
    }

    pub fn get_note(&self, id: &str) -> Result<Value, String> {
        if !valid_id(id) {
            return Err("Invalid note id".into());
        }
        let dek = self.dek()?;
        let data = fs::read(self.notes_dir().join(format!("{id}.jn"))).map_err(|_| "Note not found")?;
        let plain = crypto::open(dek, format!("note:{id}").as_bytes(), &data).map_err(|_| "Note is damaged")?;
        serde_json::from_slice(&plain).map_err(|_| "Note is damaged".into())
    }

    pub fn save_note(&self, note: &Value) -> Result<String, String> {
        let id = note.get("id").and_then(Value::as_str).ok_or("Note has no id")?.to_string();
        if !valid_id(&id) {
            return Err("Invalid note id".into());
        }
        let plain = Zeroizing::new(serde_json::to_vec(note).map_err(|e| e.to_string())?);
        if plain.len() > MAX_NOTE_BYTES {
            return Err("This note is too large to save (64 MB limit).".into());
        }
        let dek = self.dek()?;
        let ct = crypto::seal(dek, format!("note:{id}").as_bytes(), &plain);
        fs::create_dir_all(self.notes_dir()).map_err(|e| e.to_string())?;
        write_atomic(&self.notes_dir().join(format!("{id}.jn")), &ct).map_err(|e| format!("Could not save note: {e}"))?;
        Ok(id)
    }

    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        self.dek()?;
        if !valid_id(id) {
            return Err("Invalid note id".into());
        }
        let p = self.notes_dir().join(format!("{id}.jn"));
        if p.exists() {
            fs::remove_file(p).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    // ---- Attachments ---------------------------------------------------------

    pub fn save_attachment(&self, name: &str, mime: &str, bytes: &[u8]) -> Result<String, String> {
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err("That file is too large (256 MB limit).".into());
        }
        let dek = self.dek()?;
        let id = uuid::Uuid::new_v4().to_string();
        let meta = serde_json::json!({ "name": name, "mime": mime, "size": bytes.len(), "created": now_ms() });
        let meta = serde_json::to_vec(&meta).map_err(|e| e.to_string())?;
        let mut plain = Zeroizing::new(Vec::with_capacity(4 + meta.len() + bytes.len()));
        plain.extend_from_slice(&(meta.len() as u32).to_le_bytes());
        plain.extend_from_slice(&meta);
        plain.extend_from_slice(bytes);
        let ct = crypto::seal(dek, format!("att:{id}").as_bytes(), &plain);
        fs::create_dir_all(self.att_dir()).map_err(|e| e.to_string())?;
        write_atomic(&self.att_dir().join(format!("{id}.ja")), &ct).map_err(|e| format!("Could not save file: {e}"))?;
        Ok(id)
    }

    /// Returns (metadata, bytes).
    pub fn read_attachment(&self, id: &str) -> Result<(Value, Zeroizing<Vec<u8>>), String> {
        if !valid_id(id) {
            return Err("Invalid attachment id".into());
        }
        let dek = self.dek()?;
        let data = fs::read(self.att_dir().join(format!("{id}.ja"))).map_err(|_| "Attachment not found")?;
        let plain = crypto::open(dek, format!("att:{id}").as_bytes(), &data).map_err(|_| "Attachment is damaged")?;
        if plain.len() < 4 {
            return Err("Attachment is damaged".into());
        }
        let ml = u32::from_le_bytes([plain[0], plain[1], plain[2], plain[3]]) as usize;
        if 4 + ml > plain.len() {
            return Err("Attachment is damaged".into());
        }
        let meta: Value = serde_json::from_slice(&plain[4..4 + ml]).map_err(|_| "Attachment is damaged")?;
        Ok((meta, Zeroizing::new(plain[4 + ml..].to_vec())))
    }

    /// Deletes attachments not referenced by any note (older than 10 minutes).
    pub fn gc_attachments(&self, keep: &std::collections::HashSet<String>) -> Result<usize, String> {
        self.dek()?;
        let mut removed = 0;
        let cutoff = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
        if let Ok(rd) = fs::read_dir(self.att_dir()) {
            for e in rd.flatten() {
                let p = e.path();
                let Some(id) = p.file_stem().and_then(|s| s.to_str()) else { continue };
                if keep.contains(id) {
                    continue;
                }
                let old = e.metadata().and_then(|m| m.modified()).map(|t| t < cutoff).unwrap_or(false);
                if old && fs::remove_file(&p).is_ok() {
                    removed += 1;
                }
            }
        }
        Ok(removed)
    }

    // ---- Quick-capture inbox -------------------------------------------------

    pub fn capture(&self, entry: &Value) -> Result<(), String> {
        let h = self.header.as_ref().ok_or("Create your vault first by opening Journal.")?;
        let pk = b64d(&h.inbox_public)?;
        let pk: [u8; 32] = pk.try_into().map_err(|_| "Vault header is damaged")?;
        let plain = Zeroizing::new(serde_json::to_vec(entry).map_err(|e| e.to_string())?);
        if plain.len() > MAX_NOTE_BYTES {
            return Err("Too large".into());
        }
        let ct = crypto::seal_to(&pk, &plain);
        fs::create_dir_all(self.inbox_dir()).map_err(|e| e.to_string())?;
        let id = uuid::Uuid::new_v4().to_string();
        write_atomic(&self.inbox_dir().join(format!("{id}.jq")), &ct).map_err(|e| format!("Could not save: {e}"))
    }

    pub fn drain_inbox(&self) -> Result<Vec<Value>, String> {
        self.dek()?;
        let sk = self.inbox_secret.as_ref().ok_or("LOCKED")?;
        let mut out = Vec::new();
        if let Ok(rd) = fs::read_dir(self.inbox_dir()) {
            let mut files: Vec<_> = rd.flatten().map(|e| e.path()).filter(|p| p.extension().and_then(|e| e.to_str()) == Some("jq")).collect();
            files.sort();
            for p in files {
                if let Ok(data) = fs::read(&p) {
                    if let Ok(plain) = crypto::open_sealed(sk, &data) {
                        if let Ok(v) = serde_json::from_slice::<Value>(&plain) {
                            out.push(v);
                        }
                    }
                }
                let _ = fs::remove_file(&p);
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("jba-test-{name}-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn full_lifecycle() {
        let dir = tmpdir("life");
        let mut v = Vault::new(dir.clone());
        assert!(!v.exists());
        let rec = v.create("correct horse battery").unwrap();
        let note = serde_json::json!({"id": "abc-123", "title": "Secret", "html": "<p>hi</p>"});
        v.save_note(&note).unwrap();
        let raw = fs::read(dir.join("notes/abc-123.jn")).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("Secret"));
        let att = v.save_attachment("a.png", "image/png", b"PNGDATA").unwrap();
        v.capture(&serde_json::json!({"title":"Inbox", "text":"x"})).unwrap();
        v.lock();
        assert!(v.list_notes().is_err());

        // capture works while locked
        v.capture(&serde_json::json!({"title":"Locked capture", "text":"y"})).unwrap();

        let mut v = Vault::new(dir.clone());
        assert_eq!(v.unlock_password("wrong").unwrap_err(), "WRONG_PASSWORD");
        v.unlock_password("correct horse battery").unwrap();
        let (notes, broken) = v.list_notes().unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(broken, 0);
        assert_eq!(&v.read_attachment(&att).unwrap().1[..], b"PNGDATA");
        assert_eq!(v.drain_inbox().unwrap().len(), 2);
        assert_eq!(v.drain_inbox().unwrap().len(), 0);

        // password change keeps recovery working
        v.set_password("new password 123").unwrap();
        v.lock();
        let mut v = Vault::new(dir.clone());
        assert!(v.unlock_password("correct horse battery").is_err());
        v.unlock_password("new password 123").unwrap();
        v.lock();
        let mut v = Vault::new(dir.clone());
        v.unlock_recovery(&rec, "third password!").unwrap();
        assert_eq!(v.list_notes().unwrap().0.len(), 1);
        v.lock();
        let mut v = Vault::new(dir.clone());
        v.unlock_password("third password!").unwrap();

        // swapped ciphertext is rejected (AAD binds file to id)
        fs::copy(dir.join("notes/abc-123.jn"), dir.join("notes/other-1.jn")).unwrap();
        assert_eq!(v.list_notes().unwrap().1, 1);
        assert!(v.get_note("../vault").is_err());
        fs::remove_dir_all(dir).ok();
    }
}
