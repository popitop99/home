#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}
if [[ -z "$SDK" ]]; then echo "Android SDK not found"; exit 1; fi
BT="$SDK/build-tools/35.0.0"
JAR="$SDK/platforms/android-35/android.jar"
if [[ ! -x "$BT/aapt2" || ! -f "$JAR" ]]; then
  "$SDK/cmdline-tools/latest/bin/sdkmanager" "platforms;android-35" "build-tools;35.0.0"
fi
mkdir -p android/out/staged android/out/classes android/out/dex
cp -R android/app/src/main/assets/. android/out/staged/
cp docs/config.js docs/domain.mjs docs/example.json android/out/staged/
cp -R docs/vendor android/out/staged/
"$BT/aapt2" compile --dir android/app/src/main/res -o android/out/resources.zip
"$BT/aapt2" link -I "$JAR" --manifest android/app/src/main/AndroidManifest.xml --min-sdk-version 26 --target-sdk-version 34 --java android/out -A android/out/staged -o android/out/base.apk android/out/resources.zip
javac --release 8 -classpath "$JAR" -d android/out/classes $(find android/app/src/main/java android/out/es -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output android/out/dex $(find android/out/classes -name '*.class')
(cd android/out/dex && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f -p 4 android/out/base.apk android/out/aligned.apk
KEY="${ENCASA_DEBUG_KEY:-$HOME/.android/encasa-debug.keystore}"
mkdir -p "$(dirname "$KEY")"
if [[ ! -f "$KEY" ]]; then
 keytool -genkeypair -keystore "$KEY" -storepass android -keypass android -alias encasadebug -dname "CN=EnCasa Test, O=EnCasa, C=ES" -keyalg RSA -keysize 2048 -validity 10000
fi
"$BT/apksigner" sign --ks "$KEY" --ks-pass pass:android --key-pass pass:android --ks-key-alias encasadebug --out android/out/EnCasa.apk android/out/aligned.apk
"$BT/apksigner" verify --verbose android/out/EnCasa.apk
"$BT/aapt" dump badging android/out/EnCasa.apk | sed -n '1,15p'
