package com.askly.android;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Receives pushes sent by the notify-worker (as FCM "data" messages) and shows
 * them. Mirrors the service worker's push handler used on iOS:
 *  - nothing is shown while the app is open and visible
 *  - every notification uses the same tag, so a new one replaces the previous
 *  - tapping it opens the app
 */
public class AsklyMessagingService extends FirebaseMessagingService {

    static final String CHANNEL_ID = "askly_messages";
    private static final String TAG = "message-notification";

    @Override
    public void onNewToken(String token) {
        PushTokenStore.save(this, token);
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        if (MainActivity.isVisible()) return;

        Map<String, String> d = message.getData();
        String title = d.get("title");
        String body = d.get("body");
        if (title == null || title.isEmpty()) title = "New message";
        if (body == null || body.isEmpty()) body = "You have a new message";

        ensureChannel(this);

        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification n = new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_askly)
                .setColor(Color.parseColor("#B4E742"))
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build();

        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        nm.notify(TAG, 1, n);
    }

    static void ensureChannel(Context c) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Messages", NotificationManager.IMPORTANCE_HIGH);
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
    }
}
