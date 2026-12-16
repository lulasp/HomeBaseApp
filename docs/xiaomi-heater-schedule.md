# Xiaomi heater schedules

Best-effort native Xiaomi **timer scene** (`st_id 8`) for `leshow.heater.nfj3lx` only. Each schedule is one on/off pair plus its weekdays, stored as its own scene, so different days can have different times. They live in the Mi cloud, so the heater runs them and every phone on the Xiaomi account sees them. No local OS timers, no Firestore, no server cron. The existing relative off-countdown is untouched.

Code: `src/utils/heaterSchedule.js` (pure), `src/services/xiaomi.js` (`getHeaterSchedules`, `saveHeaterSchedule`, `setHeaterScheduleEnabled`, `deleteHeaterSchedule`), `src/components/HeaterScheduleEditor.js` + `TimeField.js` (UI in `HeaterControls`), `api/xiaomi.js` (proxy allowlist: `/app/scene/(list|edit|delete)`).

## Sources
- NewXmPluginSDK `XmPluginHostApi.java` (`editTimerScene`, `loadTimerScenes`, `delScene`): `/scene/edit` body `{us_id?, identify: did, name, st_id: 8, setting, authed}` (`us_id` omitted or "0" to create); `/scene/list` body `{identify, st_id: 8}` (the cloud also needs `did`, see below); `/scene/delete` body `{identify, us_id}`.
- miot-plugin-sdk `miot-sdk/service/scene.js` / scene module docs: setting keys `enable_timer`, `enable_timer_on/off`, `on_time`/`off_time` (5-field crontab: minute hour day month week), `on_method`/`off_method`, `on_param`/`off_param`, `timer_type` ("0" normal timer, "1" countdown), `on_filter`/`off_filter`. The rendered docs print `onMethod` for the on-method, but the official demo `projects/com.xiaomi.demo/Main/Service/SceneDemo.js` uses `on_method`; we use snake_case.
- Real-world rows (MiEcosystem sample apps, third-party clients) store flags as `"1"`/`"0"` strings and write "every day" as `M H * * *` or `M H * * 0,1,2,3,4,5,6`. We write `"1"/"0"`; the parser accepts booleans too.

## Timezone and days
- Mi Cloud evaluates the crontab in **Beijing time (UTC+8)**: an unshifted 19:37 showed as 11:37 in Mi Home in Lisbon (2026-12-16). Times are converted on write and back on read, and weekdays move with them when the shift crosses midnight.
- The stored time is fixed, so after a local DST change a schedule runs (and shows) an hour off until it is saved again.
- Confirmed on the device: a Wednesday 23:11 Lisbon schedule, stored as `11 7 * * 4`, turned the heater on at that time.
- Mi Home converts the hours but shows the stored weekday as is, so evening times (from 16:00 in Lisbon winter) appear under the next day there. Don't "fix" this by storing the local weekday: the heater would run a day early.
- Mi Home's own Monday 09:00-22:00 timer is stored as `0 17 * * 1` / `0 6 * * 1`, i.e. its off time is literally Sunday 22:00 in Lisbon.
- `days` are the days the heater turns **on**. If off is not after on, it turns off the next day.

## Our scenes
Identified only by `identify == did` and the exact name `HomeBase heater schedule`. Only matching scenes are edited or deleted; the device's other timers are never touched.

## List request
`/scene/list` needs `did` as well as `identify`; without it the cloud answers `{}` even when timers exist. The result is a map keyed by index. Mi Home's own timers use a different `identify`, so filtering by `identify == did` returns only ours.

## Not yet confirmed on the device
- The off half of a schedule firing (only the on half has been confirmed).
- A schedule after a DST change.
- `/scene/delete` may return no `result`, which `miRequest` rejects; `deleteHeaterSchedule` then re-lists and succeeds if the scene is gone.
