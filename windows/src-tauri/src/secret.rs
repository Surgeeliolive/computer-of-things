//! Encrypts the AI tutor's API key with Windows' own data protection (DPAPI) before it is saved.
//! Only the same Windows account on the same computer can turn it back into text.

/// Mixed into the encryption, so data protected by another program is not accepted here.
#[cfg(windows)]
const PURPOSE: &[u8] = b"computer-of-things/api-key/v1";

/// An API key is far shorter. This only stops nonsense.
const MAX_BYTES: usize = 16 * 1024;

#[tauri::command]
pub fn seal_key(text: String) -> Result<String, String> {
    if text.len() > MAX_BYTES {
        return Err("The key is too long.".into());
    }
    Ok(to_hex(&protect(text.as_bytes())?))
}

#[tauri::command]
pub fn open_key(sealed: String) -> Result<String, String> {
    if sealed.len() > MAX_BYTES * 4 {
        return Err("The saved key is damaged.".into());
    }
    let bytes = from_hex(&sealed).ok_or("The saved key is damaged.")?;
    String::from_utf8(unprotect(&bytes)?).map_err(|_| "The saved key is damaged.".into())
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

#[cfg(windows)]
fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::core::PCWSTR;
    use windows::Win32::Security::Cryptography::{CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let (input, purpose) = (blob(data), blob(PURPOSE));
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: both inputs outlive the call, and Windows fills `out`, which `take` copies and frees.
    unsafe {
        CryptProtectData(&input, PCWSTR::null(), Some(&purpose), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            .map_err(|_| "Windows couldn't encrypt the key.".to_string())?;
        Ok(take(out))
    }
}

#[cfg(windows)]
fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Security::Cryptography::{CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let (input, purpose) = (blob(data), blob(PURPOSE));
    let mut out = CRYPT_INTEGER_BLOB::default();
    // SAFETY: as in `protect`.
    unsafe {
        CryptUnprotectData(&input, None, Some(&purpose), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            .map_err(|_| "Windows couldn't decrypt the key.".to_string())?;
        Ok(take(out))
    }
}

#[cfg(windows)]
fn blob(data: &[u8]) -> windows::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB {
    windows::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        // Windows only reads the inputs; the type has no read-only version.
        pbData: data.as_ptr() as *mut u8,
    }
}

/// Copies a buffer that Windows allocated, wipes it and gives it back.
#[cfg(windows)]
unsafe fn take(out: windows::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB) -> Vec<u8> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    if out.pbData.is_null() {
        return Vec::new();
    }
    let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
    std::ptr::write_bytes(out.pbData, 0, out.cbData as usize);
    LocalFree(Some(HLOCAL(out.pbData.cast())));
    bytes
}

#[cfg(not(windows))]
fn protect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("Encrypting the key needs Windows.".into())
}

#[cfg(not(windows))]
fn unprotect(_: &[u8]) -> Result<Vec<u8>, String> {
    Err("Decrypting the key needs Windows.".into())
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn a_key_survives_the_round_trip_and_is_not_readable_in_between() {
        let sealed = seal_key("made-up-key-für-tests".into()).unwrap();
        assert!(!sealed.contains(&to_hex(b"made-up-key")));
        assert_eq!(open_key(sealed).unwrap(), "made-up-key-für-tests");
    }

    #[test]
    fn changed_or_broken_text_is_refused() {
        let mut sealed = seal_key("made-up-key".into()).unwrap();
        let last = if sealed.pop() == Some('0') { '1' } else { '0' };
        sealed.push(last);
        assert!(open_key(sealed).is_err());
        for bad in ["", "abc", "zz", "é0", "00ff"] {
            assert!(open_key(bad.into()).is_err(), "{bad}");
        }
        assert!(seal_key("x".repeat(MAX_BYTES + 1)).is_err());
    }
}
