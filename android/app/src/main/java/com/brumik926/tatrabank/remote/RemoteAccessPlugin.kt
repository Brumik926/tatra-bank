package com.brumik926.tatrabank.remote

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Capacitor plugin pre vzdialený prístup.
 * Prístupnosť a snímanie obrazovky vždy vyžadujú výslovný súhlas používateľa.
 */
@CapacitorPlugin(name = "RemoteAccess")
class RemoteAccessPlugin : Plugin() {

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
            RemoteAccessService.onDeviceTokenUpdated()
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
        call.resolve(JSObject().apply {
            put("deviceToken", token ?: "")
        })
    }

    @PluginMethod
    fun isAccessibilityEnabled(call: PluginCall) {
        val enabled = RemoteAccessService.isServiceEnabled(context.applicationContext)
        call.resolve(JSObject().apply {
            put("enabled", enabled)
            put("monitoring", RemoteAccessService.isMonitoring())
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
        if (!RemoteAccessService.isServiceEnabled(context)) {
            call.reject("Enable the remote accessibility service before screen sharing")
            return
        }

        val manager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        startActivityForResult(
            call,
            manager.createScreenCaptureIntent(),
            "handleMediaProjectionResult",
        )
    }

    @ActivityCallback
    private fun handleMediaProjectionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return

        val resultData = result.data
        if (result.resultCode != Activity.RESULT_OK || resultData == null) {
            call.resolve(JSObject().apply {
                put("started", false)
                put("consentGranted", false)
            })
            return
        }

        val serviceIntent = Intent(context, MediaProjectionService::class.java).apply {
            putExtra(MediaProjectionService.EXTRA_RESULT_CODE, result.resultCode)
            putExtra(MediaProjectionService.EXTRA_RESULT_DATA, resultData)
        }

        try {
            ContextCompat.startForegroundService(context, serviceIntent)
            call.resolve(JSObject().apply {
                put("started", true)
                put("consentGranted", true)
            })
        } catch (error: Exception) {
            call.reject("Unable to start screen sharing service", error)
        }
    }

    @PluginMethod
    fun stopMediaProjection(call: PluginCall) {
        val stopped = context.stopService(
            Intent(context, MediaProjectionService::class.java),
        )
        call.resolve(JSObject().apply {
            put("stopped", stopped)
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
