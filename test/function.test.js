import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { onRequestGet } from "../functions/api/devices/[device]/status.js";

const URL_BASE = "https://status.example/api/devices";

afterEach(() => {
  delete globalThis.caches;
});

function report(overrides = {}) {
  return {
    total_cpu_usage_percent: 12.5,
    uptime_seconds: 3600,
    collected_at: new Date().toISOString(),
    ...overrides
  };
}

function run(device, upstream, query = "") {
  const calls = [];
  const env = {
    STATUS_GATEWAY: {
      fetch: async (url, init) => {
        calls.push({ url, init });
        return typeof upstream === "function" ? upstream(url, init) : upstream;
      }
    }
  };
  const request = new Request(`${URL_BASE}/${device}/status${query}`);
  return onRequestGet({ env, params: { device }, request }).then((response) => ({ response, calls }));
}

function fakeCache() {
  const store = new Map();
  return {
    puts: store,
    match: async (request) => store.get(request.url)?.clone(),
    put: async (request, response) => { store.set(request.url, response); }
  };
}

test("returns a fresh report with a short public cache lifetime", async () => {
  const body = report();
  const { response, calls } = await run("device-b", Response.json(body));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=15, s-maxage=15");
  assert.deepEqual(await response.json(), body);
  assert.equal(calls[0].url, "https://internal/device/device-b/status");
});

test("rejects unknown devices without calling the gateway", async () => {
  const { response, calls } = await run("constructor", Response.json(report()));
  assert.equal(response.status, 404);
  assert.equal(calls.length, 0);
});

test("passes a deadline to the gateway request", async () => {
  const { calls } = await run("device-b", Response.json(report()));
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("answers 504 when the gateway request times out", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const { response } = await run("device-b", () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    assert.equal(response.status, 504);
  } finally {
    console.error = quiet;
  }
});

test("answers 502 when the gateway request fails", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    const { response } = await run("device-b", () => { throw new TypeError("network"); });
    assert.equal(response.status, 502);
  } finally {
    console.error = quiet;
  }
});

test("maps every non-OK gateway answer to 502, or 504 for a gateway timeout", async () => {
  for (const status of [404, 500, 503]) {
    const { response } = await run("device-b", new Response("x", { status }));
    assert.equal(response.status, 502, String(status));
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  }
  const redirect = new Response(null, { status: 302, headers: { Location: "http://elsewhere/" } });
  assert.equal((await run("device-b", redirect)).response.status, 502);
  assert.equal((await run("device-b", new Response(null, { status: 304 }))).response.status, 502);
  assert.equal((await run("device-b", new Response("x", { status: 504 }))).response.status, 504);
});

test("rejects malformed reports", async () => {
  const bad = [
    report({ total_cpu_usage_percent: 101 }),
    report({ total_cpu_usage_percent: -1 }),
    report({ total_cpu_usage_percent: "5" }),
    report({ uptime_seconds: 1.5 }),
    report({ uptime_seconds: -1 }),
    null
  ];
  for (const body of bad) {
    const { response } = await run("device-b", Response.json(body));
    assert.equal(response.status, 502, JSON.stringify(body));
  }
  assert.equal((await run("device-b", new Response("<html>", { status: 200 }))).response.status, 502);
});

test("rejects reports that are missing a usable timestamp", async () => {
  for (const collected_at of [undefined, null, 12345, "not a date", ""]) {
    const { response } = await run("device-b", Response.json(report({ collected_at })));
    assert.equal(response.status, 502, String(collected_at));
  }
});

test("rejects reports older than 60 seconds and accepts recent ones", async () => {
  const at = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
  assert.equal((await run("device-b", Response.json(report({ collected_at: at(-30_000) })))).response.status, 200);
  assert.equal((await run("device-b", Response.json(report({ collected_at: at(-70_000) })))).response.status, 502);
  assert.equal((await run("device-b", Response.json(report({ collected_at: "2025-01-01T00:00:00Z" })))).response.status, 502);
});

test("tolerates a small clock skew but not a far-future timestamp", async () => {
  const at = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();
  assert.equal((await run("device-b", Response.json(report({ collected_at: at(5_000) })))).response.status, 200);
  assert.equal((await run("device-b", Response.json(report({ collected_at: at(600_000) })))).response.status, 502);
});

test("caches good reports and serves them from the cache", async () => {
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  const first = await run("device-b", Response.json(report()));
  assert.equal(first.response.status, 200);
  assert.equal(cache.puts.size, 1);
  const second = await run("device-b", () => { throw new Error("must not be called"); }, "?x=1");
  assert.equal(second.response.status, 200);
  assert.equal(second.calls.length, 0);
});

test("does not cache a report without a CPU sample", async () => {
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  const { response } = await run("device-b", Response.json(report({ total_cpu_usage_percent: null })));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).total_cpu_usage_percent, null);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(cache.puts.size, 0);
});

test("does not cache rejected reports", async () => {
  const cache = fakeCache();
  globalThis.caches = { default: cache };
  await run("device-b", Response.json(report({ collected_at: "2025-01-01T00:00:00Z" })));
  assert.equal(cache.puts.size, 0);
});

test("falls back to a live check when the cache fails", async () => {
  globalThis.caches = { default: { match: async () => { throw new Error("cache"); }, put: async () => { throw new Error("cache"); } } };
  assert.equal((await run("device-b", Response.json(report()))).response.status, 200);
});
