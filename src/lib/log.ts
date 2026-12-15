// The 60-day window as days: day 0 is the date of the warning, day 60 is the last.
import { headlineChecks, log } from "./data";
import type { LogEntry } from "./types";

const DAY = 86_400_000;
export const watch = headlineChecks[0].watch!;
export const dayOf = (date: string) => Math.round((Date.parse(date) - Date.parse(watch.from)) / DAY);
export const dateOf = (day: number) => new Date(Date.parse(watch.from) + day * DAY).toISOString().slice(0, 10);
export const end = dateOf(watch.days);
export const answer = (e: LogEntry) => (e.happened ? "Yes" : "Not so far");
export const dayPath = (date: string) => `log/day-${dayOf(date)}/`;

const byDate = new Map(log.map((e) => [e.date, e]));
export const calendar = Array.from({ length: watch.days + 1 }, (_, day) => ({ day, date: dateOf(day), entry: byDate.get(dateOf(day)) }));
// Monday is column 1.
export const firstColumn = ((new Date(watch.from).getUTCDay() + 6) % 7) + 1;
