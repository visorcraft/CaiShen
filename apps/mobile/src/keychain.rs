use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;

use caishen_remote::settings::write_file_atomic_0600;
use caishen_remote::SecretString;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop};

/// Maximum wrapped keychain ciphertext file size (64 KiB; ample for URL + bearer token + PEM cert).
pub(crate) const MAX_KEYCHAIN_BLOB_BYTES: usize = 64 * 1024;

/// Connection credential bundle stored in the mobile OS keychain (Android Keystore / iOS Keychain).
///
/// Stores the connection endpoint, bearer token, and TLS trust settings.
#[derive(Debug, Clone)]
pub struct KeychainEntry {
    pub url: String,
    pub token: SecretString,
    pub trusted_cert_pem: String,
    pub trust_public_roots: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KeychainError {
    /// Reading the token back requires an OS biometric/passcode user-presence authentication
    /// prompt (`SPEC.md` §5, `PLAN.md` Task 12).
    OsUnlockRequired,
    /// No OS user-presence-gated keychain backend is available on this platform.
    Unavailable(String),
    Io(String),
}

/// Platform-abstracted OS-unlock-gated keychain backend.
///
/// On Android (Keystore with `setUserAuthenticationRequired(true)`) and iOS (Keychain with
/// `kSecAccessControlUserPresence`), retrieving the stored bearer token strictly requires an
/// explicit operating-system authentication prompt enforced by the OS itself - never a WebView
/// boolean. Silent resume MUST NEVER unlock.
pub trait KeychainBackend: Send + Sync {
    fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError>;
    fn load(&self) -> Result<Option<KeychainEntry>, KeychainError>;
    fn has_entry(&self) -> bool;
    fn clear(&self) -> Result<(), KeychainError>;
}

#[allow(dead_code)]
#[derive(Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
struct StoredPayload {
    url: String,
    token: String,
    #[serde(default)]
    trusted_cert_pem: String,
    #[serde(default)]
    trust_public_roots: bool,
}

/// Magic prefix for v2 hybrid-wrapped Android keychain blobs (`CSK2 || wrapped_dek_len(u16 BE) || wrapped_dek || iv_len(u8) || iv || ct`).
#[allow(dead_code)]
const HYBRID_BLOB_MAGIC: &[u8; 4] = b"CSK2";

#[allow(dead_code)]
pub(crate) fn encode_hybrid_blob(
    wrapped_dek: &[u8],
    iv: &[u8],
    ct: &[u8],
) -> Result<Vec<u8>, KeychainError> {
    if wrapped_dek.is_empty() || iv.is_empty() || ct.is_empty() {
        return Err(KeychainError::Io(
            "hybrid keychain blob requires non-empty wrapped DEK, IV, and ciphertext".to_string(),
        ));
    }
    let dek_len = u16::try_from(wrapped_dek.len())
        .map_err(|_| KeychainError::Io("unexpected wrapped DEK length".to_string()))?;
    let iv_len = u8::try_from(iv.len())
        .map_err(|_| KeychainError::Io("unexpected GCM IV length".to_string()))?;
    let total = HYBRID_BLOB_MAGIC
        .len()
        .saturating_add(2)
        .saturating_add(wrapped_dek.len())
        .saturating_add(1)
        .saturating_add(iv.len())
        .saturating_add(ct.len());
    if total > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(HYBRID_BLOB_MAGIC);
    out.extend_from_slice(&dek_len.to_be_bytes());
    out.extend_from_slice(wrapped_dek);
    out.push(iv_len);
    out.extend_from_slice(iv);
    out.extend_from_slice(ct);
    Ok(out)
}

/// Decoded slices of a v2 hybrid-wrapped Android keychain blob.
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct DecodedHybridBlob<'a> {
    pub wrapped_dek: &'a [u8],
    pub iv: &'a [u8],
    pub ct: &'a [u8],
}

#[allow(dead_code)]
pub(crate) fn decode_hybrid_blob(blob: &[u8]) -> Result<DecodedHybridBlob<'_>, KeychainError> {
    if blob.len() > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    if blob.len() < HYBRID_BLOB_MAGIC.len() + 2 || &blob[..4] != HYBRID_BLOB_MAGIC {
        return Err(KeychainError::OsUnlockRequired);
    }
    let dek_len = u16::from_be_bytes([blob[4], blob[5]]) as usize;
    let dek_start = 6usize;
    let dek_end = dek_start.saturating_add(dek_len);
    if dek_len == 0 || blob.len() <= dek_end + 1 {
        return Err(KeychainError::Io(
            "truncated hybrid keychain blob wrapped DEK".to_string(),
        ));
    }
    let iv_len = blob[dek_end] as usize;
    let iv_start = dek_end + 1;
    let iv_end = iv_start.saturating_add(iv_len);
    if iv_len == 0 || blob.len() <= iv_end {
        return Err(KeychainError::Io(
            "truncated hybrid keychain blob IV or ciphertext".to_string(),
        ));
    }
    Ok(DecodedHybridBlob {
        wrapped_dek: &blob[dek_start..dek_end],
        iv: &blob[iv_start..iv_end],
        ct: &blob[iv_end..],
    })
}

#[allow(dead_code)]
pub(crate) fn encode_wrapped_blob(iv: &[u8], ct: &[u8]) -> Result<Vec<u8>, KeychainError> {
    if iv.is_empty() || ct.is_empty() {
        return Err(KeychainError::Io(
            "wrapped keychain blob requires non-empty IV and ciphertext".to_string(),
        ));
    }
    let iv_len =
        u8::try_from(iv.len()).map_err(|_| KeychainError::Io("unexpected GCM IV length".to_string()))?;
    let total = 1usize
        .saturating_add(iv.len())
        .saturating_add(ct.len());
    if total > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    let mut out = Vec::with_capacity(total);
    out.push(iv_len);
    out.extend_from_slice(iv);
    out.extend_from_slice(ct);
    Ok(out)
}

#[allow(dead_code)]
pub(crate) fn decode_wrapped_blob(blob: &[u8]) -> Result<(&[u8], &[u8]), KeychainError> {
    if blob.len() > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    if blob.len() < 2 {
        return Err(KeychainError::Io("corrupt wrapped keychain blob".to_string()));
    }
    let iv_len = blob[0] as usize;
    if iv_len == 0 || blob.len() <= 1 + iv_len {
        return Err(KeychainError::Io(
            "truncated wrapped keychain blob".to_string(),
        ));
    }
    Ok((&blob[1..1 + iv_len], &blob[1 + iv_len..]))
}

#[allow(dead_code)]
pub(crate) fn decode_stored_payload(plaintext: &[u8]) -> Result<KeychainEntry, KeychainError> {
    let mut parsed: StoredPayload =
        serde_json::from_slice(plaintext).map_err(|e| KeychainError::Io(e.to_string()))?;
    Ok(KeychainEntry {
        url: std::mem::take(&mut parsed.url),
        token: SecretString::new(std::mem::take(&mut parsed.token)),
        trusted_cert_pem: std::mem::take(&mut parsed.trusted_cert_pem),
        trust_public_roots: parsed.trust_public_roots,
    })
}

