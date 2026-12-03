package com.alameed.agentworkspace.memory

import android.os.StatFs
import com.alameed.agentworkspace.security.CryptoCipherProvider
import com.alameed.agentworkspace.security.CryptoDecodeResult
import com.alameed.agentworkspace.security.EncryptedPayload
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

const val MEMORY_MIN_QUOTA_GB: Float = 1.0f
const val MEMORY_MAX_QUOTA_GB: Float = 3.0f
const val MEMORY_BYTES_PER_GB: Long = 1024L * 1024L * 1024L
const val MEMORY_MIN_QUOTA_BYTES: Long = 1L * MEMORY_BYTES_PER_GB
const val MEMORY_MAX_QUOTA_BYTES: Long = 3L * MEMORY_BYTES_PER_GB
const val MEMORY_DEFAULT_QUOTA_BYTES: Long = MEMORY_MIN_QUOTA_BYTES

@Serializable
data class PersistedConversationRecord(
    val id: String,
    val timestampMs: Long,
    val source: String,
    val role: String,
    val topicTag: String,
    val summaryArabic: String,
    val content: String,
    val approxBytes: Long,
)

@Serializable
internal data class MemoryVaultSettings(
    val quotaBytes: Long = MEMORY_DEFAULT_QUOTA_BYTES,
    val lastWipedAtMs: Long? = null,
)

@Serializable
internal data class MemoryVaultSnapshot(
    val records: List<PersistedConversationRecord> = emptyList(),
)

@Serializable
internal data class VaultEncryptedEnvelope(
    val ivBase64: String,
    val ciphertextBase64: String,
)

data class MemoryVaultState(
    val usedBytes: Long = 0L,
    val quotaBytes: Long = MEMORY_DEFAULT_QUOTA_BYTES,
    val quotaGb: Float = MEMORY_MIN_QUOTA_GB,
    val deviceAvailableBytes: Long = 0L,
    val effectiveCapBytes: Long = MEMORY_DEFAULT_QUOTA_BYTES,
    val entryCount: Int = 0,
    val recentEntries: List<PersistedConversationRecord> = emptyList(),
    val lastWipedAtMs: Long? = null,
    val lastStatusArabic: String? = null,
)

interface MemoryVaultBackend {
    fun readSettingsRaw(): ByteArray?
    fun writeSettingsRaw(bytes: ByteArray)
    fun readRecordsRaw(): ByteArray?
    fun writeRecordsRaw(bytes: ByteArray)
    fun clearRecordsBlob()
    fun measureDiskUsedBytes(): Long
    fun measureDeviceAvailableBytes(): Long
}

