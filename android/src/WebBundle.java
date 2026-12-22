package it.kaizen.collaudo;

import android.content.Context;
import android.content.pm.PackageManager;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.Signature;
import java.security.cert.CertificateFactory;
import java.util.zip.GZIPInputStream;
import org.json.JSONObject;

// Only the connected test APK accepts test UI updates, signed by its own
// certificate. Pin one immutable version per process, including background jobs.
final class WebBundle {
    private static JSONObject files;
    private static boolean loaded;
    private static int latest = BuildOrigin.REVISION;

    private static AtomicFile stored(Context c) {
        return new AtomicFile(new File(c.getNoBackupFilesDir(), "ui.signed"));
    }

    private static JSONObject verify(Context c, String frame) throws Exception {
        int split = frame.indexOf('.');
        if (split < 1 || split > 1024 || frame.length() > 800000) throw new IOException();
        byte[] payload = Base64.decode(frame.substring(split + 1), Base64.NO_WRAP);
        byte[] cert = c.getPackageManager().getPackageInfo(c.getPackageName(),
                PackageManager.GET_SIGNING_CERTIFICATES).signingInfo.getApkContentsSigners()[0].toByteArray();
        Signature check = Signature.getInstance("SHA256withRSA");
        check.initVerify(CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(cert)));
        check.update(payload);
        if (!check.verify(Base64.decode(frame.substring(0, split), Base64.NO_WRAP))) throw new IOException();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (InputStream in = new GZIPInputStream(new ByteArrayInputStream(payload))) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                if (out.size() > 3000000) throw new IOException();
            }
        }
        JSONObject update = new JSONObject(out.toString("UTF-8"));
        if (!BuildOrigin.API.equals(update.getString("origin")) ||
                !update.getJSONObject("files").has("index.html")) throw new IOException();
        return update;
    }

    static synchronized InputStream open(Context c, String path) throws IOException {
        if (BuildOrigin.REVISION > 0 && !loaded) {
            loaded = true;
            try {
                JSONObject update = verify(c, new String(stored(c).readFully(), StandardCharsets.US_ASCII));
                if (update.getInt("revision") > latest) {
                    latest = update.getInt("revision");
                    files = update.getJSONObject("files");
                }
            } catch (Exception ignored) { /* Use bundled assets. */ }
        }
        if (files == null) return c.getAssets().open(path);
        if (!files.has(path)) throw new FileNotFoundException();
        return new ByteArrayInputStream(Base64.decode(files.optString(path), Base64.NO_WRAP));
    }

    static synchronized void rollback(Context c) {
        files = null;
        stored(c).delete();
    }

    static synchronized void install(Context c, String frame) {
        if (BuildOrigin.REVISION == 0) return;
        AtomicFile file = stored(c);
        FileOutputStream out = null;
        try {
            JSONObject update = verify(c, frame);
            int revision = update.getInt("revision");
            if (revision <= latest) return;
            out = file.startWrite();
            out.write(frame.getBytes(StandardCharsets.US_ASCII));
            file.finishWrite(out);
            latest = revision;
        } catch (Exception ignored) {
            if (out != null) file.failWrite(out);
        }
    }
}
