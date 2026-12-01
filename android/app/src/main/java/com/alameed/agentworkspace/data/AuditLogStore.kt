package com.alameed.agentworkspace.data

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
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.madarAuditDataStore: DataStore<Preferences> by preferencesDataStore(
    name = "madar_audit_log_ds",
)

interface AuditLogStore {
    val entriesFlow: Flow<List<AuditDecisionEntry>>
    suspend fun recordDecision(entry: AuditDecisionEntry)
    suspend fun registerPendingTicket(ticket: PersistedApprovalTicketRecord)
    suspend fun getTicket(operationId: String): PersistedApprovalTicketRecord?
    suspend fun markTicketConsumed(operationId: String): Boolean
    suspend fun listEntries(): List<AuditDecisionEntry>
    suspend fun clearAll()
}

/**
 * Encrypts audit log and single-use ticket records via Android Keystore AES-256-GCM
 * before persisting to Jetpack DataStore so approvals cannot be replayed across app restarts.
 */
class DataStoreAuditLogStore(
    private val context: Context,
    private val cipherProvider: CryptoCipherProvider,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : AuditLogStore {

    private val mutex = Mutex()
    private val keyIv = stringPreferencesKey("audit_iv_b64")
    private val keyCipher = stringPreferencesKey("audit_cipher_b64")

    override val entriesFlow: Flow<List<AuditDecisionEntry>> =
        context.madarAuditDataStore.data.map { prefs -> decodeSnapshot(prefs).entries }

    override suspend fun recordDecision(entry: AuditDecisionEntry) = mutex.withLock {
        val current = readSnapshotInternal()
        val updated = current.copy(
            entries = (listOf(entry) + current.entries).take(MAX_AUDIT_ENTRIES),
        )
        writeSnapshotInternal(updated)
    }

    override suspend fun registerPendingTicket(ticket: PersistedApprovalTicketRecord) = mutex.withLock {
        val current = readSnapshotInternal()
        val filtered = current.tickets.filterNot { it.operationId == ticket.operationId }
        val updated = current.copy(
            tickets = (listOf(ticket) + filtered).take(MAX_TICKETS),
        )
        writeSnapshotInternal(updated)
    }

    override suspend fun getTicket(operationId: String): PersistedApprovalTicketRecord? = mutex.withLock {
        readSnapshotInternal().tickets.firstOrNull { it.operationId == operationId }
    }

    override suspend fun markTicketConsumed(operationId: String): Boolean = mutex.withLock {
        val current = readSnapshotInternal()
        val existing = current.tickets.firstOrNull { it.operationId == operationId } ?: return@withLock false
        if (existing.consumed) return@withLock false
        val updatedTickets = current.tickets.map {
            if (it.operationId == operationId) it.copy(consumed = true) else it
        }
        writeSnapshotInternal(current.copy(tickets = updatedTickets))
        true
    }

    override suspend fun listEntries(): List<AuditDecisionEntry> = mutex.withLock {
        readSnapshotInternal().entries
    }

    override suspend fun clearAll() = mutex.withLock {
        context.madarAuditDataStore.edit { prefs ->
            prefs.remove(keyIv)
            prefs.remove(keyCipher)
        }
    }

    private suspend fun readSnapshotInternal(): PersistedAuditSnapshot {
        val prefs = context.madarAuditDataStore.data.first()
        return decodeSnapshot(prefs)
    }

    private suspend fun writeSnapshotInternal(snapshot: PersistedAuditSnapshot) {
        val encoded = json.encodeToString(snapshot).toByteArray(StandardCharsets.UTF_8)
        val encrypted = cipherProvider.encrypt(encoded)
        context.madarAuditDataStore.edit { prefs ->
            prefs[keyIv] = encrypted.ivBase64
            prefs[keyCipher] = encrypted.ciphertextBase64
        }
    }

    private fun decodeSnapshot(prefs: Preferences): PersistedAuditSnapshot {
        val iv = prefs[keyIv]
        val cipher = prefs[keyCipher]
        if (iv.isNullOrBlank() || cipher.isNullOrBlank()) {
            return PersistedAuditSnapshot()
        }
        return when (val res = cipherProvider.decrypt(EncryptedPayload(iv, cipher))) {
            is CryptoDecodeResult.Success -> runCatching {
                json.decodeFromString<PersistedAuditSnapshot>(
                    String(res.plaintext, StandardCharsets.UTF_8),
                )
            }.getOrDefault(PersistedAuditSnapshot())

            CryptoDecodeResult.IntegrityFailed,
            CryptoDecodeResult.KeyLostOrInvalidated,
            -> PersistedAuditSnapshot()
        }
    }

    companion object {
        private const val MAX_AUDIT_ENTRIES = 120
        private const val MAX_TICKETS = 80
    }
}

class InMemoryAuditLogStore : AuditLogStore {
    private val mutex = Mutex()
    private val _entries = MutableStateFlow<List<AuditDecisionEntry>>(emptyList())
    private val tickets = mutableMapOf<String, PersistedApprovalTicketRecord>()

    override val entriesFlow: Flow<List<AuditDecisionEntry>> = _entries.asStateFlow()

    override suspend fun recordDecision(entry: AuditDecisionEntry) = mutex.withLock {
        _entries.value = (listOf(entry) + _entries.value).take(120)
    }

    override suspend fun registerPendingTicket(ticket: PersistedApprovalTicketRecord) = mutex.withLock {
        tickets[ticket.operationId] = ticket
    }

    override suspend fun getTicket(operationId: String): PersistedApprovalTicketRecord? = mutex.withLock {
        tickets[operationId]
    }

    override suspend fun markTicketConsumed(operationId: String): Boolean = mutex.withLock {
        val existing = tickets[operationId] ?: return@withLock false
        if (existing.consumed) return@withLock false
        tickets[operationId] = existing.copy(consumed = true)
        true
    }

    override suspend fun listEntries(): List<AuditDecisionEntry> = _entries.value

    override suspend fun clearAll() = mutex.withLock {
        _entries.value = emptyList()
        tickets.clear()
    }
}
