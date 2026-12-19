package dev.liveshare.sharer

import java.net.URI
import java.net.URLDecoder

data class ShareTarget(
    val origin: String,
    val id: String,
    val token: String,
)

/** A share link: https://host/s/<id>?t=<token> */
fun parseShareLink(raw: String): ShareTarget? {
    val uri = try {
        URI(raw.trim())
    } catch (_: Exception) {
        return null
    }
    if (uri.scheme != "http" && uri.scheme != "https") return null
    if (uri.host.isNullOrBlank()) return null
    val parts = uri.path.orEmpty().split("/").filter { it.isNotEmpty() }
    if (parts.size != 2 || parts[0] != "s") return null
    val id = parts[1]
    if (!id.matches(Regex("^[a-z0-9]{8}$"))) return null
    val token = queryValue(uri.rawQuery, "t") ?: queryValue(uri.rawQuery, "token") ?: return null
    if (!token.matches(Regex("^[a-z0-9]{20,32}$"))) return null
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return ShareTarget("${uri.scheme}://${uri.host}$port", id, token)
}

private fun queryValue(raw: String?, name: String): String? {
    if (raw.isNullOrBlank()) return null
    for (piece in raw.split("&")) {
        val cut = piece.indexOf("=")
        if (cut <= 0) continue
        if (piece.substring(0, cut) != name) continue
        return try {
            URLDecoder.decode(piece.substring(cut + 1), "UTF-8")
        } catch (_: Exception) {
            null
        }
    }
    return null
}