#[allow(dead_code)]
pub(crate) fn read_bounded_blob(path: &Path) -> Result<Vec<u8>, KeychainError> {
    let sym_meta = fs::symlink_metadata(path).map_err(|e| KeychainError::Io(e.to_string()))?;
    if sym_meta.file_type().is_symlink() {
        return Err(KeychainError::Io(
            "refusing to read keychain blob through symlink".to_string(),
        ));
    }
    if sym_meta.is_dir() {
        return Err(KeychainError::Io(
            "keychain blob path is a directory".to_string(),
        ));
    }
    let file = File::open(path).map_err(|e| KeychainError::Io(e.to_string()))?;
    let mut blob = Vec::new();
    file.take((MAX_KEYCHAIN_BLOB_BYTES + 1) as u64)
        .read_to_end(&mut blob)
        .map_err(|e| KeychainError::Io(e.to_string()))?;
    if blob.len() > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    Ok(blob)
}

#[allow(dead_code)]
pub(crate) fn write_blob_atomic_0600(path: &Path, blob: &[u8]) -> Result<(), KeychainError> {
    if blob.len() > MAX_KEYCHAIN_BLOB_BYTES {
        return Err(KeychainError::Io(format!(
            "wrapped keychain blob exceeds maximum size of {MAX_KEYCHAIN_BLOB_BYTES} bytes"
        )));
    }
    write_file_atomic_0600(path, blob, true).map_err(|e| KeychainError::Io(e.to_string()))
}

#[allow(dead_code)]
pub(crate) fn wipe_and_remove_file(path: &Path) -> Result<(), KeychainError> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(KeychainError::Io(e.to_string())),
    };
    if !meta.file_type().is_symlink() && meta.is_file() {
        if let Ok(mut file) = OpenOptions::new().write(true).open(path) {
            let zeros = [0u8; 4096];
            let mut remaining = meta
                .len()
                .min((MAX_KEYCHAIN_BLOB_BYTES as u64).saturating_mul(2));
            while remaining > 0 {
                let chunk = (remaining as usize).min(zeros.len());
                if file.write_all(&zeros[..chunk]).is_err() {
                    break;
                }
                remaining -= chunk as u64;
            }
            let _ = file.sync_all();
        }
    }
    fs::remove_file(path).map_err(|e| KeychainError::Io(e.to_string()))
}

/// Returns the production OS-unlock-gated keychain backend for the current target platform.
///
/// Never uses plaintext file storage in production; unsupported platforms fail closed with
/// [`KeychainError::Unavailable`].
pub fn platform_keychain(storage_dir: &Path) -> Arc<dyn KeychainBackend> {
    #[cfg(target_os = "android")]
    {
        return Arc::new(android::AndroidKeystoreBackend::new(
            storage_dir.join("keychain_wrapped.bin"),
        ));
    }
    #[cfg(target_os = "ios")]
    {
        let _ = storage_dir;
        return Arc::new(ios::IosKeychainBackend::new());
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = storage_dir;
        Arc::new(UnavailableKeychainBackend)
    }
}

/// Fail-closed keychain backend used on platforms without Android Keystore or iOS Keychain.
///
/// Never writes plaintext bearer tokens to disk and refuses both `store` and `load`.
#[derive(Debug, Default)]
pub struct UnavailableKeychainBackend;

impl KeychainBackend for UnavailableKeychainBackend {
    fn store(&self, _entry: &KeychainEntry) -> Result<(), KeychainError> {
        Err(KeychainError::Unavailable(
            "OS user-presence keychain is only supported on Android and iOS".to_string(),
        ))
    }

    fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
        Err(KeychainError::Unavailable(
            "OS user-presence keychain is only supported on Android and iOS".to_string(),
        ))
    }

    fn has_entry(&self) -> bool {
        false
    }

    fn clear(&self) -> Result<(), KeychainError> {
        Ok(())
    }
}

#[cfg(target_os = "android")]
mod android {
    use std::path::PathBuf;
    use std::sync::Mutex;

    use jni::objects::{JByteArray, JClass, JObject, JString, JValue};
    use jni::{JNIEnv, JavaVM};
    use zeroize::Zeroizing;

    use super::{
        decode_hybrid_blob, decode_stored_payload, encode_hybrid_blob, read_bounded_blob,
        wipe_and_remove_file, write_blob_atomic_0600, KeychainBackend, KeychainEntry,
        KeychainError, StoredPayload,
    };

    const KEYSTORE_PROVIDER: &str = "AndroidKeyStore";
    const KEY_ALIAS_V2: &str = "org.visorcraft.caishen.mobile.connection_token_rsa_v2";
    const LEGACY_KEY_ALIAS: &str = "org.visorcraft.caishen.mobile.connection_token";
    const RSA_TRANSFORMATION: &str = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding";
    const AES_TRANSFORMATION: &str = "AES/GCM/NoPadding";
    const PURPOSE_ENCRYPT_DECRYPT: i32 = 1 | 2; // KeyProperties.PURPOSE_ENCRYPT | PURPOSE_DECRYPT
    const AUTH_BIOMETRIC_STRONG: i32 = 2; // KeyProperties.AUTH_BIOMETRIC_STRONG
    const AUTH_DEVICE_CREDENTIAL: i32 = 1; // KeyProperties.AUTH_DEVICE_CREDENTIAL
    const CIPHER_ENCRYPT_MODE: i32 = 1;
    const CIPHER_DECRYPT_MODE: i32 = 2;
    const GCM_TAG_BITS: i32 = 128;
    const DEK_LEN_BYTES: i32 = 32;
    const GCM_IV_LEN_BYTES: i32 = 12;

    /// Android Keystore-backed credential store using a hardware-backed RSA-2048/OAEP key pair
    /// with `setUserAuthenticationRequired(true)` (per-operation timeout = 0) wrapping an
    /// ephemeral 256-bit AES-GCM data encryption key (DEK).
    ///
    /// - `store()` wraps the random DEK under the AndroidKeyStore public key (no prompt required
    ///   when saving a freshly entered token, matching iOS `SecItemAdd`) and writes only ciphertext
    ///   to app-private `0600` storage.
    /// - `load()` unwraps the DEK through `MainActivity.unwrapKeychainDek`, which presents an
    ///   Android `BiometricPrompt` bound to `BiometricPrompt.CryptoObject(rsaCipher)`. The
    ///   hardware private key cannot decrypt without explicit OS user authentication.
    pub struct AndroidKeystoreBackend {
        path: PathBuf,
        lock: Mutex<()>,
    }

    impl AndroidKeystoreBackend {
        pub fn new(path: PathBuf) -> Self {
            Self {
                path,
                lock: Mutex::new(()),
            }
        }

