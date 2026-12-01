// Builds data.json for the dashboard from the published "Dashboard feed" tab of the tracker.
// Runs on GitHub Actions every day at 10:00 Dublin time (see .github/workflows/refresh.yml).
// Needs Node 18 or newer. If the feed cannot be read, the existing data.json is left unchanged.

const fs = require("fs");

const FEED_URL = process.env.FEED_CSV_URL || "";      // published CSV link of the "Dashboard feed" tab
const FEED_FILE = process.env.FEED_CSV_FILE || "";    // local CSV, for testing only
const OUT = process.env.OUT_FILE || "data.json";
const TZ = "Europe/Dublin";
const IGNORE_WEEKS = ["2026-W02"];                     // confirmed as having no data; not flagged

// Column order of the "Dashboard feed" tab, columns A to S (index 0 = label)
const FIELDS = [
  ["box", 1], ["hcActual", 2], ["hcPlan", 3], ["fillActual", 4],
  ["hoursTotal", 5], ["hoursProd", 6], ["hoursSupport", 7],
  ["mpbWorked", 8], ["mpbWorkedTarget", 9], ["mpbProd", 10], ["mpbProdTarget", 11],
  ["mpbSupport", 12], ["mpbSupportTarget", 13],
  ["prodErr", 14], ["prodErrTarget", 15], ["ppErr", 16], ["kitErr", 17], ["aslErr", 18]
];

// Minimal CSV parser that handles quoted fields such as "15,000"
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(field); field = "";
    } else if (c === "\n") {
      row.push(field); rows.push(row); row = []; field = "";
    } else if (c !== "\r") {
      field += c;
    }
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

// "15,000" -> 15000, "93.71%" -> 93.71, "Add URL PT" or "" -> null
function num(v) {
  const s = String(v || "").replace(/,/g, "").replace("%", "").trim();
  if (s === "" || isNaN(Number(s))) return null;
  return Number(s);
}

// Monday of ISO week `week` of `year`, at midnight UTC
function weekStart(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const offset = (jan4.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(year, 0, 4 - offset + (week - 1) * 7));
}

function weekRecord(row, year, now) {
  const label = String(row[0] || "").trim();
  const week = parseInt(label.slice(-2), 10);
  const start = weekStart(year, week);
  const end = new Date(start.getTime() + 7 * 86400000);
  const rec = {
    week: week,
    label: label,
    start: start.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: TZ }),
    ended: end <= now,
    boxPlaceholder: String(row[1] || "").indexOf("Add URL") === 0,
    ignored: IGNORE_WEEKS.indexOf(label) !== -1
  };
  FIELDS.forEach(function (f) { rec[f[0]] = num(row[f[1]]); });
  rec.hasData = (rec.hcActual > 0) || (rec.hoursProd > 0);   // zero-only placeholder rows are not data
  return rec;
}

function build(text) {
  const rows = parseCsv(text).slice(1);                      // first row is the header
  const now = new Date();
  const years = {};
  rows.forEach(function (row) {
    const label = String(row[0] || "").trim();
    const m = label.match(/^(\d{4})-W(\d{2})$/);
    if (!m) return;
    const year = m[1];
    if (!years[year]) years[year] = { latestWeek: 0, weeks: [] };
    const rec = weekRecord(row, Number(year), now);
    years[year].weeks.push(rec);
    if (rec.hasData && rec.week > years[year].latestWeek) years[year].latestWeek = rec.week;
  });
  return {
    generatedAt: now.toLocaleString("en-GB", {
      timeZone: TZ, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
    }),
    years: years
  };
}

async function main() {
  let text;
  if (FEED_FILE) {
    text = fs.readFileSync(FEED_FILE, "utf8");
  } else {
    if (!FEED_URL) throw new Error("FEED_CSV_URL is not set. Add it as a repository variable.");
    const res = await fetch(FEED_URL, { redirect: "follow" });
    if (!res.ok) throw new Error("Feed request failed with HTTP " + res.status);
    text = await res.text();
  }
  if (text.trim().charAt(0) === "<") {
    throw new Error("The feed link returned a web page, not CSV. Publish the tab again and choose Comma-separated values (.csv).");
  }
  const data = build(text);
  const weeks = Object.keys(data.years).reduce(function (n, y) { return n + data.years[y].weeks.length; }, 0);
  if (weeks === 0) throw new Error("No week rows found in the feed. Check the feed tab and its link.");
  fs.writeFileSync(OUT, JSON.stringify(data));
  const latest = data.years["2026"] ? data.years["2026"].latestWeek : 0;
  console.log("Wrote " + OUT + " with " + weeks + " weeks. Latest 2026 week with data: " + latest + ".");
}

main().catch(function (err) {
  console.error("Refresh failed: " + err.message);
  process.exit(1);
});
