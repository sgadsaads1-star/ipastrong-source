#!/bin/sh
# يبني IPAStrongWelcome.dylib (يحتاج macOS + Xcode). الناتج: tweaks/welcome/build/IPAStrongWelcome.dylib
set -eu
cd "$(dirname "$0")"
mkdir -p build
# صورة القناة تندمج داخل الـ dylib
xxd -i channel.jpg | sed 's/^unsigned/static const unsigned/' > build/channel_jpg.h
SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
xcrun --sdk iphoneos clang -arch arm64 -arch arm64e -isysroot "$SDK" -miphoneos-version-min=12.0 \
  -dynamiclib -fobjc-arc -O2 -Wall -Werror -Ibuild \
  -framework Foundation -framework UIKit -framework CoreGraphics \
  -install_name @executable_path/IPAStrongWelcome.dylib \
  -o build/IPAStrongWelcome.dylib IPAStrongWelcome.m
codesign -f -s - build/IPAStrongWelcome.dylib
lipo -info build/IPAStrongWelcome.dylib
