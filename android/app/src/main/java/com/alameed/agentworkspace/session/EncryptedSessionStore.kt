package com.alameed.agentworkspace.session

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.alameed.agentworkspace.security.CryptoCipherProvider
import com.alameed.agentworkspace.security.CryptoDecodeResult
import com.alameed.agentworkspace.security.EncryptedPayload
import java.nio.charset.StandardCharsets
import java.util.UUID
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.madarSessionDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "madar_secure_session_ds",
)

interface EncryptedSessionStore {
    val sessionStateFlow: Flow<SessionReadState>
    suspend fun getOrCreateDeviceId(): String
    suspend fun saveBackendBaseUrl(url: String)
    suspend fun getBackendBaseUrl(): String
    suspend fun saveSession(session: PairedSessionData)
    suspend fun readSession(): SessionReadState
    suspend fun clearSession(resetCryptoKey: Boolean = false)
}

/**
 * Stores ONLY AES-256-GCM ciphertext + random IV inside Jetpack DataStore.
 * Never persists plaintext session tokens or keys on disk.
 */
class DataStoreEncryptedSessionStore(
    private val context: Context,
    private val cipherProvider: CryptoCipherProvider,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : EncryptedSessionStore {

    private val keyDeviceId = stringPreferencesKey("device_uuid")
    private val keyBackendUrl = stringPreferencesKey("backend_https_url")
    private val keySessionIv = stringPreferencesKey("session_iv_b64")
    private val keySessionCipher = stringPreferencesKey("session_cipher_b64")

    override val sessionStateFlow: Flow<SessionReadState> =
        context.madarSessionDataStore.data.map { prefs -> decodePrefs(prefs) }

    override suspend fun getOrCreateDeviceId(): String {
        val current = context.madarSessionDataStore.data.first()[keyDeviceId]
        if (!current.isNullOrBlank()) return current
        val created = "and_${UUID.randomUUID()}"
        context.madarSessionDataStore.edit { prefs ->
            if (prefs[keyDeviceId].isNullOrBlank()) {
                prefs[keyDeviceId] = created
            }
        }
        return context.madarSessionDataStore.data.first()[keyDeviceId] ?: created
    }

    override suspend fun saveBackendBaseUrl(url: String) {
        context.madarSessionDataStore.edit { prefs ->
            prefs[keyBackendUrl] = url.trim().trimEnd('/')
        }
    }

    override suspend fun getBackendBaseUrl(): String {
        return context.madarSessionDataStore.data.first()[keyBackendUrl].orEmpty()
    }

    override suspend fun saveSession(session: PairedSessionData) {
        val encodedJson = json.encodeToString(session).toByteArray(StandardCharsets.UTF_8)
        val encrypted = cipherProvider.encrypt(encodedJson)
        context.madarSessionDataStore.edit { prefs ->
            prefs[keyBackendUrl] = session.backendBaseUrl.trim().trimEnd('/')
            prefs[keySessionIv] = encrypted.ivBase64
            prefs[keySessionCipher] = encrypted.ciphertextBase64
        }
    }

    override suspend fun readSession(): SessionReadState {
        val prefs = context.madarSessionDataStore.data.first()
        val state = decodePrefs(prefs)
        if (state is SessionReadState.CorruptedOrKeyLost) {
            // Clear unreadable ciphertext safely so user can re-pair cleanly
            clearSession(resetCryptoKey = true)
        }
        return state
    }

    override suspend fun clearSession(resetCryptoKey: Boolean) {
        context.madarSessionDataStore.edit { prefs ->
            prefs.remove(keySessionIv)
            prefs.remove(keySessionCipher)
        }
        if (resetCryptoKey) {
            cipherProvider.resetKey()
        }
    }

    private fun decodePrefs(prefs: Preferences): SessionReadState {
        val iv = prefs[keySessionIv]
        val cipher = prefs[keySessionCipher]
        if (iv.isNullOrBlank() || cipher.isNullOrBlank()) {
            return SessionReadState.Empty
        }

        return when (val decoded = cipherProvider.decrypt(EncryptedPayload(iv, cipher))) {
            is CryptoDecodeResult.Success -> {
                try {
                    val text = String(decoded.plaintext, StandardCharsets.UTF_8)
                    val parsed = json.decodeFromString<PairedSessionData>(text)
                    SessionReadState.Loaded(parsed)
                } catch (_: Exception) {
                    SessionReadState.CorruptedOrKeyLost(
                        "تعذر قراءة بيانات الجلسة المشفرة؛ يرجى إعادة الاقتران الآمن بالخادم."
                    )
                }
            }

            CryptoDecodeResult.KeyLostOrInvalidated -> {
                SessionReadState.CorruptedOrKeyLost(
                    "تم فقدان مفتاح التشفير في Android Keystore أو إبطاله؛ يلزم إعادة الاقتران."
                )
            }

            CryptoDecodeResult.IntegrityFailed -> {
                SessionReadState.CorruptedOrKeyLost(
                    "فشل التحقق من سلامة بيانات الجلسة المشفرة (GCM Integrity Check)."
                )
            }
        }
    }
}
