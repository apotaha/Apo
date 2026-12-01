package com.alameed.agentworkspace.control.saf

/**
 * Pure JVM policy helper for Storage Access Framework (SAF) boundaries.
 */
object SafPathPolicy {

    fun sanitizeSingleFileName(rawName: String): String? {
        val trimmed = rawName.trim()
        if (trimmed.isEmpty() || trimmed.length > 120) return null
        if (trimmed.contains("/") || trimmed.contains("\\") || trimmed.contains("..")) return null
        if (trimmed == "." || trimmed == "..") return null
        return trimmed
    }

    fun isUriWithinGrantedTrees(
        targetUriString: String,
        grantedTreeUriStrings: Set<String>,
    ): Boolean {
        val cleanTarget = targetUriString.trim()
        if (!cleanTarget.startsWith("content://")) return false
        val targetAuthority = extractAuthority(cleanTarget) ?: return false
        return grantedTreeUriStrings.any { tree ->
            val cleanTree = tree.trim()
            val treeAuthority = extractAuthority(cleanTree) ?: return@any false
            if (targetAuthority != treeAuthority) return@any false
            cleanTarget == cleanTree ||
                cleanTarget.startsWith("$cleanTree/") ||
                cleanTarget.contains("/tree/${extractTreeId(cleanTree)}")
        }
    }

    private fun extractAuthority(uriString: String): String? {
        if (!uriString.startsWith("content://")) return null
        val rest = uriString.removePrefix("content://")
        val slash = rest.indexOf('/')
        return (if (slash >= 0) rest.substring(0, slash) else rest).takeIf { it.isNotBlank() }
    }

    private fun extractTreeId(treeUriString: String): String {
        val marker = "/tree/"
        val idx = treeUriString.indexOf(marker)
        if (idx < 0) return treeUriString
        return treeUriString.substring(idx + marker.length)
    }
}
