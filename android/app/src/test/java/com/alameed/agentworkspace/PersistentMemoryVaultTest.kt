package com.alameed.agentworkspace

import com.alameed.agentworkspace.memory.MEMORY_BYTES_PER_GB
import com.alameed.agentworkspace.memory.MEMORY_DEFAULT_QUOTA_BYTES
import com.alameed.agentworkspace.memory.MEMORY_MAX_QUOTA_BYTES
import com.alameed.agentworkspace.memory.MEMORY_MIN_QUOTA_BYTES
import com.alameed.agentworkspace.memory.MemoryVaultBackend
import com.alameed.agentworkspace.memory.PersistentConversationMemoryStore
import com.alameed.agentworkspace.security.CryptoCipherProvider
import com.alameed.agentworkspace.security.CryptoDecodeResult
import com.alameed.agentworkspace.security.EncryptedPayload
import java.io.File
import java.nio.file.Files
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class PersistentMemoryVaultTest {

    private lateinit var tempDir: File

    @Serializable
    private data class TestEncryptedEnvelope(
        val ivBase64: String,
        val ciphertextBase64: String,
    )

    private class JvmAesGcmCipherProvider : CryptoCipherProvider {
        private var key: SecretKey? = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        private val rng = SecureRandom()

        override fun encrypt(plaintext: ByteArray): EncryptedPayload {
            val activeKey = key ?: KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it }
            val iv = ByteArray(12).also { rng.nextBytes(it) }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, activeKey, GCMParameterSpec(128, iv))
            return EncryptedPayload(
                ivBase64 = Base64.getEncoder().encodeToString(iv),
                ciphertextBase64 = Base64.getEncoder().encodeToString(cipher.doFinal(plaintext)),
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

    private class JvmDirectoryMemoryVaultBackend(
        rootDir: File,
        private val cipherProvider: CryptoCipherProvider,
        var fakeAvailableDiskBytes: Long = 10L * MEMORY_BYTES_PER_GB,
    ) : MemoryVaultBackend {
        private val vaultDir = File(rootDir, "madar_memory_vault").canonicalFile.apply { mkdirs() }
        private val json = Json { ignoreUnknownKeys = true }

        private fun safeFile(name: String): File {
            val f = File(vaultDir, name).canonicalFile
            require(f.parentFile?.canonicalPath == vaultDir.canonicalPath)
            return f
        }

        override fun readSettingsRaw(): ByteArray? = readEnc("vault_settings.enc")
        override fun writeSettingsRaw(bytes: ByteArray) = writeEnc("vault_settings.enc", bytes)
        override fun readRecordsRaw(): ByteArray? = readEnc("conversation_memory.enc")
        override fun writeRecordsRaw(bytes: ByteArray) = writeEnc("conversation_memory.enc", bytes)

        override fun clearRecordsBlob() {
            safeFile("conversation_memory.enc").delete()
        }

        override fun measureDiskUsedBytes(): Long {
            val f = safeFile("conversation_memory.enc")
            return if (f.exists()) f.length() else 0L
        }

        override fun measureDeviceAvailableBytes(): Long = fakeAvailableDiskBytes

        private fun readEnc(name: String): ByteArray? {
            val f = safeFile(name)
            if (!f.exists()) return null
            val env = json.decodeFromString<TestEncryptedEnvelope>(f.readText())
            return when (val dec = cipherProvider.decrypt(EncryptedPayload(env.ivBase64, env.ciphertextBase64))) {
                is CryptoDecodeResult.Success -> dec.plaintext
                else -> null
            }
        }

        private fun writeEnc(name: String, bytes: ByteArray) {
            val enc = cipherProvider.encrypt(bytes)
            val env = TestEncryptedEnvelope(enc.ivBase64, enc.ciphertextBase64)
            safeFile(name).writeText(json.encodeToString(env))
        }
    }

    @Before
    fun setup() {
        tempDir = Files.createTempDirectory("madar_vault_test").toFile()
    }

    @After
    fun teardown() {
        tempDir.deleteRecursively()
    }

    @Test
    fun `clamps quota strictly between 1GB and 3GB and persists setting`() = runBlocking {
        val cipher = JvmAesGcmCipherProvider()
        val backend = JvmDirectoryMemoryVaultBackend(tempDir, cipher)
        val store = PersistentConversationMemoryStore(backend)

        val initState = store.loadOrRefreshState()
        assertEquals(MEMORY_DEFAULT_QUOTA_BYTES, initState.quotaBytes)

        val lowState = store.setQuotaGigabytes(0.2f)
        assertEquals(MEMORY_MIN_QUOTA_BYTES, lowState.quotaBytes)

        val highState = store.setQuotaGigabytes(8.5f)
        assertEquals(MEMORY_MAX_QUOTA_BYTES, highState.quotaBytes)

        val midState = store.setQuotaGigabytes(2.4f)
        assertEquals(2.4f, midState.quotaGb, 0.06f)

        // Recreate store to confirm persistence on disk
        val reloaded = PersistentConversationMemoryStore(backend).loadOrRefreshState()
        assertEquals(midState.quotaBytes, reloaded.quotaBytes)
    }

    @Test
    fun `persists encrypted conversation records across restarts and blocks unconfirmed wipe`() = runBlocking {
        val cipher = JvmAesGcmCipherProvider()
        val backend = JvmDirectoryMemoryVaultBackend(tempDir, cipher)
        val store = PersistentConversationMemoryStore(backend)

        store.appendConversationRecord(
            role = "user",
            content = "إحنا شغالين على إدارة متجر إلكتروني وطلبات يومية",
            source = "agent_chat",
            topicTag = "workflow",
        )
        store.appendConversationRecord(
            role = "assistant",
            content = "فهمت أسلوب شغلك، خليني أسألك عن خطوات شحن الطلبات قبل تنفيذ أي مهمة.",
            source = "agent_chat",
            topicTag = "discovery",
        )

        val rawCipherText = File(tempDir, "madar_memory_vault/conversation_memory.enc").readText()
        assertFalse("Ciphertext must not expose Arabic plaintext", rawCipherText.contains("متجر إلكتروني"))

        // Reload in a brand new store instance
        val reloadedStore = PersistentConversationMemoryStore(backend)
        val state = reloadedStore.loadOrRefreshState()
        assertEquals(2, state.entryCount)
        assertTrue(state.recentEntries.any { it.content.contains("متجر إلكتروني") })

        // Unconfirmed wipe MUST be refused
        assertFalse(reloadedStore.wipeAllMemory(confirmedByUser = false))
        assertEquals(2, reloadedStore.loadOrRefreshState().entryCount)

        // Confirmed manual wipe MUST clear all persisted entries
        assertTrue(reloadedStore.wipeAllMemory(confirmedByUser = true))
        val afterWipe = PersistentConversationMemoryStore(backend).loadOrRefreshState()
        assertEquals(0, afterWipe.entryCount)
        assertEquals(0L, afterWipe.usedBytes)
    }
}