        fn with_jni<F, T>(&self, f: F) -> Result<T, KeychainError>
        where
            F: FnOnce(&mut JNIEnv<'_>, &JObject<'_>) -> Result<T, KeychainError>,
        {
            let ctx = ndk_context::android_context();
            let vm_ptr = ctx.vm();
            let activity_ptr = ctx.context();
            if vm_ptr.is_null() || activity_ptr.is_null() {
                return Err(KeychainError::Unavailable(
                    "Android JNI context is unavailable".to_string(),
                ));
            }
            // SAFETY: pointers come from `ndk_context::android_context()` initialized by Android runtime.
            let vm = unsafe { JavaVM::from_raw(vm_ptr.cast()) }
                .map_err(|e| KeychainError::Unavailable(format!("JavaVM attach failed: {e}")))?;
            let mut env = vm
                .attach_current_thread()
                .map_err(|e| KeychainError::Unavailable(format!("JNI attach failed: {e}")))?;
            // SAFETY: activity_ptr is a valid global ref managed by `ndk_context`.
            let activity = unsafe { JObject::from_raw(activity_ptr.cast()) };
            let result = f(&mut env, &activity);
            if result.is_err() && env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
            }
            // Prevent dropping the borrowed global reference as a local ref.
            std::mem::forget(activity);
            result
        }

        fn extract_jni_exception(env: &mut JNIEnv<'_>) -> (String, String) {
            if let Ok(true) = env.exception_check() {
                if let Ok(exc) = env.exception_occurred() {
                    let _ = env.exception_clear();
                    let cls_name = env
                        .get_object_class(&exc)
                        .ok()
                        .and_then(|cls| {
                            env.call_method(cls, "getName", "()Ljava/lang/String;", &[])
                                .ok()?
                                .l()
                                .ok()
                        })
                        .and_then(|obj| {
                            if obj.is_null() {
                                None
                            } else {
                                let jstr = JString::from(obj);
                                env.get_string(&jstr)
                                    .ok()
                                    .map(|s| s.to_string_lossy().into_owned())
                            }
                        })
                        .unwrap_or_default();
                    let msg = env
                        .call_method(&exc, "getMessage", "()Ljava/lang/String;", &[])
                        .ok()
                        .and_then(|v| v.l().ok())
                        .and_then(|obj| {
                            if obj.is_null() {
                                None
                            } else {
                                let jstr = JString::from(obj);
                                env.get_string(&jstr)
                                    .ok()
                                    .map(|s| s.to_string_lossy().into_owned())
                            }
                        })
                        .unwrap_or_default();
                    return (cls_name, msg);
                }
            }
            (String::new(), String::new())
        }

        fn map_jni_exception(env: &mut JNIEnv<'_>, fallback: &str) -> KeychainError {
            let (exc_class_name, exc_msg) = Self::extract_jni_exception(env);
            if exc_msg.contains("CAISHEN_KEYCHAIN_UNAVAILABLE") {
                return KeychainError::Unavailable(exc_msg);
            }
            if exc_class_name.contains("UserNotAuthenticatedException")
                || exc_class_name.contains("KeyPermanentlyInvalidatedException")
                || exc_class_name.contains("Biometric")
                || exc_msg.contains("CAISHEN_OS_UNLOCK_REQUIRED")
                || exc_msg.contains("Key user not authenticated")
            {
                return KeychainError::OsUnlockRequired;
            }
            if exc_class_name.is_empty() && exc_msg.is_empty() {
                KeychainError::Io(fallback.to_string())
            } else if exc_msg.is_empty() {
                KeychainError::Io(format!("{fallback}: {exc_class_name}"))
            } else {
                KeychainError::Io(format!("{fallback}: {exc_class_name}: {exc_msg}"))
            }
        }

        fn scrub_java_byte_array(env: &mut JNIEnv<'_>, arr: &JByteArray<'_>) {
            if let Ok(len) = env.get_array_length(arr) {
                if len > 0 {
                    let zeros = vec![0i8; len as usize];
                    let _ = env.set_byte_array_region(arr, 0, &zeros);
                }
            }
        }

