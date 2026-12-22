package it.kaizen.syncdemo;

import android.app.Application;
import android.content.Context;
import com.google.firebase.*;
import org.json.JSONObject;

public final class PushApp extends Application {
    // The private profile holds public Android client identifiers only.
    static synchronized void init(Context c, String config) throws Exception {
        JSONObject json = new JSONObject(config);
        String project = json.getString("project");
        String sender = json.getString("sender");
        String app = json.getString("app");
        String key = json.getString("key");
        if (!(BuildOrigin.BUNDLED ? "kaizen-sync-demo".equals(project) :
                c.getPackageName().equals(json.optString("packageName")) && project.matches("[a-z][a-z0-9-]{4,28}[a-z0-9]")) || !sender.matches("[0-9]{5,20}")
                || !app.matches("1:" + sender + ":android:[a-f0-9]+") || !key.matches("AIza[\\w-]{35}"))
            throw new IllegalArgumentException();
        if (FirebaseApp.getApps(c).isEmpty()) {
            FirebaseApp.initializeApp(c, new FirebaseOptions.Builder().setApplicationId(app)
                    .setProjectId(project).setApiKey(key).setGcmSenderId(sender).build());
        }
        if (!app.equals(FirebaseApp.getInstance().getOptions().getApplicationId())) throw new IllegalStateException();
        ReminderReceiver.prefs(c).edit().putString("firebaseClient", config).apply();
    }
    @Override public void onCreate() {
        super.onCreate();
        String config = ReminderReceiver.prefs(this).getString("firebaseClient", null);
        if (config != null) try { init(this, config); } catch (Exception invalid) { NativePush.clear(this); }
    }
}
