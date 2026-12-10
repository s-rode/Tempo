#!/bin/bash
# Signs the Firefox companion as an unlisted (self-distributed) add-on on
# addons.mozilla.org, so Firefox keeps it installed across restarts.
#
# Credentials (AMO "JWT issuer" and "JWT secret") are never stored in the repo.
# They are read from, in order:
#   1. WEB_EXT_API_KEY / WEB_EXT_API_SECRET environment variables
#   2. the macOS Keychain items "tempo-amo-jwt-issuer" / "tempo-amo-jwt-secret"
#
# Each signed version must be new: bump "version" in firefox-extension/manifest.json
# before signing again. The result lands in firefox-extension-signed/ and is
# bundled by scripts/package-firefox-extension.sh. That folder is gitignored, so the
# signed add-on stays on this Mac.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SOURCE_DIR="${ROOT_DIR}/firefox-extension"
SIGNED_DIR="${ROOT_DIR}/firefox-extension-signed"
WEB_EXT="web-ext@10.9.0"

keychain() {
  command -v security >/dev/null 2>&1 || return 0
  security find-generic-password -s "$1" -w 2>/dev/null || true
}

API_KEY="${WEB_EXT_API_KEY:-$(keychain tempo-amo-jwt-issuer)}"
API_SECRET="${WEB_EXT_API_SECRET:-$(keychain tempo-amo-jwt-secret)}"
if [[ -z "$API_KEY" || -z "$API_SECRET" ]]; then
  cat >&2 <<'MSG'
Missing AMO credentials. Generate them at
https://addons.mozilla.org/developers/addon/api/key/ and store them with:
  security add-generic-password -U -a "$USER" -s tempo-amo-jwt-issuer -w
  security add-generic-password -U -a "$USER" -s tempo-amo-jwt-secret -w
(each command asks for the value), or export WEB_EXT_API_KEY / WEB_EXT_API_SECRET.
MSG
  exit 1
fi

VERSION="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "${SOURCE_DIR}/manifest.json" | head -n 1)"
TARGET="${SIGNED_DIR}/tempo-firefox-companion-${VERSION}.xpi"
if [[ -f "$TARGET" ]]; then
  echo "Version ${VERSION} is already signed (${TARGET}). Bump the manifest version first." >&2
  exit 1
fi

if command -v bunx >/dev/null 2>&1; then RUNNER=(bunx); else RUNNER=(npx --yes); fi
ARTIFACTS="$(mktemp -d)"
trap 'rm -rf "$ARTIFACTS"' EXIT

"${RUNNER[@]}" "$WEB_EXT" lint --source-dir "$SOURCE_DIR" --warnings-as-errors
WEB_EXT_API_KEY="$API_KEY" WEB_EXT_API_SECRET="$API_SECRET" \
  "${RUNNER[@]}" "$WEB_EXT" sign \
  --channel unlisted \
  --source-dir "$SOURCE_DIR" \
  --artifacts-dir "$ARTIFACTS" \
  --approval-timeout 1800000

XPI="$(find "$ARTIFACTS" -name '*.xpi' -print -quit)"
if [[ -z "$XPI" ]]; then
  echo "web-ext finished without a signed .xpi." >&2
  exit 1
fi
mkdir -p "$SIGNED_DIR"
cp "$XPI" "$TARGET"
echo "Signed: ${TARGET}"
