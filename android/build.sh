#!/usr/bin/env bash
# Local-only APK by default. A hosted build requires an explicit trusted origin
# and external signing configuration. Never reuse the test application ID.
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
if [[ ${1:-} = --hosted ]]; then
  [[ ${KAIZEN_ORIGIN:?} =~ ^https://[a-z0-9.-]+[.][a-z]+$ ]]
  origin=$KAIZEN_ORIGIN
  pkg=it.kaizen.android
  name=Kaizen
  bundled=false
  connected=true
  : "${SIGNING_STORE:?}" "${SIGNING_PASSWORD:?}" "${VERSION_CODE:?}"
  [[ $VERSION_CODE =~ ^[1-9][0-9]*$ ]]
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
echo "package $pkg; final class BuildOrigin { static final String HTTPS = \"$origin\"; static final boolean BUNDLED = $bundled; static final boolean CONNECTED = $connected; static final String API = \"$api\"; static final int REVISION = $revision; }" > "$out/src/BuildOrigin.java"
"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link --manifest "$out/AndroidManifest.xml" -I "$jar" -A "$out/web" \
  --java "$out/generated" -o "$out/app.apk" "$out/res.zip"
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -source 8 -target 8 -classpath "$jar" \
  -d "$out/classes" "$out"/src/*.java "$out/generated/${pkg//.//}/R.java"
"$tools/d8" --min-api 28 --lib "$jar" --output "$out/dex" "$out/classes/${pkg//.//}/"*.class
(cd "$out/dex" && zip -q "$out/app.apk" classes.dex)
"$tools/zipalign" -f 4 "$out/app.apk" "$out/aligned.apk"
"$tools/apksigner" sign --ks "$SIGNING_STORE" --ks-pass env:SIGNING_PASSWORD --out "$out/$name.apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$out/$name.apk"
cp "$out/$name.apk" "outputs/$name.apk"
sha256sum "outputs/$name.apk"
