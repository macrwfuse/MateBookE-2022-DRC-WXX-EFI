# HUAWEI MateBook E 2022 (`DRC-WXX`) — OpenCore EFI for macOS Tahoe

一个针对 **华为 MateBook E 2022 (`DRC-WXX`)** 的可用 OpenCore EFI，基于
[`Huajidows/DRC-WXX-Hackintosh`](https://github.com/Huajidows/DRC-WXX-Hackintosh)
的 Stage 6N 骨架，把内核 `WhateverXe.kext` 升级到 **0.8.13**，并借鉴
[`yuanshuai2017/Huawei-MateBook-E-2023-Hackintosh`](https://github.com/yuanshuai2017/Huawei-MateBook-E-2023-Hackintosh)
加入一个**默认关闭**的可选 `OpenUSB4.kext`。

> 目标系统：macOS Tahoe 26.x（Darwin 25.x）· SMBIOS `MacBookPro16,2` · 核显 Iris Xe
> `8086:9A40` · 内置 12.6" 2560×1600 双通道 Command-Mode MIPI DSI OLED。

---

## 1. 硬件与功能支持

| 子系统 | 状态 | 实现 |
|---|---|---|
| 核显 3D / Metal 2 | ✅ | `WhateverXe 0.8.13` + `WhateverXe-Graphics 0.4.5` + `AAPL,GfxYTile=01000000` |
| 内置 2560×1600 OLED | ✅ | Tiger Lake 双通道 Command-Mode MIPI DSI（DSI0+DSI1 / Pipe A），30-bit HiDPI、60Hz、0-nit 息屏秒亮 |
| 外接 Type-C DP-Alt | ✅ | Stage 6M 解锁 HBR3 8.1 Gbps，2-Lane 上 2560×1440@120Hz，支持空插冷启热插拔 |
| 亮度调节 | ✅ | 12-bit MIPI DCS `0x51` 双路 LP 长包调光 + `SSDT-PNLF` |
| 磁吸键盘 / 多媒体键 | ✅ | USB 层修复 `12d1:10b8` 的 `SET_FEATURE(REMOTE_WAKEUP)` 静默 Bug + 描述符 `25 FF → 25 7F` |
| 磁吸 5 指 PTP 触控板 | ✅ | `DRCTrackpadNub` 桥接 `VoodooInput 1.1.7`，原生 Magic Trackpad 2 协议 |
| 内置触摸屏 | ✅ | 0.8.13：绝对鼠标定位（点哪光标到哪）+ 2–5 指手势经第二个 VoodooInput nub |
| 4 扬声器 + 耳机 + 麦克风 | ✅ | `VoodooHDA 3.6.8`（装 `/Library/Extensions`）驱动 Conexant `CX11970 (14f1:20d0)` + 内核 4 声道重映射 |
| CPU 动态功耗墙 | ✅ | 500ms EC `0x45=0x01` 喂狗 + `DRCPowerControl` 同步写 `MSR 0x610` / `MCHBAR 0x59A0` |
| Wi-Fi / 蓝牙 | ✅ | Intel AX201：`AirportItlwm 2.4.0`（Tahoe 原生）+ `BlueToolFixup` / `IntelBTPatcher` / `IntelBluetoothFirmware` |
| USB 端口 | ✅ | `AppleIntelICLUSBXHCI` + `DRC-USBMap-Tahoe` + `SSDT-XOSI.aml`（Windows 2021） |
| Thunderbolt 4 / USB4 | ⚠️ 可选试验 | `OpenUSB4 0.8.0`，默认 `Enabled=false`，见第 6 节 |

已知边界（硬件/系统级）：开机核显接管内屏瞬间可能短暂花屏（进度条走完恢复）；
纯 Intel 核显缺少 Apple FairPlay 4.x 密钥，`Music.app` 在线流媒体报 `-15842`；
2-Lane 无 DSC 外接上限为 `2560×1440@120Hz`。

---

## 2. 与两个上游项目的关系（互鉴说明）

本 EFI 的两个来源分别是同款硬件的 2022 / 2023 机型：

| 共同点 | 说明 |
|---|---|
| 厂商 / 形态 | 华为 MateBook E 系列磁吸键盘二合一 |
| 磁吸输入套件 | `12d1:10b8`（键盘 / 5 指触控板 / 触屏共用同一 USB 复合设备） |
| 声卡 codec | Conexant `CX11970 (14f1:20d0)` |
| 无线 | Intel AX201 (CNVi) |
| SMBIOS | `MacBookPro16,2` |

**以 2022 项目为骨架**，原因是显示补丁在内核里针对 Tiger Lake Display12 双路 DSI，
且 2022 专有的 SSDT、USBMap、DRCPowerControl、VoodooHDA 4ch 已在真机验证；
2023 项目是 Alder Lake（Display13），CPU / ACPI 路径不同，不能整搬。

### 从 2023 项目借鉴了什么

- ✅ **OpenUSB4 0.8.0**：支持表包含 Tiger Lake NHI（`9a1b/9a1d/9a1f/9a21`），作为可选试验项加入，默认关闭。
- 📖 **RID `0x02` 顶排热键翻译思路**：仅作参考，未改内核（需先确认 2022 键盘是否有同样报告）。

### 故意没有搬 2023 项目的哪些东西（及原因）

| 项目 | 原因 |
|---|---|
| `MbeSmcSensors` | 写 `MCHBAR 0x59A0` 与 EC `0x45`，与 2022 的 `DRCPowerControl` / 500ms 喂狗**直接冲突** |
| `S0ixStandby` + `SSDT-DEEPIDLE` / `SSDT-LIDWAKE` + `-s0ix*` | 紧耦合 2023 DSDT 的 `_SB.PC00.LPCB.WTEC.LID0` 路径；2022 用原生 S3 |
| `AppleALC` layout23 / `OhMyDSP` / `mb_fs2119` | 依赖 2023 双 FS2119 I2C 功放；2022 的 VoodooHDA 4ch 已验证 |
| `MbeIpu6Cam` / `MbeIshSensor` / `MbeHotkeys` / `MbeGxfp5130` | 绑定 2023 硬件 ID / ACPI 节点，2022 是否有同型号未知 |
| `CpuTopologyRebuild` / `CPUFriendDataProvider` | 2023 混合核专用，Tiger Lake 不适用 |
| `ForbiddenItlwm` / `BTLEAdvFixup` | 2023 ADL 平台用；2022 `AirportItlwm 2.4.0` 已完美 |

### 0.8.13 相比骨架里的 0.8.6

- 触屏改为**绝对鼠标定位**（`RID 0x0E`，点哪光标到哪），取代 0.8.10 的相对位移方案。
- 触屏 **2–5 指手势**：通过第二个 VoodooInput nub (`DRCTouchMt2Nub`) 供系统识别。
- HID 报告热路径优化（指针缓存 + 廉价早退），消除空闲时全局卡顿。
- 面板描述符签名保护，避免误伤共用复合设备的键盘 / 触控板描述符。

---

## 3. 目录结构

```
EFI/                      OpenCore 引导分区内容（直接覆盖 ESP 上的 EFI/）
  BOOT/BOOTx64.efi
  OC/
    config.plist          已把 WhateverXe 注释更新为 0.8.13，追加默认禁用的 OpenUSB4 条目
    OpenCore.efi
    ACPI/                 11 个 SSDT（ALS0/EC/GPI0/MCHC/PLUG/PNLF/RTCAWAC/SBUS/USB-Reset/USBX/XOSI）
    Drivers/              apfs_aligned, HfsPlus, OpenRuntime, ResetNvramEntry, OledBlackout(禁用)
    Kexts/                22 个 kext，含 WhateverXe 0.8.13、OpenUSB4 0.8.0(禁用)
    Resources/            OpenCanopy 字体/图标/标签
    Tools/NullMothSafe.efi
extra_kexts/
  VoodooHDA.kext          必须手动装到 /Library/Extensions，不要放 OC/Kexts
tools/
  DRCPowerBar/powerbar.js 菜单栏功耗切换与遥测（JXA）
SHA256SUMS                Release zip 的校验和
```

---

## 4. 安装步骤（首次装机必做）

1. **填三码（重要）**：`EFI/OC/config.plist` 中 `PlatformInfo/Generic` 的
   `SystemSerialNumber` / `MLB` / `SystemUUID` / `ROM` 为占位符。
   用 [GenSMBIOS](https://github.com/corpnewt/GenSMBIOS) 生成 `MacBookPro16,2` 三码填入。
2. 把 `EFI/` 整个目录复制到引导盘 ESP 分区覆盖原 `EFI/`，重启进 macOS。
3. 安装声卡驱动到 `/Library/Extensions/`（**不能**放 `OC/Kexts/`）：
   ```bash
   sudo cp -R extra_kexts/VoodooHDA.kext /Library/Extensions/
   sudo chown -R root:wheel /Library/Extensions/VoodooHDA.kext
   sudo chmod -R 755 /Library/Extensions/VoodooHDA.kext
   sudo kmutil install --update-all --check-rebuild
   ```
   到「系统设置 → 隐私与安全性」点允许加载后重启；输出选 `4CH (Green+Black Rear)`。
4. 核显 3D/Metal：另需安装 `WhateverXe-Graphics 0.4.5` pkg（与 WhateverXe.kext 配套，不在本仓库内）。

---

## 5. 启动参数与动态功耗墙用法

现有 `boot-args`：
```
-v keepsyms=1 -ibtcompatbeta revpatch=sbvmm -allow3d -disablegfxfirmware -igfxdvmt -wex-drc-dsi
```

- `-wex-drc-dsi`：启用全部 DRC 子系统，必须保留。
- 触摸屏（0.8.13）：
  - `-wex-drc-panel-no-mt2`：关闭 2–5 指手势，退回 0.8.12 双指滚轮
  - `-wex-drc-panel-relative`：退回相对鼠标行为（绝对定位失灵时回退）
  - `-wex-no-panel`：完全关闭触屏转译（排查用）
- OpenUSB4（若启用）：`-openusb4_off` 一键关闭。

### 动态功耗墙怎么用

内核中的 `DRCPowerControl` 在 WhateverXe 0.8.13 里已内置，开机**自动生效**：
每 500ms 向 EC `0x45` 写 `0x01` 喂狗解除 4.7W 锁频，默认 Auto 档。

选档位（免密，直接写内核 nub）：

```bash
# 确认接口就绪
ioreg -r -n DRCPowerControl -d 1

# 切到 15W / PL2 20W
osascript -l JavaScript -e 'ObjC.import("IOKit"); var s=$.IOServiceGetMatchingService(0,$.IOServiceNameMatching("DRCPowerControl")); var d=$.NSMutableDictionary.alloc.init; d.setObjectForKey($(15),$("PL1")); d.setObjectForKey($(20),$("PL2")); $.IORegistryEntrySetCFProperties(s,d); $.IOObjectRelease(s);'
```

档位表：`6W(6/8)`、`8W(8/12)`、`10W(10/15)`、`15W(15/20)`、`20W(20/25)`、`Auto(PL1=0 恢复原值)`。

或用菜单栏 App（见 `tools/DRCPowerBar/powerbar.js`）：

```bash
osascript -l JavaScript tools/DRCPowerBar/powerbar.js
```

要开机自启，需把 App 放到 `/Applications/DRCPowerBar.app/Contents/MacOS/DRCPowerBar`
（菜单里的「开机自启动」写死该路径）。也可在 `ioreg -l -w 0 | grep -E 'DRC'` 里读
`DRCPowerTelemetry` 的 16 个 uint32 查看 MSR/MMIO 的 PL1/PL2、温度、EC 0x45 读回值。

---

## 6. 可选试验项：OpenUSB4.kext（默认关闭）

`OpenUSB4 0.8.0` 来自 2023 项目，支持表含 Tiger Lake NHI，但作者仅在 Lunar Lake /
Arrow Lake 实测，2022 TGL 硬件未验证，且本机 Type-C DP-Alt HBR3 通路已验证可用，
两者可能互扰，因此 `Kernel Add` 中默认 `Enabled=false`（`MinKernel=24.0.0`）。

试验方法：把 `config.plist` 中 `OpenUSB4.kext` 条目的 `Enabled` 改为 `true`；
若出现异常，加 boot-arg `-openusb4_off` 或改回 `false`。

---

## 7. 自查命令（macOS 终端）

```bash
ioreg -l -w 0 | grep -E 'DRC'
```

- `DRCTouchDiag`（36 项）：`[6]/[7]` 触摸报告 seen/converted（持续增长）、
  `[30]=2 (Mouse)`、`[31]=1 (GenericDesktop)`、`[32]` 手势帧数、`[33]` MT2 事件数、`[34]` nub 状态。
- `DRCPowerControl` / `DRCPowerTelemetry`：功耗墙档位与实时遥测。
- `DRCTouchRaw`：最后 32 字节原始触摸报告。

---

## 8. 校验

Release 附件 `MateBookE-2022-EFI-WhateverXe-0.8.13.zip` 的 SHA-256 见 `SHA256SUMS`：
```
99bbe52079cdef04be057b9bd6593e33f363cc688a1e612e44d59764373257dc  MateBookE-2022-EFI-WhateverXe-0.8.13.zip
```
`WhateverXe.kext` (0.8.13 RELEASE) 二进制 SHA-256：
```
ce1a184e4e6e19a5e0e891bcc345dae2083bffe804a2994a75c7b04ea20d0c40
```

---

## 致谢

- [`Huajidows/DRC-WXX-Hackintosh`](https://github.com/Huajidows/DRC-WXX-Hackintosh)
  — 2022 机型完整 Stage 6N 骨架与内核补丁
- [`yuanshuai2017/Huawei-MateBook-E-2023-Hackintosh`](https://github.com/yuanshuai2017/Huawei-MateBook-E-2023-Hackintosh)
  — 2023 机型互鉴与 OpenUSB4
- [`b00t0x/WhateverXe`](https://github.com/b00t0x/WhateverXe) — 核显驱动基底
