// data/ and schema/ are authored; public/data/ is the published copy readers can download.
// This copies data/v1, data/geo and schema/v1 into public/data/ so the two never drift.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./lib/checks.mjs";
import { applyClockOverride, watchFromLog } from "./lib/clock.mjs";

const dest = join(ROOT, "public", "data");
rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
cpSync(join(ROOT, "data", "v1"), join(dest, "v1"), { recursive: true });
cpSync(join(ROOT, "data", "geo"), join(dest, "geo"), { recursive: true });
cpSync(join(ROOT, "schema", "v1"), join(dest, "schema", "v1"), { recursive: true });
// The published copy carries the same clock answer as the page.
const routesCopy = join(dest, "v1", "routes.json");
const routes = JSON.parse(readFileSync(routesCopy, "utf8"));
const { entries } = JSON.parse(readFileSync(join(dest, "v1", "log.json"), "utf8"));
const before = JSON.stringify(routes.headline_checks ?? []);
routes.headline_checks = (routes.headline_checks ?? []).map((h) => (h.watch ? { ...h, watch: applyClockOverride(watchFromLog(h.watch, entries), process.env) } : h));
if (JSON.stringify(routes.headline_checks) !== before) {
  writeFileSync(routesCopy, JSON.stringify(routes, null, 2) + "\n");
  console.log(`clock: last checked ${routes.headline_checks[0].watch.checked} (from the daily log or repository variables)`);
}
console.log("synced data/v1, data/geo and schema/v1 to public/data/");
