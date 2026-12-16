import {
  SCHEDULE_NAME,
  HEATER_SCHEDULE_MODEL,
  supportsHeaterSchedule,
  parseClock,
  formatClock,
  clockToDate,
  dateToClock,
  clockToCron,
  cronToClock,
  buildTimerSetting,
  parseTimerSetting,
  buildEditPayload,
  extractScenes,
  findManagedScenes,
} from '../utils/heaterSchedule';

const DEVICE = { did: '582750941', model: HEATER_SCHEDULE_MODEL };
const SPEC = { props: { on: [2, 1] } };
const SCHEDULE = { on: { hour: 7, minute: 30 }, off: { hour: 22, minute: 5 }, enabled: true };

describe('supportsHeaterSchedule', () => {
  it('is true only for leshow.heater.nfj3lx', () => {
    expect(supportsHeaterSchedule(DEVICE)).toBe(true);
    expect(supportsHeaterSchedule({ did: '1', model: 'zhimi.heater.mc2' })).toBe(false);
    expect(supportsHeaterSchedule({ did: '1', model: 'dmaker.fan.p18' })).toBe(false);
    expect(supportsHeaterSchedule(null)).toBe(false);
    expect(supportsHeaterSchedule({})).toBe(false);
  });
});

describe('parseClock / formatClock', () => {
  it('parses valid HH:MM', () => {
    expect(parseClock('07:05')).toEqual({ hour: 7, minute: 5 });
    expect(parseClock('23:59')).toEqual({ hour: 23, minute: 59 });
    expect(parseClock('0:00')).toEqual({ hour: 0, minute: 0 });
  });
  it('rejects invalid input', () => {
    for (const v of ['24:00', '12:60', '', 'ab', '12', '12:5', null, undefined, 5, '-1:30']) {
      expect(parseClock(v)).toBeNull();
    }
  });
  it('formats zero-padded 24h', () => {
    expect(formatClock({ hour: 7, minute: 5 })).toBe('07:05');
    expect(formatClock({ hour: 0, minute: 0 })).toBe('00:00');
    expect(formatClock({ hour: 23, minute: 59 })).toBe('23:59');
  });
});

describe('clockToDate / dateToClock (picker bridge)', () => {
  it('round-trips every minute of the day', () => {
    for (let h = 0; h < 24; h++) {
      for (const m of [0, 1, 30, 59]) {
        expect(dateToClock(clockToDate({ hour: h, minute: m }))).toEqual({ hour: h, minute: m });
      }
    }
  });
  it('uses the local clock fields', () => {
    const d = clockToDate({ hour: 6, minute: 15 });
    expect(d.getHours()).toBe(6);
    expect(d.getMinutes()).toBe(15);
  });
  it('dateToClock returns null for invalid dates', () => {
    expect(dateToClock(new Date('nope'))).toBeNull();
    expect(dateToClock(null)).toBeNull();
  });
});

describe('clockToCron / cronToClock', () => {
  it('writes a plain daily 5-field crontab with NO timezone shift', () => {
    expect(clockToCron({ hour: 7, minute: 30 })).toBe('30 7 * * *');
    expect(clockToCron({ hour: 0, minute: 0 })).toBe('0 0 * * *');
    expect(clockToCron({ hour: 23, minute: 59 })).toBe('59 23 * * *');
  });
  it('throws on an invalid clock', () => {
    expect(() => clockToCron({ hour: 24, minute: 0 })).toThrow('INVALID_CLOCK');
    expect(() => clockToCron({ hour: 1, minute: 60 })).toThrow('INVALID_CLOCK');
    expect(() => clockToCron(null)).toThrow('INVALID_CLOCK');
    expect(() => clockToCron({ hour: 1.5, minute: 0 })).toThrow('INVALID_CLOCK');
  });
  it('reads daily crontabs, including the explicit all-weekdays form', () => {
    expect(cronToClock('30 7 * * *')).toEqual({ hour: 7, minute: 30 });
    expect(cronToClock(' 5 22 * * * ')).toEqual({ hour: 22, minute: 5 });
    expect(cronToClock('39 14 * * 0,1,2,3,4,5,6')).toEqual({ hour: 14, minute: 39 });
    expect(cronToClock('39 14 * * 6,5,4,3,2,1,0')).toEqual({ hour: 14, minute: 39 });
  });
  it('rejects anything that is not a plain daily crontab', () => {
    for (const v of [
      '30 7 * * 1-5', '30 7 * * 1,2', '30 7 21 3 *', '30 7 * 3 *', '0 50 11 5 1 * 2020',
      '60 7 * * *', '30 24 * * *', '*/5 7 * * *', '30 7 * *', '', null, undefined, 7,
    ]) {
      expect(cronToClock(v)).toBeNull();
    }
  });
  it('round-trips', () => {
    const c = { hour: 13, minute: 7 };
    expect(cronToClock(clockToCron(c))).toEqual(c);
  });
});

