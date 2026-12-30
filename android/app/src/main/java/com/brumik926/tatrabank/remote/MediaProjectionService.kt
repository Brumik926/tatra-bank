package com.brumik926.tatrabank.remote

import android.app.Activity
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
import android.os.HandlerThread
import android.os.IBinder
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.view.WindowManager
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Snímanie obrazovky je možné iba po výslovnom systémovom súhlase Androidu.
 * Počas prenosu je zobrazené trvalé systémové upozornenie s možnosťou zastavenia.
 */
class MediaProjectionService : Service() {

    companion object {
        const val ACTION_STOP = "com.brumik926.tatrabank.action.STOP_MEDIA_PROJECTION"
        const val EXTRA_RESULT_CODE = "projection_result_code"
        const val EXTRA_RESULT_DATA = "projection_result_data"
        private const val CHANNEL_ID = "com.brumik926.tatrabank.screen_share"
        private const val NOTIFICATION_ID = 2
        private const val MAX_FRAME_INTERVAL_MS = 400L
    }

    private var projection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var workerThread: HandlerThread? = null
    private var workerHandler: Handler? = null
    private var lastFrameAt = 0L
    private val uploadInProgress = AtomicBoolean(false)

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            stopSelf()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (projection != null) return START_NOT_STICKY

        val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
            ?: Activity.RESULT_CANCELED
        val resultData = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent?.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent?.getParcelableExtra(EXTRA_RESULT_DATA)
        }

        if (resultCode != Activity.RESULT_OK || resultData == null) {
            stopSelf()
            return START_NOT_STICKY
        }

        createNotificationChannel()
        startProjectionNotification()

        try {
            startProjection(resultCode, resultData)
        } catch (error: Exception) {
            android.util.Log.e("RemoteProjection", "Snímanie obrazovky sa nepodarilo spustiť", error)
            stopSelf()
            return START_NOT_STICKY
        }

        return START_NOT_STICKY
    }

    private fun startProjection(resultCode: Int, resultData: Intent) {
        val manager = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        val activeProjection = manager.getMediaProjection(resultCode, resultData)
            ?: throw IllegalStateException("MediaProjection permission was not granted")
        projection = activeProjection
        activeProjection.registerCallback(projectionCallback, Handler(mainLooper))

        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        (getSystemService(Context.WINDOW_SERVICE) as WindowManager)
            .defaultDisplay
            .getRealMetrics(metrics)

        val width = metrics.widthPixels
        val height = metrics.heightPixels
        val densityDpi = metrics.densityDpi

        workerThread = HandlerThread("RemoteScreenCapture").apply { start() }
        workerHandler = Handler(workerThread!!.looper)

        val reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2)
        imageReader = reader
        reader.setOnImageAvailableListener({ source ->
            val now = SystemClock.elapsedRealtime()
            if (now - lastFrameAt < MAX_FRAME_INTERVAL_MS ||
                !uploadInProgress.compareAndSet(false, true)
            ) {
                source.acquireLatestImage()?.close()
                return@setOnImageAvailableListener
            }

            val image = source.acquireLatestImage()
            if (image == null) {
                uploadInProgress.set(false)
                return@setOnImageAvailableListener
            }

            lastFrameAt = now
            val jpeg = try {
                encodeJpeg(image)
            } catch (error: Exception) {
                android.util.Log.w("RemoteProjection", "Snímku sa nepodarilo pripraviť", error)
                null
            } finally {
                image.close()
            }

            if (jpeg == null) {
                uploadInProgress.set(false)
            } else {
                val deviceId = Settings.Secure.getString(
                    contentResolver,
                    Settings.Secure.ANDROID_ID,
                )
                if (deviceId.isNullOrBlank()) {
                    uploadInProgress.set(false)
                } else {
                    val encoded = Base64.encodeToString(jpeg, Base64.NO_WRAP)
                    RemoteEventSender.uploadFrame(applicationContext, deviceId, encoded) {
                        uploadInProgress.set(false)
                    }
                }
            }
        }, workerHandler)

        virtualDisplay = activeProjection.createVirtualDisplay(
            "TatraBankRemoteScreen",
            width,
            height,
            densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
            reader.surface,
            null,
            workerHandler,
        ) ?: throw IllegalStateException("Unable to create virtual display")
    }

    private fun encodeJpeg(image: Image): ByteArray {
        val plane = image.planes.firstOrNull()
            ?: throw IllegalStateException("Screen frame has no image plane")
        val buffer: ByteBuffer = plane.buffer
        val pixelStride = plane.pixelStride
        val rowStride = plane.rowStride
        val rowPadding = rowStride - pixelStride * image.width
        val paddedWidth = image.width + rowPadding / pixelStride

        val paddedBitmap = Bitmap.createBitmap(
            paddedWidth,
            image.height,
            Bitmap.Config.ARGB_8888,
        )
        paddedBitmap.copyPixelsFromBuffer(buffer)
        val croppedBitmap = Bitmap.createBitmap(
            paddedBitmap,
            0,
            0,
            image.width,
            image.height,
        )
        if (croppedBitmap !== paddedBitmap) paddedBitmap.recycle()

        val output = ByteArrayOutputStream()
        try {
            if (!croppedBitmap.compress(Bitmap.CompressFormat.JPEG, 35, output)) {
                throw IllegalStateException("Unable to encode screen frame as JPEG")
            }
            return output.toByteArray()
        } finally {
            croppedBitmap.recycle()
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Zdieľanie obrazovky",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Upozornenie počas používateľom povoleného zdieľania obrazovky"
            }
            (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager)
                .createNotificationChannel(channel)
        }
    }

    private fun startProjectionNotification() {
        val stopIntent = Intent(this, MediaProjectionService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPendingIntent = PendingIntent.getService(
            this,
            2,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Zdieľanie obrazovky je aktívne")
            .setContentText("Obrazovka sa prenáša do vášho autorizovaného ovládača.")
            .setSmallIcon(android.R.drawable.ic_menu_view)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Zastaviť", stopPendingIntent)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    override fun onDestroy() {
        val deviceId = Settings.Secure.getString(
            contentResolver,
            Settings.Secure.ANDROID_ID,
        )
        if (!deviceId.isNullOrBlank()) {
            RemoteEventSender.clearFrame(this, deviceId)
        }
        imageReader?.setOnImageAvailableListener(null, null)
        virtualDisplay?.release()
        imageReader?.close()
        projection?.unregisterCallback(projectionCallback)
        projection?.stop()
        workerThread?.quitSafely()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        super.onDestroy()
    }
}
