#!/usr/bin/env bash
# Run only in the protected signing environment, separately from Gradle/npm.
set +x
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
store=$(realpath -m "${SIGNING_STORE:?external PKCS12 required}")
[[ "$store" != "$PWD"/* && "$(stat -c '%a:%u' "$(dirname "$store")")" == "700:$UID" ]]
alias=kaizen-release
if [[ ${1:-} == init ]]; then
  [[ ! -e "$store" && -t 0 ]]
  keytool -genkeypair -storetype PKCS12 -keystore "$store" -alias "$alias" \
    -keyalg RSA -keysize 4096 -validity 14610 -dname 'CN=Kaizen Android Release'
  keytool -exportcert -keystore "$store" -alias "$alias" | sha256sum
  exit 0
fi
[[ $# == 1 && -f "$store" && "$(stat -c '%a:%u' "$store")" == "600:$UID" ]]
[[ ${KAIZEN_SIGNER_SHA256:?} =~ ^[0-9a-f]{64}$ && ${APPROVED_APK_SHA256:?} =~ ^[0-9a-f]{64}$ ]]
[[ "$KAIZEN_SIGNER_SHA256" != 5cf69ddd89fcdeeaee967bb35911367be2de5a5fbc9d0405c7e6c2f5c93a7408 ]]
tools=${BUILD_TOOLS:-${ANDROID_HOME:?}/build-tools/35.0.0}
mkdir -p outputs
out=$(mktemp -d "$PWD/outputs/release.XXXXXX")
cp "$1" "$out/input.apk"
[[ $(sha256sum "$out/input.apk" | cut -d' ' -f1) == "$APPROVED_APK_SHA256" ]]
python3 android/verify-release.py apk "$out/input.apk"
if "$tools/apksigner" verify "$out/input.apk" &>/dev/null; then exit 1; fi
if [[ -z ${SIGNING_PASSWORD:-} ]]; then
  read -rs -p "Password PKCS12: " SIGNING_PASSWORD
  echo
fi
export SIGNING_PASSWORD
pin=$(keytool -exportcert -keystore "$store" -alias "$alias" -storepass:env SIGNING_PASSWORD | sha256sum | cut -d' ' -f1)
[[ "$pin" == "$KAIZEN_SIGNER_SHA256" ]]
"$tools/apksigner" sign --ks "$store" --ks-key-alias "$alias" --ks-pass env:SIGNING_PASSWORD \
  --out "$out/Kaizen.apk" "$out/input.apk"
unset SIGNING_PASSWORD
report=$("$tools/apksigner" verify --verbose --print-certs "$out/Kaizen.apk")
[[ "$report" == *"Signer #1 certificate SHA-256 digest: $pin"* && "$report" == *"Number of signers: 1"* &&
   "$report" != *"Android Debug"* && "$report" == *"Verified using v3 scheme (APK Signature Scheme v3): true"* ]]
python3 android/verify-release.py apk "$out/Kaizen.apk"
sha256sum "$out/Kaizen.apk"
