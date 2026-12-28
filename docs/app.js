"use strict";

const state = {
  password: null,
  goals: [],        // {goal_id, description, short_name, interval, target_count, active, start_date}
  results: [],      // {date, goal_id, count, updated_at}
  selectedDate: todayStr(),
  charts: {}        // goal_id -> Chart instance
};

// ---------- date utilities ----------
function todayStr() {
  return formatDate(new Date());
}
function formatDate(d) {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function parseDate(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// ISO week key, e.g. "2027-W07".
function isoWeekKey(d) {
  const date = new Date(d.getTime());
  date.setHours(0, 0, 0, 0);
  // Shift to the Thursday of this week — it determines the ISO week-year.
  date.setDate(date.getDate() + 3 - ((date.getDay() + 6) % 7));
  const week1 = new Date(date.getFullYear(), 0, 4);
  const week = 1 + Math.round(
    ((date - week1) / 86400000 - 3 + ((week1.getDay() + 6) % 7)) / 7
  );
  return `${date.getFullYear()}-W${String(week).padStart(2, "0")}`;
}

// The period bucket a date falls into, per the goal's interval.
function periodKey(dateStr, interval) {
  switch (interval) {
    case "week":  return isoWeekKey(parseDate(dateStr));
    case "month": return dateStr.slice(0, 7);
    case "year":  return dateStr.slice(0, 4);
    case "day":
    default:      return dateStr;
  }
}

// ---------- API ----------
async function api(action, payload = {}) {
  if (!CONFIG.SCRIPT_URL) {
    throw new Error("SCRIPT_URL is not set in config.js.");
  }
  // text/plain avoids a CORS preflight that Apps Script cannot answer.
  const res = await fetch(CONFIG.SCRIPT_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action, password: state.password, ...payload })
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Request failed.");
  return data;
}

// ---------- auth ----------
async function login(password) {
  state.password = password;
  const data = await api("getData");
  state.goals = data.goals;
  state.results = data.results;
  document.getElementById("gate").classList.add("hidden");
  document.getElementById("app").classList.remove("hidden");
  renderAll();
}

// ---------- results helpers ----------
function resultCount(goalId, dateStr) {
  const r = state.results.find(x => x.goal_id === goalId && x.date === dateStr);
  return r ? r.count : 0;
}

// True when an entry exists for that day (distinct from an entry of count 0).
function hasResult(goalId, dateStr) {
  return state.results.some(x => x.goal_id === goalId && x.date === dateStr);
}

function setLocalResult(goalId, dateStr, count) {
  const existing = state.results.find(x => x.goal_id === goalId && x.date === dateStr);
  if (existing) {
    existing.count = count;
  } else {
    state.results.push({ goal_id: goalId, date: dateStr, count: count, updated_at: "" });
  }
}

// Counter taps update local state only; nothing is saved until Submit.
const dirty = new Set(); // keys of "goal_id|date" changed but not yet submitted

function changeCount(goal, delta) {
  const dateStr = state.selectedDate;
  const current = resultCount(goal.goal_id, dateStr);
  const next = Math.max(0, current + delta);
  if (next === current) return;

  setLocalResult(goal.goal_id, dateStr, next);
  dirty.add(`${goal.goal_id}|${dateStr}`);
  setSubmitMsg("");
  renderSubmission();
  renderStatus();
}

async function submitEntries() {
  if (dirty.size === 0) {
    setSubmitMsg("No changes to submit.");
    return;
  }
  const btn = document.getElementById("submit-btn");
  btn.disabled = true;
  setSubmitMsg("Saving…");
  try {
    for (const key of Array.from(dirty)) {
      const [goalId, dateStr] = key.split("|");
      await api("setResult", { goal_id: goalId, date: dateStr, count: resultCount(goalId, dateStr) });
      dirty.delete(key);
    }
    setSubmitMsg("Saved ✓");
  } catch (err) {
    setSubmitMsg("Save failed: " + err.message);
  } finally {
    btn.disabled = false;
  }
}

function setSubmitMsg(text) {
  document.getElementById("submit-msg").textContent = text;
}

// Active goals whose start_date is on or before the selected date.
function goalsForSelectedDate() {
  return state.goals.filter(g =>
    g.active && (!g.start_date || g.start_date <= state.selectedDate)
  );
}

// ---------- gradations ----------
function classify(fraction) {
  if (fraction >= 1)    return { cls: "g-met",    emoji: "✅", label: "Met" };
  if (fraction >= 0.75) return { cls: "g-near",   emoji: "🙂", label: "Nearly there" };
  if (fraction >= 0.5)  return { cls: "g-close",  emoji: "😐", label: "Close" };
  if (fraction >= 0.25) return { cls: "g-under",  emoji: "😕", label: "Underway" };
  if (fraction > 0)     return { cls: "g-barely", emoji: "🙁", label: "Barely started" };
  return { cls: "g-none", emoji: "😞", label: "No progress" };
}

// Gradation colors in JS form, for coloring chart bars. Mirror styles.css.
const GRAD_COLORS = {
  "g-met": "#22c55e",
  "g-near": "#86d472",
  "g-close": "#e3c74b",
  "g-under": "#e8923c",
  "g-barely": "#e36a6a",
  "g-none": "#d64545"
};

// How far through the current period the selected date is, as a 0..1 fraction.
// (A plain day has no meaningful pace, so it returns 1.)
function elapsedFraction(interval, dateStr) {
  const d = parseDate(dateStr);
  switch (interval) {
    case "week": {
      const dowMon = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
      return (dowMon + 1) / 7;
    }
    case "month": {
      const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() / daysInMonth;
    }
    case "year": {
      const startOfYear = new Date(d.getFullYear(), 0, 1);
      const dayOfYear = Math.floor((d - startOfYear) / 86400000) + 1;
      const leap = (d.getFullYear() % 4 === 0 && d.getFullYear() % 100 !== 0) || d.getFullYear() % 400 === 0;
      return dayOfYear / (leap ? 366 : 365);
    }
    case "day":
    default:
      return 1;
  }
}

// Compares actual attainment to the pace expected by this point in the period.
// `expected` is the attainment fraction you'd have if perfectly on pace.
function classifyPace(fraction, expected, interval) {
  if (fraction >= 1) return { cls: "pace-met", label: "Met" };
  if (interval === "day") {
    return { cls: "pace-behind", label: "Not done" };
  }
  const ratio = expected > 0 ? fraction / expected : 1;
  if (ratio >= 1)    return { cls: "pace-ontrack", label: "On track" };
  if (ratio >= 0.75) return { cls: "pace-slight",  label: "Slightly behind" };
  return { cls: "pace-behind", label: "Behind" };
}

// Total count for a goal across the period containing the selected date.
function periodSum(goal, dateStr) {
  const key = periodKey(dateStr, goal.interval);
  return state.results
    .filter(r => r.goal_id === goal.goal_id && periodKey(r.date, goal.interval) === key)
    .reduce((sum, r) => sum + r.count, 0);
}

// ---------- rendering ----------
function renderAll() {
  renderSubmission();
  renderStatus();
  renderTrends();
  renderByDay();
}

const INTERVAL_LABEL = { day: "day", week: "week", month: "month", year: "year" };

function renderSubmission() {
  const container = document.getElementById("submit-list");
  const goals = goalsForSelectedDate();
  container.innerHTML = "";

  if (!goals.length) {
    container.innerHTML = `<p class="empty">No active goals for this date.</p>`;
    return;
  }

  for (const goal of goals) {
    const count = resultCount(goal.goal_id, state.selectedDate);
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="card-title">${escapeHtml(goal.short_name)}</div>
      <div class="card-sub">${escapeHtml(goal.description)}</div>
      <div class="counter">
        <button type="button" aria-label="decrease">−</button>
        <span class="count">${count}</span>
        <button type="button" aria-label="increase">+</button>
        <span class="target">target ${goal.target_count} / ${INTERVAL_LABEL[goal.interval] || goal.interval}</span>
      </div>`;
    const [minus, , plus] = card.querySelectorAll(".counter > *");
    minus.addEventListener("click", () => changeCount(goal, -1));
    plus.addEventListener("click", () => changeCount(goal, +1));
    container.appendChild(card);
  }
}

function renderStatus() {
  const container = document.getElementById("status-list");
  const goals = goalsForSelectedDate();
  container.innerHTML = "";

  if (!goals.length) {
    container.innerHTML = `<p class="empty">No active goals for this date.</p>`;
    return;
  }

  for (const goal of goals) {
    const sum = periodSum(goal, state.selectedDate);
    const fraction = goal.target_count > 0 ? sum / goal.target_count : 0;
    const { cls, emoji } = classify(fraction);
    const pct = Math.min(100, Math.round(fraction * 100));

    const expected = elapsedFraction(goal.interval, state.selectedDate);
    const pace = classifyPace(fraction, expected, goal.interval);
    // Pace tick only makes sense for multi-day periods.
    const tick = goal.interval === "day"
      ? ""
      : `<span class="status-tick" style="left:${Math.round(expected * 100)}%"></span>`;

    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="card-title">${escapeHtml(goal.short_name)}</div>
      <div class="card-sub">${goal.interval === "day" ? "today" : "this " + (INTERVAL_LABEL[goal.interval] || goal.interval)}</div>
      <div class="status-row">
        <span class="status-emoji">${emoji}</span>
        <span class="status-bar"><span class="status-fill ${cls}" style="width:${pct}%"></span>${tick}</span>
        <span class="status-frac">${sum}/${goal.target_count}</span>
      </div>
      <div class="pace ${pace.cls}">${pace.label}</div>`;
    container.appendChild(card);
  }
}

// Buckets summed counts by period, from the goal's start to the selected date.
// Returns periodKeys in chronological order plus the end date for callers.
function periodSums(goal) {
  const endStr = state.selectedDate;
  const startStr = goal.start_date || endStr;
  const sums = new Map();
  const order = [];
  if (startStr > endStr) return { sums, order, endStr };

  const d = parseDate(startStr);
  const end = parseDate(endStr);
  while (d <= end) {
    const ds = formatDate(d);
    const key = periodKey(ds, goal.interval);
    if (!sums.has(key)) { sums.set(key, 0); order.push(key); }
    sums.set(key, sums.get(key) + resultCount(goal.goal_id, ds));
    d.setDate(d.getDate() + 1);
  }
  return { sums, order, endStr };
}

// Number of periods that make up a ~2-week rolling window.
function rollingWindow(interval) {
  switch (interval) {
    case "day":  return 14;
    case "week": return 2;
    default:     return 1; // a month/year period already spans >= 2 weeks
  }
}

// 2-week rolling share of periods in which the goal was fully achieved, from
// the goal's start to the selected date. The current period is dropped when
// the selected day has no submitted entry (an unstarted in-progress period).
// Points are only plotted once a full rolling window of data exists.
function periodSeries(goal) {
  const { sums, order, endStr } = periodSums(goal);
  if (!order.length) return { labels: [], values: [] };

  // Drop the trailing (current) period if nothing was submitted for the day.
  const keys = (!hasResult(goal.goal_id, endStr)) ? order.slice(0, -1) : order;

  // Binary success per period (target met or not), oldest first.
  const achieved = keys.map(key =>
    (goal.target_count > 0 && sums.get(key) >= goal.target_count) ? 1 : 0
  );

  // Rolling average over the window; skip points that lack a full window.
  const W = rollingWindow(goal.interval);
  const labels = [];
  const values = [];
  for (let i = W - 1; i < achieved.length; i++) {
    let sum = 0;
    for (let j = i - W + 1; j <= i; j++) sum += achieved[j];
    labels.push(keys[i]);
    values.push(sum / W);
  }
  return { labels, values };
}

function renderTrends() {
  const container = document.getElementById("trends-list");
  const goals = goalsForSelectedDate();
  container.innerHTML = "";

  if (!goals.length) {
    container.innerHTML = `<p class="empty">No active goals for this date.</p>`;
    return;
  }

  for (const goal of goals) {
    const { labels, values } = periodSeries(goal);
    const card = document.createElement("div");
    card.className = "card";

    // Needs a full 2-week window before the rolling average has a first point.
    if (!labels.length) {
      card.innerHTML = `
        <div class="card-title">${escapeHtml(goal.short_name)}</div>
        <p class="empty">Not enough data yet.</p>`;
      container.appendChild(card);
      continue;
    }

    card.innerHTML = `
      <div class="card-title">${escapeHtml(goal.short_name)}</div>
      <div class="chart-wrap"><canvas></canvas></div>`;
    container.appendChild(card);

    const ctx = card.querySelector("canvas");
    if (state.charts[goal.goal_id]) state.charts[goal.goal_id].destroy();
    state.charts[goal.goal_id] = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [{
          data: values,
          borderColor: "#4c8dff",
          backgroundColor: "rgba(76,141,255,0.15)",
          fill: true,
          tension: 0.25,
          pointRadius: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { min: 0, max: 1, ticks: { color: "#9aa6b2", stepSize: 0.25 }, grid: { color: "#232a33" } },
          x: { ticks: { color: "#9aa6b2", maxTicksLimit: 6 }, grid: { display: false } }
        }
      }
    });
  }
}

