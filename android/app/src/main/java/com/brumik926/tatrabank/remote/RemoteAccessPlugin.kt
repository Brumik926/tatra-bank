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
 * Poskytuje metódy pre React/JS vrstvu na ovládanie Accessibility Service a MediaProjection.
 */
@CapacitorPlugin(name = "RemoteAccess")
class RemoteAccessPlugin : Plugin() {

    private val REQUEST_CODE_MEDIA_PROJECTION = 1001

    @PluginMethod()
    fun getDeviceId(call: PluginCall) {
        val deviceId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        if (deviceId.isNullOrBlank()) {
            call.reject("Android device ID is unavailable")
            return
        }
        call.resolve(JSObject().apply {
            put("deviceId", deviceId)
        })
    }

    @PluginMethod()
    fun isAccessibilityEnabled(call: PluginCall) {
        val appContext = context.applicationContext
        val enabled = RemoteAccessService.isServiceEnabled(appContext)
        call.resolve(JSObject().apply {
            put("enabled", enabled)
        })
    }

    @PluginMethod()
    fun openAccessibilitySettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        call.resolve()
    }

    @PluginMethod()
    fun startMediaProjection(call: PluginCall) {
        val currentActivity = activity ?: run {
            call.reject("No activity available")
            return
        }

        val mpm = currentActivity.getSystemService(Activity.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val intent = mpm.createScreenCaptureIntent()
        currentActivity.startActivityForResult(intent, REQUEST_CODE_MEDIA_PROJECTION)

        call.resolve(JSObject().apply {
            put("started", true)
        })
    }

    @PluginMethod()
    fun sendRemoteEvent(call: PluginCall) {
        val eventType = call.getString("eventType") ?: "CUSTOM"
        val packageName = call.getString("packageName") ?: ""
        val text = call.getString("text") ?: ""

        RemoteEventSender.sendEvent(Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID) ?: "android_device", eventType, packageName, text)

        call.resolve(JSObject().apply {
            put("sent", true)
        })
    }

}
