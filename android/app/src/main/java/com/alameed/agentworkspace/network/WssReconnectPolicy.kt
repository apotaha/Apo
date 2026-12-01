package com.alameed.agentworkspace.network

import kotlin.math.min
import kotlin.random.Random

/**
 * Pure JVM policy for WSS reconnection backoff with bounded jitter and mandatory stop conditions.
 */
class WssReconnectPolicy(
    private val baseDelayMs: Long = 1_500L,
    private val maxDelayMs: Long = 45_000L,
    private val maxJitterMs: Long = 1_000L,
    private val maxConsecutiveAttempts: Int = 8,
    private val jitterProvider: (Long) -> Long = { bound ->
        if (bound <= 0L) 0L else Random.nextLong(bound + 1L)
    },
) {
    fun computeNextDelayMs(attemptIndex: Int): Long {
        val safeAttempt = attemptIndex.coerceIn(0, 12)
        val exp = baseDelayMs * (1L shl min(safeAttempt, 10))
        val capped = min(exp, maxDelayMs)
        val jitter = jitterProvider(maxJitterMs).coerceIn(0L, maxJitterMs)
        return min(capped + jitter, maxDelayMs + maxJitterMs)
    }

    fun shouldReconnect(
        attemptIndex: Int,
        killSwitchActive: Boolean,
        hasPairedSession: Boolean,
        sessionInvalidatedOrExpired: Boolean,
        userManuallyDisconnected: Boolean,
        networkAvailable: Boolean,
    ): Boolean {
        if (killSwitchActive) return false
        if (!hasPairedSession) return false
        if (sessionInvalidatedOrExpired) return false
        if (userManuallyDisconnected) return false
        if (!networkAvailable) return false
        return attemptIndex < maxConsecutiveAttempts
    }
}

/**
 * Thread-safe bounded FIFO deduplicator for incoming WSS remote command IDs.
 * Ensures duplicate WSS deliveries never trigger duplicate execution or approval tickets.
 */
class CommandDeduplicator(
    private val maxTrackedIds: Int = 512,
) {
    private val seen = LinkedHashSet<String>()

    @Synchronized
    fun tryAcquire(commandId: String): Boolean {
        val clean = commandId.trim()
        if (clean.isEmpty()) return false
        if (seen.contains(clean)) return false
        if (seen.size >= maxTrackedIds) {
            val oldest = seen.firstOrNull()
            if (oldest != null) seen.remove(oldest)
        }
        seen.add(clean)
        return true
    }

    @Synchronized
    fun hasSeen(commandId: String): Boolean = seen.contains(commandId.trim())

    @Synchronized
    fun clear() {
        seen.clear()
    }
}
