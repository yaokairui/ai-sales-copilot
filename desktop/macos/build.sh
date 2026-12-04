#!/bin/bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf 'Usage: bash desktop/macos/build.sh OUTPUT_DIRECTORY\n' >&2
  exit 2
fi

script_dir="$(cd "$(dirname "$0")" && pwd)"
output="$1"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
app="$output/SalesCopilotReceiver.app"
share="$app/Contents/PlugIns/SalesCopilotShare.appex"
if [[ -e "$app" ]]; then
  printf 'Output already exists: %s\n' "$app" >&2
  exit 2
fi

identity="${COPILOT_CODESIGN_IDENTITY:--}"
group="${COPILOT_APP_GROUP:-}"
if [[ -n "$group" && ( "$identity" == "-" || ! "$group" =~ ^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$ ) ]]; then
  printf 'An app group requires a signing identity and a team-prefixed group identifier.\n' >&2
  exit 2
fi

temporary="$(mktemp -d "${TMPDIR:-/tmp}/sales-copilot-build.XXXXXX")"
cleanup() {
  for file in "$temporary/Share.entitlements" "$temporary/App.entitlements"; do
    if [[ -f "$file" ]]; then rm "$file"; fi
  done
  rmdir "$temporary"
}
trap cleanup EXIT

mkdir -p "$app/Contents/MacOS" "$share/Contents/MacOS"
cp "$script_dir/Resources/App.plist" "$app/Contents/Info.plist"
cp "$script_dir/Resources/Share.plist" "$share/Contents/Info.plist"
cp "$script_dir/Resources/Share.entitlements" "$temporary/Share.entitlements"

if [[ -n "$group" ]]; then
  for plist in "$app/Contents/Info.plist" "$share/Contents/Info.plist"; do
    /usr/libexec/PlistBuddy -c "Add :CopilotAppGroup string $group" "$plist"
  done
  printf '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>\n' > "$temporary/App.entitlements"
  for entitlements in "$temporary/Share.entitlements" "$temporary/App.entitlements"; do
    /usr/libexec/PlistBuddy -c 'Add :com.apple.security.application-groups array' -c "Add :com.apple.security.application-groups:0 string $group" "$entitlements"
  done
fi

target="$(uname -m)-apple-macos13.0"
sources=("$script_dir/Sources/Delivery.swift" "$script_dir/Sources/DeliveryScreen.swift")
xcrun swiftc -target "$target" -parse-as-library -O -module-name SalesCopilotReceiver \
  "${sources[@]}" "$script_dir/Sources/ReceiverApp.swift" -o "$app/Contents/MacOS/SalesCopilotReceiver"
xcrun swiftc -target "$target" -parse-as-library -application-extension -O -module-name SalesCopilotShare \
  "${sources[@]}" "$script_dir/Sources/ShareViewController.swift" \
  -Xlinker -e -Xlinker _NSExtensionMain -framework Foundation -o "$share/Contents/MacOS/SalesCopilotShare"

codesign --force --sign "$identity" --entitlements "$temporary/Share.entitlements" "$share"
if [[ -n "$group" ]]; then
  codesign --force --sign "$identity" --entitlements "$temporary/App.entitlements" "$app"
else
  codesign --force --sign "$identity" "$app"
fi
codesign --verify --deep --strict "$app"
printf '%s\n' "$app"
