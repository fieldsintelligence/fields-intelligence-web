import assert from "node:assert/strict";
import { test } from "node:test";
import { importRepo } from "./support/blog-render.mjs";

// OS detection for the /tools install tabs. Static HTML always starts on
// macOS & Linux; the client may switch to Windows after hydration.

const UNIX = "macOS & Linux";
const WINDOWS = "Windows";

const WINDOWS_10_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WINDOWS_11_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WINDOWS_10_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const WINDOWS_11_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.86";
const WINDOWS_10_FIREFOX =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const WINDOWS_11_FIREFOX =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const MACOS_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MACOS_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7_1) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const LINUX_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LINUX_FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPAD_SAFARI =
  "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

async function detect() {
  const catalog = await importRepo("lib/tools.ts");
  assert.equal(typeof catalog.detectInstallPlatform, "function", "lib/tools.ts must export detectInstallPlatform");
  return catalog.detectInstallPlatform as (
    userAgent?: string | null,
    platform?: string | null,
  ) => string;
}

test("detectInstallPlatform selects Windows for Windows 10/11 Chrome, Edge, and Firefox user agents", async () => {
  const detectInstallPlatform = await detect();
  for (const userAgent of [
    WINDOWS_10_CHROME,
    WINDOWS_11_CHROME,
    WINDOWS_10_EDGE,
    WINDOWS_11_EDGE,
    WINDOWS_10_FIREFOX,
    WINDOWS_11_FIREFOX,
  ]) {
    assert.equal(detectInstallPlatform(userAgent, ""), WINDOWS, userAgent);
    assert.equal(detectInstallPlatform(userAgent, "Win32"), WINDOWS, `${userAgent} + Win32`);
  }
});

test("detectInstallPlatform selects Windows from Win32, Win64, WOW64, and Windows platform strings", async () => {
  const detectInstallPlatform = await detect();
  assert.equal(detectInstallPlatform("", "Win32"), WINDOWS);
  assert.equal(detectInstallPlatform("", "Win64"), WINDOWS);
  assert.equal(detectInstallPlatform("Mozilla/5.0", "Win32"), WINDOWS);
  assert.equal(detectInstallPlatform("Mozilla/5.0", "Windows"), WINDOWS);
  assert.equal(detectInstallPlatform("WOW64", ""), WINDOWS);
  assert.equal(detectInstallPlatform("Win64", "MacIntel"), WINDOWS);
  assert.equal(detectInstallPlatform("", "Win32"), WINDOWS);
});

test("detectInstallPlatform falls back to macOS & Linux for macOS, Linux, mobile, empty, and unknown agents", async () => {
  const detectInstallPlatform = await detect();
  const fallbacks: Array<[string | null | undefined, string | null | undefined]> = [
    [MACOS_CHROME, "MacIntel"],
    [MACOS_SAFARI, "MacIntel"],
    [LINUX_CHROME, "Linux x86_64"],
    [LINUX_FIREFOX, "Linux x86_64"],
    [ANDROID_CHROME, "Linux armv8l"],
    [IOS_SAFARI, "iPhone"],
    [IPAD_SAFARI, "iPad"],
    ["", ""],
    ["", null],
    [null, ""],
    [undefined, undefined],
    ["UnknownBrowser/1.0", "Unknown"],
    ["Mozilla/5.0", ""],
  ];
  for (const [userAgent, platform] of fallbacks) {
    assert.equal(
      detectInstallPlatform(userAgent, platform),
      UNIX,
      `${JSON.stringify(userAgent)} / ${JSON.stringify(platform)}`,
    );
  }
});
