ObjC.import("Cocoa");
ObjC.import("IOKit");
ObjC.import("Foundation");

var PRESETS = [
    { key: "6W",   pl1: 6,  pl2: 8,  label: "6W   (PL1 6W / PL2 8W · 极致静音)" },
    { key: "8W",   pl1: 8,  pl2: 12, label: "8W   (PL1 8W / PL2 12W · 轻度办公)" },
    { key: "10W",  pl1: 10, pl2: 15, label: "10W  (PL1 10W / PL2 15W · 日常均衡)" },
    { key: "15W",  pl1: 15, pl2: 20, label: "15W  (PL1 15W / PL2 20W · 性能模式)" },
    { key: "20W",  pl1: 20, pl2: 25, label: "20W  (PL1 20W / PL2 25W · 满血释放)" },
    { key: "Auto", pl1: 0,  pl2: 0,  label: "Auto (默认解锁 · EC 0x45=1)" }
];

var DEFAULTS_KEY = "DRCSelectedPreset";
var LAUNCH_AGENT_REL = "/Library/LaunchAgents/com.drc.powerbar.plist";

var prevEnergyCnt = 0;
var prevUptimeNs = 0;
var lastPkgWatts = null;
var selectedKey = "Auto";

var statusItem = null;
var menu = null;
var infoCpuPwr = null;
var infoCpuTemp = null;
var infoBatPwr = null;
var infoHwLimits = null;
var infoCpuLoad = null;
var presetItems = [];
var autoStartItem = null;

function runShell(cmd) {
    try {
        var task = $.NSTask.alloc.init;
        task.setLaunchPath($("/bin/sh"));
        task.setArguments($(["-c", cmd]));
        var pipe = $.NSPipe.pipe;
        task.setStandardOutput(pipe);
        task.setStandardError($.NSPipe.pipe);
        task.launch;
        var data = pipe.fileHandleForReading.readDataToEndOfFile;
        task.waitUntilExit;
        var str = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
        var unwrapped = str ? ObjC.unwrap(str) : "";
        return (typeof unwrapped === "string") ? unwrapped : "";
    } catch (e) {
        return "";
    }
}

function getLaunchAgentPath() {
    return ObjC.unwrap($.NSHomeDirectory()) + LAUNCH_AGENT_REL;
}

function launchedViaAgent() {
    var v = $.NSProcessInfo.processInfo.environment.objectForKey($("XPC_SERVICE_NAME"));
    return v && ObjC.unwrap(v) === "com.drc.powerbar";
}

function relaunchViaAgent() {
    setAutoStart(true);
    runShell(
        'launchctl bootout gui/$(id -u)/com.drc.powerbar 2>/dev/null; ' +
        'launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/com.drc.powerbar.plist"'
    );
}

function isAutoStartEnabled() {
    return $.NSFileManager.defaultManager.fileExistsAtPath($(getLaunchAgentPath()));
}

function setAutoStart(enable) {
    var path = getLaunchAgentPath();
    var fm = $.NSFileManager.defaultManager;
    if (!enable) {
        if (fm.fileExistsAtPath($(path))) {
            fm.removeItemAtPathError($(path), null);
        }
        return;
    }
    var dir = ObjC.unwrap($.NSHomeDirectory()) + "/Library/LaunchAgents";
    fm.createDirectoryAtPathWithIntermediateDirectoriesAttributesError($(dir), true, null, null);
    var plist = '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
        '<plist version="1.0">\n<dict>\n' +
        '  <key>Label</key><string>com.drc.powerbar</string>\n' +
        '  <key>ProgramArguments</key>\n  <array>\n' +
        '    <string>/Applications/DRCPowerBar.app/Contents/MacOS/DRCPowerBar</string>\n' +
        '  </array>\n' +
        '  <key>RunAtLoad</key><true/>\n' +
        '  <key>KeepAlive</key><false/>\n' +
        '  <key>ProcessType</key><string>Interactive</string>\n' +
        '</dict>\n</plist>\n';
    $(plist).writeToFileAtomicallyEncodingError($(path), true, $.NSUTF8StringEncoding, null);
}

function applyHardwareLimit(pl1, pl2) {
    var matching = $.IOServiceNameMatching("DRCPowerControl");
    var svc = $.IOServiceGetMatchingService(0, matching);
    if (!svc) return false;
    var dict = $.NSMutableDictionary.alloc.init;
    dict.setObjectForKey($(pl1), $("PL1"));
    dict.setObjectForKey($(pl2), $("PL2"));
    var kr = $.IORegistryEntrySetCFProperties(svc, dict);
    $.IOObjectRelease(svc);
    return (kr === 0);
}

