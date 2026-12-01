package com.alameed.agentworkspace.core

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers

interface DispatchersProvider {
    val io: CoroutineDispatcher
    val default: CoroutineDispatcher
    val main: CoroutineDispatcher
}

object DefaultDispatchersProvider : DispatchersProvider {
    override val io: CoroutineDispatcher = Dispatchers.IO
    override val default: CoroutineDispatcher = Dispatchers.Default
    override val main: CoroutineDispatcher = Dispatchers.Main
}

interface MadarClock {
    fun nowMs(): Long
}

object SystemMadarClock : MadarClock {
    override fun nowMs(): Long = System.currentTimeMillis()
}

sealed interface AppResult<out T> {
    data class Success<T>(val data: T) : AppResult<T>
    data class Failure(
        val messageArabic: String,
        val code: String = "ERROR",
        val cause: Throwable? = null,
    ) : AppResult<Nothing>
}
