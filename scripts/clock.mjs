// The 60-day clock on the home page: show its status, or record a check without a commit.
//
//   npm run clock                                 status: day of the window, the answer, when it was last checked
//   npm run clock -- checked                      the news was checked just now and nothing has happened
//   npm run clock -- happened "WHAT HAPPENED"     it has happened, with a sentence saying what
//   add --dry-run to print the commands instead of running them
//
// A check sets GitHub repository variables (CLOCK_CHECKED, CLOCK_HAPPENED, CLOCK_TEXT) and starts the deploy
// workflow, which builds the page with them. Nothing is committed, so the repository's history stays as it is.
// The committed answer is the newest entry in data/v1/log.json; the variables win only when their check is later.
// The day count on the page is worked out in each reader's browser.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./lib/checks.mjs";
import { applyClockOverride, watchFromLog } from "./lib/clock.mjs";

const args = process.argv.slice(2);
const dry = args.includes("--dry-run");
const [cmd, text] = args.filter((a) => a !== "--dry-run");

const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "v1", "routes.json"), "utf8"));
const { entries } = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "v1", "log.json"), "utf8"));
const watch = data.headline_checks?.[0]?.watch;
const base = watch && watchFromLog(watch, entries);
if (!base) {
  console.error("No headline check with a clock in data/v1/routes.json");
  process.exit(1);
}

// The GitHub repository, from the git remote (for example prismatic-labs/yarrow).
const remote = execFileSync("git", ["remote", "get-url", "origin"], { cwd: ROOT, encoding: "utf8" }).trim();
const repo = remote.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");

const gh = (ghArgs) => {
  if (dry) {
    console.log(`  gh ${ghArgs.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}`);
    return "";
  }
  return execFileSync("gh", ghArgs, { encoding: "utf8" });
};

const variables = () => {
  try {
    const list = JSON.parse(execFileSync("gh", ["variable", "list", "--repo", repo, "--json", "name,value"], { encoding: "utf8" }));
    return Object.fromEntries(list.map((v) => [v.name, v.value]));
  } catch {
    return {};
  }
};

const now = new Date().toISOString().slice(0, 16) + "Z"; // to the minute, in UTC

if (cmd === "checked" || cmd === "happened") {
  if (cmd === "happened" && (!text || text.length < 20)) {
    console.error('Say what happened, in a sentence: npm run clock -- happened "..."');
    process.exit(1);
  }
  const next = { CLOCK_CHECKED: now, CLOCK_HAPPENED: cmd === "happened" ? "true" : "false", ...(cmd === "happened" ? { CLOCK_TEXT: text } : {}) };
  applyClockOverride(base, next); // refuses anything the build would refuse
  if (dry) console.log("Dry run. These commands would record the check and redeploy:");
  for (const [name, value] of Object.entries(next)) gh(["variable", "set", name, "--repo", repo, "--body", value]);
  gh(["workflow", "run", "deploy.yml", "--repo", repo, "--ref", "main"]);
  if (!dry) console.log(`Recorded a check at ${now}. The page updates when the deploy finishes, in about two minutes.`);
} else if (cmd) {
  console.error(`Unknown command "${cmd}". Use: checked, or happened "..." (add --dry-run to preview)`);
  process.exit(1);
}

if (!cmd || !dry) {
  const w = applyClockOverride(base, dry ? {} : variables());
  const DAY = 86_400_000;
  const today = new Date().toISOString().slice(0, 10);
  const days = (a, b) => Math.floor((Date.parse(b) - Date.parse(a.slice(0, 10))) / DAY);
  const elapsed = days(w.from, today);
  const end = new Date(Date.parse(w.from) + w.days * DAY).toISOString().slice(0, 10);
  console.log(`Warning of ${w.from}: day ${Math.min(Math.max(elapsed, 0), w.days)} of ${w.days}, ${elapsed > w.days ? "ended" : "ends"} ${end}.`);
  console.log(`Has it happened? ${w.happened ? "Yes" : "Not so far"}. Last checked ${w.checked}, ${days(w.checked, today)} days ago.`);
  if (days(w.checked, today) > 7) console.log("The page shows readers how old the check is. Check the news, then run: npm run clock -- checked");
}
