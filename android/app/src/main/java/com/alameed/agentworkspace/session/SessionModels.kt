package com.alameed.agentworkspace.session

import kotlinx.serialization.Serializable

@Serializable
data class PairedSessionData(
    val sessionId: String,
    val deviceId: String,
    val deviceName: String,
    val accountLabel: String,
    val backendBaseUrl: String,
    val accessToken: String,
    val refreshToken: String,
    val accessExpiresAtMs: Long,
    val refreshExpiresAtMs: Long,
)

sealed interface SessionReadState {
    data object Empty : SessionReadState
    data class Loaded(val session: PairedSessionData) : SessionReadState
    data class CorruptedOrKeyLost(val reasonArabic: String) : SessionReadState
}

enum class ConnectionHealthStatus {
    UNPAIRED,
    CONNECTED,
    REFRESHING,
    EXPIRED_OR_REVOKED,
    NETWORK_ERROR,
}
