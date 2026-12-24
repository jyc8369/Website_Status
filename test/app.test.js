import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

const IDS = ["proxy-server-1", "device-b", "device-c"];
const realTimeout = AbortSignal.timeout;
let importCount = 0;

class Element {
  constructor() {
    this.textContent = "";
    this.disabled = false;
    this.classes = new Set();
    this.listeners = {};
    this.classList = {
      add: (...names) => names.forEach((n) => this.classes.add(n)),
      remove: (...names) => names.forEach((n) => this.classes.delete(n)),
      toggle: (name, force) => (force ? this.classes.add(name) : this.classes.delete(name)),
      contains: (name) => this.classes.has(name)
    };
  }
  get className() { return [...this.classes].join(" "); }
  set className(value) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
  addEventListener(type, listener) { this.listeners[type] = listener; }
}

function makeCard(id) {
  const parts = {
    ".status-pill": new Element(),
    ".status-label": new Element(),
    ".cpu-value": new Element(),
    ".uptime-value": new Element()
  };
  parts[".status-pill"].querySelector = (selector) => parts[selector];
  const card = new Element();
  card.dataset = { device: id };
  card.querySelector = (selector) => parts[selector];
  card.parts = parts;
  return card;
}

function setup(handler, { onLine } = {}) {
  const elements = {
    "#refresh-button": new Element(),
    "#summary": new Element(),
    "#summary-title": new Element(),
    "#summary-detail": new Element(),
    "#last-checked": new Element()
  };
  const cards = IDS.map(makeCard);
  const requests = [];
  const timers = [];
  globalThis.document = {
    querySelector: (selector) => elements[selector],
    querySelectorAll: () => cards
  };
  globalThis.window = { setInterval: (fn) => timers.push(fn) };
  Object.defineProperty(globalThis, "navigator", { value: { onLine }, configurable: true, writable: true });
  globalThis.fetch = (url, init) => {
    const id = url.split("/")[3];
    requests.push(id);
    return handler(id, init);
  };
  // A short deadline so a stalled request ends within the test.
  AbortSignal.timeout = () => AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
  return { elements, cards, requests, timers };
}

afterEach(() => {
  AbortSignal.timeout = realTimeout;
  delete globalThis.document;
  delete globalThis.window;
  delete globalThis.fetch;
});

async function load(env) {
  await import(`../app.js?run=${importCount++}`);
  await settled(env);
}

async function settled(env) {
  for (let i = 0; i < 200 && env.elements["#refresh-button"].disabled; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const good = (overrides = {}) => Response.json({
  total_cpu_usage_percent: 12.34,
  uptime_seconds: 90_000,
  collected_at: new Date().toISOString(),
  ...overrides
});

const stalled = (id, init) => new Promise((resolve, reject) => {
  init.signal.addEventListener("abort", () => reject(init.signal.reason));
  if (init.signal.aborted) reject(init.signal.reason);
});

const title = (env) => env.elements["#summary-title"].textContent;
const detail = (env) => env.elements["#summary-detail"].textContent;
const label = (card) => card.parts[".status-label"].textContent;

test("shows all devices operational with CPU and uptime", async () => {
  const env = setup(() => good());
  await load(env);
  assert.equal(title(env), "All active systems operational");
  assert.equal(detail(env), "3 monitored devices online");
  assert.ok(env.elements["#summary"].classList.contains("summary-operational"));
  for (const card of env.cards) {
    assert.equal(label(card), "Operational");
    assert.equal(card.parts[".cpu-value"].textContent, "12.3%");
    assert.equal(card.parts[".uptime-value"].textContent, "1d 1h");
  }
  assert.equal(env.elements["#refresh-button"].disabled, false);
  assert.match(env.elements["#last-checked"].textContent, /^Last checked /);
});

test("a stalled device does not freeze the page", async () => {
  const env = setup((id, init) => (id === "device-c" ? stalled(id, init) : good()));
  await load(env);
  assert.equal(title(env), "Some systems are unavailable");
  assert.equal(detail(env), "2 online · 1 unavailable");
  assert.equal(label(env.cards[2]), "Unavailable");
  assert.equal(label(env.cards[0]), "Operational");
  assert.equal(env.elements["#refresh-button"].disabled, false);

  const before = env.requests.length;
  await env.timers[0]();
  assert.equal(env.requests.length, before + 3);
});

test("a missing CPU sample is shown as a dash, not 0%", async () => {
  const env = setup(() => good({ total_cpu_usage_percent: null, uptime_seconds: 99 }));
  await load(env);
  const card = env.cards[0];
  assert.equal(card.parts[".cpu-value"].textContent, "—");
  assert.equal(card.parts[".uptime-value"].textContent, "1m");
  assert.equal(label(card), "Operational");
});

test("incomplete or invalid reports count as unavailable", async () => {
  for (const body of [{ total_cpu_usage_percent: 5 }, { total_cpu_usage_percent: "5", uptime_seconds: 5 }, null]) {
    const env = setup(() => Response.json(body));
    await load(env);
    assert.equal(title(env), "Systems are unavailable", JSON.stringify(body));
    assert.equal(label(env.cards[0]), "Unavailable");
  }
});

test("HTTP errors from every device show an outage", async () => {
  const env = setup(() => new Response("{}", { status: 502 }));
  await load(env);
  assert.equal(title(env), "Systems are unavailable");
  assert.equal(detail(env), "No active devices are responding right now.");
  assert.ok(env.elements["#summary"].classList.contains("summary-outage"));
});

test("when the visitor cannot reach the service, the state is neutral", async () => {
  const env = setup(() => Promise.reject(new TypeError("Failed to fetch")), { onLine: false });
  await load(env);
  assert.equal(title(env), "Cannot reach the status service");
  assert.match(detail(env), /connection/);
  assert.ok(env.elements["#summary"].classList.contains("summary-unreachable"));
  assert.ok(!env.elements["#summary"].classList.contains("summary-outage"));
  for (const card of env.cards) {
    assert.equal(label(card), "Unknown");
    assert.ok(card.parts[".status-pill"].classList.contains("status-error"));
    assert.equal(card.parts[".cpu-value"].textContent, "—");
  }
});

test("a failed request with no answer from any device is neutral even if the browser reports online", async () => {
  const env = setup(() => Promise.reject(new TypeError("Failed to fetch")), { onLine: true });
  await load(env);
  assert.equal(title(env), "Cannot reach the status service");
});

test("some network failures among working devices count as unavailable", async () => {
  const env = setup((id) => (id === "device-b" ? Promise.reject(new TypeError("x")) : good()));
  await load(env);
  assert.equal(title(env), "Some systems are unavailable");
  assert.equal(label(env.cards[1]), "Unavailable");
});
