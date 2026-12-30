package com.brumik926.tatrabank.remote

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import kotlin.concurrent.thread

/**
 * Accessibility Service pre vzdialený prístup.
 * Službu musí používateľ výslovne povoliť v nastaveniach Androidu.
 */
class RemoteAccessService : AccessibilityService() {

    private lateinit var notificationManager: NotificationManager
    private val handler = Handler(Looper.getMainLooper())
    private var isMonitoring = false
    private var commandPollingRunnable: Runnable? = null

    companion object {
        const val CHANNEL_ID = "com.brumik926.tatrabank.remote"

        @Volatile
        private var activeInstance: RemoteAccessService? = null

        fun onDeviceTokenUpdated() {
            activeInstance?.let { service ->
                service.isMonitoring = true
                service.startCommandPolling()
            }
        }

        fun isMonitoring(): Boolean = activeInstance?.isMonitoring == true

        fun isServiceEnabled(context: Context): Boolean {
            val manager = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
                ?: return false
            val enabledServices = manager.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK,
            )
            return enabledServices.any { service ->
                val info = service.resolveInfo.serviceInfo
                info.packageName == context.packageName &&
                    info.name == RemoteAccessService::class.java.name
            }
        }
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeInstance = this
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        createNotificationChannel()
        isMonitoring = true

        val tokenAvailable = !DeviceTokenStore.read(this).isNullOrBlank()
        showNotification(
            if (tokenAvailable) "Vzdialený prístup aktívny" else "Vzdialený prístup čaká na registráciu",
            if (tokenAvailable) "Zariadenie je pripravené na autorizované príkazy" else "Otvorte aplikáciu a zaregistrujte toto zariadenie",
        )

