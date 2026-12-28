/**
 * Goal Tracker — Apps Script backend, bound to the user's Google Sheet.
 *
 * Setup (see README for the full walkthrough):
 *   1. In the Sheet: Extensions > Apps Script, paste this file.
 *   2. Project Settings > Script Properties: add PASSWORD = <your password>.
 *   3. Deploy > New deployment > Web app:
 *        Execute as "Me", Who has access "Anyone". Copy the /exec URL.
 *   4. Put that URL in docs/config.js.
 *
 * The password is checked server-side on EVERY request (reads and writes),
 * so goals and results stay private, not just un-editable.
 */

const GOALS_SHEET = "Goals";
const RESULTS_SHEET = "Results";
const RESULTS_HEADERS = ["date", "goal_id", "count", "updated_at"];

// Crude global throttle: reject once more than this many calls arrive in 60s.
const RATE_LIMIT = 60;

function doPost(e) {
  try {
    throttle_();
    const req = JSON.parse(e.postData.contents);
    checkPassword_(req.password);

    switch (req.action) {
      case "getData":
        return json_({ ok: true, goals: readGoals_(), results: readResults_() });
      case "setResult":
        return json_({ ok: true, result: upsertResult_(req) });
      default:
        return json_({ ok: false, error: "Unknown action" });
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function checkPassword_(pw) {
  const expected = PropertiesService.getScriptProperties().getProperty("PASSWORD");
  if (!expected) throw new Error("Server password not configured.");
  if (pw !== expected) throw new Error("Unauthorized.");
}

function throttle_() {
  const cache = CacheService.getScriptCache();
  const count = Number(cache.get("rl") || 0) + 1;
  cache.put("rl", String(count), 60);
  if (count > RATE_LIMIT) throw new Error("Rate limit exceeded. Try again shortly.");
}

function sheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  // The Results sheet is created on first write so users only supply Goals.
  if (!sh && name === RESULTS_SHEET) {
    sh = ss.insertSheet(RESULTS_SHEET);
    sh.appendRow(RESULTS_HEADERS);
  }
  if (!sh) throw new Error("Missing sheet: " + name);
  return sh;
}

// Reads a sheet into an array of objects keyed by the header row.
function readRows_(name) {
  const values = sheet_(name).getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1)
    .filter(row => row.some(cell => cell !== ""))
    .map(row => {
      const obj = {};
      headers.forEach((h, i) => (obj[h] = row[i]));
      return obj;
    });
}

function readGoals_() {
  return readRows_(GOALS_SHEET).map(g => ({
    goal_id: String(g.goal_id),
    description: String(g.description || ""),
    short_name: String(g.short_name || ""),
    interval: String(g.interval || "").toLowerCase(),
    target_count: Number(g.target_count) || 1,
    active: isTrue_(g.active),
    start_date: toDateStr_(g.start_date)
  }));
}

function readResults_() {
  return readRows_(RESULTS_SHEET).map(r => ({
    date: toDateStr_(r.date),
    goal_id: String(r.goal_id),
    count: Number(r.count) || 0,
    updated_at: String(r.updated_at || "")
  }));
}

// Upserts the single row for (date, goal_id) — the row is the current state.
function upsertResult_(req) {
  const date = validateDate_(req.date);
  const goalId = String(req.goal_id);
  const count = validateCount_(req.count);

  const goal = readGoals_().find(g => g.goal_id === goalId);
  if (!goal) throw new Error("Unknown goal_id: " + goalId);
  if (goal.start_date && date < goal.start_date) {
    throw new Error("Date is before the goal start_date.");
  }

  const sh = sheet_(RESULTS_SHEET);
  const values = sh.getDataRange().getValues(); // columns: date, goal_id, count, updated_at
  const now = new Date().toISOString();

  for (let i = 1; i < values.length; i++) {
    if (toDateStr_(values[i][0]) === date && String(values[i][1]) === goalId) {
      sh.getRange(i + 1, 3).setValue(count);
      sh.getRange(i + 1, 4).setValue(now);
      return { date: date, goal_id: goalId, count: count, updated_at: now };
    }
  }
  sh.appendRow([date, goalId, count, now]);
  return { date: date, goal_id: goalId, count: count, updated_at: now };
}

// ---- validation / helpers ----

function validateDate_(s) {
  const str = toDateStr_(s);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) throw new Error("Invalid date.");
  return str;
}

function validateCount_(n) {
  const c = Number(n);
  if (!Number.isFinite(c) || c < 0 || Math.floor(c) !== c) {
    throw new Error("Invalid count.");
  }
  return c;
}

function isTrue_(v) {
  const s = String(v).trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes" || s === "y";
}

// Normalizes a cell (Date object or string) to YYYY-MM-DD.
function toDateStr_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), "yyyy-MM-dd");
  }
  return String(v || "").trim();
}
