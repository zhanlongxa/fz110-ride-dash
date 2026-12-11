#!/bin/zsh
# 在装了 Xcode 的 Mac 上编译 FZ110 仪表 App，并装到用数据线连着、已解锁的 iPhone 上。
set -e
cd "$(dirname "$0")"

TEAM="${TEAM:?请先设置开发团队 ID，例如：TEAM=ABCDE12345 ./安装到手机.sh（在 Xcode → Settings → Accounts 里查看）}"
DD="${TMPDIR:-/tmp}/fz110-dd"

command -v npm >/dev/null || { echo "没有 Node.js，请先安装：https://nodejs.org"; exit 1; }
xcodebuild -version >/dev/null || { echo "没有 Xcode，请先从 App Store 安装"; exit 1; }

[ -d node_modules ] || npm ci
npm run ios

JSON="$(mktemp)"
xcrun devicectl list devices --json-output "$JSON" >/dev/null
read DEVICE UDID NAME <<<"$(python3 - "$JSON" <<'PY'
import json, sys
devices = json.load(open(sys.argv[1]))["result"]["devices"]
for d in devices:
    hw = d.get("hardwareProperties", {})
    if hw.get("platform") == "iOS" and d.get("connectionProperties", {}).get("tunnelState") != "unavailable":
        print(d["identifier"], hw.get("udid", ""), d.get("deviceProperties", {}).get("name", "iPhone").replace(" ", "_"))
        break
PY
)"
rm -f "$JSON"
[ -n "$UDID" ] || { echo "没找到可用的 iPhone：请用数据线连上、解锁，并在手机上点「信任此电脑」"; exit 1; }
echo "目标手机：$NAME"

cd ios/App
xcodebuild -project App.xcodeproj -scheme App -configuration Debug \
  -destination "id=$UDID" -derivedDataPath "$DD" \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  DEVELOPMENT_TEAM="$TEAM" CODE_SIGN_STYLE=Automatic build | grep -E "error:|BUILD (SUCCEEDED|FAILED)" || true
xcrun devicectl device install app --device "$DEVICE" "$DD/Build/Products/Debug-iphoneos/App.app"
echo "已安装。手机上打开「FZ110仪表」即可；首次需在 设置 → 通用 → VPN 与设备管理 里信任开发者。"
