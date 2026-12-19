package dev.liveshare.sharer

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class SessionActivity : AppCompatActivity() {
    private lateinit var sessions: HostSessions
    private lateinit var session: HostSession
    private lateinit var statusView: TextView
    private val api = SessionApi()
    private val handler = Handler(Looper.getMainLooper())
    private var polling = false
    private val poll = object : Runnable {
        override fun run() {
            if (!polling) return
            refresh()
            handler.postDelayed(this, 2000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        sessions = HostSessions(this)
        val id = intent.getStringExtra(EXTRA_ID)
        val found = id?.let { sessions.find(it) }
        if (found == null) {
            finish()
            return
        }
        session = found
        setContentView(R.layout.activity_session)
        findViewById<TextView>(R.id.session_id).text = session.id
        findViewById<TextView>(R.id.reach_note).text = session.reachNote()
        statusView = findViewById(R.id.session_status)
        val links = session.links()
        findViewById<TextView>(R.id.share_url).text = links.share
        findViewById<TextView>(R.id.watch_url).text = links.watch
        findViewById<TextView>(R.id.stop_url).text = links.stop
        findViewById<Button>(R.id.copy_share).setOnClickListener { copy(links.share, "Share link copied.") }
        findViewById<Button>(R.id.send_share).setOnClickListener { send(links.share) }
        findViewById<Button>(R.id.copy_watch).setOnClickListener { copy(links.watch, "Watch link copied.") }
        findViewById<Button>(R.id.copy_stop).setOnClickListener { copy(links.stop, "Stop link copied.") }
        findViewById<Button>(R.id.end).setOnClickListener { endSession() }
        statusView.text = "Checking…"
    }

    override fun onStart() {
        super.onStart()
        polling = true
        handler.post(poll)
    }

    override fun onStop() {
        polling = false
        handler.removeCallbacks(poll)
        super.onStop()
    }

    private fun refresh() {
        Thread {
            val result = runCatching { api.status(session) }
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                statusView.text = result.getOrNull()?.label()
                    ?: (result.exceptionOrNull()?.message ?: "Couldn't reach the server.")
            }
        }.start()
    }

    private fun endSession() {
        findViewById<Button>(R.id.end).isEnabled = false
        statusView.text = "Ending…"
        Thread {
            val result = runCatching { api.stop(session) }
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                if (result.isSuccess) {
                    statusView.text = "Ended"
                } else {
                    findViewById<Button>(R.id.end).isEnabled = true
                    statusView.text = result.exceptionOrNull()?.message ?: "Couldn't stop the session."
                }
            }
        }.start()
    }

    private fun copy(text: String, confirmation: String) {
        val clipboard = getSystemService(ClipboardManager::class.java)
        clipboard.setPrimaryClip(ClipData.newPlainText("LiveShare", text))
        statusView.text = confirmation
    }

    private fun send(text: String) {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        startActivity(Intent.createChooser(send, "Send share link"))
    }

    companion object {
        private const val EXTRA_ID = "sessionId"

        fun intent(activity: AppCompatActivity, id: String): Intent =
            Intent(activity, SessionActivity::class.java).putExtra(EXTRA_ID, id)
    }
}
