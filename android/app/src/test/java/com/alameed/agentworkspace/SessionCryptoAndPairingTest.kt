package com.alameed.agentworkspace

import com.alameed.agentworkspace.core.AppResult
import com.alameed.agentworkspace.network.TlsStrictClientFactory
import com.alameed.agentworkspace.security.CryptoCipherProvider
import com.alameed.agentworkspace.security.CryptoDecodeResult
import com.alameed.agentworkspace.security.EncryptedPayload
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionCryptoAndPairingTest {

    private class JvmAes256GcmTestCipherProvider : CryptoCipherProvider {
        private var key: SecretKey? = generateKey()
        private val rng = SecureRandom()

        private fun generateKey(): SecretKey {
            val gen = KeyGenerator.getInstance("AES")
            gen.init(256)
            return gen.generateKey()
        }

        override fun encrypt(plaintext: ByteArray): EncryptedPayload {
            val activeKey = key ?: generateKey().also { key = it }
            val iv = ByteArray(12).also { rng.nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, activeKey, GCMParameterSpec(128, iv))
            val out = cipher.doFinal(plaintext)
            return EncryptedPayload(
                ivBase64 = Base64.getEncoder().encodeToString(iv),
                ciphertextBase64 = Base64.getEncoder().encodeToString(out),
            )
        }

        override fun decrypt(payload: EncryptedPayload): CryptoDecodeResult {
            val activeKey = key ?: return CryptoDecodeResult.KeyLostOrInvalidated
            val iv = Base64.getDecoder().decode(payload.ivBase64)
            val ct = Base64.getDecoder().decode(payload.ciphertextBase64)
            return try {
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, activeKey, GCMParameterSpec(128, iv))
                CryptoDecodeResult.Success(cipher.doFinal(ct))
            } catch (_: AEADBadTagException) {
                CryptoDecodeResult.IntegrityFailed
            }
        }

        override fun resetKey() {
            key = null
        }
    }

    @Test
    fun `encrypts with unique random IV and detects tampering and key loss`() {
        val provider = JvmAes256GcmTestCipherProvider()
        val secretPayload = """{"sessionId":"sess_1","accessToken":"tok_abc"}""".toByteArray()

        val first = provider.encrypt(secretPayload)
        val second = provider.encrypt(secretPayload)
        assertNotEquals(first.ivBase64, second.ivBase64)
        assertNotEquals(first.ciphertextBase64, second.ciphertextBase64)

        val decoded = provider.decrypt(first)
        assertTrue(decoded is CryptoDecodeResult.Success)
        assertArrayEquals(secretPayload, (decoded as CryptoDecodeResult.Success).plaintext)

        // Tamper ciphertext -> GCM tag must fail
        val tamperedBytes = Base64.getDecoder().decode(first.ciphertextBase64).apply {
            this[0] = (this[0].toInt() xor 0xFF).toByte()
        }
        val tampered = first.copy(ciphertextBase64 = Base64.getEncoder().encodeToString(tamperedBytes))
        assertEquals(CryptoDecodeResult.IntegrityFailed, provider.decrypt(tampered))

        // Simulate Keystore key loss
        provider.resetKey()
        assertEquals(CryptoDecodeResult.KeyLostOrInvalidated, provider.decrypt(second))
    }

    @Test
    fun `rejects non-HTTPS server URLs strictly`() {
        val httpResult = TlsStrictClientFactory.validateHttpsBaseUrl("http://example.com")
        assertTrue(httpResult is AppResult.Failure)
        assertEquals("HTTPS_REQUIRED", (httpResult as AppResult.Failure).code)

        val httpsResult = TlsStrictClientFactory.validateHttpsBaseUrl("https://madar.example.com/")
        assertTrue(httpsResult is AppResult.Success)
        assertEquals("https://madar.example.com/", (httpsResult as AppResult.Success).data)
    }
}