class AndroidEncryptedFileVaultBackend(
    appFilesDir: File,
    private val cipherProvider: CryptoCipherProvider,
    private val json: Json = Json { ignoreUnknownKeys = true },
) : MemoryVaultBackend {

    private val vaultDir: File = File(appFilesDir, "madar_memory_vault").canonicalFile.apply {
        if (!exists()) mkdirs()
    }

    private fun safeVaultFile(fileName: String): File {
        require(!fileName.contains('/') && !fileName.contains('\\') && !fileName.contains("..")) {
            "Invalid vault filename"
        }
        val candidate = File(vaultDir, fileName).canonicalFile
        require(candidate.parentFile?.canonicalPath == vaultDir.canonicalPath) {
            "Path escapes vault directory"
        }
        return candidate
    }

    override fun readSettingsRaw(): ByteArray? = readEncryptedFile("vault_settings.enc")

    override fun writeSettingsRaw(bytes: ByteArray) = writeEncryptedFile("vault_settings.enc", bytes)

    override fun readRecordsRaw(): ByteArray? = readEncryptedFile("conversation_memory.enc")

    override fun writeRecordsRaw(bytes: ByteArray) = writeEncryptedFile("conversation_memory.enc", bytes)

    override fun clearRecordsBlob() {
        val target = safeVaultFile("conversation_memory.enc")
        if (target.exists()) target.delete()
        val tmp = safeVaultFile("conversation_memory.enc.tmp")
        if (tmp.exists()) tmp.delete()
    }

    override fun measureDiskUsedBytes(): Long {
        val recordsFile = safeVaultFile("conversation_memory.enc")
        return if (recordsFile.exists()) recordsFile.length().coerceAtLeast(0L) else 0L
    }

    override fun measureDeviceAvailableBytes(): Long {
        return runCatching {
            val stat = StatFs(vaultDir.absolutePath)
            stat.availableBytes.coerceAtLeast(0L)
        }.getOrDefault(0L)
    }

    private fun readEncryptedFile(fileName: String): ByteArray? {
        val target = safeVaultFile(fileName)
        if (!target.exists() || target.length() <= 0L) return null
        val envelopeText = runCatching { target.readText(StandardCharsets.UTF_8) }.getOrNull() ?: return null
        val env = runCatching { json.decodeFromString<VaultEncryptedEnvelope>(envelopeText) }.getOrNull() ?: return null
        val payload = EncryptedPayload(ivBase64 = env.ivBase64, ciphertextBase64 = env.ciphertextBase64)
        return when (val decoded = cipherProvider.decrypt(payload)) {
            is CryptoDecodeResult.Success -> decoded.plaintext
            CryptoDecodeResult.IntegrityFailed,
            CryptoDecodeResult.KeyLostOrInvalidated,
            -> null
        }
    }

    private fun writeEncryptedFile(fileName: String, plaintext: ByteArray) {
        if (!vaultDir.exists()) vaultDir.mkdirs()
        val encrypted = cipherProvider.encrypt(plaintext)
        val env = VaultEncryptedEnvelope(
            ivBase64 = encrypted.ivBase64,
            ciphertextBase64 = encrypted.ciphertextBase64,
        )
        val envelope = json.encodeToString(env)
        val tmp = safeVaultFile("$fileName.tmp")
        val target = safeVaultFile(fileName)
        tmp.writeText(envelope, StandardCharsets.UTF_8)
        if (target.exists()) {
            target.delete()
        }
        if (!tmp.renameTo(target)) {
            target.writeText(envelope, StandardCharsets.UTF_8)
            tmp.delete()
        }
    }
}

