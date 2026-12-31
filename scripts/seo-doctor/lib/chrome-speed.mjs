// @ts-check
//
// SPEED ON THIS COMPUTER (step 10.1, with --speed): Lighthouse's lab
// conditions in the Chrome already installed here, driven through the
// DevTools protocol over Node's own WebSocket. Used when PageSpeed Insights
// refuses: its keyless quota is one daily pool shared by everyone, and on
// 2026-12-22 every request got 429 "Queries per day" before the doctor's
// first. No package, no key, no account; the only traffic is the page itself.
//
// Chrome runs headless on a throwaway profile, listens on 127.0.0.1 only,
// and is closed when the run ends. The visit carries Lighthouse's
// user-agent token, which @adminigloo/analytics files as an SEO tool, not a
// visitor.

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Lighthouse's mobile run ("devtools" throttling): a Moto G Power over slow 4G, CPU slowed 4x. */
const PHONE = { width: 412, height: 823, deviceScaleFactor: 1.75, mobile: true };
const NETWORK = { offline: false, latency: 562.5, downloadThroughput: (1474.56 * 1024) / 8, uploadThroughput: (675 * 1024) / 8 };
const CPU_SLOWDOWN = 4;
const PHONE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse (Adminigloo SEO doctor)";
/** After the load event, how long late images and fonts may still change the largest element. */
const SETTLE_MS = 3000;

/** Records the latest largest-contentful-paint candidate, from the first byte of every document. */
const LCP_OBSERVER = `(() => {
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) window.__doctorLcp = last.startTime;
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
})();`;

/**
 * @typedef {{ lcp: number | null, error?: string }} LabResult
 * @typedef {(urls: string[]) => Promise<Map<string, LabResult>>} LabRun
 */

/**
 * Chrome (or Edge, which is Chromium) where it usually lives; CHROME_PATH first.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(path: string) => boolean} [exists]
 * @param {NodeJS.Platform} [platform]
 */
export function findChrome(env = process.env, exists = existsSync, platform = process.platform) {
  /** @type {(string | undefined)[]} */
  const candidates = [env["CHROME_PATH"]];
  if (platform === "win32") {
    const programFiles = env["PROGRAMFILES"] ?? "C:\\Program Files";
    const programFilesX86 = env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)";
    const local = env["LOCALAPPDATA"];
    candidates.push(
      `${programFiles}\\Google\\Chrome\\Application\\chrome.exe`,
      `${programFilesX86}\\Google\\Chrome\\Application\\chrome.exe`,
      local ? `${local}\\Google\\Chrome\\Application\\chrome.exe` : undefined,
      `${programFilesX86}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${programFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    );
  } else if (platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser");
  }
  return candidates.find((path) => typeof path === "string" && path !== "" && exists(path)) ?? null;
}

/**
 * Start headless Chrome and read the browser's DevTools address from its log.
 * @param {string} chromePath
 * @param {number} timeoutMs
 */
function launch(chromePath, timeoutMs) {
  const profile = mkdtempSync(join(tmpdir(), "seo-doctor-chrome-"));
  const child = spawn(
    chromePath,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-background-networking",
      "--disable-sync",
      "--mute-audio",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
  );
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  /** @type {Promise<string>} */
  const address = new Promise((resolve, reject) => {
    let log = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not start in time")), timeoutMs);
    child.stderr?.on("data", (chunk) => {
      log += String(chunk);
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(log);
      if (match?.[1]) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited (${code}) before it was ready`));
    });
  });
  return { address, close };
}

