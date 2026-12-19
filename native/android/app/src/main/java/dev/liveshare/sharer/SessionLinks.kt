package dev.liveshare.sharer

import java.net.URI

/** Same URLs as shared/links.ts. The token is in ?t= so a pasted link keeps it. */
data class SessionLinks(
    val share: String,
    val watch: String,
    val stop: String,
)

fun sessionLinks(origin: String, id: String, shareToken: String, stopToken: String): SessionLinks {
    val base = origin.trimEnd('/')
    return SessionLinks(
        share = "$base/s/$id?t=$shareToken",
        watch = "$base/v/$id",
        stop = "$base/x/$id?t=$stopToken",
    )
}

fun normalizeServer(raw: String): String? {
    val trimmed = raw.trim().trimEnd('/')
    if (trimmed.isEmpty()) return null
    val uri = try {
        URI(trimmed)
    } catch (_: Exception) {
        return null
    }
    if (uri.scheme != "http" && uri.scheme != "https") return null
    if (uri.host.isNullOrBlank()) return null
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return "${uri.scheme}://${uri.host}$port"
}