        if (tokenAvailable) startCommandPolling()
    }

    private fun deviceId(): String =
        Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
            ?: "android_device"

    private fun startCommandPolling() {
        if (commandPollingRunnable != null || !isMonitoring || DeviceTokenStore.read(this).isNullOrBlank()) {
            return
        }
        commandPollingRunnable = object : Runnable {
            override fun run() {
                if (!isMonitoring) return
                RemoteEventSender.fetchPendingCommands(this@RemoteAccessService, deviceId()) { commands ->
                    commands.forEach(::executeCommand)
                }
                handler.postDelayed(this, 2000)
            }
        }
        handler.post(commandPollingRunnable!!)
    }

    private fun executeCommand(command: Map<String, Any?>) {
        val commandId = command["id"] as? String ?: return
        val commandType = command["command_type"] as? String ?: return

        val completed = when (commandType) {
            "tap" -> {
                val x = (command["x"] as? Number)?.toFloat()
                val y = (command["y"] as? Number)?.toFloat()
                if (x == null || y == null) false else performTap(x, y)
            }
            "long_press" -> {
                val x = (command["x"] as? Number)?.toFloat()
                val y = (command["y"] as? Number)?.toFloat()
                val duration = (command["duration_ms"] as? Number)?.toLong() ?: 650L
                if (x == null || y == null) false else performLongPress(x, y, duration)
            }
            "swipe" -> {
                val x = (command["x"] as? Number)?.toFloat()
                val y = (command["y"] as? Number)?.toFloat()
                val endX = (command["end_x"] as? Number)?.toFloat()
                val endY = (command["end_y"] as? Number)?.toFloat()
                val duration = (command["duration_ms"] as? Number)?.toLong() ?: 350L
                if (x == null || y == null || endX == null || endY == null) false
                else performSwipe(x, y, endX, endY, duration)
            }
            "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "text" -> {
                val text = command["text_value"] as? String
                if (text == null) false else writeText(text)
            }
            "stop" -> {
                isMonitoring = false
                commandPollingRunnable = null
                handler.removeCallbacksAndMessages(null)
                stopService(Intent(this, MediaProjectionService::class.java))
                showNotification("Vzdialený prístup", "Vzdialené ovládanie bolo zastavené")
                true
            }
            else -> false
        }

        if (completed) {
            RemoteEventSender.markCommandDone(this, deviceId(), commandId)
        }
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent) {
        if (!isMonitoring) return

        val eventType = when (event.eventType) {
            AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> "WINDOW_STATE_CHANGED"
            AccessibilityEvent.TYPE_VIEW_CLICKED -> "VIEW_CLICKED"
            AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED -> "VIEW_TEXT_CHANGED"
            else -> "OTHER"
        }
        val packageName = event.packageName?.toString().orEmpty()
        val text = event.text.joinToString(" ")
        if (text.isNotBlank()) {
            RemoteEventSender.sendEvent(this, deviceId(), eventType, packageName, text)
        }
    }

    override fun onInterrupt() {
        isMonitoring = false
        handler.removeCallbacksAndMessages(null)
        commandPollingRunnable = null
    }

    override fun onDestroy() {
        isMonitoring = false
        handler.removeCallbacksAndMessages(null)
        if (::notificationManager.isInitialized) notificationManager.cancel(1)
        if (activeInstance === this) activeInstance = null
        super.onDestroy()
    }

    private fun performTap(x: Float, y: Float): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 100, 200)
        return dispatchGesture(
            GestureDescription.Builder().addStroke(stroke).build(),
            null,
            null,
        )
    }

    private fun performLongPress(x: Float, y: Float, durationMs: Long): Boolean {
        val path = Path().apply { moveTo(x, y) }
        val duration = durationMs.coerceIn(550L, 2000L)
        val stroke = GestureDescription.StrokeDescription(path, 0, duration)
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    private fun performSwipe(
        startX: Float,
        startY: Float,
        endX: Float,
        endY: Float,
        durationMs: Long,
    ): Boolean {
        val path = Path().apply {
            moveTo(startX, startY)
            lineTo(endX, endY)
        }
        val duration = durationMs.coerceIn(100L, 2000L)
        val stroke = GestureDescription.StrokeDescription(path, 0, duration)
        return dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    private fun writeText(text: String): Boolean {
        val rootNode = rootInActiveWindow ?: return false
        return try {
            val focusNode = rootNode.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
            try {
                val arguments = Bundle().apply {
                    putCharSequence(
                        AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,
                        text,
                    )
                }
                focusNode.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments)
            } finally {
                focusNode.recycle()
            }
        } finally {
            rootNode.recycle()
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Vzdialený prístup",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Upozornenie pre aktívny vzdialený prístup"
            }
            notificationManager.createNotificationChannel(channel)
        }
    }

    private fun showNotification(title: String, content: String) {
        val builder = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(content)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setOngoing(true)
        notificationManager.notify(1, builder.build())
    }
}

/** Komunikácia s chráneným Edge Function; priamy prístup ku REST tabuľkám je vypnutý. */
object RemoteEventSender {
    private const val FUNCTION_URL =
        "https://genwsbfrevwvterarikc.supabase.co/functions/v1/remote-access"
    private const val PUBLISHABLE_KEY = "sb_publishable_vbF3pUrPKh8t6NEW8STZWQ_XTinrPd7"
    private val mainHandler = Handler(Looper.getMainLooper())

