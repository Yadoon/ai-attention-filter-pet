#!/usr/bin/env bash
# Offline debug build with a locally installed JDK and official Android SDK.
set -euo pipefail
cd "$(dirname "$0")"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$sdk" ]; then echo "Set ANDROID_HOME to an Android SDK with platform 35 and build-tools 35.0.0." >&2; exit 1; fi
sdk="$(cd "$sdk" && pwd)"
build_tools="$sdk/build-tools/35.0.0"
android="$sdk/platforms/android-35/android.jar"
if [ ! -r "$android" ] || [ ! -x "$build_tools/aapt2" ]; then echo "Install platform 35 and build-tools 35.0.0." >&2; exit 1; fi
src="$PWD/app/src/main"
out="$PWD/build/standalone"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp"/{java,classes,dex} "$out"
"$build_tools/aapt2" compile --dir "$src/res" -o "$tmp/resources.zip"
sed 's/<manifest /<manifest package="io.atpet.probe" /' "$src/AndroidManifest.xml" > "$tmp/AndroidManifest.xml"
"$build_tools/aapt2" link -I "$android" --manifest "$tmp/AndroidManifest.xml" \
    --min-sdk-version 26 --target-sdk-version 35 --version-code 1 --version-name 0.1.0 \
    --debug-mode --java "$tmp/java" -o "$tmp/raw.apk" "$tmp/resources.zip"
sources=()
while IFS= read -r -d '' path; do sources+=("$path"); done < <(find "$src/java" "$tmp/java" -name '*.java' -print0)
javac --release 17 -encoding UTF-8 -classpath "$android" -d "$tmp/classes" "${sources[@]}"
jar cf "$tmp/classes.jar" -C "$tmp/classes" .
"$build_tools/d8" --lib "$android" --min-api 26 --output "$tmp/dex" "$tmp/classes.jar"
(cd "$tmp/dex"; zip -q "$tmp/raw.apk" classes.dex)
"$build_tools/zipalign" -f 4 "$tmp/raw.apk" "$tmp/aligned.apk"
key="$out/debug.jks"
if [ ! -f "$key" ]; then
    keytool -genkeypair -keystore "$key" -storepass android -keypass android -alias androiddebugkey \
        -keyalg RSA -keysize 2048 -validity 365 -dname "CN=AT Pet Debug" -noprompt
fi
apk="$out/atpet-observer-debug.apk"
"$build_tools/apksigner" sign --ks "$key" --ks-pass pass:android --out "$apk" "$tmp/aligned.apk"
"$build_tools/apksigner" verify "$apk"
echo "$apk"
