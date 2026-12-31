import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { BOARD_STATE, launch, settled } from "./browser.mjs";

const ROOT = new URL("../", import.meta.url);
let browser;
let foreignServer;
let foreignUrl;

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve([server, `http://127.0.0.1:${server.address().port}/`]));
});

async function withBoard({ config, routes = {}, hash = "", file = false, ...view }, check) {
  const [server, base] = await listen(async (request, response) => {
    const path = request.url.split("?")[0];
    const reply = (code, body = "") => response.writeHead(code).end(body);
    if (path === "/config.json" && config !== undefined) {
      return config === null ? reply(404) : reply(200, typeof config === "string" ? config : JSON.stringify(config));
    }
    if (routes[path]) return routes[path](reply);
    try {
      reply(200, await readFile(new URL(path === "/" ? "index.html" : `.${path}`, ROOT)));
    } catch {
      reply(404);
    }
  });
  let page;
  try {
    page = await browser.open((file ? new URL("index.html", ROOT).href : base) + hash, view);
    const next = (accept) => page.until(BOARD_STATE, (state) => settled(state) && accept(state));
    await check(await next(() => true), { page, next });
    assert.deepEqual(page.exceptions, []);
  } finally {
    await page?.close();
    server.closeAllConnections();
    server.close();
  }
}

const statuses = (state) => state.rows.map((row) => row.at(-1));

