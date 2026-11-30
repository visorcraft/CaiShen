// SPDX-FileCopyrightText: 2026 VisorCraft LLC
// SPDX-License-Identifier: GPL-3.0-only

package org.visorcraft.caishen.mobile

import android.content.Context
import android.app.KeyguardManager
import android.os.Build
import android.os.Looper
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.UserNotAuthenticatedException
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.MGF1ParameterSpec
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.crypto.Cipher
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource

/**
 * Hardware-backed Android Keystore + BiometricPrompt helper for unwrapping the saved
 * hosted connection DEK. Always requires an explicit OS biometric or device-credential
 * confirmation bound to a BiometricPrompt.CryptoObject.
 */
object KeychainAuthHelper {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val RSA_TRANSFORMATION = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
    private const val PROMPT_TIMEOUT_SECONDS = 300L

    @JvmStatic
    fun unwrapDek(activity: FragmentActivity, alias: String, wrappedDek: ByteArray): ByteArray {
        check(Looper.myLooper() != Looper.getMainLooper()) {
            "unwrapDek must be invoked from a background thread"
        }

        val keyguard = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
            ?: throw IllegalStateException("CAISHEN_KEYCHAIN_UNAVAILABLE: Android KeyguardManager unavailable")
        if (!keyguard.isDeviceSecure) {
            throw IllegalStateException(
                "CAISHEN_KEYCHAIN_UNAVAILABLE: device lock screen or biometric credential must be enabled"
            )
        }

        val authenticators = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            BiometricManager.Authenticators.BIOMETRIC_STRONG or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        } else {
            BiometricManager.Authenticators.BIOMETRIC_STRONG
        }

        val canAuth = BiometricManager.from(activity).canAuthenticate(authenticators)
        if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
            throw IllegalStateException(
                "CAISHEN_KEYCHAIN_UNAVAILABLE: OS authentication unavailable (status=$canAuth)"
            )
        }

        val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
        keyStore.load(null)
        val privateKey = keyStore.getKey(alias, null) as? PrivateKey
            ?: throw IllegalStateException("CAISHEN_KEYCHAIN_MISSING: keystore alias not found")

        val cipher = Cipher.getInstance(RSA_TRANSFORMATION)
        val oaepSpec = OAEPParameterSpec(
            "SHA-256",
            "MGF1",
            MGF1ParameterSpec.SHA1,
            PSource.PSpecified.DEFAULT,
        )
        try {
            cipher.init(Cipher.DECRYPT_MODE, privateKey, oaepSpec)
        } catch (ex: KeyPermanentlyInvalidatedException) {
            throw SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: keystore key invalidated", ex)
        } catch (ex: UserNotAuthenticatedException) {
            throw SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: user not authenticated", ex)
        }

        val promptBuilder = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Unlock CaiShen")
            .setSubtitle("Authenticate to unlock your saved host connection")
            .setAllowedAuthenticators(authenticators)
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            promptBuilder.setNegativeButtonText("Cancel")
        }
        val promptInfo = promptBuilder.build()

        val latch = CountDownLatch(1)
        val unwrappedRef = AtomicReference<ByteArray?>(null)
        val errorRef = AtomicReference<Throwable?>(null)

        activity.runOnUiThread {
            if (activity.isFinishing || activity.isDestroyed) {
                errorRef.set(SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: activity unavailable"))
                latch.countDown()
                return@runOnUiThread
            }
            try {
                val executor = ContextCompat.getMainExecutor(activity)
                val callback = object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        try {
                            val authedCipher = result.cryptoObject?.cipher ?: cipher
                            val dek = authedCipher.doFinal(wrappedDek)
                            unwrappedRef.set(dek)
                        } catch (ex: Throwable) {
                            errorRef.set(ex)
                        } finally {
                            latch.countDown()
                        }
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        val ex = when (errorCode) {
                            BiometricPrompt.ERROR_HW_NOT_PRESENT,
                            BiometricPrompt.ERROR_HW_UNAVAILABLE,
                            BiometricPrompt.ERROR_NO_BIOMETRICS,
                            BiometricPrompt.ERROR_NO_DEVICE_CREDENTIAL ->
                                IllegalStateException("CAISHEN_KEYCHAIN_UNAVAILABLE: $errString")
                            else ->
                                SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: $errString")
                        }
                        errorRef.set(ex)
                        latch.countDown()
                    }
                }
                val prompt = BiometricPrompt(activity, executor, callback)
                prompt.authenticate(promptInfo, BiometricPrompt.CryptoObject(cipher))
            } catch (ex: Throwable) {
                errorRef.set(ex)
                latch.countDown()
            }
        }

        val completed = latch.await(PROMPT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        if (!completed) {
            throw SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: OS unlock prompt timed out")
        }
        errorRef.get()?.let { throw it }
        return unwrappedRef.get()
            ?: throw SecurityException("CAISHEN_OS_UNLOCK_REQUIRED: OS unlock produced no key")
    }
}