const BYDAY_DAYS = 30; // default window: roughly the last month

// A dot per calendar day over the last month: y = share of that day's target
// achieved (1 = met, 0 = nothing, partial in between), colored by gradation.
function renderByDay() {
  const container = document.getElementById("byday-list");
  const goals = goalsForSelectedDate();
  container.innerHTML = "";

  if (!goals.length) {
    container.innerHTML = `<p class="empty">No active goals for this date.</p>`;
    return;
  }

  for (const goal of goals) {
    const end = parseDate(state.selectedDate);
    const labels = [];
    const values = [];
    const counts = [];
    for (let i = BYDAY_DAYS - 1; i >= 0; i--) {
      const d = new Date(end);
      d.setDate(d.getDate() - i);
      const ds = formatDate(d);
      if (goal.start_date && ds < goal.start_date) continue;
      const count = resultCount(goal.goal_id, ds);
      labels.push(ds);
      counts.push(count);
      values.push(goal.target_count > 0 ? Math.min(1, count / goal.target_count) : 0);
    }

    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `
      <div class="card-title">${escapeHtml(goal.short_name)}</div>
      <div class="chart-wrap"><canvas></canvas></div>`;
    container.appendChild(card);

    const ctx = card.querySelector("canvas");
    const chartKey = "byday-" + goal.goal_id;
    if (state.charts[chartKey]) state.charts[chartKey].destroy();
    state.charts[chartKey] = new Chart(ctx, {
      type: "line",
      data: {
        labels,
        datasets: [{
          data: values,
          showLine: false,
          pointRadius: 4,
          pointBackgroundColor: values.map(v => GRAD_COLORS[classify(v).cls]),
          pointBorderWidth: 0,
          clip: false // let dots at y=0 and y=1 draw fully instead of being cut off
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 8, bottom: 8 } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (c) => `${counts[c.dataIndex]}/${goal.target_count}` } }
        },
        scales: {
          y: { min: 0, max: 1, ticks: { color: "#9aa6b2", stepSize: 0.25 }, grid: { color: "#232a33" } },
          x: { ticks: { color: "#9aa6b2", maxTicksLimit: 6 }, grid: { display: false } }
        }
      }
    });
  }
}

// ---------- view switching ----------
function showView(view) {
  for (const name of ["submit", "status", "trends", "byday"]) {
    document.getElementById(`view-${name}`).classList.toggle("hidden", name !== view);
  }
  document.querySelectorAll(".tabbar button").forEach(btn =>
    btn.classList.toggle("active", btn.dataset.view === view)
  );
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

// ---------- init ----------
window.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("gate-form");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = document.getElementById("gate-error");
    err.textContent = "";
    try {
      await login(document.getElementById("password").value);
    } catch (ex) {
      state.password = null;
      err.textContent = ex.message;
    }
  });

  document.querySelectorAll(".tabbar button").forEach(btn =>
    btn.addEventListener("click", () => showView(btn.dataset.view))
  );

  document.getElementById("submit-btn").addEventListener("click", submitEntries);

  const dateInput = document.getElementById("date");
  dateInput.value = state.selectedDate;
  dateInput.max = todayStr();
  dateInput.addEventListener("change", () => {
    state.selectedDate = dateInput.value || todayStr();
    setSubmitMsg("");
    renderAll();
  });

});
