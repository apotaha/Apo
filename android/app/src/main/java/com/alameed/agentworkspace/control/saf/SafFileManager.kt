package com.alameed.agentworkspace.control.saf

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.documentfile.provider.DocumentFile
import com.alameed.agentworkspace.core.AppResult
import java.nio.charset.StandardCharsets

data class GrantedSafRoot(
    val uriString: String,
    val displayName: String,
    val canWrite: Boolean,
    val persistedTimeMs: Long,
)

data class SafDocumentItem(
    val uriString: String,
    val name: String,
    val isDirectory: Boolean,
    val sizeBytes: Long,
    val mimeType: String,
    val canWrite: Boolean,
)

/**
 * Official Storage Access Framework (SAF) file manager.
 * Operates strictly within user-chosen persisted content:// URIs; never requests broad storage permissions.
 */
class SafFileManager(private val context: Context) {

    fun listGrantedRoots(): List<GrantedSafRoot> {
        return context.contentResolver.persistedUriPermissions
            .filter { it.isReadPermission }
            .map { perm ->
                val doc = DocumentFile.fromTreeUri(context, perm.uri)
                val name = doc?.name ?: perm.uri.lastPathSegment ?: "مجلد مفوض"
                GrantedSafRoot(
                    uriString = perm.uri.toString(),
                    displayName = name,
                    canWrite = perm.isWritePermission,
                    persistedTimeMs = perm.persistedTime,
                )
            }
    }

    fun persistTreeAccess(treeUri: Uri, takeFlags: Int): AppResult<GrantedSafRoot> {
        return runCatching {
            val sanitizedFlags = takeFlags and
                (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            val effectiveFlags = if (sanitizedFlags == 0) {
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            } else {
                sanitizedFlags
            }
            context.contentResolver.takePersistableUriPermission(treeUri, effectiveFlags)
            val doc = DocumentFile.fromTreeUri(context, treeUri)
            GrantedSafRoot(
                uriString = treeUri.toString(),
                displayName = doc?.name ?: treeUri.lastPathSegment ?: "مجلد SAF",
                canWrite = (effectiveFlags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION) != 0,
                persistedTimeMs = System.currentTimeMillis(),
            )
        }.fold(
            onSuccess = { AppResult.Success(it) },
            onFailure = {
                AppResult.Failure("تعذر تثبيت صلاحية الوصول للمجلد عبر SAF.", "SAF_PERSIST_FAILED", it)
            },
        )
    }

    fun revokeTreeAccess(treeUriString: String): AppResult<Unit> {
        return runCatching {
            val uri = Uri.parse(treeUriString)
            val perms = context.contentResolver.persistedUriPermissions.firstOrNull {
                it.uri.toString() == treeUriString
            }
            val flags = (if (perms?.isReadPermission == true) Intent.FLAG_GRANT_READ_URI_PERMISSION else 0) or
                (if (perms?.isWritePermission == true) Intent.FLAG_GRANT_WRITE_URI_PERMISSION else 0)
            context.contentResolver.releasePersistableUriPermission(
                uri,
                if (flags == 0) Intent.FLAG_GRANT_READ_URI_PERMISSION else flags,
            )
            Unit
        }.fold(
            onSuccess = { AppResult.Success(Unit) },
            onFailure = {
                AppResult.Failure("تعذر إلغاء صلاحية المجلد المحددة.", "SAF_REVOKE_FAILED", it)
            },
        )
    }

    fun listDocumentsInTree(treeUriString: String): AppResult<List<SafDocumentItem>> {
        val roots = listGrantedRoots().map { it.uriString }.toSet()
        if (!SafPathPolicy.isUriWithinGrantedTrees(treeUriString, roots)) {
            return AppResult.Failure("المسار خارج نطاق المجلدات المصرح بها عبر SAF.", "SAF_OUT_OF_SCOPE")
        }

        val rootDoc = DocumentFile.fromTreeUri(context, Uri.parse(treeUriString))
            ?: return AppResult.Failure("تعذر قراءة المجلد المفوّض.", "SAF_UNREADABLE")

        val items = rootDoc.listFiles().take(80).map { file ->
            SafDocumentItem(
                uriString = file.uri.toString(),
                name = file.name ?: "ملف",
                isDirectory = file.isDirectory,
                sizeBytes = file.length(),
                mimeType = file.type ?: "application/octet-stream",
                canWrite = file.canWrite(),
            )
        }
        return AppResult.Success(items)
    }

    fun readTextDocument(documentUriString: String, maxBytes: Int = 64_000): AppResult<String> {
        val roots = listGrantedRoots().map { it.uriString }.toSet()
        if (!SafPathPolicy.isUriWithinGrantedTrees(documentUriString, roots)) {
            return AppResult.Failure("ممنوع قراءة ملف خارج المجلدات المفوضة في SAF.", "SAF_OUT_OF_SCOPE")
        }
        return runCatching {
            val uri = Uri.parse(documentUriString)
            context.contentResolver.openInputStream(uri)?.use { stream ->
                val buffer = ByteArray(maxBytes)
                val read = stream.read(buffer)
                if (read <= 0) "" else String(buffer, 0, read, StandardCharsets.UTF_8)
            } ?: error("Null input stream")
        }.fold(
            onSuccess = { AppResult.Success(it) },
            onFailure = {
                AppResult.Failure("تعذر قراءة الملف داخل نطاق SAF.", "SAF_READ_FAILED", it)
            },
        )
    }

    fun writeTextFileInTree(
        treeUriString: String,
        fileName: String,
        content: String,
        mimeType: String = "text/plain",
    ): AppResult<SafDocumentItem> {
        val safeName = SafPathPolicy.sanitizeSingleFileName(fileName)
            ?: return AppResult.Failure("اسم الملف غير صالح أو يحتوي على مسارات ممنوعة.", "INVALID_FILENAME")

        val roots = listGrantedRoots().filter { it.canWrite }.map { it.uriString }.toSet()
        if (!SafPathPolicy.isUriWithinGrantedTrees(treeUriString, roots)) {
            return AppResult.Failure("لا تملك صلاحية كتابة داخل هذا المجلد عبر SAF.", "SAF_WRITE_DENIED")
        }

        val rootDoc = DocumentFile.fromTreeUri(context, Uri.parse(treeUriString))
            ?: return AppResult.Failure("تعذر الوصول للمجلد المفوّض.", "SAF_UNREADABLE")

        return runCatching {
            val existing = rootDoc.findFile(safeName)
            val targetDoc = existing ?: rootDoc.createFile(mimeType, safeName)
                ?: error("Failed to create SAF file")
            context.contentResolver.openOutputStream(targetDoc.uri, "wt")?.use { out ->
                out.write(content.toByteArray(StandardCharsets.UTF_8))
                out.flush()
            } ?: error("Null output stream")

            SafDocumentItem(
                uriString = targetDoc.uri.toString(),
                name = targetDoc.name ?: safeName,
                isDirectory = false,
                sizeBytes = content.toByteArray(StandardCharsets.UTF_8).size.toLong(),
                mimeType = targetDoc.type ?: mimeType,
                canWrite = targetDoc.canWrite(),
            )
        }.fold(
            onSuccess = { AppResult.Success(it) },
            onFailure = {
                AppResult.Failure("فشل إنشاء أو كتابة الملف عبر SAF: ${it.message}", "SAF_WRITE_FAILED", it)
            },
        )
    }
}
