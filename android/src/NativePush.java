package it.kaizen.collaudo;
import android.content.Context;
import android.webkit.WebMessagePort;

// No Firebase dependency or network registration in legacy/local builds.
final class NativePush {
    static final String UA = "";
    static boolean handle(Context c, WebMessagePort port, String frame) { return false; }
    static void clear(Context c) {}
}
