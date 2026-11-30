// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

package org.visorcraft.caishen.mobile

import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.Lifecycle
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    activeActivity = WeakReference(this)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)

    // Pad the root content view by system bars, camera cutout, and soft keyboard insets so
    // the WebView never draws under the status bar clock/battery, notch, gesture bar, or IME.
    val contentView = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, windowInsets ->
      val insets = windowInsets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
      WindowInsetsCompat.CONSUMED
    }
    ViewCompat.requestApplyInsets(contentView)
  }

  override fun onStart() {
    super.onStart()
    activeActivity = WeakReference(this)
  }

  override fun onResume() {
    super.onResume()
    activeActivity = WeakReference(this)
  }

  override fun onDestroy() {
    if (activeActivity?.get() === this) {
      activeActivity = null
    }
    super.onDestroy()
  }

  companion object {
    @Volatile
    private var activeActivity: WeakReference<MainActivity>? = null

    /**
     * Returns true while MainActivity is at least STARTED (visible in the foreground,
     * including when a system dialog such as BiometricPrompt or Autofill save sheet overlays it).
     */
    @JvmStatic
    fun isCurrentActivityForeground(): Boolean {
      val act = activeActivity?.get() ?: return false
      return act.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    }

    /**
     * Re-applies FLAG_SECURE on the active Activity window from any thread.
     */
    @JvmStatic
    fun enableFlagSecureStatic(): Boolean {
      val act = activeActivity?.get() ?: return false
      act.runOnUiThread {
        act.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
      return true
    }

    /**
     * Invoked over JNI from a background thread to unwrap the saved hosted connection DEK
     * using an Android Keystore private key guarded by BiometricPrompt.CryptoObject.
     */
    @JvmStatic
    fun unwrapKeychainDekStatic(alias: String, wrappedDek: ByteArray): ByteArray {
      val act = activeActivity?.get()
        ?: throw SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: activity unavailable")
      return KeychainAuthHelper.unwrapDek(act, alias, wrappedDek)
    }
  }
}
