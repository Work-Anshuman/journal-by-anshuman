//! Cryptographic primitives for the vault.
//!
//! * Content encryption: AES-256-GCM, random 96-bit nonce per message,
//!   associated data binds every ciphertext to its purpose / file id.
//! * Password hashing: Argon2id (64 MiB, t=3, p=4 by default).
//! * Key derivation from high-entropy secrets: HKDF-SHA256.
//! * Quick-capture inbox: X25519 + HKDF + AES-256-GCM sealed box, so notes can be
//!   captured while the vault is locked without the vault key being in memory.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use hkdf::Hkdf;
use rand_core::{OsRng, RngCore};
use sha2::Sha256;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

pub type Key = Zeroizing<[u8; 32]>;

pub const NONCE_LEN: usize = 12;

#[derive(Debug)]
pub struct CryptoError;

impl std::fmt::Display for CryptoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("decryption failed")
    }
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    OsRng.fill_bytes(&mut b);
    b
}

pub fn random_key() -> Key {
    let mut k = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(k.as_mut());
    k
}

/// Encrypts `plain` and returns `nonce || ciphertext || tag`.
pub fn seal(key: &[u8; 32], aad: &[u8], plain: &[u8]) -> Vec<u8> {
    let cipher = Aes256Gcm::new_from_slice(key).expect("32-byte key");
    let nonce = random_bytes::<NONCE_LEN>();
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), Payload { msg: plain, aad })
        .expect("AES-GCM encryption cannot fail for valid sizes");
    let mut out = Vec::with_capacity(NONCE_LEN + ct.len());
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    out
}

/// Decrypts data produced by [`seal`]. Fails on wrong key, wrong AAD or tampering.
pub fn open(key: &[u8; 32], aad: &[u8], data: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if data.len() < NONCE_LEN + 16 {
        return Err(CryptoError);
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError)?;
    let (nonce, ct) = data.split_at(NONCE_LEN);
    cipher
        .decrypt(Nonce::from_slice(nonce), Payload { msg: ct, aad })
        .map(Zeroizing::new)
        .map_err(|_| CryptoError)
}

pub fn argon2id(password: &[u8], salt: &[u8], m_kib: u32, t: u32, p: u32) -> Result<Key, String> {
    let params = Params::new(m_kib, t, p, Some(32)).map_err(|e| e.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password, salt, out.as_mut())
        .map_err(|e| e.to_string())?;
    Ok(out)
}

pub fn hkdf(ikm: &[u8], salt: &[u8], info: &[u8]) -> Key {
    let hk = Hkdf::<Sha256>::new(Some(salt), ikm);
    let mut out = Zeroizing::new([0u8; 32]);
    hk.expand(info, out.as_mut()).expect("32 bytes is a valid HKDF length");
    out
}

/// Generates a new X25519 key pair: (secret, public).
pub fn inbox_keypair() -> (Key, [u8; 32]) {
    let secret = StaticSecret::random_from_rng(OsRng);
    let public = PublicKey::from(&secret);
    (Zeroizing::new(secret.to_bytes()), public.to_bytes())
}

const INBOX_INFO: &[u8] = b"journal-by-anshuman/inbox/v1";

/// Anonymous sealed box: `ephemeral_public(32) || seal(...)`.
pub fn seal_to(public: &[u8; 32], plain: &[u8]) -> Vec<u8> {
    let eph = StaticSecret::random_from_rng(OsRng);
    let eph_pub = PublicKey::from(&eph);
    let shared = eph.diffie_hellman(&PublicKey::from(*public));
    let mut salt = [0u8; 64];
    salt[..32].copy_from_slice(eph_pub.as_bytes());
    salt[32..].copy_from_slice(public);
    let key = hkdf(shared.as_bytes(), &salt, INBOX_INFO);
    let mut out = Vec::with_capacity(32 + NONCE_LEN + plain.len() + 16);
    out.extend_from_slice(eph_pub.as_bytes());
    out.extend_from_slice(&seal(&key, eph_pub.as_bytes(), plain));
    out
}

