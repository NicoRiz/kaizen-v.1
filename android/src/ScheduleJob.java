package it.kaizen.collaudo;

import android.app.job.*;
import android.content.*;
import android.os.*;
import android.webkit.*;
import org.json.*;

// The job uses the app's own HTTPS document and private session store. A
// foreground edit or sign-out invalidates any result still in flight.
public final class ScheduleJob extends JobService {
    private static final int ID = 1807;
    private static int generation;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView view;
    private JobParameters active;
    private WebMessagePort port;
    private int started;
    private final Runnable timeout = () -> finish(true);

    static boolean allowed(Context c) {
        SharedPreferences p = ReminderReceiver.prefs(c);
        return BuildOrigin.CONNECTED && p.getBoolean("remote", false)
                && p.getBoolean("enabled", false) && ReminderReceiver.permitted(c);
    }

    static void reconcile(Context c) {
        if (!BuildOrigin.CONNECTED) return;
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (!allowed(c)) {
            generation++;
            jobs.cancel(ID);
        } else if (jobs.getPendingJob(ID) == null) {
            JobInfo job = new JobInfo.Builder(ID, new ComponentName(c, ScheduleJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .setPersisted(true).build();
            jobs.schedule(job);
        }
    }

    static void foregroundEdit() { generation++; }

    @Override public boolean onStartJob(JobParameters job) {
        if (!allowed(this)) { reconcile(this); return false; }
        active = job;
        started = generation;
        handler.post(this::load);
        handler.postDelayed(timeout, 90000);
        return true;
    }

    private void load() {
        if (active == null) return;
        try {
            view = new WebView(this);
            MainActivity.configure(view);
            view.setWebViewClient(new WebViewClient() {
                @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) { return true; }
                @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) {
                    return MainActivity.resource(ScheduleJob.this, r);
                }
                @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail d) {
                    finish(true);
                    return true;
                }
                @Override public void onPageFinished(WebView w, String url) {
                    if (active == null || w != view || !url.equals(BuildOrigin.HTTPS + BuildOrigin.ENTRY + "?androidJob=1")) return;
                    WebMessagePort[] pair = w.createWebMessageChannel();
                    port = pair[0];
                    port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                        @Override public void onMessage(WebMessagePort source, WebMessage msg) {
                            if (active == null || port != pair[0]) return;
                            if (!allowed(ScheduleJob.this) || generation != started) { finish(false); return; }
                            try {
                                String raw = msg.getData();
                                if (raw == null || raw.length() > 100000 || new JSONObject(raw).optBoolean("retry")) {
                                    finish(true);
                                    return;
                                }
                                ReminderReceiver.replace(ScheduleJob.this, raw);
                                finish(false);
                            } catch (JSONException invalid) { finish(true); }
                        }
                    });
                    w.postWebMessage(new WebMessage("kaizen:schedules:v1", new WebMessagePort[]{pair[1]}), MainActivity.ORIGIN);
                }
            });
            view.loadUrl(BuildOrigin.HTTPS + BuildOrigin.ENTRY + "?androidJob=1");
        } catch (RuntimeException unavailable) { finish(true); }
    }

    private void finish(boolean retry) {
        JobParameters job = active;
        clear();
        if (job != null) jobFinished(job, retry && allowed(this));
    }

    private void clear() {
        active = null;
        handler.removeCallbacksAndMessages(null);
        if (port != null) port.close();
        port = null;
        if (view != null) view.destroy();
        view = null;
    }

    @Override public boolean onStopJob(JobParameters params) { clear(); return allowed(this); }
    @Override public void onDestroy() { clear(); super.onDestroy(); }
}
