package com.alameed.agentworkspace.network

import com.alameed.agentworkspace.core.AppResult
import java.net.URI
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection
import kotlinx.serialization.json.Json
import okhttp3.ConnectionSpec
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.TlsVersion
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory

/**
 * Enforces strict HTTPS & TLS 1.2/1.3 certificate + hostname verification.
 * - Never trusts self-signed/untrusted certificates.
 * - Never disables HostnameVerifier.
 * - Never accepts plaintext http:// endpoints.
 */
object TlsStrictClientFactory {

    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    fun validateHttpsBaseUrl(rawUrl: String): AppResult<String> {
        val cleaned = rawUrl.trim().trimEnd('/')
        if (cleaned.isEmpty()) {
            return AppResult.Failure("أدخل عنوان خادم مدار عبر HTTPS أولاً.", "EMPTY_URL")
        }
        return try {
            val uri = URI(cleaned)
            if (!uri.scheme.equals("https", ignoreCase = true) || uri.host.isNullOrBlank()) {
                AppResult.Failure(
                    "يجب أن يبدأ عنوان الخادم بـ https:// مع التحقق الكامل من شهادة TLS.",
                    "HTTPS_REQUIRED",
                )
            } else {
                AppResult.Success("$cleaned/")
            }
        } catch (e: Exception) {
            AppResult.Failure("عنوان الخادم غير صالح.", "INVALID_URL", e)
        }
    }

    fun buildStrictOkHttpClient(): OkHttpClient {
        val modernTlsSpec = ConnectionSpec.Builder(ConnectionSpec.MODERN_TLS)
            .tlsVersions(TlsVersion.TLS_1_3, TlsVersion.TLS_1_2)
            .build()

        return OkHttpClient.Builder()
            .connectionSpecs(listOf(modernTlsSpec))
            .hostnameVerifier(HttpsURLConnection.getDefaultHostnameVerifier())
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .followSslRedirects(false)
            .build()
    }

    fun createApiService(
        httpsBaseUrlWithTrailingSlash: String,
        okHttpClient: OkHttpClient = buildStrictOkHttpClient(),
    ): MadarApiService {
        val retrofit = Retrofit.Builder()
            .baseUrl(httpsBaseUrlWithTrailingSlash)
            .client(okHttpClient)
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
        return retrofit.create(MadarApiService::class.java)
    }
}
