use tauri::{AppHandle, WebviewWindow};
use zeroize::Zeroizing;

/// Event emitted to the mobile WebView whenever the native OS lifecycle forces a lock.
pub const FORCE_LOCK_EVENT: &str = "caishen://force-lock";

/// Outcome of attempting to write a revealed secret to the mobile platform clipboard.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClipboardCopyOutcome {
    pub copied: bool,
    pub auto_clear_supported: bool,
}

/// Platform clipboard abstraction for mobile secret copy (`SPEC.md` §17).
pub trait MobileClipboardBackend: Send + Sync {
    fn copy_secret(&self, secret: &Zeroizing<String>) -> ClipboardCopyOutcome;
}

/// Production mobile clipboard adapter.
///
/// Writes to Android `ClipboardManager` (marking `EXTRA_IS_SENSITIVE = true`) or iOS
/// `UIPasteboard` (local-only with 30s expiration), and reports `copied: false` honestly whenever
/// no platform clipboard write took place.
#[derive(Debug, Default)]
pub struct PlatformMobileClipboard;

impl MobileClipboardBackend for PlatformMobileClipboard {
    fn copy_secret(&self, secret: &Zeroizing<String>) -> ClipboardCopyOutcome {
        #[cfg(target_os = "android")]
        {
            return android::copy_secret_to_clipboard(secret);
        }
        #[cfg(target_os = "ios")]
        {
            return ios::copy_secret_to_clipboard(secret);
        }
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let _ = secret;
            ClipboardCopyOutcome {
                copied: false,
                auto_clear_supported: false,
            }
        }
    }
}

/// Platform notification dispatcher abstraction for mobile agenda mirroring (`SPEC.md` §18).
pub trait MobileNotificationDispatcher: Send + Sync {
    fn send(&self, item_key: &str, title: &str, body: &str) -> Result<(), String>;
}

/// Production mobile notification dispatcher.
///
/// Never fakes successful delivery when native notification permissions/channels are unavailable.
#[derive(Debug, Default)]
pub struct PlatformMobileNotifier;

impl MobileNotificationDispatcher for PlatformMobileNotifier {
    fn send(&self, _item_key: &str, _title: &str, _body: &str) -> Result<(), String> {
        Err("mobile_notifications_unavailable".to_string())
    }
}

/// Returns `true` when the mobile Activity is still visible in the foreground (even if a system
/// dialog such as BiometricPrompt or Autofill save sheet is overlaid on top).
///
/// On non-Android platforms returns `true`.
pub fn is_activity_in_foreground() -> bool {
    #[cfg(target_os = "android")]
    {
        return android::is_activity_foreground();
    }
    #[cfg(not(target_os = "android"))]
    {
        true
    }
}

/// Applies real native screen privacy protection so app-switcher snapshots and screen capture
/// never reveal financial data (`SPEC.md` §5, `PLAN.md` Task 12).
pub fn enforce_screen_privacy(window: &WebviewWindow) {
    let _ = window.set_content_protected(true);
    #[cfg(target_os = "android")]
    {
        let _ = android::enable_flag_secure();
    }
    #[cfg(target_os = "ios")]
    {
        ios::set_privacy_overlay(true);
    }
}

/// Installs native mobile lifecycle lock + privacy overlay observers at app setup.
pub fn install_native_lifecycle_hooks(app_handle: AppHandle) {
    #[cfg(target_os = "android")]
    {
        let _ = app_handle;
        let _ = android::enable_flag_secure();
    }
    #[cfg(target_os = "ios")]
    {
        ios::install_lifecycle_observers(app_handle);
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = app_handle;
    }
}

#[cfg(target_os = "android")]
mod android {
    use jni::objects::{JClass, JObject, JValue};
    use jni::JavaVM;
    use zeroize::Zeroizing;

    use super::ClipboardCopyOutcome;

