package dev.liveshare.sharer

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** HTTP session API. The phone does not open a WebRTC connection or capture the screen. */
class SessionApi {
    private val client = OkHttpClient.Builder()
        .callTimeout(60, TimeUnit.SECONDS)
        .build()

    fun publicOrigin(serverOrigin: String): String? {
        val request = Request.Builder()
            .url("${serverOrigin.trimEnd('/')}/api/config")
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) return null
            val json = JSONObject(response.body?.string().orEmpty())
            val value = json.optString("publicOrigin")
            if (!value.startsWith("http")) return null
            return value.trimEnd('/')
        }
    }

    fun create(serverOrigin: String, reach: String): HostSession {
        val payload = JSONObject().put("reach", reach).toString()
            .toRequestBody("application/json".toMediaType())
        val request = Request.Builder()
            .url("${serverOrigin.trimEnd('/')}/api/sessions")
            .post(payload)
            .build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) error(message(text, "Couldn't create a session."))
            val json = JSONObject(text)
            val links = json.optJSONObject("links") ?: error("The server didn't return a link. Update LiveShare on the computer.")
            return HostSession(
                origin = json.optString("origin").ifBlank { serverOrigin.trimEnd('/') },
                id = json.getString("id"),
                shareToken = json.getString("shareToken"),
                stopToken = json.getString("stopToken"),
                createdAt = System.currentTimeMillis(),
                reach = reach,
                shareUrl = links.getString("share"),
                watchUrl = links.getString("watch"),
                stopUrl = links.getString("stop"),
            )
        }
    }

    fun status(session: HostSession): SessionSnapshot {
        val request = Request.Builder()
            .url("${session.origin}/api/sessions/${session.id}")
            .build()
        client.newCall(request).execute().use { response ->
            if (response.code == 404) {
                return SessionSnapshot(true, true, null, false, false, 0)
            }
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) error(message(text, "Couldn't read the session."))
            val json = JSONObject(text)
            return SessionSnapshot(
                missing = false,
                stopped = json.optBoolean("stopped"),
                stopReason = json.optString("stopReason").ifEmpty { null },
                sharerOnline = json.optBoolean("sharerOnline"),
                live = json.optBoolean("live"),
                viewerCount = json.optInt("viewerCount"),
            )
        }
    }

    fun stop(session: HostSession) {
        val body = JSONObject().put("token", session.stopToken).toString()
            .toRequestBody("application/json".toMediaType())
        val request = Request.Builder()
            .url("${session.origin}/api/sessions/${session.id}/stop")
            .post(body)
            .build()
        client.newCall(request).execute().use { response ->
            if (response.isSuccessful) return
            val text = response.body?.string().orEmpty()
            error(message(text, "Couldn't stop the session."))
        }
    }

    private fun message(text: String, fallback: String): String =
        runCatching { JSONObject(text).optString("message") }.getOrNull()?.ifBlank { null } ?: fallback
}