function parseHexU32Array(hexStr) {
    var clean = hexStr.replace(/[^0-9a-fA-F]/g, "");
    var count = Math.floor(clean.length / 8);
    var arr = [];
    for (var i = 0; i < count; i++) {
        var b0 = parseInt(clean.substr(i * 8 + 0, 2), 16);
        var b1 = parseInt(clean.substr(i * 8 + 2, 2), 16);
        var b2 = parseInt(clean.substr(i * 8 + 4, 2), 16);
        var b3 = parseInt(clean.substr(i * 8 + 6, 2), 16);
        arr.push(((b3 << 24) | (b2 << 16) | (b1 << 8) | b0) >>> 0);
    }
    return arr;
}

function parseSigned64(numStr) {
    try {
        return Number(BigInt.asIntN(64, BigInt(numStr)));
    } catch (e) {
        var v = parseFloat(numStr);
        if (v > 9223372036854775807) v -= 18446744073709551616;
        return v;
    }
}

function pollTelemetry() {
    var out = runShell(
        'ioreg -r -n DRCPowerControl -d 1 2>/dev/null; echo "==BAT=="; ' +
        'ioreg -r -c AppleSmartBattery -d 1 2>/dev/null; echo "==CPU=="; ' +
        'ps -A -o %cpu 2>/dev/null | awk \'NR>1{s+=$1} END{printf "%.1f", s/8}\''
    );
    var parts = out.split("==BAT==");
    var pwrTxt = parts[0] || "";
    var rest = (parts[1] || "").split("==CPU==");
    var batTxt = rest[0] || "";
    var cpuPctStr = (rest[1] || "").trim();

    var tel = null;
    var mTel = pwrTxt.match(/"DRCPowerTelemetry"\s*=\s*<([0-9a-fA-F\s]+)>/);
    if (mTel) {
        var u = parseHexU32Array(mTel[1]);
        if (u.length >= 16) {
            var pwrShift = u[0] & 0xF;
            if (pwrShift > 8) pwrShift = 3;
            var pwrUnit = 1.0 / (1 << pwrShift);
            var engShift = (u[0] >>> 8) & 0x1F;
            if (engShift === 0 || engShift > 24) engShift = 14;
            var engUnit = 1.0 / Math.pow(2, engShift);

            var msrPL1 = (u[1] & 0x7FFF) * pwrUnit;
            var msrPL2 = (u[2] & 0x7FFF) * pwrUnit;
            var mmioPL1 = (u[3] & 0x7FFF) * pwrUnit;
            var mmioPL2 = (u[4] & 0x7FFF) * pwrUnit;
            var energyCnt = u[5];
            var tempC = u[6];
            var tjMax = u[7];
            var targetPL1 = u[8];
            var targetPL2 = u[9];
            var uptimeNs = u[13] * 4294967296.0 + u[12];
            var ec45 = u[15];

            if (prevUptimeNs > 0 && uptimeNs > prevUptimeNs) {
                var dt = (uptimeNs - prevUptimeNs) / 1e9;
                if (dt > 0.2 && dt < 60.0) {
                    var dCnt = (energyCnt - prevEnergyCnt) >>> 0;
                    lastPkgWatts = (dCnt * engUnit) / dt;
                }
            }
            prevEnergyCnt = energyCnt;
            prevUptimeNs = uptimeNs;

            tel = {
                pkgW: lastPkgWatts,
                tempC: tempC,
                tjMax: tjMax,
                msrPL1: msrPL1,
                msrPL2: msrPL2,
                mmioPL1: mmioPL1,
                mmioPL2: mmioPL2,
                targetPL1: targetPL1,
                targetPL2: targetPL2,
                ec45: ec45
            };
        }
    }

    var bat = null;
    var mV = batTxt.match(/"Voltage"\s*=\s*(\d+)/);
    var mA = batTxt.match(/"InstantAmperage"\s*=\s*(\d+)/);
    var mCap = batTxt.match(/"CurrentCapacity"\s*=\s*(\d+)/);
    var mExt = batTxt.match(/"ExternalConnected"\s*=\s*(Yes|No)/);
    var mChg = batTxt.match(/"IsCharging"\s*=\s*(Yes|No)/);
    var mTemp = batTxt.match(/"Temperature"\s*=\s*(\d+)/);
    if (mV && mA) {
        var mvVal = parseInt(mV[1], 10);
        var maVal = parseSigned64(mA[1]);
        var batW = (mvVal * maVal) / 1e6;
        var cap = mCap ? parseInt(mCap[1], 10) : -1;
        var ext = mExt ? (mExt[1] === "Yes") : false;
        var chg = mChg ? (mChg[1] === "Yes") : false;
        var bTemp = mTemp ? (parseInt(mTemp[1], 10) / 100.0) : null;
        bat = { w: batW, mv: mvVal, ma: maVal, pct: cap, ext: ext, chg: chg, tempC: bTemp };
    }

    return { tel: tel, bat: bat, cpuPct: cpuPctStr };
}

