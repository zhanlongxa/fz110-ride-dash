// @ts-nocheck — 逐字节移植自参考实现（MIT），保持行为一致，不做类型改写
/* BLE 客户端：连接 / precomm / pair / login / auth / 只读寄存器
 *
 * 只读版本：已移除写寄存器、灯光和 OTA 固件写入。
 * 逐字节保留 nninebot 网页版（MIT：EVWD1337/NinebotDebug、
 * sunce66666666/Ninebot-BFG-Calibration）的原始行为。
 */

import { concat, hex, randomBytes, sleep } from './bytes';
import { Encryption2 } from './encryption2';
import { PROTOCOL2_BT_ID, UUID_RX_NINEBOT, UUID_RX_NORDIC, UUID_SERVICE_NINEBOT, UUID_SERVICE_NORDIC, UUID_TX_NINEBOT, UUID_TX_NORDIC } from './constants';
function bytesToHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

class NinebotBleClient {
  constructor(listener) {
    this.listener = listener || {};
    this.device = null;
    this.server = null;
    this.tx = null;
    this.rx = null;
    this.encryption = null;
    this.deviceName = "";
    this.counter = 2;
    this.highestReceived = -1;
    this.pending = null;
    this.authenticated = false;
    this.writeQueue = Promise.resolve();
    this.receiveBuffer = new Uint8Array(0);
    this.notificationQueue = Promise.resolve();
    this.identity = null;
    this.disconnecting = false;
    this.gattListenersAttached = false;
    this.debugCaptureBle = false;
  }

  log(message) {
    this.listener.onLog?.(message);
  }

  status(message) {
    this.listener.onStatus?.(message);
  }

  /* ---------------------------------------------------------------- */
  /* connection                                                       */
  /* ---------------------------------------------------------------- */

  async connect(nameOverride = "", deviceOverride = null, requestOptions = null) {
    if (!deviceOverride && !navigator.bluetooth) {
      throw new Error(
        "此浏览器不支持 Web Bluetooth。请使用 Bluefy（iOS）或 Chrome/Edge（桌面/Android）。"
      );
    }
    let device = deviceOverride;
    if (!device) {
      this.status("正在打开蓝牙设备选择器…");
      device = await navigator.bluetooth.requestDevice(
        requestOptions || {
          acceptAllDevices: true,
          optionalServices: [UUID_SERVICE_NORDIC, UUID_SERVICE_NINEBOT],
        }
      );
    } else {
      this.status("使用已发现的设备…");
    }
    this.device = device;
    this.disconnecting = false;
    const override = String(nameOverride || "").trim();
    this.deviceName = override || device.name || "";
    this.log(
      `selected_device_name=${device.name || "(null)"}${override ? ` override=${override}` : ""} id=${device.id}`
    );

    if (!this.deviceName) {
      throw new Error(
        "系统没有返回设备广播名。Encryption2 初始密钥由广播名派生，无法继续。请确认车辆仪表已通电并在 Bluefy 中选择带 SN 名称的设备。"
      );
    }

    if (!this.device.__fz110DisconnectHooked) {
      this.device.__fz110DisconnectHooked = true;
      this.device.addEventListener("gattserverdisconnected", () => {
        if (this.disconnecting) return;
        this.handleUnexpectedDisconnect("车辆蓝牙已断开");
      });
    }

    this.status("正在建立 GATT 连接…");
    this.server = await this.device.gatt.connect();

    let service = null;
    let txUuid = UUID_TX_NORDIC;
    let rxUuid = UUID_RX_NORDIC;
    try {
      service = await this.server.getPrimaryService(UUID_SERVICE_NORDIC);
      this.log(`匹配 Ninebot service=${UUID_SERVICE_NORDIC}`);
    } catch (error) {
      this.log(`Nordic 服务未找到：${error.message}`);
    }
    if (!service) {
      try {
        service = await this.server.getPrimaryService(UUID_SERVICE_NINEBOT);
        txUuid = UUID_TX_NINEBOT;
        rxUuid = UUID_RX_NINEBOT;
        this.log(`匹配 Ninebot service=${UUID_SERVICE_NINEBOT}`);
      } catch (error) {
        this.log(`Ninebot 服务未找到：${error.message}`);
      }
    }
    if (!service) {
      await this.logGattInventory();
      throw new Error("该设备没有官方 Ninebot GATT 服务；可能选错了 BLE 设备，未发送握手。");
    }

    this.tx = await service.getCharacteristic(txUuid);
    this.rx = await service.getCharacteristic(rxUuid);
    this.log(
      `tx_properties=0x${(this.tx.properties.write ? 0x04 : 0) |
      (this.tx.properties.writeWithoutResponse ? 0x08 : 0)} write_type=${
      this.tx.properties.writeWithoutResponse ? "no-response" : "with-response"
    }`
    );

    this.rx.addEventListener("characteristicvaluechanged", (event) => {
      const value = event.target.value;
      if (!value) return;
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      this.notificationQueue = this.notificationQueue
        .then(() => this.handleNotification(bytes))
        .catch((error) => this.fail(`处理车辆通知失败：${error.message}`));
    });
    await this.rx.startNotifications();
    this.log("通知通道已启用");

    this.encryption = await Encryption2.create(this.deviceName);
    this.counter = 2;
    this.highestReceived = -1;
    this.receiveBuffer = new Uint8Array(0);
    this.authenticated = false;

    this.status("蓝牙通道已连接，正在识别车辆…");
    try {
      await this.precomm();
    } catch (error) {
      this.fail(`读取车辆身份失败：${error.message}`);
      throw error;
    }
    return this.identity;
  }

