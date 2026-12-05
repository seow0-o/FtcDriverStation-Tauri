#!/bin/sh
# Builds assets/usb-relay.dex (the Control Hub side of the USB bridge).
# Needs a JDK and the Android SDK build-tools (for d8).
set -e
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
D8="$(ls -d "$SDK"/build-tools/*/d8 2>/dev/null | sort -V | tail -1)"
[ -x "$D8" ] || { echo "d8 not found under $SDK/build-tools" >&2; exit 1; }

if [ -z "$JAVA_HOME" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
    export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
JAVAC="${JAVA_HOME:+$JAVA_HOME/bin/}javac"

rm -rf out && mkdir -p out/classes
"$JAVAC" --release 8 -d out/classes src/com/ftcds/UsbRelay.java
"$D8" --min-api 24 --output out out/classes/com/ftcds/*.class
cp out/classes.dex ../assets/usb-relay.dex
echo "built assets/usb-relay.dex"
