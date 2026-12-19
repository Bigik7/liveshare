package dev.liveshare.sharer

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class HostSession(
    val origin: String,
    val id: String,
    val shareToken: String,
    val stopToken: String,
    val createdAt: Long,
    val reach: String = "lan",
    val shareUrl: String = "",
    val watchUrl: String = "",
    val stopUrl: String = "",
) {
    fun links(): SessionLinks {
        if (shareUrl.isNotBlank() && watchUrl.isNotBlank() && stopUrl.isNotBlank()) {
            return SessionLinks(shareUrl, watchUrl, stopUrl)
        }
        return sessionLinks(origin, id, shareToken, stopToken)
    }

    fun reachNote(): String = if (reach == "public") {
        "Ce lien marche depuis n'importe quel réseau tant que l'ordinateur reste allumé. Une capture JPEG part toutes les quelques secondes."
    } else {
        "Même Wi-Fi. Si le navigateur dit que la connexion n'est pas privée, continuer. Ensuite il demande l'écran. Une capture part toutes les quelques secondes."
    }
}

data class SessionSnapshot(
    val missing: Boolean,
    val stopped: Boolean,
    val stopReason: String?,
    val sharerOnline: Boolean,
    val live: Boolean,
    val viewerCount: Int,
) {
    fun label(): String = when {
        missing -> "Gone"
        stopped && stopReason == "expired" -> "Expired"
        stopped -> "Ended"
        live && viewerCount == 1 -> "Live · 1 watching"
        live -> "Live · $viewerCount watching"
        sharerOnline -> "Sharer connected"
        else -> "Waiting for the share link"
    }
}

class HostSessions(context: Context) {
    private val prefs = context.getSharedPreferences("liveshare-host", Context.MODE_PRIVATE)

    fun publicOrigin(): String = prefs.getString(PUBLIC, "").orEmpty()

    fun savePublic(origin: String) {
        prefs.edit().putString(PUBLIC, origin).apply()
    }

    fun server(): String = prefs.getString(SERVER, "").orEmpty()

    fun saveServer(origin: String) {
        prefs.edit().putString(SERVER, origin).apply()
    }

    fun list(): List<HostSession> {
        val raw = prefs.getString(SESSIONS, "[]") ?: "[]"
        val array = JSONArray(raw)
        return buildList {
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val session = item.toSession() ?: continue
                add(session)
            }
        }.sortedByDescending { it.createdAt }
    }

    fun find(id: String): HostSession? = list().find { it.id == id }

    fun add(session: HostSession) {
        val next = listOf(session) + list().filter { it.id != session.id }
        write(next)
    }

    private fun write(sessions: List<HostSession>) {
        val array = JSONArray()
        for (session in sessions) {
            array.put(
                JSONObject()
                    .put("origin", session.origin)
                    .put("id", session.id)
                    .put("shareToken", session.shareToken)
                    .put("stopToken", session.stopToken)
                    .put("createdAt", session.createdAt)
                    .put("reach", session.reach)
                    .put("shareUrl", session.shareUrl)
                    .put("watchUrl", session.watchUrl)
                    .put("stopUrl", session.stopUrl),
            )
        }
        prefs.edit().putString(SESSIONS, array.toString()).apply()
    }

    private fun JSONObject.toSession(): HostSession? {
        val origin = optString("origin")
        val id = optString("id")
        val shareToken = optString("shareToken")
        val stopToken = optString("stopToken")
        if (origin.isBlank() || id.isBlank() || shareToken.isBlank() || stopToken.isBlank()) return null
        return HostSession(
            origin,
            id,
            shareToken,
            stopToken,
            optLong("createdAt"),
            optString("reach").ifBlank { "lan" },
            optString("shareUrl"),
            optString("watchUrl"),
            optString("stopUrl"),
        )
    }

    companion object {
        private const val SERVER = "server"
        private const val PUBLIC = "public-origin"
        private const val SESSIONS = "sessions"
    }
}
