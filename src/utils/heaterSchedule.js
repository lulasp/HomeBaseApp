// Pure helpers for the daily on/off heater schedule, stored as a native Xiaomi
// "timer scene" (st_id 8) so it lives in the Mi account/cloud and is shared by
// every phone signed into that account.
//
// Sources (see docs/xiaomi-heater-schedule.md for the full list):
// - NewXmPluginSDK XmPluginHostApi.editTimerScene / loadTimerScenes / delScene:
//   body { us_id?, identify: did, name, st_id: 8, setting, authed } to
//   /scene/edit, { identify, st_id: 8 } to /scene/list, { identify, us_id } to /scene/delete.
// - miot-plugin-sdk miot-sdk/service/scene.js: setting keys, 5-field crontab
//   "minute hour day month week", timer_type "0" = normal timer.
//
// Timezone: the SDK docs do NOT say which zone the crontab is evaluated in.
// We write the wall-clock time the user picked, unshifted, which is what the
// Mi Home app itself shows for the home. Verify on a real device (docs/xiaomi-heater-schedule.md).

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

export function clockToCron(clock) {
  if (!isClock(clock)) throw new Error('INVALID_CLOCK');
  return `${clock.minute} ${clock.hour} * * *`;
}

const ALL_DAYS = '0123456';

// Only daily crontabs are understood: "M H * * *" or every weekday listed
// ("M H * * 0,1,2,3,4,5,6", the form Mi Home itself writes for "every day").
export function cronToClock(cron) {
  const m = typeof cron === 'string' ? /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(cron.trim()) : null;
  if (!m) return null;
  const week = m[3];
  if (week !== '*') {
    const days = week.split(',');
    const unique = new Set(days);
    if (!days.every(d => /^[0-6]$/.test(d)) || unique.size !== 7 || [...unique].sort().join('') !== ALL_DAYS) return null;
  }
  const clock = { hour: Number(m[2]), minute: Number(m[1]) };
  return isClock(clock) ? clock : null;
}

// ── Timer setting ────────────────────────────────────────────────────────────

const flag = (v) => v === true || v === 1 || v === '1' || v === 'true';

// schedule: { on: clock, off: clock, enabled: boolean }. Flags use "1"/"0",
// the form Mi Cloud stores and returns; parse accepts booleans too.
export function buildTimerSetting(device, spec, schedule) {
  const id = spec?.props?.on;
  if (!id) throw new Error(`UNSUPPORTED: schedule on ${device?.model ?? device?.did}`);
  const [siid, piid] = id;
  const action = (value) => [{ did: device.did, siid, piid, value }];
  return {
    enable_timer: schedule.enabled ? '1' : '0',
    enable_timer_on: '1',
    enable_timer_off: '1',
    on_time: clockToCron(schedule.on),
    off_time: clockToCron(schedule.off),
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

// Inverse of buildTimerSetting; null if it isn't a plain daily on/off timer
// (e.g. the user edited it in Mi Home to weekdays only).
export function parseTimerSetting(raw) {
  const setting = toObject(raw);
  if (!setting) return null;
  if (setting.timer_type && String(setting.timer_type) !== '0') return null;
  if (!flag(setting.enable_timer_on) || !flag(setting.enable_timer_off)) return null;
  const on = cronToClock(setting.on_time);
  const off = cronToClock(setting.off_time);
  if (!on || !off) return null;
  return { on, off, enabled: flag(setting.enable_timer) };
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
