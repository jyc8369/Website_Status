import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../src/handler.js";

const DEVICES = {
  "dev-1": { origin: "http://100.64.0.1:8000", statusPath: "/api/status", binding: "DEV_1" }
};

function call(env, path = "/device/dev-1/status", method = "GET") {
  return createHandler(DEVICES).fetch(new Request(`https://gw${path}`, { method }), env);
}

test("forwards a registered device status request", async () => {
  let seen;
  const env = {
    DEV_1: {
      fetch: async (url, init) => {
        seen = { url, init };
        return new Response('{"ok":true}', { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
  };
  const res = await call(env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(seen.url, "http://100.64.0.1:8000/api/status");
  assert.equal(seen.init.method, "GET");
  assert.equal(seen.init.redirect, "manual");
});

test("rejects methods other than GET", async () => {
  const res = await call({}, "/device/dev-1/status", "POST");
  assert.equal(res.status, 405);
});

test("returns 404 for unknown devices, prototype names and other paths", async () => {
  for (const path of ["/device/other/status", "/device/constructor/status", "/device/dev-1", "/"]) {
    assert.equal((await call({}, path)).status, 404, path);
  }
});

test("returns 502 when the binding is missing or throws", async () => {
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.equal((await call({})).status, 502);
    const env = { DEV_1: { fetch: async () => { throw new Error("down"); } } };
    const res = await call(env);
    assert.equal(res.status, 502);
    assert.equal((await res.json()).device, "dev-1");
  } finally {
    console.error = quiet;
  }
});