describe('buildTimerSetting', () => {
  it('follows the Xiaomi timer-scene setting shape (snake_case, spec power prop)', () => {
    expect(buildTimerSetting(DEVICE, SPEC, SCHEDULE)).toEqual({
      enable_timer: '1',
      enable_timer_on: '1',
      enable_timer_off: '1',
      on_time: '30 7 * * *',
      off_time: '5 22 * * *',
      on_method: 'set_properties',
      on_param: [{ did: DEVICE.did, siid: 2, piid: 1, value: true }],
      off_method: 'set_properties',
      off_param: [{ did: DEVICE.did, siid: 2, piid: 1, value: false }],
      on_filter: '',
      off_filter: '',
      timer_type: '0',
    });
  });
  it('never emits the wiki typo onMethod', () => {
    expect(buildTimerSetting(DEVICE, SPEC, SCHEDULE)).not.toHaveProperty('onMethod');
  });
  it('disabled schedule keeps the times but clears enable_timer', () => {
    const s = buildTimerSetting(DEVICE, SPEC, { ...SCHEDULE, enabled: false });
    expect(s.enable_timer).toBe('0');
    expect(s.on_time).toBe('30 7 * * *');
    expect(s.off_time).toBe('5 22 * * *');
  });
  it('throws UNSUPPORTED when the spec has no power prop', () => {
    expect(() => buildTimerSetting(DEVICE, { props: {} }, SCHEDULE)).toThrow('UNSUPPORTED');
  });
  it('throws on invalid clocks', () => {
    expect(() => buildTimerSetting(DEVICE, SPEC, { ...SCHEDULE, on: { hour: 25, minute: 0 } })).toThrow('INVALID_CLOCK');
  });
});

describe('parseTimerSetting', () => {
  const built = () => buildTimerSetting(DEVICE, SPEC, SCHEDULE);

  it('inverts buildTimerSetting', () => {
    expect(parseTimerSetting(built())).toEqual(SCHEDULE);
    expect(parseTimerSetting(buildTimerSetting(DEVICE, SPEC, { ...SCHEDULE, enabled: false })))
      .toEqual({ ...SCHEDULE, enabled: false });
  });
  it('reads boolean, numeric and string flags', () => {
    for (const on of [true, 1, '1', 'true']) {
      expect(parseTimerSetting({ ...built(), enable_timer: on }).enabled).toBe(true);
    }
    for (const off of [false, 0, '0', 'false', undefined, '']) {
      expect(parseTimerSetting({ ...built(), enable_timer: off }).enabled).toBe(false);
    }
  });
  it('accepts a JSON-string setting', () => {
    expect(parseTimerSetting(JSON.stringify(built()))).toEqual(SCHEDULE);
  });
  it('returns null for non-daily or countdown timers, or missing halves', () => {
    expect(parseTimerSetting({ ...built(), on_time: '30 7 * * 1-5' })).toBeNull();
    expect(parseTimerSetting({ ...built(), timer_type: '1' })).toBeNull();
    expect(parseTimerSetting({ ...built(), off_time: undefined })).toBeNull();
    expect(parseTimerSetting({ ...built(), enable_timer_on: '0' })).toBeNull();
    expect(parseTimerSetting({ ...built(), enable_timer_off: '0' })).toBeNull();
  });
  it('returns null for junk', () => {
    expect(parseTimerSetting(null)).toBeNull();
    expect(parseTimerSetting('not json')).toBeNull();
    expect(parseTimerSetting(5)).toBeNull();
  });
});

