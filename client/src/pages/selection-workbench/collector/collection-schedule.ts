import { COLLECTOR_MAX_PAGE, COLLECTOR_MIN_PAGE, isCollectorWindow, type CollectorWindow } from './collector-types';

const DAY_MS = 24 * 60 * 60 * 1000;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

export const SCHEDULE_KEY = 'selection-workbench:daily-collection:v1';
export const SCHEDULE_RUN_KEY = SCHEDULE_KEY + ':run';
export const SCHEDULE_CHECK_MS = 5_000;

export type ScheduledCategory = {
  shopName: string;
  windowKey: CollectorWindow;
  category: string;
  maxPages: number;
};

export type CollectionSchedule = ScheduledCategory & {
  time: string;
  firstAt: number;
  enabled: boolean;
};

export type ScheduleBlocker = 'service' | 'authorization' | 'shop' | 'busy';
export type ScheduleResult =
  | { status: 'archived'; added: number; duplicate: number }
  | { status: 'collectionFailed' | 'archiveFailed' };
export type ScheduleRun = { at: number } & (
  | ScheduleResult
  | { status: 'running' | 'interrupted' }
  | { status: 'missed'; blocker: ScheduleBlocker | null }
);

export function validScheduleTime(value: unknown): value is string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(value);
}

export function isSpecificScheduleCategory(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function beijingDayStart(at: number): number {
  return Math.floor((at + BEIJING_OFFSET_MS) / DAY_MS) * DAY_MS - BEIJING_OFFSET_MS;
}

function slotOnDay(time: string, at: number): number {
  const [hour, minute] = time.split(':').map(Number);
  return beijingDayStart(at) + (hour * 60 + minute) * MINUTE_MS;
}

export function nextScheduleAt(time: string, now: number): number {
  const today = slotOnDay(time, now);
  return today > now ? today : today + DAY_MS;
}

export function rescheduleCollection(schedule: CollectionSchedule, time: string, now: number): CollectionSchedule | null {
  if (!validScheduleTime(time) || schedule.time === time) return null;
  return { ...schedule, time, firstAt: nextScheduleAt(time, now) };
}

export function planCollection(
  schedule: CollectionSchedule | null,
  last: ScheduleRun | null,
  now: number,
): { at: number; expired: boolean } | null {
  if (!schedule?.enabled) return null;
  const at = nextScheduleAt(schedule.time, now) - DAY_MS;
  if (at < schedule.firstAt || (last && last.at >= at)) return null;
  return { at, expired: now - at >= MINUTE_MS };
}

export function nextCollectionAt(schedule: CollectionSchedule, last: ScheduleRun | null, now: number): number {
  const due = planCollection(schedule, last, now);
  if (due && !due.expired) return due.at;
  return Math.max(schedule.firstAt, nextScheduleAt(schedule.time, Math.max(now, last?.at ?? now)));
}

function parseRecord(value: string | null): Record<string, unknown> | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function readSchedule(value: string | null): CollectionSchedule | null {
  const record = parseRecord(value);
  if (!record) return null;
  const { shopName, category, time, windowKey, maxPages, firstAt, enabled } = record;
  if (typeof shopName !== 'string' || !shopName.trim() || !isSpecificScheduleCategory(category) ||
      !validScheduleTime(time) || typeof windowKey !== 'string' || !isCollectorWindow(windowKey) ||
      !isCount(maxPages) || maxPages < COLLECTOR_MIN_PAGE || maxPages > COLLECTOR_MAX_PAGE ||
      !isCount(firstAt) || typeof enabled !== 'boolean') return null;
  return { shopName, category, time, windowKey, maxPages, firstAt, enabled };
}

export function readScheduleRun(value: string | null): ScheduleRun | null {
  const record = parseRecord(value);
  if (!record) return null;
  const { at, status, added, duplicate, blocker } = record;
  if (!isCount(at)) return null;
  if (status === 'archived' && isCount(added) && isCount(duplicate)) return { at, status, added, duplicate };
  if (status === 'missed') {
    if (blocker === 'service' || blocker === 'authorization' || blocker === 'shop' || blocker === 'busy') return { at, status, blocker };
    return blocker === null ? { at, status, blocker: null } : null;
  }
  if (status === 'running' || status === 'interrupted' || status === 'collectionFailed' || status === 'archiveFailed') return { at, status };
  return null;
}

interface ScheduleRuntime {
  now: () => number;
  readSchedule: () => CollectionSchedule | null;
  readRun: () => ScheduleRun | null;
  writeRun: (run: ScheduleRun) => void;
  tryLock: (task: () => Promise<void>) => Promise<void>;
  blocker: (schedule: CollectionSchedule) => ScheduleBlocker | null;
  execute: (schedule: CollectionSchedule) => Promise<ScheduleResult>;
}

export async function checkDailyCollection(runtime: ScheduleRuntime): Promise<void> {
  const previous = runtime.readRun();
  const schedule = runtime.readSchedule();
  const due = planCollection(schedule, previous, runtime.now());
  if (previous?.status !== 'running' && (!schedule || !due || (!due.expired && runtime.blocker(schedule)))) return;

  await runtime.tryLock(async () => {
    const latest = runtime.readRun();
    let last = latest;
    if (latest?.status === 'running') {
      last = { at: latest.at, status: 'interrupted' };
      runtime.writeRun(last);
    }
    const current = runtime.readSchedule();
    const slot = planCollection(current, last, runtime.now());
    if (!current || !slot) return;
    const blocker = runtime.blocker(current);
    if (slot.expired) {
      runtime.writeRun({ at: slot.at, status: 'missed', blocker });
    } else if (!blocker) {
      runtime.writeRun({ at: slot.at, status: 'running' });
      const result = await runtime.execute(current);
      runtime.writeRun({ at: slot.at, ...result });
    }
  });
}
