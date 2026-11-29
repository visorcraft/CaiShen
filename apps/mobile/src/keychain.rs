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

    use jni::objects::{JByteArray, JObject, JValue};
    use jni::{JNIEnv, JavaVM};
    use zeroize::Zeroizing;

    use super::{
        decode_stored_payload, decode_wrapped_blob, encode_wrapped_blob, read_bounded_blob,
        wipe_and_remove_file, write_blob_atomic_0600, KeychainBackend, KeychainEntry,
        KeychainError, StoredPayload,
    };

    const KEYSTORE_PROVIDER: &str = "AndroidKeyStore";
    const KEY_ALIAS: &str = "org.visorcraft.caishen.mobile.connection_token";
    const CIPHER_TRANSFORMATION: &str = "AES/GCM/NoPadding";
    const PURPOSE_ENCRYPT_DECRYPT: i32 = 1 | 2; // KeyProperties.PURPOSE_ENCRYPT | PURPOSE_DECRYPT
    const AUTH_BIOMETRIC_STRONG: i32 = 2; // KeyProperties.AUTH_BIOMETRIC_STRONG
    const AUTH_DEVICE_CREDENTIAL: i32 = 1; // KeyProperties.AUTH_DEVICE_CREDENTIAL
    const CIPHER_ENCRYPT_MODE: i32 = 1;
    const CIPHER_DECRYPT_MODE: i32 = 2;
    const GCM_TAG_BITS: i32 = 128;

    /// Android Keystore-backed credential store using a 256-bit AES-GCM key bound to
    /// `setUserAuthenticationRequired(true)`.
    ///
    /// Only AES-GCM ciphertext (`[iv_len || iv || ciphertext]`) is persisted in app-private
    /// storage with `0600` permissions; plaintext bearer tokens are NEVER written to disk.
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

        fn map_jni_exception(env: &mut JNIEnv<'_>, fallback: &str) -> KeychainError {
            if let Ok(true) = env.exception_check() {
                let exc_class_name = env
                    .exception_occurred()
                    .ok()
                    .and_then(|exc| {
                        let _ = env.exception_clear();
                        let cls = env.get_object_class(&exc).ok()?;
                        let name_obj = env
                            .call_method(cls, "getName", "()Ljava/lang/String;", &[])
                            .ok()?
                            .l()
                            .ok()?;
                        let jstr = jni::objects::JString::from(name_obj);
                        env.get_string(&jstr).ok().map(|s| s.to_string_lossy().into_owned())
                    })
                    .unwrap_or_default();
                if exc_class_name.contains("UserNotAuthenticatedException")
                    || exc_class_name.contains("KeyPermanentlyInvalidatedException")
                    || exc_class_name.contains("Biometric")
                {
                    return KeychainError::OsUnlockRequired;
                }
                return KeychainError::Io(format!("{fallback}: {exc_class_name}"));
            }
            KeychainError::Io(fallback.to_string())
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

        fn get_or_create_secret_key<'a>(
            env: &mut JNIEnv<'a>,
            create_if_missing: bool,
        ) -> Result<Option<JObject<'a>>, KeychainError> {
            let ks = Self::open_keystore(env)?;
            let alias = env
                .new_string(KEY_ALIAS)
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

            if has_alias {
                let key = env
                    .call_method(
                        &ks,
                        "getKey",
                        "(Ljava/lang/String;[C)Ljava/security/Key;",
                        &[JValue::Object(&alias), JValue::Object(&JObject::null())],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "KeyStore.getKey"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                if !key.is_null() {
                    return Ok(Some(key));
                }
            }

            if !create_if_missing {
                return Ok(None);
            }

            // Generate a hardware/OS-backed AES-256-GCM key with mandatory user authentication.
            let algo = env
                .new_string("AES")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let provider = env
                .new_string(KEYSTORE_PROVIDER)
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let key_gen = env
                .call_static_method(
                    "javax/crypto/KeyGenerator",
                    "getInstance",
                    "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
                    &[JValue::Object(&algo), JValue::Object(&provider)],
                )
                .map_err(|_| Self::map_jni_exception(env, "KeyGenerator.getInstance"))?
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

            let string_cls = env
                .find_class("java/lang/String")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let gcm_str = env
                .new_string("GCM")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let modes_arr = env
                .new_object_array(1, &string_cls, &gcm_str)
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let _ = env
                .call_method(
                    &builder,
                    "setBlockModes",
                    "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                    &[JValue::Object(&modes_arr)],
                )
                .map_err(|_| Self::map_jni_exception(env, "setBlockModes"))?;

            let nopad_str = env
                .new_string("NoPadding")
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let pad_arr = env
                .new_object_array(1, &string_cls, &nopad_str)
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            let _ = env
                .call_method(
                    &builder,
                    "setEncryptionPaddings",
                    "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                    &[JValue::Object(&pad_arr)],
                )
                .map_err(|_| Self::map_jni_exception(env, "setEncryptionPaddings"))?;

            let _ = env
                .call_method(
                    &builder,
                    "setKeySize",
                    "(I)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                    &[JValue::Int(256)],
                )
                .map_err(|_| Self::map_jni_exception(env, "setKeySize"))?;

            // Mandatory OS biometric / device-credential user presence on every key use.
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
                .unwrap_or(23);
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
                        Self::map_jni_exception(env, "setUserAuthenticationValidityDurationSeconds")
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
                &key_gen,
                "init",
                "(Ljava/security/spec/AlgorithmParameterSpec;)V",
                &[JValue::Object(&spec)],
            )
            .map_err(|_| Self::map_jni_exception(env, "KeyGenerator.init"))?;

            let key = env
                .call_method(&key_gen, "generateKey", "()Ljavax/crypto/SecretKey;", &[])
                .map_err(|_| Self::map_jni_exception(env, "KeyGenerator.generateKey"))?
                .l()
                .map_err(|e| KeychainError::Io(e.to_string()))?;
            Ok(Some(key))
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
                let key = Self::get_or_create_secret_key(env, true)?.ok_or_else(|| {
                    KeychainError::Unavailable("AndroidKeyStore key creation failed".to_string())
                })?;

                let xform = env
                    .new_string(CIPHER_TRANSFORMATION)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let cipher = env
                    .call_static_method(
                        "javax/crypto/Cipher",
                        "getInstance",
                        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                        &[JValue::Object(&xform)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getInstance"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                env.call_method(
                    &cipher,
                    "init",
                    "(ILjava/security/Key;)V",
                    &[JValue::Int(CIPHER_ENCRYPT_MODE), JValue::Object(&key)],
                )
                .map_err(|_| Self::map_jni_exception(env, "Cipher.init(ENCRYPT)"))?;

                let iv_obj = env
                    .call_method(&cipher, "getIV", "()[B", &[])
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getIV"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let iv = env
                    .convert_byte_array(JByteArray::from(iv_obj))
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                let pt_arr = env
                    .byte_array_from_slice(plaintext.as_slice())
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let enc_res = env.call_method(
                    &cipher,
                    "doFinal",
                    "([B)[B",
                    &[JValue::Object(&pt_arr)],
                );
                // Scrub the plaintext JVM byte array immediately after encryption completes.
                if !plaintext.is_empty() {
                    let zeros = vec![0i8; plaintext.len()];
                    let _ = env.set_byte_array_region(&pt_arr, 0, &zeros);
                }
                let ct_obj = enc_res
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.doFinal(ENCRYPT)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let ct = env
                    .convert_byte_array(JByteArray::from(ct_obj))
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

                encode_wrapped_blob(&iv, &ct)
            })?;

            write_blob_atomic_0600(&self.path, &blob)
        }

        fn load(&self) -> Result<Option<KeychainEntry>, KeychainError> {
            let _guard = self.lock.lock().expect("keychain lock poisoned");
            if !self.path.exists() {
                return Ok(None);
            }
            let blob = read_bounded_blob(&self.path)?;
            let (iv, ct) = decode_wrapped_blob(&blob)?;

            let plaintext = self.with_jni(|env, activity| {
                Self::ensure_device_secure(env, activity)?;
                let Some(key) = Self::get_or_create_secret_key(env, false)? else {
                    return Ok(None);
                };

                let xform = env
                    .new_string(CIPHER_TRANSFORMATION)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let cipher = env
                    .call_static_method(
                        "javax/crypto/Cipher",
                        "getInstance",
                        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                        &[JValue::Object(&xform)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.getInstance"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;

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

                // Because the key has `setUserAuthenticationRequired(true)` with validity 0/-1,
                // Android Keystore enforces OS biometric / device-credential verification here
                // and throws `UserNotAuthenticatedException` on any unauthenticated attempt.
                env.call_method(
                    &cipher,
                    "init",
                    "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
                    &[
                        JValue::Int(CIPHER_DECRYPT_MODE),
                        JValue::Object(&key),
                        JValue::Object(&gcm_spec),
                    ],
                )
                .map_err(|_| Self::map_jni_exception(env, "Cipher.init(DECRYPT)"))?;

                let ct_arr = env
                    .byte_array_from_slice(ct)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let pt_obj = env
                    .call_method(
                        &cipher,
                        "doFinal",
                        "([B)[B",
                        &[JValue::Object(&ct_arr)],
                    )
                    .map_err(|_| Self::map_jni_exception(env, "Cipher.doFinal(DECRYPT)"))?
                    .l()
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let pt_arr = JByteArray::from(pt_obj);
                let pt_res = env.convert_byte_array(&pt_arr);
                if let Ok(len) = env.get_array_length(&pt_arr) {
                    if len > 0 {
                        let zeros = vec![0i8; len as usize];
                        let _ = env.set_byte_array_region(&pt_arr, 0, &zeros);
                    }
                }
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
                let alias = env
                    .new_string(KEY_ALIAS)
                    .map_err(|e| KeychainError::Io(e.to_string()))?;
                let _ = env.call_method(
                    &ks,
                    "deleteEntry",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&alias)],
                );
                let _ = env.exception_clear();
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
}
