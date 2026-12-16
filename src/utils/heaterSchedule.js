// Pure helpers for the heater's on/off schedules, stored as native Xiaomi "timer
// scenes" (st_id 8) so they live in the Mi account/cloud and are shared by every
// phone signed into that account. One scene = one on/off pair plus its weekdays;
// different times on different days are separate scenes.
//
// Sources (see docs/xiaomi-heater-schedule.md for the full list):
// - NewXmPluginSDK XmPluginHostApi.editTimerScene / loadTimerScenes / delScene:
//   body { us_id?, identify: did, name, st_id: 8, setting, authed } to
//   /scene/edit, { identify, st_id: 8 } to /scene/list, { identify, us_id } to /scene/delete.
// - miot-plugin-sdk miot-sdk/service/scene.js: setting keys, 5-field crontab
//   "minute hour day month week", timer_type "0" = normal timer.
//
// Timezone: Mi Cloud evaluates the crontab in Beijing time (UTC+8, no DST); seen on a
// real device (see docs/xiaomi-heater-schedule.md). So times, and the
// weekday when the shift crosses midnight, are converted on write and back on read.
// The stored Beijing time is fixed: after a local DST change a schedule runs (and
// shows) an hour off until it is saved again.

export const HEATER_SCHEDULE_MODEL = 'leshow.heater.nfj3lx';
// Stable, distinct name: the ONLY way we recognise our scene among the device's other timers.
export const SCHEDULE_NAME = 'HomeBase heater schedule';
export const TIMER_SCENE_TEMPLATE_ID = 8;

const inRange = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const isClock = (c) => !!c && inRange(c.hour, 23) && inRange(c.minute, 59);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export const supportsHeaterSchedule = (device) => device?.model === HEATER_SCHEDULE_MODEL;

export function parseClock(text) {
  const m = typeof text === 'string' ? /^(\d{1,2}):(\d{2})$/.exec(text) : null;
  if (!m) return null;
  const clock = { hour: Number(m[1]), minute: Number(m[2]) };
  return isClock(clock) ? clock : null;
}

export const formatClock = ({ hour, minute }) =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

// DateTimePicker works in Dates; these only touch local hour/minute.
export function clockToDate({ hour, minute }) {
  const d = new Date();
  d.setHours(hour, minute, 0, 0);
  return d;
}

export function dateToClock(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;
  return { hour: date.getHours(), minute: date.getMinutes() };
}

// ── Crontab ──────────────────────────────────────────────────────────────────

const DAY_MINUTES = 24 * 60;
const BEIJING_OFFSET = 8 * 60;
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];   // 0 = Sunday, as in crontab and Date#getDay

const mod = (n, m) => ((n % m) + m) % m;
const sortDays = (days) => [...new Set(days)].sort((a, b) => a - b);
const shiftDays = (days, by) => sortDays(days.map(d => mod(d + by, 7)));
const sameDays = (a, b) => a.length === b.length && a.every((d, i) => d === b[i]);
const isDays = (days) => Array.isArray(days) && days.length > 0 && days.every(d => inRange(d, 6));
const toMinutes = ({ hour, minute }) => hour * 60 + minute;

// Minutes to add to local time to get Beijing time.
const beijingShift = () => BEIJING_OFFSET + new Date().getTimezoneOffset();

// Moves a clock by `by` minutes, carrying the weekdays across midnight.
function shiftEntry({ clock, days }, by) {
  const total = toMinutes(clock) + by;
  const minutes = mod(total, DAY_MINUTES);
  return {
    clock: { hour: Math.floor(minutes / 60), minute: minutes % 60 },
    days: shiftDays(days, Math.floor(total / DAY_MINUTES)),
  };
}

// Local clock + weekdays -> Beijing crontab.
export function toCron(clock, days) {
  if (!isClock(clock)) throw new Error('INVALID_CLOCK');
  if (!isDays(days)) throw new Error('INVALID_DAYS');
  const { clock: c, days: d } = shiftEntry({ clock, days }, beijingShift());
  return `${c.minute} ${c.hour} * * ${d.length === 7 ? '*' : d.join(',')}`;
}

// "*", "1,3,5", "1-5" or a mix; 7 also means Sunday. null if it's anything else.
function parseWeek(week) {
  if (week === '*') return ALL_DAYS;
  const days = [];
  for (const part of week.split(',')) {
    const m = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (to < from) return null;
    for (let d = from; d <= to; d++) days.push(d % 7);
  }
  return sortDays(days);
}

