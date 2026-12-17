import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, Switch, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { useAlert } from '../context/AlertContext';
import { useNotification } from '../context/NotificationContext';
import { useLanguage } from '../context/LanguageContext';
import { spacing, radius, type } from '../theme/colors';
import { t } from '../i18n';
import TimeField from './TimeField';
import {
  getHeaterSchedules, saveHeaterSchedule, setHeaterScheduleEnabled, deleteHeaterSchedule,
} from '../services/xiaomi';
import { ALL_DAYS, formatClock, isOvernight } from '../utils/heaterSchedule';
import { FULL_DAYS } from '../utils/categories';
import { dayName } from '../utils/format';

// Monday first; `day` is the 0-6 (Sunday = 0) number schedules use.
const WEEK = FULL_DAYS.map((name, i) => ({ name, day: (i + 1) % 7 }));
const DEFAULT_DRAFT = { on: { hour: 7, minute: 0 }, off: { hour: 22, minute: 0 }, days: ALL_DAYS };
const sameClock = (a, b) => a.hour === b.hour && a.minute === b.minute;

function daysLabel(days) {
  const key = [...days].sort().join('');
  if (key === '0123456') return t('xiaomi.scheduleEveryDay');
  if (key === '12345') return t('xiaomi.scheduleWeekdays');
  if (key === '06') return t('xiaomi.scheduleWeekend');
  return WEEK.filter(({ day }) => days.includes(day)).map(({ name }) => dayName(name, { short: true })).join(', ');
}