pub fn open_sealed(secret: &[u8; 32], data: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    if data.len() < 32 + NONCE_LEN + 16 {
        return Err(CryptoError);
    }
    let sk = StaticSecret::from(*secret);
    let pk = PublicKey::from(&sk);
    let mut eph = [0u8; 32];
    eph.copy_from_slice(&data[..32]);
    let shared = sk.diffie_hellman(&PublicKey::from(eph));
    let mut salt = [0u8; 64];
    salt[..32].copy_from_slice(&eph);
    salt[32..].copy_from_slice(pk.as_bytes());
    let key = hkdf(shared.as_bytes(), &salt, INBOX_INFO);
    open(&key, &eph, &data[32..])
}

// ---------------------------------------------------------------------------
// Recovery key encoding: 32 random bytes as RFC 4648 base32, in groups of 4.

const B32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn encode_recovery(bytes: &[u8; 32]) -> String {
    let mut bits: u32 = 0;
    let mut n = 0;
    let mut chars = String::with_capacity(52);
    for &b in bytes {
        bits = (bits << 8) | b as u32;
        n += 8;
        while n >= 5 {
            n -= 5;
            chars.push(B32[((bits >> n) & 31) as usize] as char);
        }
    }
    if n > 0 {
        chars.push(B32[((bits << (5 - n)) & 31) as usize] as char);
    }
    let mut out = String::with_capacity(70);
    for (i, c) in chars.chars().enumerate() {
        if i > 0 && i % 4 == 0 {
            out.push('-');
        }
        out.push(c);
    }
    out
}

pub fn decode_recovery(text: &str) -> Option<Zeroizing<[u8; 32]>> {
    let mut out = Zeroizing::new([0u8; 32]);
    let mut bits: u64 = 0;
    let mut n = 0;
    let mut idx = 0;
    let mut count = 0;
    for c in text.chars() {
        let c = match c.to_ascii_uppercase() {
            '-' | ' ' | '\t' | '\r' | '\n' => continue,
            '0' => 'O',
            '1' => 'I',
            '8' => 'B',
            o => o,
        };
        let v = B32.iter().position(|&x| x as char == c)? as u64;
        count += 1;
        bits = (bits << 5) | v;
        n += 5;
        if n >= 8 {
            n -= 8;
            if idx >= 32 {
                return None;
            }
            out[idx] = ((bits >> n) & 0xff) as u8;
            idx += 1;
        }
    }
    if idx == 32 && count == 52 {
        Some(out)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_roundtrip_and_tamper() {
        let k = random_key();
        let c = seal(&k, b"aad", b"hello");
        assert_eq!(&open(&k, b"aad", &c).unwrap()[..], b"hello");
        assert!(open(&k, b"other", &c).is_err());
        let mut t = c.clone();
        let last = t.len() - 1;
        t[last] ^= 1;
        assert!(open(&k, b"aad", &t).is_err());
    }

    #[test]
    fn sealed_box_roundtrip() {
        let (sk, pk) = inbox_keypair();
        let c = seal_to(&pk, b"captured");
        assert_eq!(&open_sealed(&sk, &c).unwrap()[..], b"captured");
        let (sk2, _) = inbox_keypair();
        assert!(open_sealed(&sk2, &c).is_err());
    }

    #[test]
    fn recovery_roundtrip() {
        let b = random_bytes::<32>();
        let s = encode_recovery(&b);
        assert_eq!(s.len(), 52 + 12);
        assert_eq!(&decode_recovery(&s).unwrap()[..], &b[..]);
        assert_eq!(&decode_recovery(&s.to_lowercase().replace('-', " ")).unwrap()[..], &b[..]);
        assert!(decode_recovery("ABCD").is_none());
    }

    #[test]
    fn argon_is_deterministic() {
        let a = argon2id(b"pw", b"saltsaltsaltsalt", 1024, 1, 1).unwrap();
        let b = argon2id(b"pw", b"saltsaltsaltsalt", 1024, 1, 1).unwrap();
        let c = argon2id(b"pw2", b"saltsaltsaltsalt", 1024, 1, 1).unwrap();
        assert_eq!(a[..], b[..]);
        assert_ne!(a[..], c[..]);
    }
}
