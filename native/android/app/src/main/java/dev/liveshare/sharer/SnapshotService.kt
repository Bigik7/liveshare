package dev.liveshare.sharer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.DisplayMetrics
import android.view.WindowManager
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Sends a JPEG of this phone's screen every few seconds.
 * The system consent dialog runs once. The foreground notification stays up
 * so Android keeps the capture going after the app is left.
 */
class SnapshotService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val client = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build()
    private val uploading = AtomicBoolean(false)
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var origin = ""
    private var sessionId = ""
    private var token = ""
    private var intervalMs = 2_000L
    private var running = false

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            captureOnce()
            handler.postDelayed(this, intervalMs)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSharing()
            return START_NOT_STICKY
        }
        val resultCode = intent?.getIntExtra(EXTRA_RESULT, 0) ?: 0
        val resultData = intent?.parcelableIntent(EXTRA_DATA)
        origin = intent?.getStringExtra(EXTRA_ORIGIN).orEmpty()
        sessionId = intent?.getStringExtra(EXTRA_ID).orEmpty()
        token = intent?.getStringExtra(EXTRA_TOKEN).orEmpty()
        intervalMs = intent?.getLongExtra(EXTRA_INTERVAL, 2_000L) ?: 2_000L
        if (resultData == null || origin.isBlank() || sessionId.isBlank() || token.isBlank()) {
            stopSharing()
            return START_NOT_STICKY
        }
        startInForeground()
        if (projection == null) {
            val manager = getSystemService(MediaProjectionManager::class.java)
            projection = manager.getMediaProjection(resultCode, resultData)
            if (projection == null) {
                stopSharing()
                return START_NOT_STICKY
            }
            projection?.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() {
                    stopSharing()
                }
            }, handler)
            openDisplay()
        }
        running = true
        handler.removeCallbacks(tick)
        handler.post(tick)
        return START_STICKY
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacks(tick)
        display?.release()
        reader?.close()
        projection?.stop()
        display = null
        reader = null
        projection = null
        super.onDestroy()
    }

    private fun openDisplay() {
        val metrics = DisplayMetrics()
        val window = getSystemService(WindowManager::class.java)
        @Suppress("DEPRECATION")
        window.defaultDisplay.getRealMetrics(metrics)
        val (width, height) = fit(metrics.widthPixels, metrics.heightPixels)
        val imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        reader = imageReader
        display = projection?.createVirtualDisplay(
            "liveshare",
            width,
            height,
            metrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            imageReader.surface,
            null,
            handler,
        )
    }

    private fun captureOnce() {
        val image = try {
            reader?.acquireLatestImage()
        } catch (_: Exception) {
            null
        } ?: return
        val jpeg = try {
            jpeg(image)
        } catch (_: Exception) {
            null
        } finally {
            image.close()
        } ?: return
        if (!uploading.compareAndSet(false, true)) return
        Thread {
            try {
                val ended = upload(jpeg)
                if (ended) handler.post { stopSharing() }
            } finally {
                uploading.set(false)
            }
        }.start()
    }

    private fun upload(jpeg: ByteArray): Boolean {
        val url = "$origin/api/sessions/$sessionId/frames?t=$token"
        val request = Request.Builder()
            .url(url)
            .post(jpeg.toRequestBody("image/jpeg".toMediaType()))
            .build()
        return try {
            client.newCall(request).execute().use { response ->
                notify(if (response.isSuccessful) "Capture envoyée" else "Nouvel essai")
                response.code == 409 || response.code == 404
            }
        } catch (_: Exception) {
            notify("Hors ligne, nouvel essai")
            false
        }
    }

    private fun startInForeground() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL, "Captures", NotificationManager.IMPORTANCE_LOW)
            manager.createNotificationChannel(channel)
        }
        val notification = notification("Capture toutes les ${intervalMs / 1000} s")
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun notify(text: String) {
        val manager = getSystemService(NotificationManager::class.java)
        manager.notify(NOTIFICATION_ID, notification(text))
    }

    private fun notification(text: String): Notification {
        val stop = PendingIntent.getService(
            this,
            1,
            Intent(this, SnapshotService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            Notification.Builder(this, CHANNEL)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        @Suppress("DEPRECATION")
        val action = Notification.Action(0, "Arrêter", stop)
        return builder
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("LiveShare")
            .setContentText(text)
            .setOngoing(true)
            .addAction(action)
            .build()
    }

    private fun stopSharing() {
        running = false
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun Intent.parcelableIntent(name: String): Intent? {
        return if (Build.VERSION.SDK_INT >= 33) {
            getParcelableExtra(name, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            getParcelableExtra(name)
        }
    }

    companion object {
        const val ACTION_STOP = "dev.liveshare.sharer.STOP"
        private const val CHANNEL = "captures"
        private const val NOTIFICATION_ID = 7
        private const val EXTRA_RESULT = "resultCode"
        private const val EXTRA_DATA = "resultData"
        private const val EXTRA_ORIGIN = "origin"
        private const val EXTRA_ID = "sessionId"
        private const val EXTRA_TOKEN = "token"
        private const val EXTRA_INTERVAL = "intervalMs"

        fun intent(context: Context, target: ShareTarget, intervalMs: Long, resultCode: Int, data: Intent): Intent =
            Intent(context, SnapshotService::class.java)
                .putExtra(EXTRA_ORIGIN, target.origin)
                .putExtra(EXTRA_ID, target.id)
                .putExtra(EXTRA_TOKEN, target.token)
                .putExtra(EXTRA_INTERVAL, intervalMs)
                .putExtra(EXTRA_RESULT, resultCode)
                .putExtra(EXTRA_DATA, data)

        private fun fit(srcW: Int, srcH: Int): Pair<Int, Int> {
            val scale = minOf(1f, 1280f / srcW.coerceAtLeast(1))
            var width = ((srcW * scale).toInt() and 1.inv())
            var height = ((srcH * scale).toInt() and 1.inv())
            if (width < 2) width = 2
            if (height < 2) height = 2
            return width to height
        }
    }
}

private fun jpeg(image: Image): ByteArray {
    val plane = image.planes[0]
    val buffer = plane.buffer
    val pixelStride = plane.pixelStride
    val rowStride = plane.rowStride
    val rowPadding = rowStride - pixelStride * image.width
    val wide = Bitmap.createBitmap(
        image.width + rowPadding / pixelStride.coerceAtLeast(1),
        image.height,
        Bitmap.Config.ARGB_8888,
    )
    wide.copyPixelsFromBuffer(buffer)
    val cropped = if (wide.width == image.width) wide else Bitmap.createBitmap(wide, 0, 0, image.width, image.height)
    val out = ByteArrayOutputStream()
    cropped.compress(Bitmap.CompressFormat.JPEG, 70, out)
    if (cropped != wide) cropped.recycle()
    wide.recycle()
    return out.toByteArray()
}
