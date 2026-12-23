package it.kaizen.collaudo;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.util.Collections;

public final class MainActivity extends Activity {
    // Host is a build-time constant. Neither intents nor the website select an origin.
    static final Uri ORIGIN = Uri.parse(BuildOrigin.HTTPS);
    private WebView web;
    private WebMessagePort channel;
    private Button toggle, test;
    private SharedPreferences prefs;
    private boolean askingTest;
    private LinearLayout layout;
    private TextView loading;
    private int failures;
    private final Runnable slow = () -> {
        loading.setText("Kaizen impiega più tempo del previsto. Tocca per riprovare.");
        loading.setOnClickListener(v -> { WebBundle.rollback(this); recreate(); });
    };
    private final Runnable update = () -> render();

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && ORIGIN.getEncodedAuthority().equals(uri.getEncodedAuthority())
                && BuildOrigin.ENTRY.equals(uri.getEncodedPath());
    }

    static WebResourceResponse resource(Context context, WebResourceRequest req) {
        Uri uri = req.getUrl();
        if (BuildOrigin.CONNECTED && !req.isForMainFrame() && !BuildOrigin.API.isEmpty() &&
                uri.toString().startsWith(BuildOrigin.API + "/")) return null;
        if (BuildOrigin.BUNDLED && "https".equals(uri.getScheme()) && ORIGIN.getEncodedAuthority().equals(uri.getEncodedAuthority()) && "GET".equals(req.getMethod())) {
            String path = uri.getPath();
            if ("/".equals(path)) path = "/index.html";
            if (path != null && path.matches("/(assets/)?[a-zA-Z0-9_\\-]+\\.[a-zA-Z0-9]+")) {
                String ext = path.substring(path.lastIndexOf('.') + 1);
                String type = "js".equals(ext) ? "application/javascript" :
                        "webmanifest".equals(ext) ? "application/manifest+json" :
                        MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                try {
                    return new WebResourceResponse(type, "UTF-8", 200, "OK",
                            Collections.singletonMap("Content-Security-Policy",
                              "default-src 'self'; connect-src " + (BuildOrigin.API.isEmpty() ? "'none'" : BuildOrigin.API + " " + BuildOrigin.API.replace("https://", "wss://")) + "; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'none'; object-src 'none'; base-uri 'none'"),
                            WebBundle.open(context, path.substring(1)));
                } catch (IOException ignored) { }
            }
        }
        if (!BuildOrigin.BUNDLED && "https".equals(uri.getScheme()) &&
                ORIGIN.getEncodedAuthority().equals(uri.getEncodedAuthority()) &&
                (trusted(uri) || (!req.isForMainFrame() && uri.getEncodedPath().matches(
                  "/(assets/)?[a-zA-Z0-9_\\-]+[.](js|css|png|svg|webmanifest|woff2?)")))) return null;
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void disconnect() {
        if (channel != null) channel.close();
        channel = null;
    }

    private void connect() {
        disconnect();
        WebMessagePort[] pair = web.createWebMessageChannel();
        channel = pair[0];
        channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort source, WebMessage msg) {
                if (channel == pair[0] && web.getUrl() != null && trusted(Uri.parse(web.getUrl()))) {
                    if (BuildOrigin.REVISION > 0 && msg.getData() != null && msg.getData().startsWith("bundle:")) {
                        String frame = msg.getData().substring(7);
                        new Thread(() -> WebBundle.install(getApplicationContext(), frame)).start();
                        return;
                    }
                    if (NativePush.handle(getApplicationContext(), source, msg.getData())) return;
                    ScheduleJob.foregroundEdit();
                    ReminderReceiver.replace(MainActivity.this, msg.getData());
                    render();
                }
            }
        });
        web.postWebMessage(new WebMessage("kaizen:schedules:v1", new WebMessagePort[]{pair[1]}), ORIGIN);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) askingTest = state.getBoolean("askingTest");
        prefs = ReminderReceiver.prefs(this);
        ReminderReceiver.createChannel(this);
        WebView.setWebContentsDebuggingEnabled(false);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(Color.rgb(239, 244, 239));
        if (Build.VERSION.SDK_INT >= 35) {
            layout.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        LinearLayout bar = new LinearLayout(this);
        toggle = control(bar);
        toggle.setOnClickListener(v -> {
            if (prefs.getBoolean("enabled", false) && ReminderReceiver.permitted(this)) {
                prefs.edit().putBoolean("enabled", false).remove("test").apply();
                NativePush.clear(this);
                if (channel != null) channel.postMessage(new WebMessage("fcm:disabled"));
                getSystemService(NotificationManager.class).cancelAll();
                refresh();
            } else ask(false);
        });
        if (BuildOrigin.BUNDLED) {
            test = control(bar);
            test.setOnClickListener(v -> {
                if (prefs.getLong("test", 0) > System.currentTimeMillis()) {
                    prefs.edit().remove("test").apply();
                    refresh();
                    toast("Prova annullata");
                } else ask(true);
            });
        }
        layout.addView(bar);
        loading = new TextView(this);
        loading.setGravity(Gravity.CENTER);
        loading.setTextColor(Color.rgb(19, 81, 61));
        loading.setPadding(16, 24, 16, 24);
        layout.addView(loading);
        setContentView(layout);
        showPage("it.kaizen.SHOW_REMINDERS".equals(getIntent().getAction()));
    }

    static void configure(WebView web) {
        if (Build.HARDWARE.equals("ranchu") || Build.HARDWARE.equals("goldfish")) {
            web.setLayerType(View.LAYER_TYPE_SOFTWARE, null);
        }
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " KaizenAndroid/1" + NativePush.UA);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
    }

    private void showPage(boolean reminders) {
        loading.setVisibility(View.VISIBLE);
        loading.setText("Apertura di Kaizen…");
        loading.removeCallbacks(slow);
        loading.postDelayed(slow, 25000);
        web = new WebView(this);
        layout.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        configure(web);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                return !req.isForMainFrame() || !trusted(req.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest req) {
                return resource(MainActivity.this, req);
            }
            @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail detail) {
                if (w == web) {
                    disconnect();
                    layout.removeView(w);
                    web = null;
                    w.destroy();
                    if (failures++ == 0) showPage(false);
                    else {
                        loading.setVisibility(View.VISIBLE);
                        slow.run();
                    }
                }
                return true;
            }
            @Override public void onPageStarted(WebView w, String url, android.graphics.Bitmap icon) {
                disconnect();
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (w != web || !trusted(Uri.parse(url)) || w.getUrl() == null || !trusted(Uri.parse(w.getUrl()))) return;
                if (BuildOrigin.BUNDLED) {
                    connect();
                    verifyPage(w, 0);
                    return;
                }
                w.evaluateJavascript("!!document.querySelector('meta[name=kaizen-android][content=\"1\"]')", published -> {
                    if (w != web || w.getUrl() == null || !trusted(Uri.parse(w.getUrl()))) return;
                    if ("true".equals(published)) {
                        connect();
                        verifyPage(w, 0);
                    } else {
                        loading.removeCallbacks(slow);
                        loading.setText("Versione Android non disponibile. Tocca per riprovare.");
                        loading.setOnClickListener(v -> recreate());
                        w.setVisibility(View.GONE);
                    }
                });
            }
        });
        web.loadUrl(ORIGIN + BuildOrigin.ENTRY + (reminders ? "?reminders=1" : ""));
    }

    private void verifyPage(WebView w, int attempt) {
        if (w != web) return;
        w.evaluateJavascript("!!document.querySelector('#root > *')", ready -> {
            if (w != web) return;
            if ("true".equals(ready)) {
                loading.removeCallbacks(slow);
                loading.setVisibility(View.GONE);
            } else if (attempt < 40) w.postDelayed(() -> verifyPage(w, attempt + 1), 500);
        });
    }

    @Override public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (web != null && "it.kaizen.SHOW_REMINDERS".equals(intent.getAction()))
            web.postWebMessage(new WebMessage("kaizen:open-reminders"), ORIGIN);
    }

    private Button control(LinearLayout row) {
        Button b = new Button(this, null, android.R.attr.borderlessButtonStyle);
        b.setAllCaps(false);
        b.setTextSize(14);
        b.setTextColor(Color.rgb(19, 81, 61));
        row.addView(b, new LinearLayout.LayoutParams(0, -2, 1));
        return b;
    }

    private void render() {
        toggle.setText("Avvisi Android " + (prefs.getBoolean("enabled", false) &&
                ReminderReceiver.permitted(this) ? "✓" : "off"));
        toggle.setContentDescription(toggle.getText() + ", " +
                prefs.getStringSet("times", Collections.emptySet()).size() + " orari salvati");
        if (test != null) {
            test.removeCallbacks(update);
            long until = prefs.getLong("test", 0) - System.currentTimeMillis();
            test.setText(until > 0 ? "Annulla prova" : "Prova tra 30 s");
            if (until > 0) test.postDelayed(update, until + 100);
        }
    }

    private void refresh() {
        ReminderReceiver.refresh(this);
        render();
    }

    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_LONG).show(); }

    private void ask(boolean demo) {
        askingTest = demo;
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 12);
        } else enable();
    }

    @Override public void onSaveInstanceState(Bundle state) {
        state.putBoolean("askingTest", askingTest);
        super.onSaveInstanceState(state);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == 12) enable();
    }

    private void enable() {
        if (!ReminderReceiver.permitted(this)) {
            toast("Nessun invio. Controlla il permesso Notifiche in Android.");
            return;
        }
        if (askingTest) {
            prefs.edit().putLong("test", System.currentTimeMillis() + 30000).apply();
            toast(ReminderReceiver.exact(this) ? "Prova tra 30 secondi. Torna alla Home."
                    : "Torna alla Home. Senza orari precisi Android può ritardare la prova.");
        } else {
            prefs.edit().putBoolean("enabled", true).apply();
            if (channel != null) channel.postMessage(new WebMessage("fcm:enabled"));
            toast("Attiva e scegli i promemoria dalla campanella.");
        }
        refresh();
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
    @Override public void onResume() {
        super.onResume();
        if (web != null) refresh();
    }
    @Override public void onDestroy() {
        if (test != null) test.removeCallbacks(update);
        disconnect();
        loading.removeCallbacks(slow);
        if (web != null) { layout.removeView(web); web.destroy(); }
        web = null;
        super.onDestroy();
    }
}
