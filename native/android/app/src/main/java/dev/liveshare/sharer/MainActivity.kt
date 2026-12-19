package dev.liveshare.sharer

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/** Host console, plus a door into sharing this phone. Anywhere does not wait for Wi-Fi discovery. */
class MainActivity : AppCompatActivity() {
    private lateinit var sessions: HostSessions
    private lateinit var discoveryStatus: TextView
    private lateinit var actionStatus: TextView
    private lateinit var listView: LinearLayout
    private lateinit var publicField: EditText
    private lateinit var sameButton: Button
    private lateinit var anywhereButton: Button
    private lateinit var againButton: Button
    private lateinit var discovery: ServerDiscovery
    private val api = SessionApi()
    private var serverOrigin: String? = null
    private var creating = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        sessions = HostSessions(this)
        discoveryStatus = findViewById(R.id.discovery)
        actionStatus = findViewById(R.id.status)
        listView = findViewById(R.id.sessions)
        publicField = findViewById(R.id.public_origin)
        sameButton = findViewById(R.id.same_network)
        anywhereButton = findViewById(R.id.anywhere)
        againButton = findViewById(R.id.again)
        publicField.setText(sessions.publicOrigin())
        sameButton.setOnClickListener { createLan() }
        anywhereButton.setOnClickListener { createAnywhere() }
        againButton.setOnClickListener { discovery.start() }
        findViewById<Button>(R.id.save_public).setOnClickListener { savePublic() }
        findViewById<Button>(R.id.share_mine).setOnClickListener {
            startActivity(ShareActivity.intent(this))
        }
        discovery = ServerDiscovery(this, ::onDiscovery)
        rememberFromIntent(intent)
        setBusy(false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        rememberFromIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        renderList(emptyMap())
        refreshStatuses()
        discovery.start()
    }

    override fun onStop() {
        discovery.stop()
        super.onStop()
    }

    private fun onDiscovery(state: DiscoveryState) {
        if (isDestroyed) return
        when (state) {
            DiscoveryState.Searching -> {
                serverOrigin = null
                discoveryStatus.text = "Recherche de LiveShare sur ce Wi-Fi…"
                againButton.visibility = View.GONE
            }
            is DiscoveryState.Found -> {
                serverOrigin = state.origin
                discoveryStatus.text = "Trouvé · ${state.name}"
                againButton.visibility = View.GONE
                rememberPublicFrom(state.origin)
            }
            is DiscoveryState.Missing -> {
                serverOrigin = null
                discoveryStatus.text = state.message
                againButton.visibility = View.VISIBLE
            }
        }
        setBusy(creating)
    }

    private fun createLan() {
        val origin = serverOrigin
        if (origin == null) {
            actionStatus.text = "Même Wi-Fi attend que l'ordinateur soit trouvé sur ce réseau."
            return
        }
        create(origin, "lan", "Création du lien Même Wi-Fi…")
    }

    private fun createAnywhere() {
        val origin = sessions.publicOrigin().ifBlank { null }
        if (origin == null) {
            actionStatus.text = "Collez l'adresse publique affichée sur l'ordinateur, puis Enregistrer."
            publicField.requestFocus()
            return
        }
        create(origin, "public", "Création du lien public…")
    }

    private fun savePublic() {
        val origin = normalizeServer(publicField.text.toString())
        if (origin == null) {
            actionStatus.text = "L'adresse doit commencer par https://."
            return
        }
        sessions.savePublic(origin)
        publicField.setText(origin)
        actionStatus.text = "Adresse enregistrée. N'importe où l'utilisera, même hors Wi-Fi."
    }

    private fun rememberFromIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "liveshare" || data.host != "host") return
        val origin = normalizeServer(data.getQueryParameter("origin") ?: return) ?: return
        sessions.savePublic(origin)
        if (::publicField.isInitialized) publicField.setText(origin)
    }

    private fun rememberPublicFrom(origin: String) {
        Thread {
            val found = runCatching { api.publicOrigin(origin) }.getOrNull() ?: return@Thread
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                sessions.savePublic(found)
                if (publicField.text.isNullOrBlank()) publicField.setText(found)
            }
        }.start()
    }

    private fun create(origin: String, reach: String, progress: String) {
        creating = true
        setBusy(true)
        actionStatus.text = progress
        Thread {
            val result = runCatching { api.create(origin, reach) }
            runOnUiThread {
                creating = false
                setBusy(false)
                result.onSuccess { created ->
                    sessions.add(created)
                    actionStatus.text = ""
                    startActivity(SessionActivity.intent(this, created.id))
                }.onFailure { error ->
                    actionStatus.text = error.message ?: "LiveShare ne répond pas."
                }
            }
        }.start()
    }

    private fun setBusy(busy: Boolean) {
        sameButton.isEnabled = serverOrigin != null && !busy
        anywhereButton.isEnabled = !busy
    }

    private fun refreshStatuses() {
        val current = sessions.list()
        if (current.isEmpty()) return
        Thread {
            val labels = current.associate { session ->
                session.id to runCatching { api.status(session).label() }.getOrDefault("Offline")
            }
            runOnUiThread {
                if (!isDestroyed) renderList(labels)
            }
        }.start()
    }

    private fun renderList(labels: Map<String, String>) {
        listView.removeAllViews()
        val current = sessions.list()
        if (current.isEmpty()) {
            listView.addView(TextView(this).apply {
                text = "Aucune session."
                setTextColor(0xFFC4BAAB.toInt())
                textSize = 16f
            })
            return
        }
        for (session in current) {
            val row = TextView(this).apply {
                val label = labels[session.id] ?: "…"
                val where = if (session.reach == "public") "N'importe où" else "Même Wi-Fi"
                text = "${session.id} · $where\n$label"
                textSize = 18f
                setPadding(0, 28, 0, 28)
                setOnClickListener {
                    startActivity(SessionActivity.intent(this@MainActivity, session.id))
                }
            }
            listView.addView(row)
        }
    }
}
