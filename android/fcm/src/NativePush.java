package it.kaizen.syncdemo;

import android.app.NotificationManager;
import android.content.*;
import android.webkit.*;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.*;
import java.time.*;
import java.util.*;
import org.json.*;

// FCM shells only. Registration requires Android consent and a verified web session.
public final class NativePush extends FirebaseMessagingService {
    static final String UA = " KaizenFCM/1";
    private static int generation;

    static synchronized void clear(Context c) {
        generation++;
        SharedPreferences p = ReminderReceiver.prefs(c);
        boolean initialized = p.contains("firebaseClient");
        p.edit().remove("pushBinding").remove("pendingPush").remove("firebaseClient").commit();
        c.getSystemService(NotificationManager.class).cancel(10);
        if (initialized && !FirebaseApp.getApps(c).isEmpty()) {
            FirebaseMessaging sdk = FirebaseMessaging.getInstance();
            sdk.setAutoInitEnabled(false);
            sdk.deleteToken();
        }
    }

    private static void reply(WebMessagePort port, String request, String value) {
        try { port.postMessage(new WebMessage("fcm:" + request + ":" + value)); }
        catch (IllegalStateException closed) { /* navigation */ }
    }

    static boolean handle(Context c, WebMessagePort port, String frame) {
        if (frame == null || !frame.startsWith("fcm:")) return false;
        if (frame.length() > 2048) return true;
        String request = "";
        try {
            JSONObject msg = new JSONObject(frame.substring(4));
            request = UUID.fromString(msg.getString("request")).toString();
            String command = msg.getString("op");
            SharedPreferences p = ReminderReceiver.prefs(c);
            if (command.equals("clear")) {
                clear(c);
                reply(port, request, "ok");
                return true;
            }
            if (!p.getBoolean("enabled", false) || !ReminderReceiver.permitted(c)) throw new SecurityException();
            String binding = UUID.fromString(msg.getString("binding")).toString();
            if (command.equals("register")) {
                if (!binding.equals(p.getString("pushBinding",binding))) clear(c);
                PushApp.init(c, msg.getJSONObject("config").toString());
                final int turn = ++generation;
                final String id = request;
                FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                    if (generation != turn || !task.isSuccessful() || !ReminderReceiver.permitted(c)) {
                        reply(port, id, "");
                        return;
                    }
                    p.edit().putString("pendingPush", binding).apply();
                    reply(port, id, task.getResult());
                });
                return true;
            }
            if (command.equals("arm") && binding.equals(p.getString("pendingPush",""))) {
                ScheduleJob.foregroundEdit();
                p.edit().remove("pendingPush").putString("pushBinding",binding)
                    .remove("times").putBoolean("remote",false).commit();
                ReminderReceiver.refresh(c);
                reply(port, request, "ok");
                return true;
            }
        } catch (Exception invalid) { /* Never log payloads or registration tokens. */ }
        reply(port, request, "");
        return true;
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        SharedPreferences p = ReminderReceiver.prefs(this);
        Map<String,String> data = message.getData();
        String binding = p.getString("pushBinding", null);
        if (binding == null || !binding.equals(data.get("binding")) || !p.getBoolean("enabled",false)
                || !ReminderReceiver.permitted(this) || !FirebaseApp.getInstance().getOptions()
                    .getGcmSenderId().equals(message.getFrom())) return;
        try {
            long remaining = Long.parseLong(data.get("until")) - System.currentTimeMillis();
            String id = UUID.fromString(data.get("delivery")).toString();
            if (remaining <= 0 || remaining > 180000 || !ZoneId.systemDefault().getRules()
                    .equals(ZoneId.of(data.get("zone")).getRules())) return;
            LocalTime now = LocalTime.now();
            LocalTime start = LocalTime.parse(p.getString("start","00:00"));
            LocalTime end = LocalTime.parse(p.getString("end","00:00"));
            if (start.isBefore(end) ? !now.isBefore(start) && now.isBefore(end)
                    : start.isAfter(end) && (!now.isBefore(start) || now.isBefore(end))) return;
            synchronized (NativePush.class) {
                Set<String> recent = new LinkedHashSet<>(Arrays.asList(p.getString("received","").split(",")));
                if (!recent.add(id) || !binding.equals(p.getString("pushBinding", null))) return;
                while (recent.size() > 64) recent.remove(recent.iterator().next());
                if (p.edit().putString("received",String.join(",",recent)).commit())
                    ReminderReceiver.notifyUser(this,false);
            }
        } catch (RuntimeException malformed) { /* Ignore invalid or expired frames. */ }
    }
}
