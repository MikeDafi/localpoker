#!/usr/bin/env bash
#
# Build a signed production IPA on this Mac, spending no EAS Build minutes.
#
# The reason this script exists rather than a one-line `eas build --local`:
# EAS archives the project through git, and `.env` is gitignored, so the build
# worker never sees the `EXPO_PUBLIC_*` values. They are inlined into the JS
# bundle at build time, so a build without them produces an app that launches
# fine and then reports every online feature as "not configured". That is
# exactly how build 8 shipped with no working online play.
#
# So: copy `.env` into the production profile's `env` block, build, and put
# `eas.json` back. The restore runs on any exit, including a failed build or a
# Ctrl-C, so the working tree is never left carrying local values.
#
# This mirrors what `.github/workflows/ci.yml` does from repository secrets.
#
# Usage: scripts/build-ios-local.sh [output-path]

set -euo pipefail

cd "$(dirname "$0")/.."

OUTPUT="${1:-$PWD/build/localpoker.ipa}"
BACKUP="$(mktemp -t eas-json)"

# See docs/store/EAS-SUBMIT.md: an exported GIT_CONFIG_COUNT with an empty
# value makes git refuse to run, and `pod install` then fails with nothing but
# "Unknown error" from the Install pods phase.
export GIT_CONFIG_COUNT=0
export PATH="/opt/homebrew/bin:$PATH"

# Xcode. From April 2027 App Store Connect refuses uploads not built with the
# iOS 27 SDK, so default to Xcode 27.3, installed beside 26.x rather than over
# it. Build 81 was the first built this way. Set DEVELOPER_DIR to override, for
# example to rebuild an older release on /Applications/Xcode.app.
if [ -z "${DEVELOPER_DIR:-}" ] && [ -d /Applications/Xcode-27.3.0.app ]; then
  export DEVELOPER_DIR=/Applications/Xcode-27.3.0.app/Contents/Developer
fi
xcode_version="$(xcodebuild -version 2>/dev/null | head -1 || true)"
echo "Xcode: ${xcode_version:-unknown} (${DEVELOPER_DIR:-xcode-select default})"

# macOS 27 needs the clang wrapper in front of Xcode's own; see
# docs/store/EAS-SUBMIT.md. Only present on the machine that needs it.
if [ -d "$HOME/.local/share/xcode-clang-wrap" ]; then
  export PATH="$HOME/.local/share/xcode-clang-wrap:$PATH"
fi