        fn ensure_device_secure(
            env: &mut JNIEnv<'_>,
            activity: &JObject<'_>,
        ) -> Result<(), KeychainError> {
            let service_name = env
                .new_string("keyguard")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let kg_obj = env
                .call_method(
                    activity,
                    "getSystemService",
                    "(Ljava/lang/String;)Ljava/lang/Object;",
                    &[JValue::Object(&service_name)],
                )
                .map_err(|_| Self::map_jni_exception(env, "getSystemService(keyguard)"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            if kg_obj.is_null() {
                return Err(KeychainError::Unavailable(
                    "Android KeyguardManager unavailable".to_string(),
                ));
            }
            let is_secure = env
                .call_method(&kg_obj, "isDeviceSecure", "()Z", &[])
                .map_err(|_| Self::map_jni_exception(env, "KeyguardManager.isDeviceSecure"))?
                .z()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            if !is_secure {
                return Err(KeychainError::Unavailable(
                    "device lock screen / biometric credential must be enabled to store token"
                        .to_string(),
                ));
            }
            Ok(())
        }

        fn open_keystore<'a>(env: &mut JNIEnv<'a>) -> Result<JObject<'a>, KeychainError> {
            let provider = env
                .new_string(KEYSTORE_PROVIDER)
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let ks = env
                .call_static_method(
                    "java/security/KeyStore",
                    "getInstance",
                    "(Ljava/lang/String;)Ljava/security/KeyStore;",
                    &[JValue::Object(&provider)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyStore.getInstance"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            env.call_method(
                &ks,
                "load",
                "(Ljava/security/KeyStore$LoadStoreParameter;)V",
                &[JValue::Object(&JObject::null())],
            )
            .map_err(|_| Self::map_jni_exception(env, "KeyStore.load"))?;
            Ok(ks)
        }

        fn build_oaep_spec<'a>(env: &mut JNIEnv<'a>) -> Result<JObject<'a>, KeychainError> {
            let sha256 = env
                .new_string("SHA-256")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let mgf1 = env
                .new_string("MGF1")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let mgf1_sha1 = env
                .get_static_field(
                    "java/security/spec/MGF1ParameterSpec",
                    "SHA1",
                    "Ljava/security/spec/MGF1ParameterSpec;",
                )
                .map_err(|_| Self::map_jni_exception(env, "MGF1ParameterSpec.SHA1"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let psource = env
                .get_static_field(
                    "javax/crypto/spec/PSource$PSpecified",
                    "DEFAULT",
                    "Ljavax/crypto/spec/PSource$PSpecified;",
                )
                .map_err(|_| Self::map_jni_exception(env, "PSource.PSpecified.DEFAULT"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            env.new_object(
                "javax/crypto/spec/OAEPParameterSpec",
                "(Ljava/lang/String;Ljava/lang/String;Ljava/security/spec/AlgorithmParameterSpec;Ljavax/crypto/spec/PSource;)V",
                &[
                    JValue::Object(&sha256),
                    JValue::Object(&mgf1),
                    JValue::Object(&mgf1_sha1),
                    JValue::Object(&psource),
                ],
            )
            .map_err(|_| Self::map_jni_exception(env, "OAEPParameterSpec"))
        }

        fn get_or_create_rsa_public_key<'a>(
            env: &mut JNIEnv<'a>,
        ) -> Result<JObject<'a>, KeychainError> {
            let ks = Self::open_keystore(env)?;
            let alias = env
                .new_string(KEY_ALIAS_V2)
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let has_alias = env
                .call_method(
                    &ks,
                    "containsAlias",
                    "(Ljava/lang/String;)Z",
                    &[JValue::Object(&alias)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyStore.containsAlias"))?
                .z()
                .map_err(|e| KeychainError::Io(e.to_string()))?;

            if !has_alias {
                let algo = env
                    .new_string("RSA")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let provider = env
                    .new_string(KEYSTORE_PROVIDER)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let kpg = env
                    .call_static_method(
                        "java/security/KeyPairGenerator",
                        "getInstance",
                        "(Ljava/lang/String;Ljava/lang/String;)Ljava/security/KeyPairGenerator;",
                        &[JValue::Object(&algo), JValue::Object(&provider)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "KeyPairGenerator.getInstance"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                let builder = env
                    .new_object(
                        "android/security/keystore/KeyGenParameterSpec$Builder",
                        "(Ljava/lang/String;I)V",
                        &[
                            JValue::Object(&alias),
                            JValue::Int(PURPOSE_ENCRYPT_DECRYPT),
                        ],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "KeyGenParameterSpec.Builder"))?;

                let _ = env
                    .call_method(
                        &builder,
                        "setKeySize",
                        "(I)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                        &[JValue::Int(2048)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "setKeySize"))?;

                let string_cls = env
                    .find_class("java/lang/String")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let oaep_str = env
                    .new_string("OAEPPadding")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let pad_arr = env
                    .new_object_array(1, &string_cls, &oaep_str)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let _ = env
                    .call_method(
                        &builder,
                        "setEncryptionPaddings",
                        "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                        &[JValue::Object(&pad_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "setEncryptionPaddings"))?;

                let sha256_str = env
                    .new_string("SHA-256")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let sha1_str = env
                    .new_string("SHA-1")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let digests_arr = env
                    .new_object_array(2, &string_cls, &sha256_str)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                env.set_object_array_element(&digests_arr, 1, &sha1_str)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let _ = env
                    .call_method(
                        &builder,
                        "setDigests",
                        "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                        &[JValue::Object(&digests_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "setDigests"))?;

                // Mandatory OS biometric / device-credential confirmation on every private-key decrypt.
                let _ = env
                    .call_method(
                        &builder,
                        "setUserAuthenticationRequired",
                        "(Z)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                        &[JValue::Bool(1)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "setUserAuthenticationRequired"))?;

                let sdk_int = env
                    .get_static_field("android/os/Build$VERSION", "SDK_INT", "I")
                    .and_then(|v| v.i())
                    .unwrap_or(24);
                if sdk_int >= 30 {
                    let _ = env
                        .call_method(
                            &builder,
                            "setUserAuthenticationParameters",
                            "(II)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                            &[
                                JValue::Int(0),
                                JValue::Int(AUTH_BIOMETRIC_STRONG | AUTH_DEVICE_CREDENTIAL),
                            ],
                        )
                        .map_err(|_| {
                            Self::map_jni_exception(env, "setUserAuthenticationParameters")
                        })?;
                } else {
                    let _ = env
                        .call_method(
                            &builder,
                            "setUserAuthenticationValidityDurationSeconds",
                            "(I)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                            &[JValue::Int(-1)],
                        )
                        .map_err(|_| {
                            Self::map_jni_exception(
                                env,
                                "setUserAuthenticationValidityDurationSeconds",
                            )
                        })?;
                }

                let spec = env
                    .call_method(
                        &builder,
                        "build",
                        "()Landroid/security/keystore/KeyGenParameterSpec;",
                        &[],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "KeyGenParameterSpec.Builder.build"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                env.call_method(
                    &kpg,
                    "initialize",
                    "(Ljava/security/spec/AlgorithmParameterSpec;)V",
                    &[JValue::Object(&spec)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyPairGenerator.initialize"))?;

                let _ = env
                    .call_method(&kpg, "generateKeyPair", "()Ljava/security/KeyPair;", &[])
                    .map_err(|_| Self::map_jni_exception(env, "KeyPairGenerator.generateKeyPair"))?;
            }

            let cert = env
                .call_method(
                    &ks,
                    "getCertificate",
                    "(Ljava/lang/String;)Ljava/security/cert/Certificate;",
                    &[JValue::Object(&alias)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyStore.getCertificate"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            if cert.is_null() {
                return Err(KeychainError::Unavailable(
                    "AndroidKeyStore certificate unavailable".to_string(),
                ));
            }
            let raw_pub = env
                .call_method(&cert, "getPublicKey", "()Ljava/security/PublicKey;", &[])
                .map_err(|_| Self::map_jni_exception(env, "Certificate.getPublicKey"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            // Convert to a standard X509EncodedKeySpec public key so public-key OAEP wrapping
            // executes cleanly across all Android provider versions without touching the private key.
            let encoded = env
                .call_method(&raw_pub, "getEncoded", "()[B", &[])
                .map_err(|_| Self::map_jni_exception(env, "PublicKey.getEncoded"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let x509_spec = env
                .new_object(
                    "java/security/spec/X509EncodedKeySpec",
                    "([B)V",
                    &[JValue::Object(&encoded)],
                )
                .map_err(|_| Self::map_jni_exception(env, "X509EncodedKeySpec"))?;
            let rsa_algo = env
                .new_string("RSA")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let kf = env
                .call_static_method(
                    "java/security/KeyFactory",
                    "getInstance",
                    "(Ljava/lang/String;)Ljava/security/KeyFactory;",
                    &[JValue::Object(&rsa_algo)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyFactory.getInstance"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let pub_key = env
                .call_method(
                    &kf,
                    "generatePublic",
                    "(Ljava/security/spec/KeySpec;)Ljava/security/PublicKey;",
                    &[JValue::Object(&x509_spec)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyFactory.generatePublic"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            Ok(pub_key)
        }
    }

    impl KeychainBackend for AndroidKeystoreBackend {
        fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let payload = StoredPayload {
                url: entry.url.clone(),
                token: entry.token.expose_secret().to_string(),
                trusted_cert_pem: entry.trusted_cert_pem.clone(),
                trust_public_roots: entry.trust_public_roots,
            };
            let plaintext = Zeroizing::new(
                serde_json::to_vec(&payload).map_err(|e| KeychainError::Io(e.to_string()))?,
            );

            let blob = self.with_jni(|env, activity| {
                Self::ensure_device_secure(env, activity)?;
                let pub_key = Self::get_or_create_rsa_public_key(env)?;

                // Generate a fresh ephemeral 256-bit DEK and 96-bit GCM IV.
                let sr = env
                    .new_object("java/security/SecureRandom", "()V", &[])
                    .map_err(|_| Self::map_jni_exception(env, "SecureRandom"))?;
                let dek_arr = env
                    .new_byte_array(DEK_LEN_BYTES)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                env.call_method(&sr, "nextBytes", "([B)V", &[JValue::Object(&dek_arr)])
                    .map_err(|_| Self::map_jni_exception(env, "SecureRandom.nextBytes(DEK)"))?;
                let iv_arr = env
                    .new_byte_array(GCM_IV_LEN_BYTES)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                env.call_method(&sr, "nextBytes", "([B)V", &[JValue::Object(&iv_arr)])
                    .map_err(|_| Self::map_jni_exception(env, "SecureRandom.nextBytes(IV)"))?;
                let iv = env
                    .convert_byte_array(&iv_arr)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                // Encrypt JSON payload with ephemeral AES-256-GCM DEK.
                let aes_algo = env
                    .new_string("AES")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let secret_key = env
                    .new_object(
                        "javax/crypto/spec/SecretKeySpec",
                        "([BLjava/lang/String;)V",
                        &[JValue::Object(&dek_arr), JValue::Object(&aes_algo)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "SecretKeySpec"))?;
                let gcm_spec = env
                    .new_object(
                        "javax/crypto/spec/GCMParameterSpec",
                        "(I[B)V",
                        &[JValue::Int(GCM_TAG_BITS), JValue::Object(&iv_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "GCMParameterSpec"))?;
                let aes_xform = env
                    .new_string(AES_TRANSFORMATION)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let aes_cipher = env
                    .call_static_method(
                        "javax/crypto/Cipher",
                        "getInstance",
                        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                        &[JValue::Object(&aes_xform)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getInstance(AES)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                env.call_method(
                    &aes_cipher,
                    "init",
                    "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
                    &[
                        JValue::Int(CIPHER_ENCRYPT_MODE),
                        JValue::Object(&secret_key),
                        JValue::Object(&gcm_spec),
                    ],
                )
                .map_err(|_| Self::map_jni_exception(env, "Cipher.init(AES ENCRYPT)"))?;

                let pt_arr = env
                    .byte_array_from_slice(plaintext.as_slice())
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let enc_res = env.call_method(
                    &aes_cipher,
                    "doFinal",
                    "([B)[B",
                    &[JValue::Object(&pt_arr)],
                );
                Self::scrub_java_byte_array(env, &pt_arr);
                let ct_obj = match enc_res {
                    Ok(v) => v.l().map_err(|e| KeychainError::Io(e.to_string()))?,
                    Err(_) => {
                        Self::scrub_java_byte_array(env, &dek_arr);
                        return Err(Self::map_jni_exception(env, "Cipher.doFinal(AES ENCRYPT)"));
                    }
                };
                let ct = env
                    .convert_byte_array(JByteArray::from(ct_obj))
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                // Wrap the ephemeral 32-byte DEK under the AndroidKeyStore RSA-2048 public key.
                let rsa_xform = env
                    .new_string(RSA_TRANSFORMATION)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let rsa_cipher = env
                    .call_static_method(
                        "javax/crypto/Cipher",
                        "getInstance",
                        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                        &[JValue::Object(&rsa_xform)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getInstance(RSA)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let oaep_spec = Self::build_oaep_spec(env)?;
                env.call_method(
                    &rsa_cipher,
                    "init",
                    "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
                    &[
                        JValue::Int(CIPHER_ENCRYPT_MODE),
                        JValue::Object(&pub_key),
                        JValue::Object(&oaep_spec),
                    ],
                )
                .map_err(|_| Self::map_jni_exception(env, "Cipher.init(RSA ENCRYPT)"))?;
                let wrap_res = env.call_method(
                    &rsa_cipher,
                    "doFinal",
                    "([B)[B",
                    &[JValue::Object(&dek_arr)],
                );
                Self::scrub_java_byte_array(env, &dek_arr);
                let wrapped_dek_obj = wrap_res
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.doFinal(RSA WRAP)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let wrapped_dek = env
                    .convert_byte_array(JByteArray::from(wrapped_dek_obj))
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                encode_hybrid_blob(&wrapped_dek, &iv, &ct)
            })?;

            write_blob_atomic_0600(&self.path, &blob)
        }

        fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            if !self.path.exists() {
                return Ok(None);
            }
            let blob = read_bounded_blob(&self.path)?;
            let decoded = decode_hybrid_blob(&blob)?;
            let (wrapped_dek, iv, ct) = (decoded.wrapped_dek, decoded.iv, decoded.ct);

            let plaintext = self.with_jni(|env, app_ctx| {
                Self::ensure_device_secure(env, app_ctx)?;
                let loader = env
                    .call_method(app_ctx, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
                    .map_err(|_| Self::map_jni_exception(env, "Application.getClassLoader"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let cls_name = env
                    .new_string("org.visorcraft.caishen.mobile.MainActivity")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let cls_obj = env
                    .call_method(
                        &loader,
                        "loadClass",
                        "(Ljava/lang/String;)Ljava/lang/Class;",
                        &[JValue::Object(&cls_name)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "ClassLoader.loadClass(MainActivity)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let main_activity_cls = JClass::from(cls_obj);

                let alias = env
                    .new_string(KEY_ALIAS_V2)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let wrapped_dek_arr = env
                    .byte_array_from_slice(wrapped_dek)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                // Present native Android BiometricPrompt bound to CryptoObject(rsaCipher).
                let dek_call = env.call_static_method(
                    &main_activity_cls,
                    "unwrapKeychainDekStatic",
                    "(Ljava/lang/String;[B)[B",
                    &[JValue::Object(&alias), JValue::Object(&wrapped_dek_arr)],
                );
                let dek_obj = match dek_call {
                    Ok(v) => v.l().map_err(|e| KeychainError::Io(e.to_string()))?,
                    Err(_) => {
                        let (cls, msg) = Self::extract_jni_exception(env);
                        if msg.contains("CAISHEN_KEYCHAIN_MISSING") {
                            return Ok(None);
                        }
                        if msg.contains("CAISHEN_KEYCHAIN_UNAVAILABLE") {
                            return Err(KeychainError::Unavailable(msg));
                        }
                        if cls.contains("UserNotAuthenticatedException")
                            || cls.contains("KeyPermanentlyInvalidatedException")
                            || cls.contains("Biometric")
                            || msg.contains("CAISHEN_OS_UNLOCK_REQUIRED")
                            || msg.contains("Key user not authenticated")
                        {
                            return Err(KeychainError::OsUnlockRequired);
                        }
                        return Err(KeychainError::Io(format!(
                            "MainActivity.unwrapKeychainDek: {cls}: {msg}"
                        )));
                    }
                };
                if dek_obj.is_null() {
                    return Ok(None);
                }
                let dek_arr = JByteArray::from(dek_obj);

                // Decrypt the AES-256-GCM payload using the hardware-unwrapped DEK.
                let aes_algo = env
                    .new_string("AES")
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let secret_key = env
                    .new_object(
                        "javax/crypto/spec/SecretKeySpec",
                        "([BLjava/lang/String;)V",
                        &[JValue::Object(&dek_arr), JValue::Object(&aes_algo)],
                    )
                    .map_err(|_| {
                        Self::scrub_java_byte_array(env, &dek_arr);
                        Self::map_jni_exception(env, "SecretKeySpec")
                    })?;
                Self::scrub_java_byte_array(env, &dek_arr);

                let iv_arr = env
                    .byte_array_from_slice(iv)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let gcm_spec = env
                    .new_object(
                        "javax/crypto/spec/GCMParameterSpec",
                        "(I[B)V",
                        &[JValue::Int(GCM_TAG_BITS), JValue::Object(&iv_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "GCMParameterSpec"))?;
                let aes_xform = env
                    .new_string(AES_TRANSFORMATION)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let aes_cipher = env
                    .call_static_method(
                        "javax/crypto/Cipher",
                        "getInstance",
                        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                        &[JValue::Object(&aes_xform)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getInstance(AES)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                env.call_method(
                    &aes_cipher,
                    "init",
                    "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
                    &[
                        JValue::Int(CIPHER_DECRYPT_MODE),
                        JValue::Object(&secret_key),
                        JValue::Object(&gcm_spec),
                    ],
                )
                .map_err(|_| Self::map_jni_exception(env, "Cipher.init(AES DECRYPT)"))?;

                let ct_arr = env
                    .byte_array_from_slice(ct)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let pt_obj = env
                    .call_method(
                        &aes_cipher,
                        "doFinal",
                        "([B)[B",
                        &[JValue::Object(&ct_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.doFinal(AES DECRYPT)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let pt_arr = JByteArray::from(pt_obj);
                let pt_res = env.convert_byte_array(&pt_arr);
                Self::scrub_java_byte_array(env, &pt_arr);
                let pt = Zeroizing::new(pt_res.map_err(|e| KeychainError::Io(e.to_string()))?);
                Ok(Some(pt))
            })?;

            let Some(pt) = plaintext else {
                return Ok(None);
            };
            Ok(Some(decode_stored_payload(&pt)?))
        }

        fn has_entry(&self) -> bool {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            self.path.exists()
        }

        fn clear(&self) -> Result<(), KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let _ = self.with_jni(|env, _activity| {
                let ks = Self::open_keystore(env)?;
                for alias_name in [KEY_ALIAS_V2, LEGACY_KEY_ALIAS] {
                    if let Ok(alias) = env.new_string(alias_name) {
                        let _ = env.call_method(
                            &ks,
                            "deleteEntry",
                            "(Ljava/lang/String;)V",
                            &[JValue::Object(&alias)],
                        );
                        let _ = env.exception_clear();
                    }
                }
                Ok(())
            });
            wipe_and_remove_file(&self.path)
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::Mutex;

    use caishen_remote::SecretString;
    use zeroize::Zeroizing;

    use super::{decode_stored_payload, KeychainBackend, KeychainEntry, KeychainError, StoredPayload};

    type CFAllocatorRef = *const c_void;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;
    type CFDataRef = *const c_void;
    type CFDictionaryRef = *const c_void;
    type CFMutableDictionaryRef = *mut c_void;
    type CFErrorRef = *mut c_void;
    type SecAccessControlRef = *mut c_void;
    type OSStatus = i32;
    type CFIndex = isize;
    type CFStringEncoding = u32;
    type SecAccessControlCreateFlags = usize;

    const K_CF_STRING_ENCODING_UTF8: CFStringEncoding = 0x0800_0100;
    const K_SEC_ACCESS_CONTROL_USER_PRESENCE: SecAccessControlCreateFlags = 1 << 0;

    const ERR_SEC_SUCCESS: OSStatus = 0;
    const ERR_SEC_USER_CANCELED: OSStatus = -128;
    const ERR_SEC_AUTH_FAILED: OSStatus = -25293;
    const ERR_SEC_ITEM_NOT_FOUND: OSStatus = -25300;
    const ERR_SEC_INTERACTION_NOT_ALLOWED: OSStatus = -25308;

    const SERVICE_NAME: &str = "org.visorcraft.caishen.mobile";
    const ACCOUNT_NAME: &str = "hosted_connection";
    const UNLOCK_PROMPT: &str = "Unlock CaiShen";

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFAllocatorDefault: CFAllocatorRef;
        static kCFBooleanTrue: CFTypeRef;
        static kCFTypeDictionaryKeyCallBacks: c_void;
        static kCFTypeDictionaryValueCallBacks: c_void;

        fn CFRelease(cf: CFTypeRef);
        fn CFDictionaryCreateMutable(
            allocator: CFAllocatorRef,
            capacity: CFIndex,
            key_callbacks: *const c_void,
            value_callbacks: *const c_void,
        ) -> CFMutableDictionaryRef;
        fn CFDictionarySetValue(
            dict: CFMutableDictionaryRef,
            key: CFTypeRef,
            value: CFTypeRef,
        );
        fn CFStringCreateWithBytes(
            alloc: CFAllocatorRef,
            bytes: *const u8,
            num_bytes: CFIndex,
            encoding: CFStringEncoding,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFDataCreate(
            allocator: CFAllocatorRef,
            bytes: *const u8,
            length: CFIndex,
        ) -> CFDataRef;
        fn CFDataGetLength(data: CFDataRef) -> CFIndex;
        fn CFDataGetBytePtr(data: CFDataRef) -> *const u8;
    }

    #[link(name = "Security", kind = "framework")]
    extern "C" {
        static kSecClass: CFStringRef;
        static kSecClassGenericPassword: CFStringRef;
        static kSecAttrService: CFStringRef;
        static kSecAttrAccount: CFStringRef;
        static kSecAttrAccessControl: CFStringRef;
        static kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly: CFTypeRef;
        static kSecValueData: CFStringRef;
        static kSecReturnData: CFStringRef;
        static kSecMatchLimit: CFStringRef;
        static kSecMatchLimitOne: CFTypeRef;
        static kSecUseOperationPrompt: CFStringRef;
        static kSecUseAuthenticationUI: CFStringRef;
        static kSecUseAuthenticationUISkip: CFTypeRef;

        fn SecAccessControlCreateWithFlags(
            allocator: CFAllocatorRef,
            protection: CFTypeRef,
            flags: SecAccessControlCreateFlags,
            error: *mut CFErrorRef,
        ) -> SecAccessControlRef;
        fn SecItemAdd(attributes: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemCopyMatching(query: CFDictionaryRef, result: *mut CFTypeRef) -> OSStatus;
        fn SecItemDelete(query: CFDictionaryRef) -> OSStatus;
    }

    struct CfGuard(CFTypeRef);

    impl Drop for CfGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { CFRelease(self.0) };
            }
        }
    }

    fn cf_string(s: &str) -> Result<CfGuard, KeychainError> {
        let ptr = unsafe {
            CFStringCreateWithBytes(
                kCFAllocatorDefault,
                s.as_ptr(),
                s.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            )
        };
        if ptr.is_null() {
            return Err(KeychainError::Io("CFStringCreateWithBytes failed".to_string()));
        }
        Ok(CfGuard(ptr))
    }

    fn new_dict() -> Result<CfGuard, KeychainError> {
        let dict = unsafe {
            CFDictionaryCreateMutable(
                kCFAllocatorDefault,
                0,
                &kCFTypeDictionaryKeyCallBacks as *const c_void,
                &kCFTypeDictionaryValueCallBacks as *const c_void,
            )
        };
        if dict.is_null() {
            return Err(KeychainError::Io("CFDictionaryCreateMutable failed".to_string()));
        }
        Ok(CfGuard(dict as CFTypeRef))
    }

    /// iOS Keychain backend backed by Apple Security.framework with `kSecAccessControlUserPresence`
    /// and `kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly`.
    pub struct IosKeychainBackend {
        lock: Mutex<()>,
    }

    impl IosKeychainBackend {
        pub fn new() -> Self {
            Self {
                lock: Mutex::new(()),
            }
        }
    }

    impl KeychainBackend for IosKeychainBackend {
        fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let payload = StoredPayload {
                url: entry.url.clone(),
                token: entry.token.expose_secret().to_string(),
                trusted_cert_pem: entry.trusted_cert_pem.clone(),
                trust_public_roots: entry.trust_public_roots,
            };
            let bytes = Zeroizing::new(
                serde_json::to_vec(&payload).map_err(|e| KeychainError::Io(e.to_string()))?,
            );

            let service = cf_string(SERVICE_NAME)?;
            let account = cf_string(ACCOUNT_NAME)?;

            // Remove any prior entry first.
            let del_q = new_dict()?;
            unsafe {
                CFDictionarySetValue(del_q.0 as CFMutableDictionaryRef, kSecClass, kSecClassGenericPassword);
                CFDictionarySetValue(del_q.0 as CFMutableDictionaryRef, kSecAttrService, service.0);
                CFDictionarySetValue(del_q.0 as CFMutableDictionaryRef, kSecAttrAccount, account.0);
                let _ = SecItemDelete(del_q.0);
            }

            let mut cf_err: CFErrorRef = ptr::null_mut();
            let acl_raw = unsafe {
                SecAccessControlCreateWithFlags(
                    kCFAllocatorDefault,
                    kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                    K_SEC_ACCESS_CONTROL_USER_PRESENCE,
                    &mut cf_err,
                )
            };
            if !cf_err.is_null() {
                unsafe { CFRelease(cf_err as CFTypeRef) };
            }
            if acl_raw.is_null() {
                return Err(KeychainError::Unavailable(
                    "iOS SecAccessControlCreateWithFlags failed (device passcode required)".to_string(),
                ));
            }
            let acl = CfGuard(acl_raw as CFTypeRef);

            let data_raw = unsafe {
                CFDataCreate(kCFAllocatorDefault, bytes.as_ptr(), bytes.len() as CFIndex)
            };
            if data_raw.is_null() {
                return Err(KeychainError::Io("CFDataCreate failed".to_string()));
            }
            let data = CfGuard(data_raw);

            let add_q = new_dict()?;
            let status = unsafe {
                CFDictionarySetValue(add_q.0 as CFMutableDictionaryRef, kSecClass, kSecClassGenericPassword);
                CFDictionarySetValue(add_q.0 as CFMutableDictionaryRef, kSecAttrService, service.0);
                CFDictionarySetValue(add_q.0 as CFMutableDictionaryRef, kSecAttrAccount, account.0);
                CFDictionarySetValue(add_q.0 as CFMutableDictionaryRef, kSecAttrAccessControl, acl.0);
                CFDictionarySetValue(add_q.0 as CFMutableDictionaryRef, kSecValueData, data.0);
                SecItemAdd(add_q.0, ptr::null_mut())
            };

            if status == ERR_SEC_SUCCESS {
                Ok(())
            } else {
                Err(KeychainError::Io(format!("SecItemAdd failed with OSStatus {status}")))
            }
        }

        fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let service = cf_string(SERVICE_NAME)?;
            let account = cf_string(ACCOUNT_NAME)?;
            let prompt = cf_string(UNLOCK_PROMPT)?;
            let query = new_dict()?;

            let mut result_raw: CFTypeRef = ptr::null();
            let status = unsafe {
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecClass, kSecClassGenericPassword);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrService, service.0);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrAccount, account.0);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecReturnData, kCFBooleanTrue);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecMatchLimit, kSecMatchLimitOne);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecUseOperationPrompt, prompt.0);
                SecItemCopyMatching(query.0, &mut result_raw)
            };
            let result_guard = CfGuard(result_raw);

            match status {
                ERR_SEC_SUCCESS => {
                    if result_guard.0.is_null() {
                        return Ok(None);
                    }
                    let len = unsafe { CFDataGetLength(result_guard.0) };
                    let ptr = unsafe { CFDataGetBytePtr(result_guard.0) };
                    if len <= 0 || ptr.is_null() {
                        return Ok(None);
                    }
                    let slice = unsafe { std::slice::from_raw_parts(ptr, len as usize) };
                    let raw = Zeroizing::new(slice.to_vec());
                    Ok(Some(decode_stored_payload(&raw)?))
                }
                ERR_SEC_ITEM_NOT_FOUND => Ok(None),
                ERR_SEC_USER_CANCELED | ERR_SEC_AUTH_FAILED | ERR_SEC_INTERACTION_NOT_ALLOWED => {
                    Err(KeychainError::OsUnlockRequired)
                }
                other => Err(KeychainError::Io(format!(
                    "SecItemCopyMatching failed with OSStatus {other}"
                ))),
            }
        }

        fn has_entry(&self) -> bool {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let Ok(service) = cf_string(SERVICE_NAME) else {
                return false;
            };
            let Ok(account) = cf_string(ACCOUNT_NAME) else {
                return false;
            };
            let Ok(query) = new_dict() else {
                return false;
            };
            let status = unsafe {
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecClass, kSecClassGenericPassword);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrService, service.0);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrAccount, account.0);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecMatchLimit, kSecMatchLimitOne);
                CFDictionarySetValue(
                    query.0 as CFMutableDictionaryRef,
                    kSecUseAuthenticationUI,
                    kSecUseAuthenticationUISkip,
                );
                SecItemCopyMatching(query.0, ptr::null_mut())
            };
            status == ERR_SEC_SUCCESS || status == ERR_SEC_INTERACTION_NOT_ALLOWED
        }

        fn clear(&self) -> Result<(), KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            let service = cf_string(SERVICE_NAME)?;
            let account = cf_string(ACCOUNT_NAME)?;
            let query = new_dict()?;
            let status = unsafe {
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecClass, kSecClassGenericPassword);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrService, service.0);
                CFDictionarySetValue(query.0 as CFMutableDictionaryRef, kSecAttrAccount, account.0);
                SecItemDelete(query.0)
            };
            if status == ERR_SEC_SUCCESS || status == ERR_SEC_ITEM_NOT_FOUND {
                Ok(())
            } else {
                Err(KeychainError::Io(format!(
                    "SecItemDelete failed with OSStatus {status}"
                )))
            }
        }
    }
}

/// In-memory OS-unlock-gated keychain backend strictly restricted to unit tests.
#[cfg(test)]
pub struct MemoryKeychainBackend {
    entry: std::sync::Mutex<Option<KeychainEntry>>,
    os_auth_approved: std::sync::Mutex<bool>,
}

#[cfg(test)]
impl Default for MemoryKeychainBackend {
    fn default() -> Self {
        Self {
            entry: std::sync::Mutex::new(None),
            // Fail closed by default until the test explicitly simulates OS biometric/passcode approval.
            os_auth_approved: std::sync::Mutex::new(false),
        }
    }
}

#[cfg(test)]
impl MemoryKeychainBackend {
    /// Simulates the operating system biometric/passcode prompt outcome in unit tests.
    pub fn set_os_auth_approved(&self, approved: bool) {
        *self
            .os_auth_approved
            .lock()
            .expect("keychain auth lock poisoned") = approved;
    }
}

#[cfg(test)]
impl KeychainBackend for MemoryKeychainBackend {
    fn store(&self, entry: &KeychainEntry) -> Result<(), KeychainError> {
        *self.entry.lock().expect("keychain lock poisoned") = Some(entry.clone());
        Ok(())
    }

    fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
        if !*self
            .os_auth_approved
            .lock()
            .expect("keychain auth lock poisoned")
        {
            return Err(KeychainError::OsUnlockRequired);
        }
        Ok(self.entry.lock().expect("keychain lock poisoned").clone())
    }

    fn has_entry(&self) -> bool {
        self.entry.lock().expect("keychain lock poisoned").is_some()
    }

    fn clear(&self) -> Result<(), KeychainError> {
        *self.entry.lock().expect("keychain lock poisoned") = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zeroize::Zeroizing;

    #[test]
    fn stored_payload_preserves_legacy_pins_and_round_trips_public_trust() {
        let legacy = decode_stored_payload(
            br#"{"url":"https://qa-verify.example.invalid","token":"qa-verify-token","trusted_cert_pem":"qa-verify-pin"}"#,
        )
        .unwrap();
        assert!(!legacy.trust_public_roots);
        assert_eq!(legacy.trusted_cert_pem, "qa-verify-pin");

        let payload = StoredPayload {
            url: legacy.url,
            token: legacy.token.expose_secret().to_string(),
            trusted_cert_pem: String::new(),
            trust_public_roots: true,
        };
        let encoded = Zeroizing::new(serde_json::to_vec(&payload).unwrap());
        let decoded = decode_stored_payload(&encoded).unwrap();
        assert_eq!(decoded.url, payload.url);
        assert_eq!(decoded.token.expose_secret(), payload.token);
        assert!(decoded.trust_public_roots);
        assert!(decoded.trusted_cert_pem.is_empty());
    }

    #[test]
    fn wrapped_blob_codec_and_bounded_atomic_io() {
        let iv = [0x11u8; 12];
        let ct = [0xABu8; 48];
        let encoded = encode_wrapped_blob(&iv, &ct).unwrap();
        let (dec_iv, dec_ct) = decode_wrapped_blob(&encoded).unwrap();
        assert_eq!(dec_iv, &iv);
        assert_eq!(dec_ct, &ct);

        assert!(encode_wrapped_blob(&[], &ct).is_err());
        assert!(encode_wrapped_blob(&iv, &[]).is_err());
        assert!(decode_wrapped_blob(&[]).is_err());
        assert!(decode_wrapped_blob(&[0, 1, 2]).is_err());
        assert!(decode_wrapped_blob(&[12, 1, 2, 3]).is_err());
        assert!(decode_wrapped_blob(&vec![12; MAX_KEYCHAIN_BLOB_BYTES + 1]).is_err());

        let tmp = tempfile::tempdir().unwrap();
        let blob_path = tmp.path().join("keychain_wrapped.bin");
        write_blob_atomic_0600(&blob_path, &encoded).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&blob_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        assert_eq!(read_bounded_blob(&blob_path).unwrap(), encoded);

        wipe_and_remove_file(&blob_path).unwrap();
        assert!(!blob_path.exists());

        let huge_path = tmp.path().join("huge.bin");
        fs::write(&huge_path, vec![0x22u8; MAX_KEYCHAIN_BLOB_BYTES + 1]).unwrap();
        assert!(read_bounded_blob(&huge_path).is_err());

        let payload_json = serde_json::to_vec(&StoredPayload {
            url: "https://127.0.0.1:8443".to_string(),
            token: "bearer-secret-value".to_string(),
            trusted_cert_pem: "PEM".to_string(),
            trust_public_roots: false,
        })
        .unwrap();
        let entry = decode_stored_payload(&payload_json).unwrap();
        assert_eq!(entry.url, "https://127.0.0.1:8443");
        assert_eq!(entry.token.expose_secret(), "bearer-secret-value");
        assert_eq!(entry.trusted_cert_pem, "PEM");

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            write_blob_atomic_0600(&blob_path, &encoded).unwrap();
            let link_path = tmp.path().join("blob_link.bin");
            symlink(&blob_path, &link_path).unwrap();
            assert!(read_bounded_blob(&link_path).is_err());

            // Removing a dangling symlink must succeed rather than short-circuiting on exists().
            let dangling = tmp.path().join("dangling_link.bin");
            symlink(tmp.path().join("missing.bin"), &dangling).unwrap();
            wipe_and_remove_file(&dangling).unwrap();
            assert!(fs::symlink_metadata(&dangling).is_err());
        }
    }

    #[test]
    fn hybrid_blob_codec_round_trips_and_rejects_malformed_inputs() {
        let wrapped_dek = [0x42u8; 256];
        let iv = [0x11u8; 12];
        let ct = [0xABu8; 64];
        let encoded = encode_hybrid_blob(&wrapped_dek, &iv, &ct).unwrap();
        let decoded = decode_hybrid_blob(&encoded).unwrap();
        assert_eq!(decoded.wrapped_dek, &wrapped_dek);
        assert_eq!(decoded.iv, &iv);
        assert_eq!(decoded.ct, &ct);

        assert!(encode_hybrid_blob(&[], &iv, &ct).is_err());
        assert!(encode_hybrid_blob(&wrapped_dek, &[], &ct).is_err());
        assert!(encode_hybrid_blob(&wrapped_dek, &iv, &[]).is_err());

        // Legacy or unknown magic prompts re-auth cleanly instead of panicking.
        assert_eq!(
            decode_hybrid_blob(&encode_wrapped_blob(&iv, &ct).unwrap()),
            Err(KeychainError::OsUnlockRequired)
        );
        assert_eq!(decode_hybrid_blob(b"CSK"), Err(KeychainError::OsUnlockRequired));
        assert!(decode_hybrid_blob(&vec![0xAA; MAX_KEYCHAIN_BLOB_BYTES + 1]).is_err());

        // Truncated wrapped DEK or IV/ciphertext rejected cleanly.
        assert!(decode_hybrid_blob(&[b'C', b'S', b'K', b'2', 0, 0, 12, 1, 2]).is_err());
        assert!(decode_hybrid_blob(&[b'C', b'S', b'K', b'2', 0, 4, 1, 2, 3]).is_err());
        assert!(decode_hybrid_blob(&[b'C', b'S', b'K', b'2', 0, 2, 1, 2, 12, 3, 4]).is_err());
    }
}
