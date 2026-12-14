# FZ110 Ride Dash

九号 FZ110 电动车的第三方骑行仪表。通过蓝牙**只读**车辆数据，在手机或电脑上显示实时车速、档位、电量、续航和骑行记录。网页版和 iOS App 用同一套代码。

> **非官方项目**，与九号公司（Segway-Ninebot）无关。「九号」「Ninebot」是其所有者的商标，这里只用于说明适配的车型。本项目只读取数据，**不向车辆写入任何设置或固件**。使用风险自负。

## 功能

- 五种骑行仪表风格：赛车、彩屏、摩托表盘、脉冲档域、Moto Sport；点右上角按钮或在仪表上左右滑动切换；本地地址加 `?theme=track|color|dial|hud|moto` 可直接打开指定风格
- 原厂氮气（寄存器 `0x5E`）余量与喷射状态，可切模拟充能或关闭；脉冲 / Moto 主题支持边缘流光与喷射动效
- 实时车速（量程 0–80 km/h）、档位、电量、电压、续航、功率、本次极速 / 均速、骑行时长、总里程
- 停车画面、超速提醒、加速计时、速度趋势、个人纪录与行程回放、CSV 导出
- 疑似打滑推断（非车辆 TCS 信号）与只读寄存器快照对比
- 演示模式：不连车也能看效果，本地地址后加 `?demo=1`
- 横屏、竖屏自适应，骑行时屏幕常亮

## 预览截图

演示模式截图（本地运行，`?demo=1`）。横屏为手机横置尺寸。

| 脉冲档域 | Moto Sport |
|---|---|
| ![脉冲档域](docs/screenshots/hud.png) | ![Moto Sport](docs/screenshots/moto.png) |
| **赛车仪表** | **彩屏仪表** |
| ![赛车仪表](docs/screenshots/track.png) | ![彩屏仪表](docs/screenshots/color.png) |
| **摩托表盘** | **连接页** |
| ![摩托表盘](docs/screenshots/dial.png) | ![连接页](docs/screenshots/tools.png) |

<p align="center">
  <img src="docs/screenshots/hud-portrait.png" width="220" alt="脉冲档域竖屏" />
  <img src="docs/screenshots/moto-portrait.png" width="220" alt="Moto Sport 竖屏" />
  <img src="docs/screenshots/dial-portrait.png" width="220" alt="摩托表盘竖屏" />
  <img src="docs/screenshots/track-portrait.png" width="220" alt="赛车仪表竖屏" />
</p>

## 适配范围

只在一台 FZ110（仪表 N9DP、固件 DIS 2.5.11）上核对过。其他车型或固件版本可能读数不对。欢迎在 [Issue](https://github.com/zhanlongxa/fz110-ride-dash/issues) 里反馈你的车型和读数。

| 寄存器（仪表板 0x01） | 含义 | 状态 |
|---|---|---|
| `0x26` | 车速，u16 × 0.1 km/h | 已核对 |
| `0xB5` | 电量 % | 已核对 |
| `0x33` | 电压 × 0.01 V | 已核对 |
| `0x25` | 剩余续航 × 0.1 km | 已核对 |
| `0x24` / `0x27` | 本次极速 / 本次均速 × 0.1 km/h | 已核对 |
| `0xBA` | 本次骑行秒数 | 已核对 |
| `0xB7` + `0xB8` | 总里程（米，低字 + 高字 × 65536） | 已核对 |
| `0x09` | 档位：0=推行 A，1/2/3；停车画面独立于真实档位 | 已核对 |
| `0xBD` | 功率 W（有符号；负值为动能回收） | 已核对 |
| `0x5E` | 原厂氮气：字节 0=余量 0–100；字节 1：0=喷射中，1=待命/充能 | 已核对 |
| `0x23` | 温度 | 推测 |
| 板 `0x04` : `0x8A` | 胎压胎温（10 字节） | 未核对 |

## 使用

### 浏览器

需要支持 Web Bluetooth 的浏览器：电脑用 Chrome / Edge，Android 用 Chrome，iPhone 用 Bluefy（App Store 搜索安装）。

1. 车辆通电、停稳。
2. 本地运行后打开页面，点「连接 N9DP」，选择广播名是你车辆序列号的设备。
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

演示模式：`https://localhost:5173/?demo=1&theme=moto`

本仓库**不提供、也不维护在线网页部署**。请自行本地运行或按下方说明安装 iOS App。

### iOS App

基于 Capacitor 8，需要装有 Xcode 的 Mac。免费 Apple ID 即可装到自己手机上（签名 7 天有效，到期重装）。

1. 把 `capacitor.config.ts` 和 Xcode 工程里的 Bundle ID `com.example.fz110ridedash` 改成你自己的。
2. Xcode → Settings → Accounts 登录 Apple ID，记下团队 ID。
3. iPhone 用数据线连上并解锁，然后运行：

```bash
TEAM=你的团队ID ./安装到手机.sh
```

首次打开需在 iPhone「设置 → 通用 → VPN 与设备管理」里信任开发者。

可选：若你自己部署了备份网页，构建时指定后 App 里会出现本地 / 网页切换：

```bash
VITE_WEB_BACKUP_URL=https://你的地址/ npm run ios
```

## 已知限制

- 感应解锁、锁车、动能回收设置、换档等功能走整车控制器的私有命令，本项目不支持。
- 浏览器蓝牙拿不到持续的信号强度，做不了「靠近自动解锁」。
- 「疑似打滑」由车速/功率变化推断，不是车辆 TCS 寄存器。
- 本公开版不含固件刷写与寄存器写入。

## 致谢

蓝牙协议、配对与加密实现移植自 [NinebotDebug-web](https://github.com/yangslhappy/NinebotDebug-web) 和上游 [EVWD1337/NinebotDebug](https://github.com/EVWD1337/NinebotDebug)（MIT）。本仓库已删除其中的寄存器写入、灯光控制和 OTA 固件写入部分。

## 许可

[MIT](LICENSE)