# App Store Connect API key for signing. Anything already exported wins;
# otherwise use the one key altool also reads from ~/.appstoreconnect. The key
# id is in its filename and the issuer id sits beside it, so nothing
# account-specific has to live in this repository.
ASC_DIR="$HOME/.appstoreconnect"
if [ -z "${EXPO_ASC_API_KEY_PATH:-}" ]; then
  keys=("$ASC_DIR"/private_keys/AuthKey_*.p8)
  if [ ${#keys[@]} -eq 1 ] && [ -f "${keys[0]}" ]; then
    export EXPO_ASC_API_KEY_PATH="${keys[0]}"
  fi
fi
if [ -z "${EXPO_ASC_KEY_ID:-}" ] && [ -n "${EXPO_ASC_API_KEY_PATH:-}" ]; then
  key_file="$(basename "$EXPO_ASC_API_KEY_PATH" .p8)"
  export EXPO_ASC_KEY_ID="${key_file#AuthKey_}"
fi
if [ -z "${EXPO_ASC_ISSUER_ID:-}" ] && [ -f "$ASC_DIR/issuer" ]; then
  EXPO_ASC_ISSUER_ID="$(tr -d '[:space:]' < "$ASC_DIR/issuer")"
  export EXPO_ASC_ISSUER_ID
fi
for var in EXPO_ASC_API_KEY_PATH EXPO_ASC_KEY_ID EXPO_ASC_ISSUER_ID; do
  if [ -z "${!var:-}" ]; then
    echo "error: $var is not set and could not be found under $ASC_DIR." >&2
    exit 1
  fi
done
export EXPO_APPLE_TEAM_ID="${EXPO_APPLE_TEAM_ID:-D7VUBSSP2F}"
export EXPO_APPLE_TEAM_TYPE="${EXPO_APPLE_TEAM_TYPE:-INDIVIDUAL}"
# Source maps are not uploaded from local builds.
export SENTRY_DISABLE_AUTO_UPLOAD="${SENTRY_DISABLE_AUTO_UPLOAD:-true}"

if [ ! -f .env ]; then
  echo "error: .env is missing. Copy .env.example and fill it in." >&2
  exit 1
fi

cp eas.json "$BACKUP"
restore() { cp "$BACKUP" eas.json && rm -f "$BACKUP"; }
trap restore EXIT

node -e '
  const fs = require("fs");

  const env = {};
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const value = match[2].trim().replace(/^["\x27]|["\x27]$/g, "");
    if (match[1].startsWith("EXPO_PUBLIC_") && value) env[match[1]] = value;
  }

  // Online play is dead without these three and the app says nothing about it,
  // so refuse to build rather than ship another silently offline binary.
  const required = [
    "EXPO_PUBLIC_FIREBASE_API_KEY",
    "EXPO_PUBLIC_FIREBASE_DATABASE_URL",
    "EXPO_PUBLIC_FIREBASE_PROJECT_ID",
  ];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) {
    console.error("error: .env is missing " + missing.join(", "));
    process.exit(1);
  }

  const easJson = JSON.parse(fs.readFileSync("eas.json", "utf8"));
  easJson.build.production.env = { ...(easJson.build.production.env ?? {}), ...env };
  fs.writeFileSync("eas.json", JSON.stringify(easJson, null, 2) + "\n");
  console.log("Injected " + Object.keys(env).length + " EXPO_PUBLIC_ values into eas.json.");
'

# Some features change what the app *discloses*, not just what it does. A build
# carrying one of them makes the published privacy label wrong until the label
# is updated, and the label is published per version, so the moment to catch it
# is here, before the binary exists.
privacy_pending=()

# Sentry: a build that ships a DSN collects Crash Data. The label on record
# today says no diagnostics, which is correct for every build made before the
# DSN existed.
if grep -qE '^EXPO_PUBLIC_SENTRY_DSN=.+' .env; then
  privacy_pending+=("Sentry -> Diagnostics > Crash Data")
fi

# Notifications: an Expo push token is a per-install device identifier, stored
# against the uid, so it is Device ID and it is linked. Opt-in and defaulting
# to off does not exempt it, because the label describes what the binary can
# do. Detected from source rather than from .env, since nothing configures it.
if [ -f src/services/pushSetup.ts ]; then
  privacy_pending+=("Push notifications -> Identifiers > Device ID, linked")
fi

if [ ${#privacy_pending[@]} -gt 0 ]; then
  echo
  echo "NOTE: this build carries features that App Privacy has to cover:"
  for item in "${privacy_pending[@]}"; do
    echo "      - $item"
  done
  echo "      Both are already declared and published, so there is nothing to do"
  echo "      unless you have added another SDK. This stays as a tripwire: if a"
  echo "      declaration is ever removed, the label silently stops matching the"
  echo "      binary. See docs/store/APP-PRIVACY-LABELS.md."
  echo
fi

mkdir -p "$(dirname "$OUTPUT")"

npx eas-cli@latest build \
  --platform ios \
  --profile production \
  --local \
  --non-interactive \
  --output "$OUTPUT"

echo
echo "Built $OUTPUT"
echo "Next: xcrun altool --upload-app -f \"$OUTPUT\" -t ios --apiKey $EXPO_ASC_KEY_ID --apiIssuer \$(cat ~/.appstoreconnect/issuer)"
