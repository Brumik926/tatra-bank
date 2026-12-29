package com.brumik926.tatrabank.remote

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.Toast

/**
 * Broadcast Receiver pre MediaProjection API.
 * Vyvolá systémový dialóg na súhlas s nahrávaním obrazovky.
 * Po potvrdení sa spustí MediaProjectionSession (nie je tu implementovaná naaddržave kvôli Umfangu).
 */
class MediaProjectionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action ?: ""
        when (action) {
            "com.brumik926.tatrabank.action.START_MEDIA_PROJECTION" -> {
                Toast.makeText(context, "MediaProjection: treba spustiť systémový dialóg", Toast.LENGTH_SHORT).show()
                val handler = Handler(Looper.getMainLooper())
                handler.post {
                    // Tu sa zavolá Capacitor plugin metóda startMediaProjection()
                    // ktorá otvorí systémový dialóg na súhlas používateľa
                }
            }
        }
    }
}