function setStatusTitle(text) {
    var btn = statusItem.button;
    if (!btn) return;
    btn.setFont($.NSFont.monospacedDigitSystemFontOfSizeWeight(12.0, 0.0));
    btn.setTitle($(text));
}

function updatePresetCheckmarks(activeKey) {
    for (var i = 0; i < PRESETS.length; i++) {
        presetItems[i].setState(PRESETS[i].key === activeKey ? 1 : 0);
    }
}

function matchPresetKey(targetPL1) {
    if (targetPL1 === 0) return "Auto";
    for (var i = 0; i < PRESETS.length; i++) {
        if (PRESETS[i].pl1 === targetPL1) return PRESETS[i].key;
    }
    return targetPL1 + "W";
}

function updateUI() {
    var d = pollTelemetry();
    var tel = d.tel;
    var bat = d.bat;

    if (tel) {
        var modeTag = matchPresetKey(tel.targetPL1);
        selectedKey = modeTag;
        updatePresetCheckmarks(modeTag);

        var pwrStr = (tel.pkgW !== null) ? (tel.pkgW.toFixed(1) + "W") : "--W";
        setStatusTitle(pwrStr + " " + tel.tempC + "°C · " + modeTag);

        infoCpuPwr.setTitle($("⚡ CPU 封装功耗:  " + (tel.pkgW !== null ? tel.pkgW.toFixed(2) + " W" : "采样中...")));
        infoCpuTemp.setTitle($("🌡️ CPU 封装温度:  " + tel.tempC + " °C  (TJMax " + tel.tjMax + "°C)"));

        var hwLine = "📊 硬件功耗墙:  PL1 " + tel.msrPL1.toFixed(1) + "W / PL2 " + tel.msrPL2.toFixed(1) + "W";
        if (Math.abs(tel.mmioPL1 - tel.msrPL1) > 0.2 || Math.abs(tel.mmioPL2 - tel.msrPL2) > 0.2) {
            hwLine += " (MMIO " + tel.mmioPL1.toFixed(0) + "/" + tel.mmioPL2.toFixed(0) + "W)";
        }
        infoHwLimits.setTitle($(hwLine));
    } else {
        setStatusTitle("DRC 未就绪");
        infoCpuPwr.setTitle($("⚡ CPU 封装功耗:  等待 Stage 6N 内核接口"));
        infoCpuTemp.setTitle($("🌡️ CPU 封装温度:  --"));
        infoHwLimits.setTitle($("📊 硬件功耗墙:  未检测到 DRCPowerControl"));
    }

    if (bat) {
        var stateTxt = bat.chg ? "充电中" : (bat.ext ? "交流电" : "放电中");
        var sign = bat.w > 0 ? "+" : "";
        var batLine = "🔋 电池总功耗:  " + sign + bat.w.toFixed(2) + " W  (" + bat.pct + "% · " + stateTxt + ")";
        infoBatPwr.setTitle($(batLine));
    } else {
        infoBatPwr.setTitle($("🔋 电池总功耗:  --"));
    }

    var cpuTxt = d.cpuPct ? (d.cpuPct + "%") : "--";
    var ecTxt = tel ? (" · EC 0x45=" + tel.ec45) : "";
    infoCpuLoad.setTitle($("💻 CPU 占用率:  " + cpuTxt + ecTxt));

    autoStartItem.setState(isAutoStartEnabled() ? 1 : 0);
}

