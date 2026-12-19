package dev.liveshare.sharer

import android.annotation.SuppressLint
import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import java.net.Inet4Address
import java.net.Inet6Address

sealed class DiscoveryState {
    data object Searching : DiscoveryState()
    data class Found(val name: String, val origin: String) : DiscoveryState()
    data class Missing(val message: String) : DiscoveryState()
}

/**
 * Finds the LiveShare computer on this Wi-Fi. The service is `_liveshare._tcp`.
 * The origin is the plain HTTP address the app uses. Share links come back from the server.
 */
class ServerDiscovery(
    context: Context,
    private val onState: (DiscoveryState) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val appContext = context.applicationContext
    private val nsd = appContext.getSystemService(NsdManager::class.java)
    private val wifi = appContext.getSystemService(WifiManager::class.java)
    private var lock: WifiManager.MulticastLock? = null
    private var listener: NsdManager.DiscoveryListener? = null
    private var started = false
    private val pending = ArrayDeque<NsdServiceInfo>()
    private var resolving = false
    private var stopped = false
    private var foundName: String? = null
    private val giveUp = Runnable {
        if (stopped) return@Runnable
        onState(DiscoveryState.Missing("LiveShare n'est pas sur ce Wi-Fi. Même Wi-Fi a besoin du même réseau. N'importe où reste disponible."))
    }

    fun start() {
        stop()
        stopped = false
        foundName = null
        onState(DiscoveryState.Searching)
        if (nsd == null) {
            onState(DiscoveryState.Missing("Ce téléphone ne peut pas chercher LiveShare sur le Wi-Fi. N'importe où reste disponible."))
            return
        }
        lock = wifi?.createMulticastLock("liveshare")?.apply {
            setReferenceCounted(false)
            acquire()
        }
        val discovery = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                main.post {
                    onState(DiscoveryState.Missing("Recherche impossible sur ce Wi-Fi. N'importe où reste disponible."))
                }
            }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                if (serviceInfo.serviceType.contains("liveshare")) enqueue(serviceInfo)
            }
            override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                main.post {
                    if (stopped) return@post
                    if (foundName != null && serviceInfo.serviceName != foundName) return@post
                    foundName = null
                    onState(DiscoveryState.Searching)
                    main.removeCallbacks(giveUp)
                    main.postDelayed(giveUp, 8_000)
                }
            }
        }
        listener = discovery
        try {
            nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discovery)
            started = true
        } catch (error: Exception) {
            onState(DiscoveryState.Missing("Recherche impossible sur ce Wi-Fi. N'importe où reste disponible."))
            return
        }
        main.postDelayed(giveUp, 8_000)
    }

    fun stop() {
        stopped = true
        main.removeCallbacks(giveUp)
        val current = listener
        listener = null
        if (started && current != null && nsd != null) {
            try {
                nsd.stopServiceDiscovery(current)
            } catch (_: Exception) {
                // Already stopped.
            }
        }
        started = false
        synchronized(pending) {
            pending.clear()
            resolving = false
        }
        if (lock?.isHeld == true) lock?.release()
        lock = null
    }

    private fun enqueue(info: NsdServiceInfo) {
        synchronized(pending) { pending.add(info) }
        main.post { drain() }
    }

    private fun drain() {
        if (stopped || nsd == null) return
        val next = synchronized(pending) {
            if (resolving) return
            val item = pending.removeFirstOrNull() ?: return
            resolving = true
            item
        }
        resolve(next)
    }

    @Suppress("DEPRECATION")
    private fun resolve(info: NsdServiceInfo) {
        val manager = nsd ?: return
        try {
            manager.resolveService(info, object : NsdManager.ResolveListener {
                override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    synchronized(pending) { resolving = false }
                    main.post { drain() }
                }

                override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                    synchronized(pending) { resolving = false }
                    val origin = serviceOrigin(serviceInfo)
                    if (origin != null && !stopped) {
                        foundName = serviceInfo.serviceName
                        main.removeCallbacks(giveUp)
                        main.post { onState(DiscoveryState.Found(serviceInfo.serviceName, origin)) }
                    }
                    main.post { drain() }
                }
            })
        } catch (_: Exception) {
            synchronized(pending) { resolving = false }
            main.post { drain() }
        }
    }

    companion object {
        const val SERVICE_TYPE = "_liveshare._tcp."
    }
}

@SuppressLint("NewApi")
fun serviceOrigin(info: NsdServiceInfo): String? {
    val newer = if (android.os.Build.VERSION.SDK_INT >= 34) info.hostAddresses else emptyList()
    val addresses = if (newer.isNotEmpty()) newer else listOfNotNull(info.host)
    val ipv4 = addresses.firstOrNull { it is Inet4Address }
    val address = ipv4 ?: addresses.firstOrNull { candidate ->
        candidate !is Inet6Address || !candidate.isLinkLocalAddress
    } ?: return null
    val host = address.hostAddress ?: return null
    if (host.contains("%")) return null
    val formatted = if (address is Inet6Address) "[$host]" else host
    return "http://$formatted:${info.port}"
}
