#!/usr/bin/env bash
# Builds a release APK on this machine, without EAS, for installing outside Google Play.
#
# The APK is signed with the debug keystore of the generated project, so it can't be installed
# over the Play Store build of Folo: uninstall that one first. OTA updates are turned off,
# otherwise the app would download the official JavaScript bundle and lose the changes of this
# fork.
#
# Usage: apps/mobile/scripts/build-local-apk.sh [architectures]
#   architectures: comma-separated ABIs, default arm64-v8a (nearly every phone of the last years)
# Needs: JDK 17 (JAVA_HOME), as in CI, the Android SDK (ANDROID_HOME) and installed dependencies.
# With JDK 21, expo-iap fails to compile: it targets JVM 17 but inlines code compiled for JVM 21.
set -euo pipefail

ARCHITECTURES="${1:-arm64-v8a}"
MOBILE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO_DIR="$(cd "$MOBILE_DIR/../.." && pwd)"

java_major() { "$1/bin/java" -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+).*/\1/'; }

if [ -z "${JAVA_HOME:-}" ] || [ "$(java_major "$JAVA_HOME")" != 17 ]; then
  unset JAVA_HOME
  for candidate in \
    /opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home \
    /Library/Java/JavaVirtualMachines/*17*/Contents/Home \
    "$HOME"/.gradle/jdks/*17*/*/Contents/Home; do
    if [ -x "$candidate/bin/java" ] && [ "$(java_major "$candidate")" = 17 ]; then
      export JAVA_HOME="$candidate"
      break
    fi
  done
  if [ -z "${JAVA_HOME:-}" ]; then
    echo "JDK 17 not found, install it with: brew install openjdk@17" >&2
    exit 1
  fi
fi
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PROFILE=production
export NODE_ENV=production

echo "› Building the web assets of the article renderer"
pnpm --dir "$MOBILE_DIR/web-app" build --outDir "$REPO_DIR/out/rn-web/html-renderer"

echo "› Generating the Android project"
(cd "$MOBILE_DIR" && CI=1 npx expo prebuild --platform android --clean --no-install)

MANIFEST="$MOBILE_DIR/android/app/src/main/AndroidManifest.xml"
sed -i.bak \
  's|android:name="expo.modules.updates.ENABLED" android:value="true"|android:name="expo.modules.updates.ENABLED" android:value="false"|' \
  "$MANIFEST"
rm -f "$MANIFEST.bak"
if ! grep -q 'expo.modules.updates.ENABLED" android:value="false"' "$MANIFEST"; then
  echo "Could not turn off OTA updates in $MANIFEST" >&2
  exit 1
fi

echo "› Building the release APK for $ARCHITECTURES"
(cd "$MOBILE_DIR/android" && ./gradlew assembleRelease -PreactNativeArchitectures="$ARCHITECTURES")

VERSION="$(node -p "require('$MOBILE_DIR/package.json').version")"
OUTPUT="$REPO_DIR/out/folo-$VERSION-custom-ai.apk"
cp "$MOBILE_DIR/android/app/build/outputs/apk/release/app-release.apk" "$OUTPUT"
echo "✓ $OUTPUT"
