#!/usr/bin/env bash
# Builds libssh2 (mbedTLS backend) into ios/Vendor/libssh2.xcframework (device arm64 + simulator arm64).
# Needs cmake and Xcode. Sources are downloaded to a temp dir outside the repo.
set -euo pipefail

LIBSSH2_VERSION=1.11.1
LIBSSH2_SHA256=d9ec76cbe34db98eec3539fe2c899d26b0c837cb3eb466a56b0f109cabf658f7
MBEDTLS_VERSION=3.6.7
MBEDTLS_SHA256=a7e8bcbec0e6f761b4af24f25677626b35f762f68eef79c08677a363212d11f6
DEPLOYMENT_TARGET=18.0

command -v cmake >/dev/null || { echo "cmake not found (brew install cmake)" >&2; exit 1; }

OUT="$(cd "$(dirname "$0")/.." && pwd)/ios/Vendor/libssh2.xcframework"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
JOBS="$(sysctl -n hw.ncpu)"

fetch() { # url sha256 file
  curl -fsSL "$1" -o "$WORK/$3"
  echo "$2  $WORK/$3" | shasum -a 256 -c - >/dev/null || { echo "checksum mismatch: $3" >&2; exit 1; }
}
fetch "https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-$MBEDTLS_VERSION/mbedtls-$MBEDTLS_VERSION.tar.bz2" "$MBEDTLS_SHA256" mbedtls.tar.bz2
fetch "https://github.com/libssh2/libssh2/releases/download/libssh2-$LIBSSH2_VERSION/libssh2-$LIBSSH2_VERSION.tar.gz" "$LIBSSH2_SHA256" libssh2.tar.gz
mkdir "$WORK/mbedtls-src" "$WORK/libssh2-src"
tar -xjf "$WORK/mbedtls.tar.bz2" -C "$WORK/mbedtls-src" --strip-components=1
tar -xzf "$WORK/libssh2.tar.gz" -C "$WORK/libssh2-src" --strip-components=1

build() { # sysroot (iphoneos|iphonesimulator)
  local sdk=$1 prefix="$WORK/install-$1"
  local common=(-G "Unix Makefiles" -DCMAKE_SYSTEM_NAME=iOS -DCMAKE_OSX_SYSROOT="$sdk" -DCMAKE_OSX_ARCHITECTURES=arm64
    -DCMAKE_OSX_DEPLOYMENT_TARGET=$DEPLOYMENT_TARGET -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$prefix"
    -DCMAKE_TRY_COMPILE_TARGET_TYPE=STATIC_LIBRARY -DBUILD_SHARED_LIBS=OFF)

  cmake -S "$WORK/mbedtls-src" -B "$WORK/build-mbedtls-$sdk" "${common[@]}" \
    -DENABLE_TESTING=OFF -DENABLE_PROGRAMS=OFF -DMBEDTLS_FATAL_WARNINGS=OFF -DGEN_FILES=OFF >/dev/null
  cmake --build "$WORK/build-mbedtls-$sdk" --target install -j "$JOBS" >/dev/null

  cmake -S "$WORK/libssh2-src" -B "$WORK/build-libssh2-$sdk" "${common[@]}" \
    -DCRYPTO_BACKEND=mbedTLS -DMBEDTLS_INCLUDE_DIR="$prefix/include" -DMBEDTLS_LIBRARY="$prefix/lib/libmbedtls.a" \
    -DMBEDX509_LIBRARY="$prefix/lib/libmbedx509.a" -DMBEDCRYPTO_LIBRARY="$prefix/lib/libmbedcrypto.a" \
    -DENABLE_ZLIB_COMPRESSION=OFF -DBUILD_EXAMPLES=OFF -DBUILD_TESTING=OFF -DBUILD_STATIC_LIBS=ON >/dev/null
  cmake --build "$WORK/build-libssh2-$sdk" --target install -j "$JOBS" >/dev/null

  libtool -static -o "$prefix/lib/libssh2-all.a" "$prefix/lib/libssh2.a" "$prefix/lib/libmbedtls.a" \
    "$prefix/lib/libmbedx509.a" "$prefix/lib/libmbedcrypto.a" 2>/dev/null
}
build iphoneos
build iphonesimulator

HEADERS="$WORK/headers"
mkdir "$HEADERS"
cp "$WORK/install-iphoneos/include/"libssh2*.h "$HEADERS/"
cat > "$HEADERS/module.modulemap" <<'MAP'
module CLibSSH2 {
  header "libssh2.h"
  export *
}
MAP

rm -rf "$OUT"
mkdir -p "$(dirname "$OUT")"
xcodebuild -create-xcframework \
  -library "$WORK/install-iphoneos/lib/libssh2-all.a" -headers "$HEADERS" \
  -library "$WORK/install-iphonesimulator/lib/libssh2-all.a" -headers "$HEADERS" \
  -output "$OUT"
echo "Created $OUT (libssh2 $LIBSSH2_VERSION, mbedTLS $MBEDTLS_VERSION)"