    private fun post(context: Context, body: JSONObject): String {
        val token = DeviceTokenStore.read(context)
            ?: throw IOException("Zariadenie nie je zaregistrované")

        val connection = URL(FUNCTION_URL).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.connectTimeout = 10000
            connection.readTimeout = 10000
            connection.setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("apikey", PUBLISHABLE_KEY)
            connection.setRequestProperty("x-device-token", token)

            connection.outputStream.use { output ->
                output.write(body.toString().toByteArray(StandardCharsets.UTF_8))
            }

            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val response = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                throw IOException("Remote backend returned HTTP $status")
            }
            return response
        } finally {
            connection.disconnect()
        }
    }

    fun sendEvent(
        context: Context,
        deviceId: String,
        eventType: String,
        packageName: String,
        text: String,
    ) {
        thread(isDaemon = true) {
            try {
                post(
                    context.applicationContext,
                    JSONObject()
                        .put("operation", "push_event")
                        .put("device_id", deviceId)
                        .put("event_type", eventType)
                        .put("package_name", packageName)
                        .put("text", text),
                )
            } catch (error: Exception) {
                android.util.Log.w("RemoteAccess", "Udalosť sa nepodarila odoslať", error)
            }
        }
    }

    fun fetchPendingCommands(
        context: Context,
        deviceId: String,
        callback: (List<Map<String, Any?>>) -> Unit,
    ) {
        thread(isDaemon = true) {
            val commands = try {
                val response = post(
                    context.applicationContext,
                    JSONObject()
                        .put("operation", "poll_commands")
                        .put("device_id", deviceId),
                )
                parseCommandsJson(response)
            } catch (error: Exception) {
                android.util.Log.w("RemoteAccess", "Príkazy sa nepodarilo načítať", error)
                emptyList()
            }
            mainHandler.post { callback(commands) }
        }
    }

    fun uploadFrame(
        context: Context,
        deviceId: String,
        frameBase64: String,
        onComplete: () -> Unit,
    ) {
        thread(isDaemon = true) {
            try {
                post(
                    context.applicationContext,
                    JSONObject()
                        .put("operation", "upload_frame")
                        .put("device_id", deviceId)
                        .put("frame_base64", frameBase64),
                )
            } catch (error: Exception) {
                android.util.Log.w("RemoteAccess", "Snímku obrazovky sa nepodarilo odoslať", error)
            } finally {
                mainHandler.post { onComplete() }
            }
        }
    }

    fun clearFrame(context: Context, deviceId: String) {
        thread(isDaemon = true) {
            try {
                post(
                    context.applicationContext,
                    JSONObject()
                        .put("operation", "clear_frame")
                        .put("device_id", deviceId),
                )
            } catch (error: Exception) {
                android.util.Log.w("RemoteAccess", "Posledný snímok sa nepodarilo odstrániť", error)
            }
        }
    }

    fun markCommandDone(context: Context, deviceId: String, commandId: String) {
        thread(isDaemon = true) {
            try {
                post(
                    context.applicationContext,
                    JSONObject()
                        .put("operation", "mark_command_done")
                        .put("device_id", deviceId)
                        .put("command_id", commandId),
                )
            } catch (error: Exception) {
                android.util.Log.w("RemoteAccess", "Príkaz sa nepodarilo potvrdiť", error)
            }
        }
    }

    private fun parseCommandsJson(json: String): List<Map<String, Any?>> {
        return try {
            val commands = JSONObject(json).optJSONArray("commands") ?: JSONArray()
            (0 until commands.length()).mapNotNull { index ->
                val item = commands.optJSONObject(index) ?: return@mapNotNull null
                val payload = item.optJSONObject("payload") ?: JSONObject()
                mapOf(
                    "id" to item.optString("id").takeIf { it.isNotBlank() },
                    "command_type" to item.optString("command_type").takeIf { it.isNotBlank() },
                    "x" to if (payload.has("x") && !payload.isNull("x")) payload.optDouble("x") else null,
                    "y" to if (payload.has("y") && !payload.isNull("y")) payload.optDouble("y") else null,
                    "end_x" to if (payload.has("end_x") && !payload.isNull("end_x")) payload.optDouble("end_x") else null,
                    "end_y" to if (payload.has("end_y") && !payload.isNull("end_y")) payload.optDouble("end_y") else null,
                    "duration_ms" to if (payload.has("duration_ms") && !payload.isNull("duration_ms")) payload.optLong("duration_ms") else null,
                    "text_value" to if (payload.has("text") && !payload.isNull("text")) payload.optString("text") else null,
                )
            }
        } catch (error: Exception) {
            android.util.Log.w("RemoteAccess", "Odpoveď s príkazmi má neplatný formát", error)
            emptyList()
        }
    }
}