  async logGattInventory() {
    try {
      const services = await this.server.getPrimaryServices();
      for (const service of services) {
        this.log(`GATT service ${service.uuid}`);
        try {
          const chars = await service.getCharacteristics();
          for (const char of chars) {
            this.log(`  char ${char.uuid} properties=0x${char.properties.write ? 4 : 0}${char.properties.notify ? 16 : 0}`);
          }
        } catch (error) {
          this.log(`  (characters unavailable: ${error.message})`);
        }
      }
    } catch (error) {
      this.log(`GATT 清单读取失败：${error.message}`);
    }
  }

  disconnect(reason = "已断开车辆连接") {
    this.disconnecting = true;
    this.authenticated = false;
    this.rejectPending(new Error(reason));
    try {
      if (this.server && this.server.connected) this.server.disconnect();
    } catch (error) {
      this.log(`disconnect: ${error.message}`);
    }
    this.server = null;
    this.tx = null;
    this.rx = null;
    this.listener.onDisconnected?.(reason);
  }

  handleUnexpectedDisconnect(reason) {
    this.authenticated = false;
    this.rejectPending(new Error(reason));
    this.listener.onDisconnected?.(reason);
  }

  fail(message) {
    this.log(message);
    this.disconnect(message);
  }

  /* ---------------------------------------------------------------- */
  /* framing helpers                                                  */
  /* ---------------------------------------------------------------- */

  static buildBoardPlainFrame(boardId, command, index, data) {
    if (data.length > 255) throw new Error("单帧数据超过 255 字节");
    return concat(
      new Uint8Array([0x5a, 0xa5, data.length, PROTOCOL2_BT_ID, boardId, command, index]),
      data
    );
  }

  buildBoardPlainFrame(boardId, command, index, data) {
    return NinebotBleClient.buildBoardPlainFrame(boardId, command, index, data);
  }

  nextCounter() {
    const value = this.counter++;
    if (value > 0xffff) throw new Error("Encryption2 计数器已耗尽");
    return value;
  }

  /* ---------------------------------------------------------------- */
  /* writes                                                           */
  /* ---------------------------------------------------------------- */

  async writeWire(bytes, preferNoResponse = false) {
    if (this.debugCaptureBle) this.log(`[tx] ${bytesToHex(bytes)}`);
    if (!this.tx) throw new Error("蓝牙写入通道不可用");
    const task = this.writeQueue.then(
      () => this.rawWrite(bytes, preferNoResponse),
      () => this.rawWrite(bytes, preferNoResponse)
    );
    this.writeQueue = task.catch(() => {});
    return task;
  }

