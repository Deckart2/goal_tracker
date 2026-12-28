# Goal Tracker

A lightweight, phone-first personal goal tracker. It's a static web app (hosted
free on GitHub Pages) that reads and writes to **your own Google Sheet** through a
small Google Apps Script. No server, no Google Cloud project, no cost.

- **Submit** — tap a counter to log each goal for any date (defaults to today).
- **Status** — see how you're doing this day/week/month/year, with color + emoji
  gradations.
- **Trends** — a running average of how often you hit each goal over time.

Each person runs their own copy with their own goals — the setup below is the
whole process.

---

## How it fits together

```
docs/ (static site on GitHub Pages)  --fetch-->  Apps Script web app  -->  your Google Sheet
         no personal data                 password-checked, scoped        goals + results
```

Your goals and results live only in your Sheet. The site itself holds no data.

---

## Setup

### 1. Create your Google Sheet

1. Create a new Google Sheet.
2. Rename the first tab to **`Goals`**.
3. Open `goal_spreadsheet_template.csv` from this repo and paste its contents into
   the `Goals` tab (or import it). Keep the header row. Columns:

   | column | meaning |
   |---|---|
   | `goal_id` | unique id for the goal (any text/number) |
   | `description` | full text of the goal |
   | `short_name` | compact label shown on the phone screen |
   | `interval` | `day`, `week`, `month`, or `year` |
   | `target_count` | how many times per interval |
   | `active` | `true` to show it; `false` to retire it without deleting history |
   | `start_date` | `YYYY-MM-DD`; entries before this are blocked |

   You don't need a `Results` tab — the script creates it on first save.

### 2. Add the Apps Script

1. In the Sheet: **Extensions → Apps Script**.
2. Delete any placeholder code and paste the contents of `apps_script/Code.gs`.
3. Set your password: **Project Settings (gear) → Script Properties → Add
   property** → name `PASSWORD`, value = a password of your choice.

### 3. Deploy it as a web app

1. **Deploy → New deployment → Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**.
3. Deploy, authorize when prompted, and **copy the Web app URL** (ends in `/exec`).

> "Anyone" means anyone with the URL can *reach* the script, but the password is
> required on every request — so without it, no one can read or change anything.

### 4. Point the site at your script

Edit `docs/config.js` and paste your URL:

```js
const CONFIG = {
  SCRIPT_URL: "https://script.google.com/macros/s/XXXX/exec"
};
```

### 5. Host on GitHub Pages

1. Push this repo to your own GitHub account.
2. **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*,
   Branch = `main`, Folder = **`/docs`**.
3. Open the published URL on your phone, enter your password, and start tracking.
   (Add it to your Home Screen for an app-like experience.)

---

## Updating goals later

Edit the `Goals` tab anytime. Add rows for new goals, or set `active` to `false`
to retire one while keeping its history. The app picks up changes on next load —
no code changes needed.

---

## Data & resilience

- All tracking lives in the Sheet's `Results` tab: one row per `(date, goal_id)`
  with a `count` and an `updated_at` timestamp.
- The Sheet *is* the backup — download it as CSV anytime
  (**File → Download → CSV**). If the app ever breaks, your data is intact in the
  Sheet.

---

## Security notes

- The password is validated **server-side** in the Apps Script on every read and
  write; it is never checked in the browser.
- The script is scoped to this one spreadsheet and only supports reading and
  upserting results — there are no delete/clear operations.
- A basic rate limit guards against spam/brute force.
- The site is served over HTTPS, so the password is encrypted in transit.

**Want stronger protection?** You can swap the shared password for real Google
sign-in: deploy the web app with access "Anyone with a Google account," then in
`Code.gs` check `Session.getActiveUser().getEmail()` against a whitelist. This
adds a sign-in step but ties access to specific Google accounts. (Still no Cloud
project required.)