// Beijing crontab -> local { clock, days }. Only weekly crontabs ("M H * * week") are understood.
export function fromCron(cron) {
  const m = typeof cron === 'string' ? /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(cron.trim()) : null;
  if (!m) return null;
  const clock = { hour: Number(m[2]), minute: Number(m[1]) };
  const days = parseWeek(m[3]);
  return isClock(clock) && days ? shiftEntry({ clock, days }, -beijingShift()) : null;
}

// Off at or before on means the heater runs past midnight, so off belongs to the next day.
export const isOvernight = ({ on, off }) => toMinutes(off) <= toMinutes(on);
const offDays = (schedule) => shiftDays(schedule.days, isOvernight(schedule) ? 1 : 0);

// ── Timer setting ────────────────────────────────────────────────────────────

const flag = (v) => v === true || v === 1 || v === '1' || v === 'true';

// schedule: { on: clock, off: clock, days: weekdays it turns on, enabled: boolean }. Flags use "1"/"0",
// the form Mi Cloud stores and returns; parse accepts booleans too.
export function buildTimerSetting(device, spec, schedule) {
  const id = spec?.props?.on;
  if (!id) throw new Error(`UNSUPPORTED: schedule on ${device?.model ?? device?.did}`);
  const [siid, piid] = id;
  const action = (value) => [{ did: device.did, siid, piid, value }];
  if (!isClock(schedule.on) || !isClock(schedule.off)) throw new Error('INVALID_CLOCK');
  if (!isDays(schedule.days)) throw new Error('INVALID_DAYS');
  return {
    enable_timer: schedule.enabled ? '1' : '0',
    enable_timer_on: '1',
    enable_timer_off: '1',
    on_time: toCron(schedule.on, schedule.days),
    off_time: toCron(schedule.off, offDays(schedule)),
    on_method: 'set_properties',
    on_param: action(true),
    off_method: 'set_properties',
    off_param: action(false),
    on_filter: '',
    off_filter: '',
    timer_type: '0',
  };
}

function toObject(setting) {
  if (isObject(setting)) return setting;
  if (typeof setting !== 'string') return null;
  try {
    const v = JSON.parse(setting);
    return isObject(v) ? v : null;
  } catch {
    return null;
  }
}

// Inverse of buildTimerSetting; null if it isn't a weekly on/off pair we can show
// (e.g. edited in Mi Home to run once, or with on and off on unrelated days).
export function parseTimerSetting(raw) {
  const setting = toObject(raw);
  if (!setting) return null;
  if (setting.timer_type && String(setting.timer_type) !== '0') return null;
  if (!flag(setting.enable_timer_on) || !flag(setting.enable_timer_off)) return null;
  const on = fromCron(setting.on_time);
  const off = fromCron(setting.off_time);
  if (!on || !off) return null;
  const schedule = { on: on.clock, off: off.clock, days: on.days, enabled: flag(setting.enable_timer) };
  return sameDays(off.days, offDays(schedule)) ? schedule : null;
}

// Body for /scene/edit. us_id is omitted when creating, per editTimerScene.
export function buildEditPayload(device, spec, schedule, usId) {
  const payload = {
    identify: device.did,
    name: SCHEDULE_NAME,
    st_id: TIMER_SCENE_TEMPLATE_ID,
    setting: buildTimerSetting(device, spec, schedule),
    authed: [device.did],
  };
  const id = usId == null ? '' : String(usId);
  if (id && id !== '0') payload.us_id = id;
  return payload;
}

// ── List parsing ─────────────────────────────────────────────────────────────
// The list schema is not documented, so accept every shape seen in the wild:
// bare array, { list | scene_list | scenes | result: array-or-map }, or a map keyed by us_id.

const WRAPPER_KEYS = ['list', 'scene_list', 'scenes', 'result'];

function rowsOf(result) {
  if (Array.isArray(result)) return result.map(row => [undefined, row]);
  if (!isObject(result)) return [];
  const wrapper = WRAPPER_KEYS.find(k => Array.isArray(result[k]) || isObject(result[k]));
  if (wrapper) return rowsOf(result[wrapper]);
  return Object.entries(result);
}

export function extractScenes(result) {
  return rowsOf(result)
    .filter(([, row]) => isObject(row))
    .map(([key, row]) => ({
      usId: String(row.us_id ?? key ?? ''),
      name: typeof row.name === 'string' ? row.name : '',
      identify: row.identify == null ? undefined : String(row.identify),
      setting: toObject(row.setting),
    }));
}

// Our scene(s) only: exact name, this device, real numeric id. Everything else is
// someone else's timer and must never be edited or deleted.
export function findManagedScenes(result, device) {
  return extractScenes(result).filter(s =>
    s.name === SCHEDULE_NAME
    && s.identify === String(device.did)
    && /^[1-9]\d{0,19}$/.test(s.usId));
}
