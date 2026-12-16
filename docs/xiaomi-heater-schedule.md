# Xiaomi heater daily schedule

Best-effort native Xiaomi **timer scene** (`st_id 8`) for `leshow.heater.nfj3lx` only. One daily on/off pair per heater. It lives in the Mi cloud, so the heater runs it and every phone on the Xiaomi account sees it. No local OS timers, no Firestore, no server cron. The existing relative off-countdown is untouched.

Code: `src/utils/heaterSchedule.js` (pure), `src/services/xiaomi.js` (`getHeaterSchedule`, `saveHeaterSchedule`, `setHeaterScheduleEnabled`, `deleteHeaterSchedule`), `src/components/HeaterScheduleEditor.js` + `TimeField.js` (UI in `HeaterControls`), `api/xiaomi.js` (proxy allowlist: `/app/scene/(list|edit|delete)`).

## Sources
- NewXmPluginSDK `XmPluginHostApi.java` (`editTimerScene`, `loadTimerScenes`, `delScene`): `/scene/edit` body `{us_id?, identify: did, name, st_id: 8, setting, authed}` (`us_id` omitted or "0" to create); `/scene/list` body `{identify, st_id: 8}`; `/scene/delete` body `{identify, us_id}`.
- miot-plugin-sdk `miot-sdk/service/scene.js` / scene module docs: setting keys `enable_timer`, `enable_timer_on/off`, `on_time`/`off_time` (5-field crontab: minute hour day month week), `on_method`/`off_method`, `on_param`/`off_param`, `timer_type` ("0" normal timer, "1" countdown), `on_filter`/`off_filter`. The rendered docs print `onMethod` for the on-method, but the official demo `projects/com.xiaomi.demo/Main/Service/SceneDemo.js` uses `on_method`; we use snake_case.
- Real-world rows (MiEcosystem sample apps, third-party clients) store flags as `"1"`/`"0"` strings and write "every day" as `M H * * *` or `M H * * 0,1,2,3,4,5,6`. We write `"1"/"0"`; the parser accepts booleans too.

## Our scene
Identified only by `identify == did` and the exact name `HomeBase heater schedule`. Only matching scenes are edited or deleted; the device's other timers are never touched.

## Unverified (test on the device)
- **Timezone**: the SDK does not say which zone the crontab runs in. We write the picked wall-clock time unshifted.
- Whether the `/app/scene/*` routes accept this account's signed client-side calls (same transport as the other calls).
- `on_param` is sent as an array `[{did, siid, piid, value}]` (SDK comment form).
- `/scene/delete` may return no `result`, which `miRequest` reports as an error even though it succeeded. Reload to check.
- The list response schema is undocumented; the parser accepts an array, `{list|scene_list|scenes|result}`, or a map keyed by `us_id`.
