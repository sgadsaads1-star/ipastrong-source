#!/bin/sh
# يبني IPAStrongCredits.dylib (يحتاج macOS + Xcode).
# الناتج: tweaks/credits/build/IPAStrongCredits.dylib (universal: arm64 + arm64e)
set -eu
cd "$(dirname "$0")"
mkdir -p build

# ولّد هوية الحقوق المُعمّاة (بدون نص صريح داخل المكتبة)
python3 gen_credits.py

SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
xcrun --sdk iphoneos clang -arch arm64 -arch arm64e -isysroot "$SDK" -miphoneos-version-min=14.0 \
  -dynamiclib -fobjc-arc -O2 -Wall -Wno-deprecated-declarations -I. \
  -framework Foundation -framework UIKit -framework CoreGraphics \
  -install_name @executable_path/Frameworks/IPAStrongCredits.dylib \
  -o build/IPAStrongCredits.dylib IPAStrongCredits.m
codesign -f -s - build/IPAStrongCredits.dylib
lipo -info build/IPAStrongCredits.dylib
echo "OK -> build/IPAStrongCredits.dylib"