ObjC.registerSubclass({
    name: "DRCPowerBarController",
    superclass: "NSObject",
    methods: {
        "tick:": {
            types: ["void", ["id"]],
            implementation: function (timer) {
                updateUI();
            }
        },
        "selectPreset:": {
            types: ["void", ["id"]],
            implementation: function (sender) {
                var idx = sender.tag;
                if (idx >= 0 && idx < PRESETS.length) {
                    var p = PRESETS[idx];
                    selectedKey = p.key;
                    $.NSUserDefaults.standardUserDefaults.setObjectForKey($(p.key), $(DEFAULTS_KEY));
                    $.NSUserDefaults.standardUserDefaults.synchronize;
                    applyHardwareLimit(p.pl1, p.pl2);
                    updatePresetCheckmarks(p.key);
                    updateUI();
                }
            }
        },
        "toggleAutoStart:": {
            types: ["void", ["id"]],
            implementation: function (sender) {
                var cur = isAutoStartEnabled();
                setAutoStart(!cur);
                autoStartItem.setState(isAutoStartEnabled() ? 1 : 0);
            }
        },
        "refreshNow:": {
            types: ["void", ["id"]],
            implementation: function (sender) {
                updateUI();
            }
        },
        "quitApp:": {
            types: ["void", ["id"]],
            implementation: function (sender) {
                $.NSApplication.sharedApplication.terminate(null);
            }
        }
    }
});

function main() {
    // LaunchServices 直启（双击/open）时 launcher exec 成 osascript 后 App 身份丢失，
    // 状态栏项挂不上去；统一改由 LaunchAgent 拉起。
    if (!launchedViaAgent()) {
        relaunchViaAgent();
        return;
    }

    var app = $.NSApplication.sharedApplication;
    app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);

    var ctrl = $.DRCPowerBarController.alloc.init;

    statusItem = $.NSStatusBar.systemStatusBar.statusItemWithLength(-1.0); // NSVariableStatusItemLength
    setStatusTitle("DRC ...");

    menu = $.NSMenu.alloc.init;
    menu.setAutoenablesItems(false);

    function addInfoItem(title) {
        var item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($(title), null, $(""));
        item.setEnabled(false);
        menu.addItem(item);
        return item;
    }

    infoCpuPwr = addInfoItem("⚡ CPU 封装功耗:  采样中...");
    infoCpuTemp = addInfoItem("🌡️ CPU 封装温度:  --");
    infoBatPwr = addInfoItem("🔋 电池总功耗:  --");
    infoHwLimits = addInfoItem("📊 硬件功耗墙:  --");
    infoCpuLoad = addInfoItem("💻 CPU 占用率:  --");

    menu.addItem($.NSMenuItem.separatorItem);
    addInfoItem("功耗档位 (PL1 持续 / PL2 睿频)");

    for (var i = 0; i < PRESETS.length; i++) {
        var p = PRESETS[i];
        var item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($(p.label), "selectPreset:", $(""));
        item.setTarget(ctrl);
        item.setTag(i);
        item.setEnabled(true);
        menu.addItem(item);
        presetItems.push(item);
    }

    menu.addItem($.NSMenuItem.separatorItem);

    autoStartItem = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($("开机自启动"), "toggleAutoStart:", $(""));
    autoStartItem.setTarget(ctrl);
    autoStartItem.setEnabled(true);
    menu.addItem(autoStartItem);

    var refreshItem = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($("立即刷新"), "refreshNow:", $("r"));
    refreshItem.setTarget(ctrl);
    refreshItem.setEnabled(true);
    menu.addItem(refreshItem);

    var quitItem = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent($("退出 DRCPowerBar"), "quitApp:", $("q"));
    quitItem.setTarget(ctrl);
    quitItem.setEnabled(true);
    menu.addItem(quitItem);

    statusItem.setMenu(menu);

    // Restore saved preset if user previously selected one
    var savedKey = ObjC.unwrap($.NSUserDefaults.standardUserDefaults.stringForKey($(DEFAULTS_KEY)));
    if (typeof savedKey === "string") {
        for (var j = 0; j < PRESETS.length; j++) {
            if (PRESETS[j].key === savedKey) {
                selectedKey = savedKey;
                if (PRESETS[j].pl1 > 0) {
                    applyHardwareLimit(PRESETS[j].pl1, PRESETS[j].pl2);
                }
                break;
            }
        }
    }

    updateUI();

    var timer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(2.0, ctrl, "tick:", null, true);
    $.NSRunLoop.currentRunLoop.addTimerForMode(timer, $.NSRunLoopCommonModes);

    app.run;
}

main();
