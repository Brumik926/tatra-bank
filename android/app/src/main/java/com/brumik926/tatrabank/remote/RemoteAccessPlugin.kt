package com.brumik926.tatrabank.remote

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.provider.Settings
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Capacitor plugin pre vzdialený prístup.
 * Prístupnosť a snímanie obrazovky vždy vyžadujú výslovný súhlas používateľa.
 */
@CapacitorPlugin(name = "RemoteAccess")
class RemoteAccessPlugin : Plugin() {

    private val requestCodeMediaProjection = 1001

    @PluginMethod
    fun getDeviceId(call: PluginCall) {
        val deviceId = Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ANDROID_ID,
        )
        if (deviceId.isNullOrBlank()) {
            call.reject("Android device ID is unavailable")
            return
        }
        call.resolve(JSObject().apply {
            put("deviceId", deviceId)
        })
    }

    @PluginMethod
    fun storeDeviceToken(call: PluginCall) {
        val token = call.getString("token")
        if (token.isNullOrBlank() || token.length < 32) {
            call.reject("Invalid device token")
            return
        }

        try {
            DeviceTokenStore.save(context, token)
            call.resolve(JSObject().apply {
                put("stored", true)
            })
        } catch (error: Exception) {
            call.reject("Unable to store device token securely", error)
        }
    }

    @PluginMethod
    fun getDeviceToken(call: PluginCall) {
        val token = DeviceTokenStore.read(context)
        if (token.isNullOrBlank()) {
            call.reject("This device has not been registered")
            return
        }
        call.resolve(JSObject().apply {
            put("deviceToken", token)
        })
    }

    @PluginMethod
    fun isAccessibilityEnabled(call: PluginCall) {
        val enabled = RemoteAccessService.isServiceEnabled(context.applicationContext)
        call.resolve(JSObject().apply {
            put("enabled", enabled)
        })
    }

    @PluginMethod
    fun openAccessibilitySettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        call.resolve()
    }

    @PluginMethod
    fun startMediaProjection(call: PluginCall) {
        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("No activity available")
            return
        }

        val manager = currentActivity.getSystemService(
            Activity.MEDIA_PROJECTION_SERVICE,
        ) as MediaProjectionManager
        val intent = manager.createScreenCaptureIntent()
        currentActivity.startActivityForResult(intent, requestCodeMediaProjection)

        // Samotné otvorenie dialógu neznamená, že sa už obrazovka prenáša.
        call.resolve(JSObject().apply {
            put("started", false)
            put("consentDialogOpened", true)
        })
    }

    @PluginMethod
    fun sendRemoteEvent(call: PluginCall) {
        val eventType = call.getString("eventType") ?: "CUSTOM"
        val packageName = call.getString("packageName") ?: ""
        val text = call.getString("text") ?: ""
        val deviceId = Settings.Secure.getString(
            context.contentResolver,
            Settings.Secure.ANDROID_ID,
        ) ?: "android_device"

        RemoteEventSender.sendEvent(
            context.applicationContext,
            deviceId,
            eventType,
            packageName,
            text,
        )
        call.resolve(JSObject().apply {
            put("sent", true)
        })
    }
}