describe("board", { concurrency: 6 }, () => {
  before(async () => {
    browser = await launch();
    [foreignServer, foreignUrl] = await listen((_, response) => response.writeHead(500).end());
  });
  after(async () => {
    await browser?.close();
    foreignServer?.close();
  });

  it("shows demo data when opened from disk", () => withBoard({ file: true }, (state) => {
    assert.equal(state.source, "DEMO");
    assert.equal(state.rows.length, 16);
    assert.equal(state.notice, "");
  }));

  for (const [name, view] of [["desktop", {}], ["mobile", { width: 390, height: 800 }], ["wall", { width: 1920, height: 1080 }]]) {
    for (const mode of ["flights", "rail", "services"]) {
      it(`fits ${mode} on a ${name} screen`, () => withBoard({ hash: `#${mode}`, ...view }, (state) => {
        assert.equal(state.mode, mode.toUpperCase());
        assert.deepEqual(state.truncated, []);
        assert.ok(state.overflow <= 0);
      }));
    }
  }

  it("follows the system theme until overridden", () => withBoard({ scheme: "light" }, async (state, { page }) => {
    assert.equal(state.theme, "light");
    const themes = [];
    for (let i = 0; i < 3; i++) {
      themes.push(await page.evaluate("document.querySelector('#theme').click(); document.documentElement.dataset.theme"));
    }
    assert.deepEqual(themes, ["light", "dark", "light"]);
  }));

  it("settles on the last mode after rapid switching", () => withBoard({}, async (_, { page, next }) => {
    await page.evaluate("for (const mode of ['rail', 'services', 'rail']) document.querySelector(`[data-mode=${mode}]`).click()");
    const state = await next((s) => s.mode === "RAIL" && s.rows.length === 16);
    assert.equal(state.rows[0].length, 7);
  }));

  it("reads the example timetables", async () => {
    await withBoard({ config: { flights: { url: "examples/flights.json" } } }, (state) => {
      assert.equal(state.source, "LIVE");
      assert.deepEqual(statuses(state), ["BOARDING", "DELAYED", "ON TIME"]);
    });
    await withBoard({ config: { rail: { url: "examples/rail.json" } }, hash: "#rail" }, (state) => {
      assert.deepEqual(statuses(state), ["ON TIME", "DELAYED", "CANCELLED"]);
    });
  });

  it("maps custom feeds and renders markup as text", () => withBoard({
    config: {
      timezone: "Europe/London",
      flights: { url: "/feed", root: "data.list", fields: { time: "dep.at", destination: "to", service: "no" } },
    },
    routes: {
      "/feed": (reply) => reply(200, JSON.stringify({
        data: { list: [{ dep: { at: "2026-07-01T12:00:00Z" }, to: "<img src=x onerror=window.injected=1>", no: 42 }] },
      })),
    },
  }, async (state, { page }) => {
    assert.deepEqual(state.rows[0].slice(0, 4), ["13:00", "13:00", "<IMG SRC=X ONERROR=WINDOW.INJECTED=1>", "42"]);
    assert.equal(await page.evaluate("typeof window.injected"), "undefined");
  }));

  it("keeps the last good rows while a feed is failing", () => {
    let healthy = true;
    return withBoard({
      config: { flights: { url: "/feed", refreshSeconds: 5 } },
      routes: { "/feed": (reply) => (healthy ? reply(200, '[{"time":"10:00","destination":"Rome"}]') : reply(503)) },
    }, async (state, { next }) => {
      assert.equal(state.source, "LIVE");
      healthy = false;
      const stale = await next((s) => s.source === "STALE");
      assert.equal(stale.rows.length, 1);
      assert.match(stale.notice, /503/);
      healthy = true;
      assert.equal((await next((s) => s.source === "LIVE")).notice, "");
    });
  });

  it("reports a feed that has never loaded", () => withBoard({ config: { flights: { url: "/missing" } } }, (state) => {
    assert.equal(state.source, "OFFLINE");
    assert.equal(state.message, "FEED UNAVAILABLE");
  }));

  it("classifies endpoint checks", () => withBoard({
    hash: "#services",
    config: {
      services: {
        timeoutMs: 3000,
        degradedMs: 2900,
        endpoints: [
          { name: "ok", url: "/ok" },
          { name: "error", url: "/error" },
          { name: "slow", url: "/slow", degradedMs: 200 },
          { name: "hang", url: "/hang" },
          { name: "no cors", url: foreignUrl },
          { name: "opaque", url: foreignUrl, opaque: true },
          { name: "scheme", url: "javascript:1" },
        ],
      },
    },
    routes: {
      "/ok": (reply) => reply(200),
      "/error": (reply) => reply(500),
      "/slow": (reply) => setTimeout(reply, 500, 200),
      "/hang": () => {},
    },
  }, (state) => {
    assert.deepEqual(statuses(state), ["UP", "DOWN", "DEGRADED", "DOWN", "DOWN", "UP", "DOWN"]);
    assert.equal(state.rows[3][4], "TIMED OUT");
  }));

  it("marks an old status file as stale", () => withBoard({
    hash: "#services", config: { services: { statusFile: "examples/status.json" } },
  }, (state) => {
    assert.equal(state.source, "STALE");
    assert.deepEqual(statuses(state), ["UP", "DEGRADED", "DOWN"]);
  }));

  it("accepts a current status file", () => withBoard({
    config: { defaultMode: "services", services: { statusFile: "/status" } },
    routes: {
      "/status": (reply) => reply(200, JSON.stringify({
        updatedAt: new Date().toISOString(), services: [{ name: "NAS", status: "healthy" }],
      })),
    },
  }, (state) => {
    assert.equal(state.source, "LIVE");
    assert.deepEqual(statuses(state), ["UP"]);
  }));

  it("uses defaults when config.json is missing", () => withBoard({ config: null }, (state) => {
    assert.equal(state.source, "DEMO");
    assert.equal(state.notice, "");
  }));

  for (const [name, config] of [
    ["malformed JSON", "{x"],
    ["an unknown time zone", { timezone: "Mars/Base" }],
    ["an endpoint without a URL", { services: { endpoints: [{}] } }],
  ]) {
    it(`reports and ignores ${name} in config.json`, () => withBoard({ config }, (state) => {
      assert.equal(state.source, "DEMO");
      assert.match(state.notice, /config\.json ignored/);
    }));
  }
});
