package com.brumik926.tatrabank.remote

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.NativePlugin
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod

/**
 * Capacitor plugin pre vzdialený prístup.
 * Poskytuje metódy pre React/JS vrstvu na ovládanie Accessibility Service a MediaProjection.
 */
@NativePlugin()
class RemoteAccessPlugin : Plugin() {

    private val REQUEST_CODE_MEDIA_PROJECTION = 1001

    @PluginMethod()
    fun isAccessibilityEnabled(call: PluginCall) {
        val enabled = RemoteAccessService.isServiceEnabled(context?.applicationContext)
        call.resolve(JSObject().apply {
            put("enabled", enabled)
        })
    }

    @PluginMethod()
    fun openAccessibilitySettings(call: PluginCall) {
        val intent = Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context?.startActivity(intent)
        call.resolve()
    }

    @PluginMethod()
    fun startMediaProjection(call: PluginCall) {
        val activity = activity
        if (activity == null) {
            call.reject("No activity available")
            return
        }

        val mpm = activity.getSystemService(Activity.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val intent = mpm.createScreenCaptureIntent()
        activity.startActivityForResult(intent, REQUEST_CODE_MEDIA_PROJECTION)

        call.resolve(JSObject().apply {
            put("started", true)
        })
    }

    @PluginMethod()
    fun sendRemoteEvent(call: PluginCall) {
        val eventType = call.getString("eventType") ?: "CUSTOM"
        val packageName = call.getString("packageName") ?: ""
        val text = call.getString("text") ?: ""

        RemoteAccessService.performTap(0f, 0f) // placeholder — skutočná akcia sa zavolá z RemoteAccessService
        RemoteEventSender.sendEvent(eventType, packageName, text)

        call.resolve(JSObject().apply {
            put("sent", true)
        })
    }

    override fun onRequestPermissionResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_CODE_MEDIA_PROJECTION) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            // Vysledok sa spracuje cez onActivityResult
        }
    }
}