  async rawWrite(bytes, preferNoResponse = false) {
    const tx = this.tx;
    if (!tx) throw new Error("蓝牙写入通道不可用");

    const noResponse = preferNoResponse && tx.properties.writeWithoutResponse;
    if (noResponse) {
      if (typeof tx.writeValueWithoutResponse === "function") await tx.writeValueWithoutResponse(bytes);
      else await tx.writeValue(bytes);
      await sleep(8);
      return;
    }

    if (bytes.length <= 180) {
      if (tx.properties.write) {
        if (typeof tx.writeValueWithResponse === "function") await tx.writeValueWithResponse(bytes);
        else await tx.writeValue(bytes);
      } else if (tx.properties.writeWithoutResponse) {
        if (typeof tx.writeValueWithoutResponse === "function") await tx.writeValueWithoutResponse(bytes);
        else await tx.writeValue(bytes);
        await sleep(4);
      } else {
        throw new Error("TX 特征不支持写入");
      }
      return;
    }

    // Frames are at most 148 bytes, but keep this path for safety.
    for (let offset = 0; offset < bytes.length; offset += 180) {
      const chunk = bytes.subarray(offset, Math.min(offset + 180, bytes.length));
      if (tx.properties.write) {
        if (typeof tx.writeValueWithResponse === "function") await tx.writeValueWithResponse(chunk);
        else await tx.writeValue(chunk);
      } else {
        if (typeof tx.writeValueWithoutResponse === "function") await tx.writeValueWithoutResponse(chunk);
        else await tx.writeValue(chunk);
      }
    }
  }

  /* ---------------------------------------------------------------- */
  /* notifications / pending requests                                 */
  /* ---------------------------------------------------------------- */

  async handleNotification(chunk) {
    if (this.debugCaptureBle) this.log(`[rx] ${bytesToHex(chunk)}`);
    const merged = new Uint8Array(this.receiveBuffer.length + chunk.length);
    merged.set(this.receiveBuffer);
    merged.set(chunk, this.receiveBuffer.length);
    this.receiveBuffer = merged;

    let offset = 0;
    while (this.receiveBuffer.length - offset >= 3) {
      const all = this.receiveBuffer;
      if (all[offset] !== 0x5a || all[offset + 1] !== 0xa5) {
        offset++;
        continue;
      }
      const payloadLength = all[offset + 2];
      const wireLength = payloadLength + 13;
      if (all.length - offset < wireLength) break;
      const frame = all.slice(offset, offset + wireLength);
      offset += wireLength;
      await this.dispatchFrame(frame);
    }
    this.receiveBuffer = this.receiveBuffer.slice(offset);
  }

  async dispatchFrame(wireFrame) {
    const request = this.pending;
    if (!request) return;

    let plain;
    if (request.initial) {
      plain = this.encryption.decryptInitial(wireFrame);
    } else {
      const decoded = await this.encryption.decryptFrame(wireFrame);
      if (!decoded.valid) {
        throw new Error("车辆响应 MAC 校验失败");
      }
      if (decoded.counter <= this.highestReceived) return;
      this.highestReceived = decoded.counter;
      this.counter = Math.max(this.counter, decoded.counter + 1);
      plain = decoded.plain;
    }

    if (plain.length < 7 || plain.length !== (plain[2] & 0xff) + 7) {
      throw new Error("车辆响应长度字段不一致");
    }
    if (request.predicate(plain)) {
      this.clearPending();
      request.resolve(plain);
    } else if (request.interim) {
      request.interim(plain);
    }
  }

