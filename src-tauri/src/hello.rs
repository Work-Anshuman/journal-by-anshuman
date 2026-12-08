//! Windows Hello unlock.
//!
//! A Hello-protected RSA key (stored in the TPM/Windows key store, released only
//! after face / fingerprint / PIN verification) signs a random challenge kept in the
//! vault header. RSA PKCS#1 v1.5 signatures are deterministic, so the signature is a
//! stable secret: HKDF(signature) wraps the vault's data key.

#[cfg(windows)]
mod imp {
    use windows::core::{Array, HSTRING};
    use windows::Security::Credentials::{
        KeyCredentialCreationOption, KeyCredentialManager, KeyCredentialStatus,
    };
    use windows::Security::Cryptography::CryptographicBuffer;

    const KEY_NAME: &str = "JournalByAnshuman.VaultUnlock";

    pub fn available() -> bool {
        KeyCredentialManager::IsSupportedAsync()
            .and_then(|op| op.join())
            .unwrap_or(false)
    }

    /// Brings the Windows Security prompt to the front (it can open behind our window).
    fn focus_prompt() {
        std::thread::spawn(|| {
            use windows::core::w;
            use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow};
            for _ in 0..50 {
                std::thread::sleep(std::time::Duration::from_millis(100));
                unsafe {
                    if let Ok(hwnd) = FindWindowW(w!("Credential Dialog Xaml Host"), None) {
                        if !hwnd.is_invalid() {
                            let _ = SetForegroundWindow(hwnd);
                            break;
                        }
                    }
                }
            }
        });
    }

    fn status_msg(s: KeyCredentialStatus) -> String {
        if s == KeyCredentialStatus::UserCanceled {
            "CANCELED".into()
        } else if s == KeyCredentialStatus::NotFound {
            "Windows Hello key was not found. Unlock with your password and turn Windows Hello on again in Settings.".into()
        } else if s == KeyCredentialStatus::UserPrefersPassword {
            "CANCELED".into()
        } else {
            "Windows Hello is not available right now.".into()
        }
    }

    pub fn sign(challenge: &[u8], create: bool) -> Result<Vec<u8>, String> {
        let name = HSTRING::from(KEY_NAME);
        focus_prompt();
        let result = if create {
            KeyCredentialManager::RequestCreateAsync(&name, KeyCredentialCreationOption::ReplaceExisting)
        } else {
            KeyCredentialManager::OpenAsync(&name)
        }
        .and_then(|op| op.join())
        .map_err(|e| format!("Windows Hello failed: {}", e.message()))?;
        let status = result.Status().map_err(|e| e.message().to_string())?;
        if status != KeyCredentialStatus::Success {
            return Err(status_msg(status));
        }
        let cred = result.Credential().map_err(|e| e.message().to_string())?;
        let buf = CryptographicBuffer::CreateFromByteArray(challenge).map_err(|e| e.message().to_string())?;
        if !create {
            focus_prompt();
        }
        let sig = cred
            .RequestSignAsync(&buf)
            .and_then(|op| op.join())
            .map_err(|e| format!("Windows Hello failed: {}", e.message()))?;
        let status = sig.Status().map_err(|e| e.message().to_string())?;
        if status != KeyCredentialStatus::Success {
            return Err(status_msg(status));
        }
        let out = sig.Result().map_err(|e| e.message().to_string())?;
        let mut bytes = Array::<u8>::new();
        CryptographicBuffer::CopyToByteArray(&out, &mut bytes).map_err(|e| e.message().to_string())?;
        if bytes.len() < 64 {
            return Err("Windows Hello returned an unexpected signature.".into());
        }
        Ok(bytes.to_vec())
    }

    pub fn delete() {
        let _ = KeyCredentialManager::DeleteAsync(&HSTRING::from(KEY_NAME)).and_then(|op| op.join());
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn available() -> bool {
        false
    }
    pub fn sign(_: &[u8], _: bool) -> Result<Vec<u8>, String> {
        Err("Windows Hello is only available on Windows".into())
    }
    pub fn delete() {}
}

pub use imp::*;
