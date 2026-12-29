#!/bin/sh
# Builds the Safari app. Needs a Mac with Xcode. The Xcode project is generated, not stored.
set -eu
cd "$(dirname "$0")/.."
npm run build:safari -w @openparty/extension
xcrun safari-web-extension-packager apps/extension/.output/safari-mv3 \
  --project-location apps/extension/.output/safari-app \
  --app-name OpenParty \
  --bundle-identifier org.openparty.OpenParty \
  --swift --macos-only --copy-resources --no-open --no-prompt --force
# With a team ID the app is signed for distribution, ready to be notarized.
if [ -n "${APPLE_TEAM_ID:-}" ]; then
  set -- CODE_SIGN_STYLE=Manual "CODE_SIGN_IDENTITY=Developer ID Application" \
    "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" ENABLE_HARDENED_RUNTIME=YES \
    OTHER_CODE_SIGN_FLAGS=--timestamp CODE_SIGN_INJECT_BASE_ENTITLEMENTS=NO
else
  set -- CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO DEVELOPMENT_TEAM=
fi
xcodebuild -quiet \
  -project apps/extension/.output/safari-app/OpenParty/OpenParty.xcodeproj \
  -scheme OpenParty -configuration Release \
  -derivedDataPath apps/extension/.output/safari-app/build \
  MARKETING_VERSION="$(node -p "require('./apps/extension/package.json').version")" \
  "$@" \
  build
echo "Built: apps/extension/.output/safari-app/build/Build/Products/Release/OpenParty.app"
