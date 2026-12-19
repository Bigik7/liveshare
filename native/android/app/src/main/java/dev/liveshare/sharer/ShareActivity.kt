package dev.liveshare.sharer

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/** Paste a share link and send screenshots from this phone. */
class ShareActivity : AppCompatActivity() {
    private var intervalMs = 2_000L
    private var pending: ShareTarget? = null

    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val target = pending
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null || target == null) {
            status("Le partage d'écran a été annulé.")
            return@registerForActivityResult
        }
        ContextCompat.startForegroundService(this, SnapshotService.intent(this, target, intervalMs, result.resultCode, data))
        status("Capture en cours, toutes les ${intervalMs / 1000} s. La notification reste affichée.")
    }

    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        launchProjection()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_share)
        val field = findViewById<EditText>(R.id.share_link)
        intent.getStringExtra(EXTRA_LINK)?.let { field.setText(it) }
        val choices = listOf(
            R.id.every_1 to 1_000L,
            R.id.every_2 to 2_000L,
            R.id.every_5 to 5_000L,
            R.id.every_10 to 10_000L,
        )
        for ((id, value) in choices) {
            findViewById<Button>(id).setOnClickListener {
                intervalMs = value
                status("Toutes les ${value / 1000} s.")
            }
        }
        findViewById<Button>(R.id.start_share).setOnClickListener { begin(field.text.toString()) }
        findViewById<Button>(R.id.stop_share).setOnClickListener {
            startService(Intent(this, SnapshotService::class.java).setAction(SnapshotService.ACTION_STOP))
            status("Arrêt demandé.")
        }
    }

    private fun begin(raw: String) {
        val target = parseShareLink(raw)
        if (target == null) {
            status("Ce n'est pas un lien de partage LiveShare.")
            return
        }
        pending = target
        if (Build.VERSION.SDK_INT >= 33) {
            notifications.launch(android.Manifest.permission.POST_NOTIFICATIONS)
        } else {
            launchProjection()
        }
    }

    private fun launchProjection() {
        val manager = getSystemService(MediaProjectionManager::class.java)
        projection.launch(manager.createScreenCaptureIntent())
    }

    private fun status(text: String) {
        findViewById<TextView>(R.id.share_status).text = text
    }

    companion object {
        private const val EXTRA_LINK = "link"

        fun intent(context: Context, link: String? = null): Intent =
            Intent(context, ShareActivity::class.java).putExtra(EXTRA_LINK, link)
    }
}