class PersistentConversationMemoryStore(
    private val backend: MemoryVaultBackend,
    private val json: Json = Json { ignoreUnknownKeys = true },
) {
    private val mutex = Mutex()
    private val _state = MutableStateFlow(MemoryVaultState())
    val state: StateFlow<MemoryVaultState> = _state.asStateFlow()

    private var cachedSettings: MemoryVaultSettings = MemoryVaultSettings()
    private var cachedRecords: MutableList<PersistedConversationRecord> = mutableListOf()
    private var loadedFromDisk = false

    suspend fun loadOrRefreshState(): MemoryVaultState = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureLoadedLocked()
            rebuildStateLocked(statusArabic = null)
        }
    }

    suspend fun appendConversationRecord(
        role: String,
        content: String,
        source: String,
        topicTag: String = "general",
        timestampMs: Long = System.currentTimeMillis(),
    ): PersistedConversationRecord? = withContext(Dispatchers.IO) {
        val clean = content.trim()
        if (clean.isEmpty()) return@withContext null

        mutex.withLock {
            ensureLoadedLocked()
            val cleanRole = if (role.equals("assistant", ignoreCase = true)) "assistant" else "user"
            val summary = clean.replace('\n', ' ').take(120)
            val approxRecordBytes = clean.toByteArray(StandardCharsets.UTF_8).size.toLong() + 180L
            val record = PersistedConversationRecord(
                id = "mem_${timestampMs}_${UUID.randomUUID().toString().take(8)}",
                timestampMs = timestampMs,
                source = source.take(40),
                role = cleanRole,
                topicTag = topicTag.take(40),
                summaryArabic = summary,
                content = clean,
                approxBytes = approxRecordBytes,
            )

            cachedRecords.add(record)

            // Enforce configured 1GB-3GB quota AND physical device free space cap strictly by evicting oldest only at cap
            val availableDisk = backend.measureDeviceAvailableBytes()
            val estimatedCurrentUsed = maxOf(backend.measureDiskUsedBytes(), cachedRecords.sumOf { it.approxBytes })
            val physicalCeiling = if (availableDisk > 0L) {
                backend.measureDiskUsedBytes() + availableDisk
            } else {
                cachedSettings.quotaBytes
            }
            val effectiveCap = minOf(cachedSettings.quotaBytes, physicalCeiling).coerceAtLeast(1024L)

            if (estimatedCurrentUsed > effectiveCap) {
                var runningTotal = cachedRecords.sumOf { it.approxBytes }
                while (runningTotal > effectiveCap && cachedRecords.size > 1) {
                    val removed = cachedRecords.removeAt(0)
                    runningTotal -= removed.approxBytes
                }
            }

            persistRecordsLocked()
            rebuildStateLocked(statusArabic = "تم حفظ المحادثة في الذاكرة الدائمة المشفرة.")
            record
        }
    }

    suspend fun setQuotaGigabytes(requestedGb: Float): MemoryVaultState = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureLoadedLocked()
            val clampedGb = requestedGb.coerceIn(MEMORY_MIN_QUOTA_GB, MEMORY_MAX_QUOTA_GB)
            val roundedTenths = (kotlin.math.round(clampedGb * 10f) / 10f)
                .coerceIn(MEMORY_MIN_QUOTA_GB, MEMORY_MAX_QUOTA_GB)
            val newQuotaBytes = (roundedTenths.toDouble() * MEMORY_BYTES_PER_GB.toDouble())
                .toLong()
                .coerceIn(MEMORY_MIN_QUOTA_BYTES, MEMORY_MAX_QUOTA_BYTES)

            cachedSettings = cachedSettings.copy(quotaBytes = newQuotaBytes)
            persistSettingsLocked()

            // Trim only if currently above newly lowered quota
            var currentUsed = maxOf(backend.measureDiskUsedBytes(), cachedRecords.sumOf { it.approxBytes })
            if (currentUsed > newQuotaBytes && cachedRecords.isNotEmpty()) {
                var running = cachedRecords.sumOf { it.approxBytes }
                while (running > newQuotaBytes && cachedRecords.isNotEmpty()) {
                    val removed = cachedRecords.removeAt(0)
                    running -= removed.approxBytes
                }
                persistRecordsLocked()
                currentUsed = backend.measureDiskUsedBytes()
            }

            rebuildStateLocked(
                statusArabic = "تم ضبط حد الذاكرة الدائمة إلى ${formatGbLabel(roundedTenths)} GB (النطاق المسموح: 1–3 GB).",
            )
        }
    }

    suspend fun deleteEntry(entryId: String): Boolean = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureLoadedLocked()
            val removed = cachedRecords.removeAll { it.id == entryId }
            if (removed) {
                persistRecordsLocked()
                rebuildStateLocked(statusArabic = "تم حذف السجل المحدد من الذاكرة الدائمة.")
            }
            removed
        }
    }

    suspend fun evictOldestPercent(percent: Int = 25): Int = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureLoadedLocked()
            if (cachedRecords.isEmpty()) return@withContext 0
            val clampedPct = percent.coerceIn(1, 100)
            val removeCount = ((cachedRecords.size * clampedPct) / 100).coerceAtLeast(1)
            val actualRemove = removeCount.coerceAtMost(cachedRecords.size)
            repeat(actualRemove) { cachedRecords.removeAt(0) }
            persistRecordsLocked()
            rebuildStateLocked(statusArabic = "تم تفريغ أقدم $actualRemove سجل من الذاكرة الدائمة.")
            actualRemove
        }
    }

    /**
     * Strict manual wipe: refuses unless explicitly confirmed by the user.
     */
    suspend fun wipeAllMemory(confirmedByUser: Boolean): Boolean = withContext(Dispatchers.IO) {
        if (!confirmedByUser) return@withContext false
        mutex.withLock {
            ensureLoadedLocked()
            cachedRecords.clear()
            backend.clearRecordsBlob()
            cachedSettings = cachedSettings.copy(lastWipedAtMs = System.currentTimeMillis())
            persistSettingsLocked()
            rebuildStateLocked(statusArabic = "تم مسح جميع محادثات الذاكرة الدائمة يدوياً بأمر المستخدم.")
            true
        }
    }

    private fun ensureLoadedLocked() {
        if (loadedFromDisk) return
        val settingsBytes = backend.readSettingsRaw()
        cachedSettings = if (settingsBytes != null) {
            runCatching {
                val parsed = json.decodeFromString<MemoryVaultSettings>(
                    String(settingsBytes, StandardCharsets.UTF_8),
                )
                parsed.copy(
                    quotaBytes = parsed.quotaBytes.coerceIn(MEMORY_MIN_QUOTA_BYTES, MEMORY_MAX_QUOTA_BYTES),
                )
            }.getOrDefault(MemoryVaultSettings())
        } else {
            MemoryVaultSettings()
        }

        val recordsBytes = backend.readRecordsRaw()
        cachedRecords = if (recordsBytes != null) {
            runCatching {
                json.decodeFromString<MemoryVaultSnapshot>(
                    String(recordsBytes, StandardCharsets.UTF_8),
                ).records.toMutableList()
            }.getOrDefault(mutableListOf())
        } else {
            mutableListOf()
        }
        loadedFromDisk = true
    }

    private fun persistSettingsLocked() {
        val raw = json.encodeToString(cachedSettings).toByteArray(StandardCharsets.UTF_8)
        backend.writeSettingsRaw(raw)
    }

    private fun persistRecordsLocked() {
        if (cachedRecords.isEmpty()) {
            backend.clearRecordsBlob()
            return
        }
        val raw = json.encodeToString(MemoryVaultSnapshot(records = cachedRecords.toList()))
            .toByteArray(StandardCharsets.UTF_8)
        backend.writeRecordsRaw(raw)
    }

    private fun rebuildStateLocked(statusArabic: String?): MemoryVaultState {
        val quotaBytes = cachedSettings.quotaBytes.coerceIn(MEMORY_MIN_QUOTA_BYTES, MEMORY_MAX_QUOTA_BYTES)
        val quotaGb = (quotaBytes.toFloat() / MEMORY_BYTES_PER_GB.toFloat())
            .coerceIn(MEMORY_MIN_QUOTA_GB, MEMORY_MAX_QUOTA_GB)
        val diskBytes = backend.measureDiskUsedBytes()
        val logicalBytes = cachedRecords.sumOf { it.approxBytes }
        val usedBytes = if (cachedRecords.isEmpty()) 0L else maxOf(diskBytes, logicalBytes)
        val deviceAvail = backend.measureDeviceAvailableBytes()
        val effectiveCap = if (deviceAvail > 0L) {
            minOf(quotaBytes, diskBytes + deviceAvail)
        } else {
            quotaBytes
        }

        val next = MemoryVaultState(
            usedBytes = usedBytes,
            quotaBytes = quotaBytes,
            quotaGb = quotaGb,
            deviceAvailableBytes = deviceAvail,
            effectiveCapBytes = effectiveCap,
            entryCount = cachedRecords.size,
            recentEntries = cachedRecords.asReversed().take(120),
            lastWipedAtMs = cachedSettings.lastWipedAtMs,
            lastStatusArabic = statusArabic,
        )
        _state.value = next
        return next
    }

    companion object {
        fun formatGbLabel(gb: Float): String = String.format(java.util.Locale.US, "%.1f", gb)
    }
}
