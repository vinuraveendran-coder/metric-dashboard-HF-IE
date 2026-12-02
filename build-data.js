// Builds data.json for the dashboard from the published "Dashboard feed" tab of the tracker.
// Runs on GitHub Actions every day at 10:00 Dublin time (see .github/workflows/refresh.yml).
// Needs Node 18 or newer. If the feed cannot be read, the existing data.json is left unchanged.

const fs = require("fs");

const FEED_URL = process.env.FEED_CSV_URL || "";      // published CSV link of the "Dashboard feed" tab
const FEED_FILE = process.env.FEED_CSV_FILE || "";    // local CSV, for testing only
const OUT = process.env.OUT_FILE || "data.json";
const TZ = "Europe/Dublin";
const IGNORE_WEEKS = ["2026-W02"];                     // confirmed as having no data; not flagged

// Column order of the "Dashboard feed" tab, columns A to AS (index 0 = label).
// Each entry is [field name used by the page, column index, header text expected in row 1].
const FIELDS = [
  ["box", 1, "Box count"], ["hcActual", 2, "HC actual"], ["hcPlan", 3, "HC planned"], ["fillActual", 4, "Fill rate"],
  ["hoursTotal", 5, "Worked hours"], ["hoursProd", 6, "Production hours"], ["hoursSupport", 7, "Support hours"],
  ["mpbWorked", 8, "Worked MPB"], ["mpbWorkedTarget", 9, "Target worked MPB"],
  ["mpbProd", 10, "Production MPB"], ["mpbProdTarget", 11, "Target production MPB"],
  ["mpbSupport", 12, "Support MPB"], ["mpbSupportTarget", 13, "Target support MPB"],
  ["prodErr", 14, "Production error rate"], ["prodErrTarget", 15, "Target production error rate"],
  ["ppErr", 16, "P&P error rate"], ["kitErr", 17, "Kitting error rate"], ["aslErr", 18, "ASL error rate"],
  ["overprod", 19, "Overproduction"], ["asmThru", 20, "Assembly throughput (units/hr)"],
  ["kitThru", 21, "Kitting throughput (units/hr)"], ["trolleyThru", 22, "Trolley kitting throughput (units/hr)"],
  ["absAll", 23, "Absence rate % (all staff)"], ["absKaizen", 24, "Absence rate % Kaizen"],
  ["absDF", 25, "Absence rate % DF"], ["absAMC", 26, "Absence rate % AMC"],
  ["resign", 27, "Resignations"], ["hires", 28, "New hires"],
  ["invGro", 29, "Inventory accuracy GRO %"], ["invPck", 30, "Inventory accuracy PCK %"], ["audit", 31, "Audit coverage %"],
  ["emptyRack", 32, "Empty racking locations"], ["emptyFreezer", 33, "Empty freezer case locations"],
  ["locCounted", 34, "Locations counted %"], ["emergTransfers", 35, "Emergency transfers"],
  ["lateDeliveries", 36, "Late deliveries"], ["swaps", 37, "Swaps"], ["ltis", 38, "LTIs"],
  ["complaints", 39, "Serious complaints"], ["expired", 40, "Expired units shipped"], ["coldChain", 41, "Cold chain errors"],
  ["unmappedErr", 42, "Unmapped error rate %"],
  ["asmThruTarget", 43, "Assembly throughput target (units/hr)"], ["kitThruTarget", 44, "Kitting throughput target (units/hr)"]
];

// Past weeks show 0 where these are blank (one-time WBR figures and overproduction). Other blanks stay "No data".
const ZERO_IF_BLANK = ["overprod", "absAll", "absKaizen", "absDF", "absAMC", "resign", "hires", "invGro", "invPck", "audit", "emptyRack", "emptyFreezer", "locCounted", "emergTransfers", "lateDeliveries", "swaps", "ltis", "complaints", "expired", "coldChain", "unmappedErr"];
const PLAN_FIELD = /Target$|^hcPlan$/;

// Stops the build when the feed header does not have the expected names in the expected columns.
function checkHeader(header) {
  const bad = [];
  FIELDS.forEach(function (f) {
    const got = String(header[f[1]] || "").trim();
    if (got !== f[2]) bad.push("column " + (f[1] + 1) + " expected \"" + f[2] + "\" but found \"" + got + "\"");
  });
  if (bad.length) throw new Error("The feed header does not match: " + bad.slice(0, 6).join("; ") + (bad.length > 6 ? " and " + (bad.length - 6) + " more" : ""));
}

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

// Thursday that opens ISO week `week` of `year`, at midnight UTC: the Thursday four days before that week's ISO Monday.
// Weeks run Thursday to Wednesday, so W49 2026 is 26 Nov to 2 Dec and W50 starts 3 Dec.
function weekStart(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const offset = (jan4.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(year, 0, 4 - offset + (week - 1) * 7 - 4));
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
  rec.hasBox = rec.box > 0;                                  // the page opens on the latest week with a box count
  rec.hasAny = FIELDS.some(function (f) { return rec[f[0]] !== null; });
  // A week is finished once its box count is in (so W49 counts as past, like the rest) or its end date has passed.
  rec.ended = rec.ended || rec.hasBox;
  FIELDS.forEach(function (f) {
    if (PLAN_FIELD.test(f[0])) return;                                                          // plan and target columns stay as they are
    if (rec.ended && rec[f[0]] === null && ZERO_IF_BLANK.indexOf(f[0]) !== -1) rec[f[0]] = 0;   // past week, nothing entered: 0
    if (!rec.ended && rec[f[0]] === 0) rec[f[0]] = null;                                        // future week: a zero is a placeholder, so it shows as no data
  });
  return rec;
}

// Overproduction is reported one week behind: the figure for a week is the one for the week before it,
// so W49 shows W48. Week 1 takes the last week in the feed for the year before.
function shiftOverprod(years) {
  const byKey = {}, lastWeek = {};
  Object.keys(years).forEach(function (y) {
    years[y].weeks.forEach(function (r) {
      byKey[y + "-" + r.week] = r;
      if (!(lastWeek[y] >= r.week)) lastWeek[y] = r.week;
    });
  });
  const shown = [];
  Object.keys(years).forEach(function (y) {
    years[y].weeks.forEach(function (r) {
      let py = y, pw = r.week - 1;
      if (pw < 1) { py = String(Number(y) - 1); pw = lastWeek[py] || 0; }
      const src = byKey[py + "-" + pw];
      shown.push({ rec: r, value: src ? src.overprod : null });
    });
  });
  shown.forEach(function (s) { s.rec.overprod = s.value; });
}

function build(text) {
  const all = parseCsv(text);
  checkHeader(all[0] || []);
  const rows = all.slice(1);                                 // first row is the header
  const now = new Date();
  const years = {};
  rows.forEach(function (row) {
    const label = String(row[0] || "").trim();
    const m = label.match(/^(\d{4})-W(\d{2})$/);
    if (!m) return;
    const year = m[1];
    if (!years[year]) years[year] = { latestWeek: 0, latestBoxWeek: 0, weeks: [] };
    const rec = weekRecord(row, Number(year), now);
    years[year].weeks.push(rec);
    if (rec.hasData && rec.week > years[year].latestWeek) years[year].latestWeek = rec.week;
    if (rec.hasBox && rec.week > years[year].latestBoxWeek) years[year].latestBoxWeek = rec.week;
  });
  Object.keys(years).forEach(function (y) { years[y].weeks.sort(function (a, b) { return a.week - b.week; }); });
  shiftOverprod(years);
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
