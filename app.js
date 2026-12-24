const deviceIds = ["proxy-server-1", "device-b", "device-c"];
const REQUEST_TIMEOUT_MS = 10_000;

const refreshButton = document.querySelector("#refresh-button");
const summary = document.querySelector("#summary");
const summaryTitle = document.querySelector("#summary-title");
const summaryDetail = document.querySelector("#summary-detail");
const lastChecked = document.querySelector("#last-checked");
const cardById = new Map(
  [...document.querySelectorAll("[data-device]")].map((card) => [card.dataset.device, card])
);

let isRefreshing = false;

function formatUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function setCardStatus(card, status, label) {
  const pill = card.querySelector(".status-pill");
  pill.className = `status-pill status-${status}`;
  pill.querySelector(".status-label").textContent = label;
  card.classList.toggle("is-loading", status === "loading");
}

function setMetrics(card, report) {
  const cpu = report.total_cpu_usage_percent;
  card.querySelector(".cpu-value").textContent = typeof cpu === "number"
    ? `${Math.round(cpu * 10) / 10}%`
    : "—";
  card.querySelector(".uptime-value").textContent = formatUptime(report.uptime_seconds);
}

function isValidReport(report) {
  const cpu = report?.total_cpu_usage_percent;
  return Number.isFinite(report?.uptime_seconds) &&
    (cpu === null || Number.isFinite(cpu));
}

// "unreachable" means no HTTP answer arrived at all.
async function fetchDevice(id) {
  let response;
  try {
    response = await fetch(`/api/devices/${id}/status`, {
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch {
    return { id, state: "unreachable" };
  }

  try {
    if (!response.ok) throw new Error(`Status request failed (${response.status})`);
    const report = await response.json();
    if (!isValidReport(report)) throw new Error("Status response is incomplete");
    return { id, state: "online", report };
  } catch {
    return { id, state: "offline" };
  }
}

function renderDevice(result, serviceUnreachable) {
  const card = cardById.get(result.id);
  if (result.state === "online") {
    setMetrics(card, result.report);
    setCardStatus(card, "online", "Operational");
    return;
  }
  card.querySelector(".cpu-value").textContent = "—";
  card.querySelector(".uptime-value").textContent = "—";
  if (serviceUnreachable) {
    setCardStatus(card, "error", "Unknown");
  } else {
    setCardStatus(card, "offline", "Unavailable");
  }
}

function updateSummary(results, serviceUnreachable) {
  const online = results.filter((result) => result.state === "online").length;
  const offline = results.length - online;

  summary.className = "summary";
  if (serviceUnreachable) {
    summary.classList.add("summary-unreachable");
    summaryTitle.textContent = "Cannot reach the status service";
    summaryDetail.textContent = "Check your internet connection. The devices may be fine.";
  } else if (offline === 0) {
    summary.classList.add("summary-operational");
    summaryTitle.textContent = "All active systems operational";
    summaryDetail.textContent = `${online} monitored devices online`;
  } else if (online > 0) {
    summary.classList.add("summary-degraded");
    summaryTitle.textContent = "Some systems are unavailable";
    summaryDetail.textContent = `${online} online · ${offline} unavailable`;
  } else {
    summary.classList.add("summary-outage");
    summaryTitle.textContent = "Systems are unavailable";
    summaryDetail.textContent = "No active devices are responding right now.";
  }
}

async function refreshStatuses() {
  if (isRefreshing) return;
  isRefreshing = true;
  refreshButton.disabled = true;
  refreshButton.classList.add("is-refreshing");

  try {
    const results = await Promise.all(deviceIds.map(fetchDevice));
    const anyOnline = results.some((result) => result.state === "online");
    const serviceUnreachable = !anyOnline && (
      results.every((result) => result.state === "unreachable") ||
      globalThis.navigator?.onLine === false
    );

    results.forEach((result) => renderDevice(result, serviceUnreachable));
    updateSummary(results, serviceUnreachable);
    lastChecked.textContent = `Last checked ${new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit"
    }).format(new Date())}`;
  } finally {
    refreshButton.disabled = false;
    refreshButton.classList.remove("is-refreshing");
    isRefreshing = false;
  }
}

refreshButton.addEventListener("click", refreshStatuses);
refreshStatuses();
window.setInterval(refreshStatuses, 30_000);
