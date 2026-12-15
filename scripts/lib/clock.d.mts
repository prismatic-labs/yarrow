export interface Watch {
  days: number;
  from: string;
  checked: string;
  happened: boolean;
  text: string;
}
export function applyClockOverride<T extends Watch>(watch: T, env: Record<string, string | undefined>): T;
export function watchFromLog<T extends Watch>(watch: T, entries: { checked: string; happened: boolean; summary: string }[]): T;