  clearPending() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending = null;
  }

  rejectPending(error) {
    const request = this.pending;
    if (!request) return;
    clearTimeout(request.timer);
    this.pending = null;
    request.reject(error);
  }

  newPending(predicate, timeoutMs, initial, interim, soft = false) {
    if (this.pending) throw new Error("上一条 BLE 请求尚未完成");
    return new Promise((resolve, reject) => {
      const request = {
        predicate,
        initial,
        resolve,
        reject,
        interim,
        timer: null
      };
      this.pending = request;
      request.timer = setTimeout(() => {
        if (this.pending !== request) return;
        this.pending = null;
        if (soft) {
          reject(new Error("寄存器无应答"));
          return;
        }
        reject(new Error("车辆响应超时；连接已停止以确保状态确定"));
        this.fail("车辆响应超时，已断开连接");
      }, timeoutMs);
    });
  }

  async requestInitial(plain, predicate, timeoutMs, interim) {
    const promise = this.newPending(predicate, timeoutMs, true, interim);
    try {
      await this.writeWire(this.encryption.encryptInitial(plain));
    } catch (error) {
      this.rejectPending(error);
      promise.catch(() => {});
      throw error;
    }
    return promise;
  }

  async requestSession(plain, predicate, timeoutMs, interim, preferNoResponse = false, soft = false) {
    const promise = this.newPending(predicate, timeoutMs, false, interim, soft);
    try {
      const counter = this.nextCounter();
      const wire = await this.encryption.encryptFrame(counter, plain);
      await this.writeWire(wire, preferNoResponse);
    } catch (error) {
      this.rejectPending(error);
      promise.catch(() => {});
      throw error;
    }
    return promise;
  }

  async sendEncryptedNoWait(plain, preferNoResponse = false) {
    const counter = this.nextCounter();
    const wire = await this.encryption.encryptFrame(counter, plain);
    await this.writeWire(wire, preferNoResponse);
  }

  /* ---------------------------------------------------------------- */
  /* authentication                                                   */
  /* ---------------------------------------------------------------- */

  async precomm() {
    const plain = hex("5AA5003E045B00");
    const frame = await this.requestInitial(
      plain,
      (f) => f.length >= 37 && f[3] === 0x04 && f[5] === 0x5b,
      6000
    );
    const savedKey = frame[6] !== 0;
    const authParameter = frame.slice(7, 23);
    const serialBytes = frame.slice(23, 37);
    const serial = new TextDecoder("ascii")
      .decode(serialBytes)
      .replace(/\0/g, "")
      .trim()
      .toUpperCase();
    if (!/^[A-Z0-9]{14}$/.test(serial)) {
      throw new Error("车辆未返回有效的 14 字节序列号");
    }
    this.identity = {
      savedKey,
      authParameter,
      serialBytes,
      serial
    };
    this.log(
      `Vehicle identity serial=${serial.slice(0, 2)}****${serial.slice(-4)} saved_key=${savedKey}`
    );
    this.listener.onIdentity?.(this.identity);
    return this.identity;
  }

  async login(key16) {
    const identity = await this.precomm();
    if (!identity.savedKey) throw new Error("车辆没有已保存的 BLE 密码，请先临时配对");
    await this.encryption.establish(key16, identity.authParameter);
    this.counter = 2;
    this.highestReceived = -1;
    await this.authenticate(identity.serialBytes);
  }

  async pair() {
    const identity = this.identity || (await this.precomm());
    const secret = randomBytes(32);
    await this.encryption.establish(secret.slice(0, 16), identity.authParameter);
    this.counter = 2;
    this.highestReceived = -1;

    this.status("正在准备临时配对…");
    for (let index = 0; index < 3; index++) {
      await this.sendEncryptedNoWait(
        concat(hex("5AA50E3E045D00"), identity.serialBytes)
      );
      if (index < 2) await sleep(510);
    }

    await this.encryption.establishPairing(identity.authParameter);
    this.highestReceived = -1;

    this.status("配对请求已发送，请在车辆按键上确认…");
    const reply = await this.requestSession(
      concat(hex("5AA5203E045C00"), secret),
      (f) => f.length >= 7 && f[3] === 0x04 && f[5] === 0x5c && f[6] !== 0,
      60000,
      (f) => {
        if (f[6] === 0) {
          this.status("请在车辆按键上确认配对，最多等待 60 秒…");
        }
      }
    );
    if (reply[6] !== 1) throw new Error("车辆拒绝临时配对");

    await this.encryption.establish(secret.slice(0, 16), identity.authParameter);
    await this.authenticate(identity.serialBytes);
    return secret.slice(0, 16);
  }

  async authenticate(serialBytes) {
    const reply = await this.requestSession(
      concat(hex("5AA50E3E045D00"), serialBytes),
      (f) => f.length >= 7 && f[3] === 0x04 && f[5] === 0x5d,
      6000
    );
    if (reply[6] !== 1) throw new Error("车辆拒绝认证");
    this.authenticated = true;
    this.listener.onAuthenticated?.();
  }

  /* ---------------------------------------------------------------- */
  /* 以下为本工程追加的便捷方法（不改动上面的原始逻辑）                    */
  /* ---------------------------------------------------------------- */

  /** 读 BFG 计量模块状态：profile / SOC / 容量 + 仪表电压配置 */
  async readBfgState() {
    const profile = (await this.readBfgRegister(0x00, 1))[0];
    const soc = (await this.readBfgRegister(0x02, 1))[0];
    const capacityBytes = await this.readBfgRegister(0x1c, 2);
    const capacity = (capacityBytes[0] & 0xff) | ((capacityBytes[1] & 0xff) << 8);

    let voltageConfig = null;
    let meterVersion = null;
    try {
      const v = await this.readDisRegister(0x92, 2);
      voltageConfig = (v[0] & 0xff) | ((v[1] & 0xff) << 8);
    } catch (error) {
      this.log(`DIS 0x92 读取失败: ${error.message}`);
    }
    try {
      const m = await this.readDisRegister(0x3d, 2);
      meterVersion = (m[0] & 0xff) | ((m[1] & 0xff) << 8);
    } catch (error) {
      this.log(`DIS 0x3D 读取失败: ${error.message}`);
    }
    return { profile, soc, capacity, voltageConfig, meterVersion };
  }

  /* ---------------------------------------------------------------- */
  /* BFG metering module (0x10)                                       */
  /* ---------------------------------------------------------------- */

  static buildRegisterReadFrame(module, index, length) {
    return new Uint8Array([0x5a, 0xa5, 0x01, 0x3e, module, 0x01, index, length]);
  }

  async readRegister(module, index, length = 2) {
    const plain = NinebotBleClient.buildRegisterReadFrame(module, index, length);
    const response = await this.requestSession(
      plain,
      (f) =>
      f.length >= 7 + length &&
      f[3] === module &&
      f[4] === 0x3e &&
      f[5] === 0x04 &&
      f[6] === (index & 0xff),
      4000,
      null,
      true
    );
    return response.slice(7, 7 + length);
  }

  async readRegisterSoft(module, index, length = 2, timeoutMs = 900) {
    const plain = NinebotBleClient.buildRegisterReadFrame(module, index, length);
    const response = await this.requestSession(
      plain,
      (f) =>
      f.length >= 7 + length &&
      f[3] === module &&
      f[4] === 0x3e &&
      f[5] === 0x04 &&
      f[6] === (index & 0xff),
      timeoutMs,
      null,
      true,
      true
    );
    return response.slice(7, 7 + length);
  }

  readBfgRegister(index, length = 2) {
    return this.readRegister(0x10, index, length);
  }

  readDisRegister(index, length = 2) {
    return this.readRegister(0x01, index, length);
  }
}

const NinebotUuids = {
  SERVICE_NORDIC: UUID_SERVICE_NORDIC,
  TX_NORDIC: UUID_TX_NORDIC,
  RX_NORDIC: UUID_RX_NORDIC,
  SERVICE_NINEBOT: UUID_SERVICE_NINEBOT,
  TX_NINEBOT: UUID_TX_NINEBOT,
  RX_NINEBOT: UUID_RX_NINEBOT,
};
export {
  NinebotBleClient,
  NinebotUuids,
};
