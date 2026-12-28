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
xcodebuild -quiet \
  -project apps/extension/.output/safari-app/OpenParty/OpenParty.xcodeproj \
  -scheme OpenParty -configuration Release \
  -derivedDataPath apps/extension/.output/safari-app/build \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO DEVELOPMENT_TEAM= \
  build 2>/dev/null
echo "Built: apps/extension/.output/safari-app/build/Build/Products/Release/OpenParty.app"