describe('buildEditPayload', () => {
  it('creates: no us_id, st_id 8, identify = did, stable name', () => {
    const p = buildEditPayload(DEVICE, SPEC, SCHEDULE);
    expect(p).toMatchObject({ identify: DEVICE.did, name: SCHEDULE_NAME, st_id: 8, authed: [DEVICE.did] });
    expect(p).not.toHaveProperty('us_id');
    expect(p.setting).toEqual(buildTimerSetting(DEVICE, SPEC, SCHEDULE));
  });
  it('updates: includes us_id as a string', () => {
    expect(buildEditPayload(DEVICE, SPEC, SCHEDULE, 123456).us_id).toBe('123456');
    expect(buildEditPayload(DEVICE, SPEC, SCHEDULE, '123456').us_id).toBe('123456');
  });
  it('treats "0"/empty us_id as create', () => {
    expect(buildEditPayload(DEVICE, SPEC, SCHEDULE, '0')).not.toHaveProperty('us_id');
    expect(buildEditPayload(DEVICE, SPEC, SCHEDULE, '')).not.toHaveProperty('us_id');
    expect(buildEditPayload(DEVICE, SPEC, SCHEDULE, null)).not.toHaveProperty('us_id');
  });
});

describe('extractScenes', () => {
  const row = { us_id: '11', identify: '582750941', name: 'x', setting: {} };

  it.each([
    ['bare array', [row]],
    ['{list}', { list: [row] }],
    ['{scene_list}', { scene_list: [row] }],
    ['{scenes}', { scenes: [row] }],
    ['{result array}', { result: [row] }],
    ['map keyed by us_id', { 11: row }],
    ['{list} as map', { list: { 11: row } }],
  ])('handles %s', (_, input) => {
    const out = extractScenes(input);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ usId: '11', name: 'x', identify: '582750941' });
  });

  it('normalises numeric us_id to string and falls back to the map key', () => {
    expect(extractScenes([{ ...row, us_id: 77 }])[0].usId).toBe('77');
    expect(extractScenes({ 88: { name: 'n', setting: {} } })[0].usId).toBe('88');
  });
  it('parses string settings and tolerates junk', () => {
    expect(extractScenes([{ ...row, setting: '{"a":1}' }])[0].setting).toEqual({ a: 1 });
    expect(extractScenes([{ ...row, setting: 'nope' }])[0].setting).toBeNull();
    expect(extractScenes(null)).toEqual([]);
    expect(extractScenes(undefined)).toEqual([]);
    expect(extractScenes('x')).toEqual([]);
    expect(extractScenes([null, 3, 'a'])).toEqual([]);
    expect(extractScenes({})).toEqual([]);
  });
});

describe('findManagedScenes', () => {
  const mk = (usId, name, identify = DEVICE.did) => ({ us_id: usId, name, identify, setting: {} });

  it('matches only scenes with our exact name on this device', () => {
    const list = [
      mk('1', 'Bedroom heater'),
      mk('2', SCHEDULE_NAME),
      mk('3', SCHEDULE_NAME, 'someone-else'),
      mk('4', `${SCHEDULE_NAME} copy`),
      mk('5', SCHEDULE_NAME.toLowerCase()),
    ];
    expect(findManagedScenes(list, DEVICE).map(s => s.usId)).toEqual(['2']);
  });
  it('does not manage scenes when the device identity is missing', () => {
    const list = [{ us_id: '9', name: SCHEDULE_NAME, setting: {} }];
    expect(findManagedScenes(list, DEVICE)).toEqual([]);
  });
  it('ignores rows without a valid scene id so we never edit/delete id 0', () => {
    const list = [mk('0', SCHEDULE_NAME), mk('', SCHEDULE_NAME), mk('abc', SCHEDULE_NAME), mk(undefined, SCHEDULE_NAME)];
    expect(findManagedScenes(list, DEVICE)).toEqual([]);
  });
  it('returns duplicates in order so callers can dedupe', () => {
    expect(findManagedScenes([mk('7', SCHEDULE_NAME), mk('8', SCHEDULE_NAME)], DEVICE).map(s => s.usId)).toEqual(['7', '8']);
  });
  it('returns [] for empty or junk', () => {
    expect(findManagedScenes([], DEVICE)).toEqual([]);
    expect(findManagedScenes(null, DEVICE)).toEqual([]);
  });
});
