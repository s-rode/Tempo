#!/bin/bash
# Packages the Firefox companion for the app bundle.
#
# Always writes the unsigned ZIP (for about:debugging during development).
# If a signed XPI for the current manifest version exists in
# firefox-extension-signed/, it is bundled too, so Firefox can install the
# companion permanently. Sign a new version with scripts/sign-firefox-extension.sh.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SOURCE_DIR="${ROOT_DIR}/firefox-extension"
OUTPUT_DIR="${ROOT_DIR}/build-resources/firefox-extension"

VERSION="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "${SOURCE_DIR}/manifest.json" | head -n 1)"
if [[ -z "$VERSION" ]]; then
  echo "Could not read the version from ${SOURCE_DIR}/manifest.json" >&2
  exit 1
fi

rm -rf "$OUTPUT_DIR"
mkdir -p "$OUTPUT_DIR"
(cd "$SOURCE_DIR" && zip -X -q "${OUTPUT_DIR}/Tempo-Firefox-Companion-UNSIGNED.zip" manifest.json background.js content.js)

SIGNED="${ROOT_DIR}/firefox-extension-signed/tempo-firefox-companion-${VERSION}.xpi"
if [[ -f "$SIGNED" ]]; then
  cp "$SIGNED" "${OUTPUT_DIR}/Tempo-Firefox-Companion.xpi"
  echo "Bundling signed Firefox companion ${VERSION}."
else
  echo "No signed Firefox companion for version ${VERSION}; bundling the unsigned ZIP only." >&2
  echo "Run scripts/sign-firefox-extension.sh to sign it." >&2
fi
