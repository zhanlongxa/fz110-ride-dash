# FZ110 Ride Dash

九号 FZ110 电动车的第三方骑行仪表。通过蓝牙**只读**车辆数据，在手机或电脑上显示实时车速、档位、电量、续航和骑行记录。网页版和 iOS App 用同一套代码。

> **非官方项目**，与九号公司（Segway-Ninebot）无关。「九号」「Ninebot」是其所有者的商标，这里只用于说明适配的车型。本项目只读取数据，**不向车辆写入任何设置或固件**。使用风险自负。

## 在线体验

不用连车，打开就是演示模式（模拟一段骑行数据）：

- 赛车仪表：<https://fz110-ride-dash.pages.dev/?demo=1&theme=track>
- 彩屏仪表：<https://fz110-ride-dash.pages.dev/?demo=1&theme=color>
- 摩托表盘：<https://fz110-ride-dash.pages.dev/?demo=1&theme=dial>
- 数据面板：<https://fz110-ride-dash.pages.dev/?demo=1&view=tools>

手机横屏、竖屏都可以看。有 FZ110 的话，用支持蓝牙的浏览器打开 <https://fz110-ride-dash.pages.dev/> 就能连自己的车。

| 赛车仪表 | 彩屏仪表 |
|---|---|
| ![赛车仪表](docs/screenshots/track.png) | ![彩屏仪表](docs/screenshots/color.png) |
| **摩托表盘** | **数据面板** |
| ![摩托表盘](docs/screenshots/dial.png) | ![数据面板](docs/screenshots/tools.png) |

<p align="center">
  <img src="docs/screenshots/dial-portrait.png" width="280" alt="摩托表盘竖屏" />
  <img src="docs/screenshots/track-portrait.png" width="280" alt="赛车仪表竖屏" />
</p>

截图均为演示模式的模拟数据。

## 功能

- 三种骑行仪表风格：赛车仪表、彩屏仪表、摩托表盘（圆形指针表），点右上角按钮或在仪表上左右滑动切换；网址加 `?theme=track|color|dial` 可直接打开指定风格
- 实时车速（量程 0–80 km/h）、档位、电量、电压、续航、本次极速 / 均速、骑行时长、总里程
- 超速提醒、加速计时、速度趋势图、个人纪录、CSV 导出
- 演示模式：不连车也能看效果，网址后加 `?demo=1`
- 横屏、竖屏自适应，骑行时屏幕常亮

## 适配范围

只在一台 FZ110（仪表 N9DP、固件 DIS 2.5.11）上核对过。其他车型或固件版本可能读数不对。欢迎在 Issue 里反馈你的车型和读数。

| 寄存器（仪表板 0x01） | 含义 | 状态 |
|---|---|---|
| `0x26` | 车速，u16 × 0.1 km/h | 已核对 |
| `0xB5` | 电量 % | 已核对 |
| `0x33` | 电压 × 0.01 V | 已核对 |
| `0x25` | 剩余续航 × 0.1 km | 已核对 |
| `0x24` / `0x27` | 本次极速 / 本次均速 × 0.1 km/h | 已核对 |
| `0xBA` | 本次骑行秒数 | 已核对 |
| `0xB7` + `0xB8` | 总里程（米，低字 + 高字 × 65536） | 已核对 |
| `0x09` | 档位：2 = 2 档已核对；1 / 3 档、推车、倒车待核对，未知值显示原始码 | 部分核对 |
| `0xBD` | 功率 W（有符号） | 未核对 |
| `0x23` | 温度 | 推测 |
| 板 `0x04` : `0x8A` | 胎压胎温（10 字节） | 未核对 |

## 使用

### 浏览器

需要支持 Web Bluetooth 的浏览器：电脑用 Chrome / Edge，Android 用 Chrome，iPhone 用 Bluefy（App Store 搜索安装）。

1. 车辆通电、停稳。
2. 点「连接 N9DP」，选择广播名是你车辆序列号的设备。
3. 点「按键配对」，60 秒内在车上按确认键。配对密钥只保存在当前浏览器里。
4. 配对成功后自动开始读取。

### 本地开发

需要 Node 20+。

```bash
npm ci
npm run dev      # https://localhost:5173，自签证书，首次需手动信任
npm test
npm run build
```

### iOS App

基于 Capacitor 8，需要装有 Xcode 的 Mac。免费 Apple ID 即可装到自己手机上（签名 7 天有效，到期重装）。

1. 把 `capacitor.config.ts` 和 Xcode 工程里的 Bundle ID `com.example.fz110ridedash` 改成你自己的。
2. Xcode → Settings → Accounts 登录 Apple ID，记下团队 ID。
3. iPhone 用数据线连上并解锁，然后运行：

```bash
TEAM=你的团队ID ./安装到手机.sh
```

首次打开需在 iPhone「设置 → 通用 → VPN 与设备管理」里信任开发者。

### 在线网页版（可选）

App 默认使用内置页面，不需要联网。如果你把网页部署到了自己的地址，可以在构建时指定，App 里就会出现「App 本地版 / 在线网页版」切换按钮：

```bash
VITE_WEB_BACKUP_URL=https://你的地址/ npm run ios
```

部署到 Cloudflare Pages：

```bash
npx wrangler login
CF_PAGES_PROJECT=你的项目名 npm run deploy
```

## 已知限制

- 感应解锁、锁车、动能回收设置、换档等功能走整车控制器的私有命令，本项目不支持。
- 浏览器蓝牙拿不到持续的信号强度，做不了「靠近自动解锁」。
- 切换本地版和在线版会断开蓝牙，需要重新连接。

## 致谢

蓝牙协议、配对与加密实现移植自 [NinebotDebug-web](https://github.com/yangslhappy/NinebotDebug-web) 和上游 [EVWD1337/NinebotDebug](https://github.com/EVWD1337/NinebotDebug)（MIT）。本仓库已删除其中的寄存器写入、灯光控制和 OTA 固件写入部分。

## 许可

[MIT](LICENSE)
