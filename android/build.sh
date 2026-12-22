#!/usr/bin/env bash
# Release compilation is unsigned. Only the separate offline signer sees a key.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
tools=${BUILD_TOOLS:-${ANDROID_HOME:?}/build-tools/35.0.0}
jar=${ANDROID_JAR:-${ANDROID_HOME:?}/platforms/android-35/android.jar}
mkdir -p outputs
out="$(mktemp -d "$PWD/outputs/android.XXXXXX")"
mkdir -p "$out"/{generated,classes,dex,res/drawable,src,web}
cp android/res/drawable/* "$out/res/drawable/"
cp public/icon-192.png "$out/res/drawable/kaizen.png"
cp android/src/*.java "$out/src/"
cp android/AndroidManifest.xml "$out/"
name=Kaizen-Prova
pkg=it.kaizen.collaudo
origin=https://appassets.androidplatform.net
bundled=true
connected=false
api=
revision=0
fcm=false
release=false
entry=/
case ${1:-} in
  ""|--connected-test|--fcm-test|--release) ;;
  *) echo "Expected --release, --connected-test or --fcm-test" >&2; exit 2 ;;
esac
if [[ ${1:-} = --fcm-test ]]; then
  fcm=true
  export UI_REVISION=3 VERSION_CODE=3
  set -- --connected-test
fi
if [[ ${1:-} = --release ]]; then
  [[ $# == 1 && -z ${SIGNING_PASSWORD:-} && -z ${SIGNING_STORE:-} ]] || exit 2
  release=true
  fcm=true
  read -r pkg VERSION_CODE origin api entry < <(python3 -c 'import json; profile=json.load(open("android/release.json")); print(*[profile[k] for k in ("package","versionCode","origin","api","entry")])')
  [[ $pkg == it.kaizen.android && $VERSION_CODE =~ ^[1-9][0-9]{0,8}$ &&
     $origin == https://kaizen-v1-one.vercel.app && $api == https://pflxqxkevdgflcvlebgy.supabase.co && $entry == /kaizen-android.html ]]
  name=Kaizen
  bundled=false
  connected=true
  sed -i "s/it.kaizen.collaudo/$pkg/g;s/Kaizen Prova/Kaizen/g;s/versionCode=\"1\"/versionCode=\"$VERSION_CODE\"/;s/0.1-test/1.$VERSION_CODE/" "$out"/{AndroidManifest.xml,src/*.java}
  sed -i '/<uses-sdk/a\    <uses-permission android:name="android.permission.INTERNET" />' "$out/AndroidManifest.xml"
else
  if [[ ${1:-} = --connected-test ]]; then
    : "${KAIZEN_TEST_PUBLIC_KEY:?}"
    name=Kaizen-Sync
    pkg=it.kaizen.syncdemo
    connected=true
    api=https://botimqgumvrmpvfdtaqj.supabase.co
    revision=${UI_REVISION:-1}
    code=${VERSION_CODE:-2}
    [[ $revision =~ ^[1-9][0-9]{0,8}$ && $code =~ ^[1-9][0-9]{0,8}$ ]]
    export KAIZEN_TEST_REV=$revision
    sed -i "s/it.kaizen.collaudo/$pkg/g;s/Kaizen Prova/Kaizen Sync Prova/g;s/versionCode=\"1\"/versionCode=\"$code\"/;s/0.1-test/0.$code-test/" "$out"/{AndroidManifest.xml,src/*.java}
    sed -i '/<uses-sdk/a\    <uses-permission android:name="android.permission.INTERNET" />' "$out/AndroidManifest.xml"
  else
    unset KAIZEN_TEST_REV
  fi
  KAIZEN_VERCEL_BUILD=1 VERCEL_ENV=preview npm run build -- --outDir "$out/web"
  export SIGNING_STORE=${TEST_STORE:-$out/test.p12}
  export SIGNING_PASSWORD=${TEST_PASSWORD:-$(openssl rand -hex 24)}
  if [[ ! -f "$SIGNING_STORE" ]]; then
    keytool -genkeypair -storetype PKCS12 -keystore "$SIGNING_STORE" -storepass:env SIGNING_PASSWORD \
      -alias lab -keyalg RSA -keysize 3072 -validity 365 -dname "CN=Kaizen Local Test"
  fi
fi
if $connected; then
  sed -i '/<uses-sdk/a\    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />' "$out/AndroidManifest.xml"
fi
if [[ $revision != 0 ]]; then
  python3 android/updates/pack.py "$out/web" "$revision" "$api" "$SIGNING_STORE" > "$out/bundle.txt"
  echo "Web: $out/web"
fi
echo "package $pkg; final class BuildOrigin { static final String ENTRY = \"$entry\"; static final String HTTPS = \"$origin\"; static final boolean BUNDLED = $bundled; static final boolean CONNECTED = $connected; static final String API = \"$api\"; static final int REVISION = $revision; }" > "$out/src/BuildOrigin.java"
if $fcm; then
  if ! $release; then name=Kaizen-Sync-FCM; fi
  for src in android/fcm/src/*.java; do
    sed "s/it[.]kaizen[.]syncdemo/$pkg/g" "$src" > "$out/src/${src##*/}"
  done
  sed -i 's/ android:debuggable="false"//; s/ package="it.kaizen.[a-z]*"//; /<application /s/<application /<application android:name=".PushApp" /; /<activity /i\        <meta-data android:name="firebase_messaging_auto_init_enabled" android:value="false" />\n        <meta-data android:name="firebase_analytics_collection_enabled" android:value="false" />\n        <service android:name=".NativePush" android:exported="false"><intent-filter><action android:name="com.google.firebase.MESSAGING_EVENT" /></intent-filter></service>' "$out/AndroidManifest.xml"
  gradle ${GRADLE_OFFLINE:+--offline} -p android/fcm -Pstage="$out" -Pproduction="$release" -Pcode="$VERSION_CODE" assembleRelease
  cp "$out/build/outputs/apk/release/"*-unsigned.apk "$out/aligned.apk"
else
"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link --manifest "$out/AndroidManifest.xml" -I "$jar" -A "$out/web" \
  --java "$out/generated" -o "$out/app.apk" "$out/res.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -source 8 -target 8 -classpath "$jar" \
  -d "$out/classes" "$out"/src/*.java "$out/generated/${pkg//.//}/R.java"
"$tools/d8" --min-api 28 --lib "$jar" --output "$out/dex" "$out/classes/${pkg//.//}/"*.class
(cd "$out/dex" && zip -q "$out/app.apk" classes.dex)
"$tools/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
fi
if $release; then
  python3 android/verify-release.py apk "$out/aligned.apk"
  cp "$out/aligned.apk" "$out/Kaizen-unsigned.apk"
  sha256sum "$out/Kaizen-unsigned.apk"
  exit 0
fi
"$tools/apksigner" sign --ks "$SIGNING_STORE" --ks-pass env:SIGNING_PASSWORD --out "$out/$name.apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$out/$name.apk"
cp "$out/$name.apk" "outputs/$name.apk"
sha256sum "outputs/$name.apk"
