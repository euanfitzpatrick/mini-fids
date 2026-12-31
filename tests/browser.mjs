import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const CANDIDATES = [
  process.env.BROWSER_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/microsoft-edge",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
];

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`Cannot connect to ${url}`));
  });
  const pending = new Map();
  const exceptions = [];
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails);
    if (!pending.has(message.id)) return;
    const { resolve, reject, timer } = pending.get(message.id);
    clearTimeout(timer);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 15000);
    pending.set(key, { resolve, reject, timer });
    socket.send(JSON.stringify({ id: key, method, params }));
  });
  return { send, exceptions, close: () => socket.close() };
}

export async function launch() {
  const path = CANDIDATES.find((candidate) => candidate && existsSync(candidate));
  if (!path) throw new Error("No Chromium-based browser found; set BROWSER_PATH");
  const profile = await mkdtemp(join(tmpdir(), "mini-fids-"));
  const child = spawn(path, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--disable-extensions", "--disable-background-networking",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    ...(process.env.CI ? ["--no-sandbox"] : []),
    "about:blank",
  ], { stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));

  let endpoint;
  for (let i = 0; i < 200 && !endpoint; i++) {
    await sleep(200);
    // The browser writes its chosen port and socket path here once it is listening.
    const [port, socketPath] = (await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split("\n");
    if (socketPath) endpoint = { host: `127.0.0.1:${port}`, socketPath };
  }
  if (!endpoint) {
    child.kill();
    throw new Error("Browser did not start");
  }
  const browser = await connect(`ws://${endpoint.host}${endpoint.socketPath}`);

  return {
    async open(url, { width = 1280, height = 720, scale = 1, scheme = "dark" } = {}) {
      const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", newWindow: true });
      const page = await connect(`ws://${endpoint.host}/devtools/page/${targetId}`);
      await page.send("Runtime.enable");
      await page.send("Page.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await page.send("Page.navigate", { url });

      const evaluate = async (expression) => {
        const { result, exceptionDetails } = await page.send("Runtime.evaluate", { expression, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      const until = async (expression, accept) => {
        let value;
        for (let i = 0; i < 100; i++) {
          // Evaluation fails while the page is still navigating.
          value = await evaluate(expression).catch(() => undefined);
          if (value !== undefined && accept(value)) return value;
          await sleep(150);
        }
        throw new Error(`Page did not reach the expected state: ${JSON.stringify(value)}`);
      };
      const screenshot = async () => Buffer.from((await page.send("Page.captureScreenshot")).data, "base64");
      const close = async () => {
        page.close();
        await browser.send("Target.closeTarget", { targetId });
      };
      return { evaluate, until, screenshot, close, exceptions: page.exceptions };
    },
    async close() {
      await browser.send("Browser.close").catch(() => child.kill());
      await exited;
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}

export const BOARD_STATE = `(() => {
  const text = (selector) => document.querySelector(selector).textContent;
  const cut = [...document.querySelectorAll("td.time, td.code, th")]
    .filter((cell) => cell.offsetWidth && cell.scrollWidth > cell.clientWidth);
  return {
    source: text("#source"), notice: text("#notice"), message: text("#message"),
    mode: text("[aria-pressed=true]"), theme: document.documentElement.dataset.theme,
    flipping: document.querySelectorAll(".flip").length,
    rows: [...document.querySelectorAll("#rows tr")].map((row) => [...row.cells].map((cell) => cell.textContent)),
    truncated: cut.map((cell) => cell.textContent),
    overflow: document.documentElement.scrollWidth - innerWidth,
  };
})()`;

export const settled = (state) => !["", "LOADING"].includes(state.source) && !state.flipping;