    fn with_android_context<F, T>(f: F) -> Result<T, String>
    where
        F: FnOnce(&mut jni::JNIEnv<'_>, &JObject<'_>) -> Result<T, String>,
    {
        let ctx = ndk_context::android_context();
        if ctx.vm().is_null() || ctx.context().is_null() {
            return Err("Android JNI context unavailable".to_string());
        }
        // SAFETY: pointers come from `ndk_context::android_context()`.
        let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }.map_err(|e| e.to_string())?;
        let mut env = vm.attach_current_thread().map_err(|e| e.to_string())?;
        // SAFETY: global reference managed by `ndk_context` (the Android Application Context).
        let app_ctx = unsafe { JObject::from_raw(ctx.context().cast()) };
        let res = f(&mut env, &app_ctx);
        if res.is_err() && env.exception_check().unwrap_or(false) {
            let _ = env.exception_clear();
        }
        std::mem::forget(app_ctx);
        res
    }

    fn load_app_class<'a>(
        env: &mut jni::JNIEnv<'a>,
        app_ctx: &JObject<'_>,
        class_name: &str,
    ) -> Result<JClass<'a>, String> {
        let loader = env
            .call_method(app_ctx, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        if loader.is_null() {
            return Err("Application.getClassLoader() returned null".to_string());
        }
        let name = env.new_string(class_name).map_err(|e| e.to_string())?;
        let cls_obj = env
            .call_method(
                &loader,
                "loadClass",
                "(Ljava/lang/String;)Ljava/lang/Class;",
                &[JValue::Object(&name)],
            )
            .map_err(|e| e.to_string())?
            .l()
            .map_err(|e| e.to_string())?;
        if cls_obj.is_null() {
            return Err(format!("ClassLoader.loadClass({class_name}) returned null"));
        }
        Ok(JClass::from(cls_obj))
    }

    /// Returns `true` while `MainActivity` is at least `Lifecycle.State.STARTED`.
    pub fn is_activity_foreground() -> bool {
        with_android_context(|env, app_ctx| {
            let cls = load_app_class(env, app_ctx, "org.visorcraft.caishen.mobile.MainActivity")?;
            let res = env.call_static_method(&cls, "isCurrentActivityForeground", "()Z", &[]);
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
                return Err("MainActivity.isCurrentActivityForeground threw exception".to_string());
            }
            res.and_then(|v| v.z()).map_err(|e| e.to_string())
        })
        .unwrap_or(false)
    }

    /// Sets `WindowManager.LayoutParams.FLAG_SECURE` on the active Android Activity window.
    pub fn enable_flag_secure() -> Result<(), String> {
        with_android_context(|env, app_ctx| {
            let cls = load_app_class(env, app_ctx, "org.visorcraft.caishen.mobile.MainActivity")?;
            let res = env.call_static_method(&cls, "enableFlagSecureStatic", "()Z", &[]);
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
                return Err("MainActivity.enableFlagSecureStatic threw exception".to_string());
            }
            res.and_then(|v| v.z())
                .map(|_| ())
                .map_err(|e| e.to_string())
        })
    }

    /// Copies a secret into Android's `ClipboardManager` with `EXTRA_IS_SENSITIVE = true`.
    pub fn copy_secret_to_clipboard(secret: &Zeroizing<String>) -> ClipboardCopyOutcome {
        let ok = with_android_context(|env, activity| {
            let service_name = env.new_string("clipboard").map_err(|e| e.to_string())?;
            let cm = env
                .call_method(
                    activity,
                    "getSystemService",
                    "(Ljava/lang/String;)Ljava/lang/Object;",
                    &[JValue::Object(&service_name)],
                )
                .map_err(|e| e.to_string())?
                .l()
                .map_err(|e| e.to_string())?;
            if cm.is_null() {
                return Err("ClipboardManager unavailable".to_string());
            }
            let label = env.new_string("CaiShen").map_err(|e| e.to_string())?;
            let text = env.new_string(secret.as_str()).map_err(|e| e.to_string())?;
            let clip = env
                .call_static_method(
                    "android/content/ClipData",
                    "newPlainText",
                    "(Ljava/lang/CharSequence;Ljava/lang/CharSequence;)Landroid/content/ClipData;",
                    &[JValue::Object(&label), JValue::Object(&text)],
                )
                .map_err(|e| e.to_string())?
                .l()
                .map_err(|e| e.to_string())?;
            if clip.is_null() {
                return Err("ClipData.newPlainText returned null".to_string());
            }
            // Mark clipboard payload sensitive on Android 13+ (API 33+) to hide visual previews.
            if let Ok(desc_val) = env.call_method(
                &clip,
                "getDescription",
                "()Landroid/content/ClipDescription;",
                &[],
            ) {
                if let Ok(desc) = desc_val.l() {
                    if !desc.is_null() {
                        if let Ok(bundle) =
                            env.new_object("android/os/PersistableBundle", "()V", &[])
                        {
                            if let Ok(key) = env.new_string("android.content.extra.IS_SENSITIVE") {
                                let _ = env.call_method(
                                    &bundle,
                                    "putBoolean",
                                    "(Ljava/lang/String;Z)V",
                                    &[JValue::Object(&key), JValue::Bool(1)],
                                );
                                let _ = env.call_method(
                                    &desc,
                                    "setExtras",
                                    "(Landroid/os/PersistableBundle;)V",
                                    &[JValue::Object(&bundle)],
                                );
                                let _ = env.exception_clear();
                            }
                        }
                    }
                }
            }
            let res = env.call_method(
                &cm,
                "setPrimaryClip",
                "(Landroid/content/ClipData;)V",
                &[JValue::Object(&clip)],
            );
            if env.exception_check().unwrap_or(false) {
                let _ = env.exception_clear();
                return Err("ClipboardManager.setPrimaryClip threw exception".to_string());
            }
            res.map(|_| ()).map_err(|e| e.to_string())
        })
        .is_ok();

        ClipboardCopyOutcome {
            copied: ok,
            auto_clear_supported: false,
        }
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::CStr;
    use std::sync::OnceLock;

    use objc2::runtime::{AnyClass, AnyObject, ClassBuilder, Sel};
    use objc2::{msg_send, sel};
    use tauri::{AppHandle, Emitter, Manager};
    use zeroize::Zeroizing;

    use super::{ClipboardCopyOutcome, FORCE_LOCK_EVENT};
    use crate::MobileService;

    const PRIVACY_OVERLAY_TAG: isize = 0x51A7_CA15;
    static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();

    /// RAII guard for owned Objective-C objects (`alloc`/`init*`), releasing automatically on drop.
    struct ObjcOwned(*mut AnyObject);

    impl ObjcOwned {
        fn as_ptr(&self) -> *mut AnyObject {
            self.0
        }

        fn is_null(&self) -> bool {
            self.0.is_null()
        }
    }

    impl Drop for ObjcOwned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _: () = msg_send![self.0, release];
                }
            }
        }
    }

    unsafe fn ns_string(s: &str) -> ObjcOwned {
        let Some(cls) = AnyClass::get(c"NSString") else {
            return ObjcOwned(std::ptr::null_mut());
        };
        let alloc: *mut AnyObject = msg_send![cls, alloc];
        if alloc.is_null() {
            return ObjcOwned(std::ptr::null_mut());
        }
        let ptr: *mut AnyObject = msg_send![
            alloc,
            initWithBytes: s.as_ptr() as *const std::ffi::c_void,
            length: s.len(),
            encoding: 4usize // NSUTF8StringEncoding
        ];
        ObjcOwned(ptr)
    }

    unsafe fn key_window() -> *mut AnyObject {
        let Some(app_cls) = AnyClass::get(c"UIApplication") else {
            return std::ptr::null_mut();
        };
        let shared: *mut AnyObject = msg_send![app_cls, sharedApplication];
        if shared.is_null() {
            return std::ptr::null_mut();
        }
        let win: *mut AnyObject = msg_send![shared, keyWindow];
        if !win.is_null() {
            return win;
        }
        let windows: *mut AnyObject = msg_send![shared, windows];
        if windows.is_null() {
            return std::ptr::null_mut();
        }
        let count: usize = msg_send![windows, count];
        if count == 0 {
            return std::ptr::null_mut();
        }
        msg_send![windows, objectAtIndex: 0usize]
    }

    /// Attaches or removes an opaque native privacy curtain `UIView` on top of the key `UIWindow`
    /// so iOS app-switcher snapshots never capture financial balances.
    pub fn set_privacy_overlay(visible: bool) {
        unsafe {
            let win = key_window();
            if win.is_null() {
                return;
            }
            let existing: *mut AnyObject = msg_send![win, viewWithTag: PRIVACY_OVERLAY_TAG];
            if visible {
                if !existing.is_null() {
                    let _: () = msg_send![win, bringSubviewToFront: existing];
                    return;
                }
                let Some(view_cls) = AnyClass::get(c"UIView") else {
                    return;
                };
                let Some(color_cls) = AnyClass::get(c"UIColor") else {
                    return;
                };
                #[repr(C)]
                #[derive(Clone, Copy)]
                struct CGPoint {
                    x: f64,
                    y: f64,
                }
                #[repr(C)]
                #[derive(Clone, Copy)]
                struct CGSize {
                    w: f64,
                    h: f64,
                }
                #[repr(C)]
                #[derive(Clone, Copy)]
                struct CGRect {
                    origin: CGPoint,
                    size: CGSize,
                }
                let bounds: CGRect = msg_send![win, bounds];
                let alloc: *mut AnyObject = msg_send![view_cls, alloc];
                let overlay: *mut AnyObject = msg_send![alloc, initWithFrame: bounds];
                if overlay.is_null() {
                    return;
                }
                let bg: *mut AnyObject = msg_send![color_cls, systemBackgroundColor];
                let _: () = msg_send![overlay, setBackgroundColor: bg];
                let _: () = msg_send![overlay, setTag: PRIVACY_OVERLAY_TAG];
                let _: () = msg_send![overlay, setAutoresizingMask: 18usize]; // FlexibleWidth | FlexibleHeight
                let _: () = msg_send![win, addSubview: overlay];
                let _: () = msg_send![win, bringSubviewToFront: overlay];
                let _: () = msg_send![overlay, release];
            } else if !existing.is_null() {
                let _: () = msg_send![existing, removeFromSuperview];
            }
        }
    }

    extern "C" fn handle_resign_active(_this: &AnyObject, _cmd: Sel, _notif: *mut AnyObject) {
        if let Some(app) = APP_HANDLE.get() {
            app.state::<MobileService>().lock_book();
            let _ = app.emit(FORCE_LOCK_EVENT, ());
        }
        set_privacy_overlay(true);
    }

    extern "C" fn handle_become_active(_this: &AnyObject, _cmd: Sel, _notif: *mut AnyObject) {
        // Remove the opaque native curtain once active; MobileService remains strictly LOCKED
        // because silent resume is NEVER an unlock (`SPEC.md` §5).
        set_privacy_overlay(false);
    }

    /// Registers `NSNotificationCenter` observers for resign-active, background, and become-active.
    pub fn install_lifecycle_observers(app_handle: AppHandle) {
        if APP_HANDLE.set(app_handle).is_err() {
            return;
        }
        unsafe {
            let observer_cls = match AnyClass::get(c"CaiShenLifecycleObserver") {
                Some(cls) => cls,
                None => {
                    let Some(ns_object) = AnyClass::get(c"NSObject") else {
                        return;
                    };
                    let Some(mut builder) =
                        ClassBuilder::new(c"CaiShenLifecycleObserver", ns_object)
                    else {
                        return;
                    };
                    builder.add_method(
                        sel!(onResignActive:),
                        handle_resign_active
                            as extern "C" fn(&AnyObject, Sel, *mut AnyObject),
                    );
                    builder.add_method(
                        sel!(onBecomeActive:),
                        handle_become_active
                            as extern "C" fn(&AnyObject, Sel, *mut AnyObject),
                    );
                    builder.register()
                }
            };
            let observer: *mut AnyObject = msg_send![observer_cls, new];
            if observer.is_null() {
                return;
            }
            let Some(nc_cls) = AnyClass::get(c"NSNotificationCenter") else {
                return;
            };
            let center: *mut AnyObject = msg_send![nc_cls, defaultCenter];
            if center.is_null() {
                return;
            }
            for name in [
                "UIApplicationWillResignActiveNotification",
                "UIApplicationDidEnterBackgroundNotification",
            ] {
                let ns_name = ns_string(name);
                if ns_name.is_null() {
                    continue;
                }
                let _: () = msg_send![
                    center,
                    addObserver: observer,
                    selector: sel!(onResignActive:),
                    name: ns_name.as_ptr(),
                    object: std::ptr::null_mut::<AnyObject>()
                ];
            }
            let active_name = ns_string("UIApplicationDidBecomeActiveNotification");
            if !active_name.is_null() {
                let _: () = msg_send![
                    center,
                    addObserver: observer,
                    selector: sel!(onBecomeActive:),
                    name: active_name.as_ptr(),
                    object: std::ptr::null_mut::<AnyObject>()
                ];
            }
        }
    }

    /// Copies a secret into `UIPasteboard.generalPasteboard` with local-only + 30s expiration.
    pub fn copy_secret_to_clipboard(secret: &Zeroizing<String>) -> ClipboardCopyOutcome {
        const FAIL: ClipboardCopyOutcome = ClipboardCopyOutcome {
            copied: false,
            auto_clear_supported: false,
        };
        unsafe {
            let Some(pb_cls) = AnyClass::get(c"UIPasteboard") else {
                return FAIL;
            };
            let Some(dict_cls) = AnyClass::get(c"NSDictionary") else {
                return FAIL;
            };
            let Some(arr_cls) = AnyClass::get(c"NSArray") else {
                return FAIL;
            };
            let Some(date_cls) = AnyClass::get(c"NSDate") else {
                return FAIL;
            };
            let Some(num_cls) = AnyClass::get(c"NSNumber") else {
                return FAIL;
            };

            let pb: *mut AnyObject = msg_send![pb_cls, generalPasteboard];
            if pb.is_null() {
                return FAIL;
            }

            let uti_key = ns_string("public.utf8-plain-text");
            let val = ns_string(secret.as_str());
            let local_key = ns_string("UIPasteboardOptionLocalOnly");
            let exp_key = ns_string("UIPasteboardOptionExpirationDate");
            if uti_key.is_null() || val.is_null() || local_key.is_null() || exp_key.is_null() {
                return FAIL;
            }

            let item: *mut AnyObject =
                msg_send![dict_cls, dictionaryWithObject: val.as_ptr(), forKey: uti_key.as_ptr()];
            if item.is_null() {
                return FAIL;
            }
            let items: *mut AnyObject = msg_send![arr_cls, arrayWithObject: item];
            let yes_num: *mut AnyObject = msg_send![num_cls, numberWithBool: true];
            let exp_date: *mut AnyObject = msg_send![date_cls, dateWithTimeIntervalSinceNow: 30.0f64];
            if items.is_null() || yes_num.is_null() || exp_date.is_null() {
                return FAIL;
            }

            let keys_arr: *mut AnyObject = msg_send![
                arr_cls,
                arrayWithObjects: [local_key.as_ptr(), exp_key.as_ptr()].as_ptr(),
                count: 2usize
            ];
            let objs_arr: *mut AnyObject = msg_send![
                arr_cls,
                arrayWithObjects: [yes_num, exp_date].as_ptr(),
                count: 2usize
            ];
            if keys_arr.is_null() || objs_arr.is_null() {
                return FAIL;
            }
            let opts: *mut AnyObject =
                msg_send![dict_cls, dictionaryWithObjects: objs_arr, forKeys: keys_arr];
            if opts.is_null() {
                return FAIL;
            }

            let _: () = msg_send![pb, setItems: items, options: opts];
            let _ = CStr::from_bytes_with_nul;

            ClipboardCopyOutcome {
                copied: true,
                auto_clear_supported: true,
            }
        }
    }
}
