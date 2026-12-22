package it.kaizen.collaudo;

import android.app.*;
import android.content.*;
import android.os.Build;
import java.time.*;
import java.util.*;
import org.json.*;

// Runs in the main process even when the WebView and activity are gone.
// A single immutable alarm points to the next batch. A stale broadcast always
// reads the latest schedule, never a payload embedded in the Intent.
public final class ReminderReceiver extends BroadcastReceiver {
    private static final String CHANNEL = "reminders";
    private static final long GRACE = 2 * 60 * 60 * 1000L;
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("local-reminders", Context.MODE_PRIVATE);
    }

    static void createChannel(Context c) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Promemoria",
                NotificationManager.IMPORTANCE_DEFAULT);
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        c.getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    static boolean permitted(Context c) {
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled() && channel != null &&
                channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean exact(Context c) {
        return Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    static void replace(Context c, String data) {
        if (data == null || data.length() > 100000) return;
        try {
            JSONObject obj = new JSONObject(data);
            JSONArray rows = obj.getJSONArray("times");
            if (rows.length() > 4096) return;
            Set<String> times = new HashSet<>();
            for (int i = 0; i < rows.length(); i++) {
                String row = rows.getString(i);
                if (row.length() != 16) return;
                times.add(LocalDateTime.parse(row).toString());
            }
            LocalTime start = LocalTime.parse(obj.getString("quietStart"));
            LocalTime end = LocalTime.parse(obj.getString("quietEnd"));
            if (prefs(c).contains("pushBinding")) times.clear();
            prefs(c).edit().putStringSet("times", times).putString("start", start.toString())
                    .putString("end", end.toString())
                    .putBoolean("remote", !prefs(c).contains("pushBinding") && obj.optBoolean("remote", false)).apply();
            refresh(c);
        } catch (JSONException | DateTimeException ignored) {
            // A malformed frame must not replace a valid schedule.
        }
    }

    static void refresh(Context c) {
        SharedPreferences p = prefs(c);
        ScheduleJob.reconcile(c);
        AlarmManager alarm = c.getSystemService(AlarmManager.class);
        PendingIntent pending = PendingIntent.getBroadcast(c, 0, new Intent(c, ReminderReceiver.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alarm.cancel(pending);
        if (!permitted(c)) {
            p.edit().remove("test").apply();
            return;
        }

        long now = System.currentTimeMillis();
        long next = Long.MAX_VALUE;
        long test = p.getLong("test", 0);
        boolean demo = test > 0 && test <= now && now - test < GRACE;
        if (test > now) next = test;
        else if (test > 0) p.edit().remove("test").commit();

        boolean due = false;
        if (p.getBoolean("enabled", false)) {
            ZoneId zone = ZoneId.systemDefault();
            LocalTime start = LocalTime.parse(p.getString("start", "00:00"));
            LocalTime end = LocalTime.parse(p.getString("end", "00:00"));
            Set<String> remaining = new HashSet<>(p.getStringSet("times", Collections.emptySet()));
            for (Iterator<String> i = remaining.iterator(); i.hasNext();) {
                LocalDateTime wall = LocalDateTime.parse(i.next());
                long at = wall.atZone(zone).toInstant().toEpochMilli();
                if (at > now) {
                    next = Math.min(next, at);
                    continue;
                }
                if (now - at < GRACE) {
                    LocalDateTime local = LocalDateTime.ofInstant(Instant.ofEpochMilli(now), zone);
                    LocalTime t = local.toLocalTime();
                    boolean quiet = start.isBefore(end) ? !t.isBefore(start) && t.isBefore(end)
                            : start.isAfter(end) && (!t.isBefore(start) || t.isBefore(end));
                    if (quiet) {
                        LocalDateTime wake = local.with(end);
                        if (!wake.isAfter(local)) wake = wake.plusDays(1);
                        long resume = wake.atZone(zone).toInstant().toEpochMilli();
                        if (resume - at < GRACE) {
                            next = Math.min(next, resume);
                            continue;
                        }
                    } else due = true;
                }
                i.remove();
            }
            // Consume before posting, including on duplicate boot/time broadcasts.
            p.edit().putStringSet("times", remaining).commit();
        }
        if (due || demo) notifyUser(c, demo);
        if (next == Long.MAX_VALUE) return;
        if (exact(c)) {
            try {
                alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending);
                return;
            } catch (SecurityException ignored) { /* Permission revoked during the call. */ }
        }
        alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending);
    }

    static void notifyUser(Context c, boolean demo) {
        PendingIntent open = PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).setAction("it.kaizen.SHOW_REMINDERS")
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, CHANNEL)
                .setSmallIcon(R.drawable.tick).setContentTitle("Kaizen")
                .setContentText(demo ? "Prova Android riuscita" : "Hai promemoria da controllare.")
                .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true)
                .setContentIntent(open).build();
        try { c.getSystemService(NotificationManager.class).notify(10, n); }
        catch (SecurityException ignored) { /* Revoked by Android. */ }
    }

    @Override public void onReceive(Context c, Intent intent) {
        createChannel(c);
        refresh(c);
    }
}