/** A minimal DevTools protocol client: commands with replies, and waits for events. */
export class DevTools {
  /** @param {WebSocket} socket */
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
    this.pending = new Map();
    /** @type {Set<(message: { method?: string, sessionId?: string, params?: any }) => void>} */
    this.listeners = new Set();
    socket.addEventListener("message", (event) => {
      /** @type {{ id?: number, result?: any, error?: { message: string }, method?: string, sessionId?: string, params?: any }} */
      const message = JSON.parse(String(event.data));
      if (message.id !== undefined) {
        const waiting = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) waiting?.reject(new Error(message.error.message));
        else waiting?.resolve(message.result ?? {});
      } else {
        for (const listener of this.listeners) listener(message);
      }
    });
  }

  /**
   * @param {string} method
   * @param {Record<string, unknown>} [params]
   * @param {string} [sessionId]
   * @returns {Promise<any>}
   */
  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /**
   * The next event of this kind in this session, and a way to stop waiting.
   * Always cancel a wait you stop caring about: its timer would otherwise
   * reject later, with nobody listening, and end the process.
   * @param {string} method
   * @param {string} sessionId
   * @param {number} timeoutMs
   * @returns {{ promise: Promise<void>, cancel: () => void }}
   */
  waitFor(method, sessionId, timeoutMs) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {((message: { method?: string, sessionId?: string }) => void) | undefined} */
    let listener;
    const cancel = () => {
      clearTimeout(timer);
      if (listener) this.listeners.delete(listener);
    };
    /** @type {Promise<void>} */
    const promise = new Promise((resolve, reject) => {
      listener = (message) => {
        if (message.method === method && message.sessionId === sessionId) {
          cancel();
          resolve();
        }
      };
      timer = setTimeout(() => {
        cancel();
        reject(new Error(`the page did not finish loading in ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      this.listeners.add(listener);
    });
    return { promise, cancel };
  }
}

/**
 * One page, in a fresh tab with an empty cache: its largest contentful paint.
 * @param {DevTools} devtools
 * @param {string} url
 * @param {number} timeoutMs
 * @param {number} [settleMs]
 * @returns {Promise<number | null>}
 */
export async function measure(devtools, url, timeoutMs, settleMs = SETTLE_MS) {
  const { targetId } = await devtools.send("Target.createTarget", { url: "about:blank" });
  try {
    const { sessionId } = await devtools.send("Target.attachToTarget", { targetId, flatten: true });
    /** @param {string} method @param {Record<string, unknown>} [params] */
    const call = (method, params) => devtools.send(method, params, sessionId);
    await call("Page.enable");
    await call("Network.enable");
    await call("Network.setCacheDisabled", { cacheDisabled: true });
    await call("Network.emulateNetworkConditions", NETWORK);
    await call("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
    await call("Emulation.setDeviceMetricsOverride", PHONE);
    await call("Network.setUserAgentOverride", { userAgent: PHONE_USER_AGENT });
    await call("Page.addScriptToEvaluateOnNewDocument", { source: LCP_OBSERVER });
    const loaded = devtools.waitFor("Page.loadEventFired", sessionId, timeoutMs);
    try {
      const navigation = await call("Page.navigate", { url });
      if (navigation.errorText) throw new Error(`Chrome could not open it (${navigation.errorText})`);
      await loaded.promise;
    } finally {
      loaded.cancel();
    }
    await new Promise((resolve) => setTimeout(resolve, settleMs));
    const { result } = await call("Runtime.evaluate", { expression: "window.__doctorLcp ?? null", returnByValue: true });
    return typeof result?.value === "number" && Number.isFinite(result.value) ? result.value : null;
  } finally {
    await devtools.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

/**
 * A lab run in local Chrome for each page, one after another (a page's run
 * would slow the next if they shared the CPU), Chrome started once.
 * @param {string} chromePath
 * @param {{ timeoutMs?: number }} [options]
 * @returns {LabRun}
 */
export function chromeLabRun(chromePath, options = {}) {
  const timeoutMs = options.timeoutMs ?? 60_000;
  return async (urls) => {
    /** @type {Map<string, LabResult>} */
    const results = new Map();
    const chrome = launch(chromePath, 20_000);
    /** @type {WebSocket | null} */
    let socket = null;
    try {
      const address = await chrome.address;
      socket = new WebSocket(address);
      await new Promise((resolve, reject) => {
        socket?.addEventListener("open", resolve, { once: true });
        socket?.addEventListener("error", () => reject(new Error("could not reach Chrome's DevTools")), { once: true });
      });
      const devtools = new DevTools(socket);
      for (const url of urls) {
        try {
          results.set(url, { lcp: await measure(devtools, url, timeoutMs) });
        } catch (error) {
          results.set(url, { lcp: null, error: error instanceof Error ? error.message : String(error) });
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const url of urls) if (!results.has(url)) results.set(url, { lcp: null, error: message });
    } finally {
      socket?.close();
      await chrome.close();
    }
    return results;
  };
}