// On/off schedules stored as native Xiaomi timer scenes (see services/xiaomi.js), one per
// set of weekdays. Only mount for devices where supportsHeaterSchedule(device) is true.
export default function HeaterScheduleEditor({ device }) {
  const { colors } = useTheme();
  useLanguage();
  const { showConfirm } = useAlert();
  const { notify } = useNotification();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  const [load, setLoad]       = useState('loading');   // 'loading' | 'ready' | 'error'
  const [loadError, setLoadError] = useState('');
  const [items, setItems]     = useState([]);          // what the cloud has: [{ usId, schedule, custom }]
  // { usId (null = new), enabled, on, off, days } while editing.
  const [draft, setDraft]     = useState(null);
  const [busy, setBusy]       = useState(null);        // { action: 'save' | 'toggle' | 'remove', usId }
  const alive = useRef(true);
  const requestId = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      requestId.current += 1;
    };
  }, [device?.did]);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoad('loading');
    try {
      const found = await getHeaterSchedules(device);
      if (!alive.current || id !== requestId.current) return;
      setItems(found);
      setDraft(null);
      setLoad('ready');
    } catch (e) {
      if (!alive.current || id !== requestId.current) return;
      setLoadError(e.message);
      setLoad('error');
    }
  }, [device]);

  useEffect(() => { refresh(); }, [refresh]);

  // Runs one cloud write with its busy state; reports failures as a toast.
  const run = async (action, usId, failKey, work) => {
    setBusy({ action, usId });
    try {
      await work();
    } catch (e) {
      if (alive.current) notify(t(failKey), e.message, { type: 'error' });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleSave = () => run('save', draft.usId, 'xiaomi.scheduleSaveFailed', async () => {
    const { usId, ...schedule } = draft;
    await saveHeaterSchedule(device, schedule, usId);
    if (!alive.current) return;
    notify(t('xiaomi.scheduleSaved'), '', { type: 'success' });
    await refresh();
  });

  const handleToggle = (usId, enabled) => run('toggle', usId, 'xiaomi.scheduleToggleFailed', async () => {
    await setHeaterScheduleEnabled(device, usId, enabled);
    if (!alive.current) return;
    setItems((list) => list.map((it) => (it.usId === usId ? { ...it, schedule: { ...it.schedule, enabled } } : it)));
  });

  const handleRemove = async (usId) => {
    const ok = await showConfirm({
      title: t('xiaomi.scheduleRemoveTitle'),
      message: t('xiaomi.scheduleRemoveMessage'),
      confirmLabel: t('xiaomi.scheduleRemove'),
      cancelLabel: t('xiaomi.scheduleCancel'),
      type: 'danger',
    });
    if (!ok) return;
    await run('remove', usId, 'xiaomi.scheduleRemoveFailed', async () => {
      await deleteHeaterSchedule(device, usId);
      if (!alive.current) return;
      setItems((list) => list.filter((it) => it.usId !== usId));
      notify(t('xiaomi.scheduleRemoved'), '', { type: 'success' });
    });
  };

  const startEdit = ({ usId, schedule }) => setDraft({ ...DEFAULT_DRAFT, enabled: true, ...schedule, usId });
  const toggleDay = (day) => setDraft((d) => ({
    ...d, days: d.days.includes(day) ? d.days.filter((x) => x !== day) : [...d.days, day].sort(),
  }));

  const disabled = busy !== null;
  const isBusy = (action, usId) => busy?.action === action && busy.usId === usId;

  const renderForm = () => {
    const sameTime = sameClock(draft.on, draft.off);
    const noDays = draft.days.length === 0;
    const blocked = sameTime || noDays || disabled;
    return (
      <View key={draft.usId ?? 'new'} style={styles.card}>
        <View style={styles.timeCol}>
          <Text style={styles.timeLabel}>{t('xiaomi.scheduleDays')}</Text>
          <View style={styles.chips}>
            {WEEK.map(({ name, day }) => {
              const selected = draft.days.includes(day);
              return (
                <TouchableOpacity
                  key={day}
                  style={[styles.chip, selected && styles.chipOn]}
                  onPress={() => toggleDay(day)}
                  disabled={disabled}
                  accessibilityRole="checkbox"
                  accessibilityLabel={dayName(name)}
                  accessibilityState={{ checked: selected, disabled }}
                  aria-checked={selected}
                >
                  <Text style={[styles.chipLabel, selected && styles.chipLabelOn]}>{dayName(name, { short: true })}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
        <View style={styles.times}>
          {[['on', 'xiaomi.scheduleOnAt'], ['off', 'xiaomi.scheduleOffAt']].map(([field, label]) => (
            <View key={field} style={styles.timeCol}>
              <Text style={styles.timeLabel}>{t(label)}</Text>
              <TimeField
                label={t(label)}
                value={draft[field]}
                disabled={disabled}
                onChange={(clock) => setDraft((d) => ({ ...d, [field]: clock }))}
              />
            </View>
          ))}
        </View>
        {noDays && <Text style={[styles.hint, { color: colors.danger }]}>{t('xiaomi.scheduleNoDays')}</Text>}
        {sameTime && <Text style={[styles.hint, { color: colors.danger }]}>{t('xiaomi.scheduleSameTime')}</Text>}
        {!sameTime && isOvernight(draft) && <Text style={styles.hint}>{t('xiaomi.scheduleOvernight')}</Text>}
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.primaryBtn, blocked && styles.btnDisabled]}
            onPress={handleSave}
            disabled={blocked}
            accessibilityRole="button"
          >
            {busy?.action === 'save' && <ActivityIndicator size="small" color={colors.accentForeground} />}
            <Text style={styles.primaryLabel}>{busy?.action === 'save' ? t('xiaomi.scheduleSaving') : t('xiaomi.scheduleSave')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setDraft(null)} disabled={disabled} accessibilityRole="button">
            <Text style={styles.secondaryLabel}>{t('xiaomi.scheduleCancel')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderItem = (item) => {
    const { usId, schedule } = item;
    if (draft && draft.usId === usId) return renderForm();
    return (
      <View key={usId} style={styles.card}>
        {schedule ? (
          <View style={styles.headerRow}>
            <View style={[styles.timeCol, !schedule.enabled && styles.dimmed]}>
              <Text style={styles.timeLabel}>{daysLabel(schedule.days)}</Text>
              <Text style={styles.timeValue}>{`${formatClock(schedule.on)} – ${formatClock(schedule.off)}`}</Text>
              {isOvernight(schedule) && <Text style={styles.hint}>{t('xiaomi.scheduleOvernight')}</Text>}
            </View>
            {isBusy('toggle', usId) && <ActivityIndicator size="small" color={colors.accent} />}
            <Switch
              value={schedule.enabled}
              onValueChange={(value) => handleToggle(usId, value)}
              disabled={disabled}
              accessibilityLabel={t('xiaomi.scheduleEnabled')}
              trackColor={{ false: colors.muted, true: colors.accent }}
              thumbColor={colors.accentForeground}
              ios_backgroundColor={colors.muted}
            />
          </View>
        ) : (
          <View style={styles.warnRow}>
            <Ionicons name="warning-outline" size={16} color={colors.warning} />
            <Text style={[styles.hint, { flex: 1 }]}>{t('xiaomi.scheduleCustom')}</Text>
          </View>
        )}
        <View style={styles.actions}>
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => startEdit(item)} disabled={disabled} accessibilityRole="button">
            <Ionicons name="create-outline" size={14} color={colors.textSecondary} />
            <Text style={styles.secondaryLabel}>{schedule ? t('common.edit') : t('xiaomi.scheduleReplace')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.dangerBtn} onPress={() => handleRemove(usId)} disabled={disabled} accessibilityRole="button">
            {isBusy('remove', usId)
              ? <ActivityIndicator size="small" color={colors.danger} />
              : <Ionicons name="trash-outline" size={14} color={colors.danger} />}
            <Text style={styles.dangerLabel}>{t('xiaomi.scheduleRemove')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerLeft}>
        <Ionicons name="calendar-outline" size={18} color={colors.textTertiary} />
        <Text style={styles.title}>{t('xiaomi.scheduleTitle')}</Text>
      </View>

      {load === 'loading' && (
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.hint}>{t('xiaomi.scheduleLoading')}</Text>
        </View>
      )}

      {load === 'error' && (
        <View style={styles.statusCol}>
          <Text style={[styles.hint, { color: colors.danger }]}>{t('xiaomi.scheduleLoadFailed')}</Text>
          <Text style={styles.hint}>{loadError}</Text>
          <TouchableOpacity style={styles.secondaryBtn} onPress={refresh} accessibilityRole="button">
            <Ionicons name="refresh" size={14} color={colors.textSecondary} />
            <Text style={styles.secondaryLabel}>{t('xiaomi.scheduleRetry')}</Text>
          </TouchableOpacity>
        </View>
      )}

      {load === 'ready' && (
        <>
          {items.length === 0 && !draft && <Text style={styles.hint}>{t('xiaomi.scheduleNone')}</Text>}
          {items.map(renderItem)}
          {draft && draft.usId === null && renderForm()}
          {!draft && (
            <View style={styles.actions}>
              <TouchableOpacity
                style={[styles.primaryBtn, disabled && styles.btnDisabled]}
                onPress={() => startEdit({ usId: null })}
                disabled={disabled}
                accessibilityRole="button"
              >
                <Text style={styles.primaryLabel}>{t('xiaomi.scheduleSet')}</Text>
              </TouchableOpacity>
            </View>
          )}
          <Text style={styles.footnote}>{t('xiaomi.scheduleHint')}</Text>
          {items.length > 0 && <Text style={styles.footnote}>{t('xiaomi.scheduleDayNote')}</Text>}
        </>
      )}
    </View>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  wrap: { gap: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { gap: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 44, height: 36, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.md, backgroundColor: colors.muted,
  },
  chipOn: { backgroundColor: colors.accent },
  chipLabel: { ...type.caption, color: colors.textSecondary },
  chipLabelOn: { color: colors.accentForeground },
  title: { ...type.bodyMed, color: colors.textPrimary },
  hint: { ...type.caption, color: colors.textSecondary },
  footnote: { ...type.caption, color: colors.textTertiary },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusCol: { gap: spacing.sm, alignItems: 'flex-start' },
  warnRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  times: { flexDirection: 'row', gap: spacing.md },
  dimmed: { opacity: 0.5 },
  timeCol: { flex: 1, gap: 6 },
  timeLabel: { ...type.caption, color: colors.textTertiary },
  timeValue: { ...type.h4, color: colors.textPrimary },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  primaryBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingHorizontal: spacing.lg, height: 40, borderRadius: radius.md, backgroundColor: colors.accent,
  },
  primaryLabel: { ...type.bodyMed, color: colors.accentForeground },
  btnDisabled: { opacity: 0.5 },
  secondaryBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, height: 40, borderRadius: radius.md,
    backgroundColor: colors.muted,
  },
  secondaryLabel: { ...type.bodyMed, color: colors.textSecondary },
  dangerBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: spacing.md, height: 40, borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  dangerLabel: { ...type.bodyMed, color: colors.danger },
});
