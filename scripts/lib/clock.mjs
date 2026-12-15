// The 60-day clock's answer can come from GitHub repository variables instead of the committed data, so a
// check is a mechanical action (set the variables, redeploy) that leaves no commit behind.
//
//   CLOCK_CHECKED   when the news was last checked: 2026-12-20 or 2026-12-20T09:30Z
//   CLOCK_HAPPENED  "true" or "false"
//   CLOCK_TEXT      what happened, in a sentence (needed when CLOCK_HAPPENED is "true")
//
// Anything malformed stops the build, so a bad value can never reach the page.

const WHEN = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z)?$/;

/**
 * The clock's answer is the newest entry in the daily log (data/v1/log.json).
 * @param {{ days: number, from: string, checked: string, happened: boolean, text: string }} watch
 * @param {{ checked: string, happened: boolean, summary: string }[]} entries newest first
 */
export function watchFromLog(watch, entries) {
  const e = entries[0];
  return e && e.checked >= watch.checked ? { ...watch, checked: e.checked, happened: e.happened, text: e.summary } : watch;
}

/**
 * @param {{ days: number, from: string, checked: string, happened: boolean, text: string }} watch
 * @param {Record<string, string | undefined>} env
 */
export function applyClockOverride(watch, env) {
  const checked = (env.CLOCK_CHECKED ?? "").trim();
  const happened = (env.CLOCK_HAPPENED ?? "").trim();
  const text = (env.CLOCK_TEXT ?? "").trim();
  if (!checked && !happened && !text) return watch;
  const out = { ...watch };
  if (checked) {
    if (!WHEN.test(checked)) throw new Error(`CLOCK_CHECKED "${checked}" is not a date like 2026-12-20 or 2026-12-20T09:30Z`);
    if (checked.slice(0, 10) < watch.from) throw new Error(`CLOCK_CHECKED ${checked} is before the warning (${watch.from})`);
    if (checked < watch.checked) return watch; // the log holds a later check than the variables
    out.checked = checked;
  }
  if (happened) {
    if (happened !== "true" && happened !== "false") throw new Error(`CLOCK_HAPPENED must be "true" or "false", not "${happened}"`);
    out.happened = happened === "true";
  }
  if (text) out.text = text;
  if (out.happened && (!text || text.length < 20)) throw new Error("CLOCK_HAPPENED is true, so CLOCK_TEXT must say what happened, in a sentence");
  return out;
}
