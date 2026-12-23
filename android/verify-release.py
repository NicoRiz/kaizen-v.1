"""Offline checks of the actual archive or web output. Never log matched bytes."""
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

profile = json.loads(Path(__file__).with_name("release.json").read_text())
kind, path = sys.argv[1:]
path = Path(path)
def require(ok, reason):
    if not ok:
        sys.exit("Release blocked: " + reason)

forbidden = re.compile(
    rb"botimqgumvrmpvfdtaqj|kaizen-sync-demo|it[./]kaizen[./](syncdemo|collaudo)|kaizen-test-ui|"
    rb"appassets[.]androidplatform[.]net|kaizen-fcm-test|KAIZEN_FCM_SENDER|"
    rb"-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|sb_secret_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{35}|"
    rb"eyJ[\w-]{12,}[.]eyJ[\w-]{10,}[.][\w-]{10,}|[\w.-]+@[^\s]+[.]iam[.]gserviceaccount[.]com|"
    rb"google-services[.]json|[.](jks|keystore|p12)\b|[a-zA-Z0-9_-]{50,}:APA91[\w-]{60,}"
)
def check(data):
    flat = data.replace(b"\x00", b"")
    require(not forbidden.search(flat), "test profile or credential pattern")
    for url in re.findall(rb"https://[a-z0-9.-]+(?:[.]supabase[.]co|[.]vercel[.]app)\b", flat):
        require(url.decode() in (profile["api"], profile["origin"]), "unexpected host")

if kind == "apk":
    tools = Path(os.environ.get("BUILD_TOOLS") or os.environ["ANDROID_HOME"] + "/build-tools/35.0.0")
    def dump(*args):
        return subprocess.check_output([tools / "aapt", "dump", args[0], path, *args[1:]], text=True)
    info = dump("badging")
    manifest = dump("xmltree", "AndroidManifest.xml")
    require(info.startswith("package: name='it.kaizen.android' versionCode='%d'" % profile["versionCode"])
            and "application-debuggable" not in info and "targetSdkVersion:'35'" in info, "package/SDK/debug")
    for flag in ["allowBackup", "usesCleartextTraffic"]:
        require(re.search(r"android:" + flag + r".*\(type 0x12\)0x0\s", manifest), flag)
    for flag in ["firebase_messaging_auto_init_enabled", "firebase_analytics_collection_enabled"]:
        require(re.search(flag + r".*\n.*android:value.*\(type 0x12\)0x0\s", manifest), flag)
    require(re.search(r"it\.kaizen\.android\.NativePush.*\n.*android:exported.*0x0\s", manifest), "FCM service")
    require("android.permission.POST_NOTIFICATIONS" in info, "missing opt-in")
    seen = set()
    with zipfile.ZipFile(path) as apk:
        for name in apk.namelist():
            require(not name.startswith("assets/"), "unexpected embedded content")
            data = apk.read(name)
            check(name.encode() + b"\n" + data)
            if name.endswith(".dex"):
                for k in ["api", "origin", "entry"]:
                    if profile[k].encode() in data:
                        seen.add(k)
                require(b"sb_publishable_" not in data, "embedded Supabase key")
    require(len(seen) == 3, "missing host pins")
elif kind == "web":
    entry = (path / profile["entry"][1:]).read_text()
    require('name="kaizen-android" content="1"' in entry and "Content-Security-Policy" in entry and profile["api"] in entry and
            "frame-src 'none'" in entry and "script type=\"module\"" in entry, "Android page")
    for f in path.rglob("*"):
        if f.is_file():
            check(f.name.encode() + b"\n" + f.read_bytes())
    assets = b"".join(f.read_bytes() for f in (path / "assets").glob("*.js"))
    require(profile["api"].encode() in assets and b"kaizen-fcm/config" in assets, "web profile")
else:
    sys.exit("Use apk or web")
print("Release profile verified:", kind)
