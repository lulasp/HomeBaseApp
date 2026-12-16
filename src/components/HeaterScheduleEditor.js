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
  getHeaterSchedule, saveHeaterSchedule, setHeaterScheduleEnabled, deleteHeaterSchedule,
} from '../services/xiaomi';
import { formatClock } from '../utils/heaterSchedule';

const DEFAULT_DRAFT = { on: { hour: 7, minute: 0 }, off: { hour: 22, minute: 0 } };
const sameClock = (a, b) => a.hour === b.hour && a.minute === b.minute;

// Daily on/off schedule stored as a native Xiaomi timer scene (see services/xiaomi.js).
// Only mount for devices where supportsHeaterSchedule(device) is true.
export default function HeaterScheduleEditor({ device }) {
  const { colors } = useTheme();
  useLanguage();
  const { showConfirm } = useAlert();
  const { notify } = useNotification();
  const styles = useMemo(() => makeStyles(colors), [colors]);

  // load: 'loading' | 'ready' | 'error'.  remote: what the cloud has (null = none).
  const [load, setLoad]       = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [remote, setRemote]   = useState(null);
  const [draft, setDraft]     = useState(null);   // { on, off } while editing; null = showing remote
  const [busy, setBusy]       = useState(null);   // 'save' | 'toggle' | 'remove' | null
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
      const found = await getHeaterSchedule(device);
      if (!alive.current || id !== requestId.current) return;
      setRemote(found);
      setDraft(null);
      setLoad('ready');
    } catch (e) {
      if (!alive.current || id !== requestId.current) return;
      setLoadError(e.message);
      setLoad('error');
    }
  }, [device]);

  useEffect(() => { refresh(); }, [refresh]);

  const fail = (title, e) => notify(title, e.message, { type: 'error' });

  const times = draft ?? remote?.schedule ?? null;
  const enabled = remote?.schedule?.enabled ?? false;
  const editing = draft !== null;
  const dirty = editing && (!remote?.schedule || !sameClock(draft.on, remote.schedule.on) || !sameClock(draft.off, remote.schedule.off));
  const invalidSame = editing && sameClock(draft.on, draft.off);

  const handleSave = async () => {
    if (!draft || invalidSame) return;
    setBusy('save');
    try {
      await saveHeaterSchedule(device, { ...draft, enabled: remote?.schedule ? remote.schedule.enabled : true });
      if (!alive.current) return;
      notify(t('xiaomi.scheduleSaved'), '', { type: 'success' });
      await refresh();
    } catch (e) {
      if (alive.current) fail(t('xiaomi.scheduleSaveFailed'), e);
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleToggle = async (value) => {
    setBusy('toggle');
    try {
      await setHeaterScheduleEnabled(device, value);
      if (!alive.current) return;
      setRemote((r) => (r?.schedule ? { ...r, schedule: { ...r.schedule, enabled: value } } : r));
    } catch (e) {
      if (alive.current) fail(t('xiaomi.scheduleToggleFailed'), e);
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const handleRemove = async () => {
    const ok = await showConfirm({
      title: t('xiaomi.scheduleRemoveTitle'),
      message: t('xiaomi.scheduleRemoveMessage'),
      confirmLabel: t('xiaomi.scheduleRemove'),
      cancelLabel: t('xiaomi.scheduleCancel'),
      type: 'danger',
    });
    if (!ok) return;
    setBusy('remove');
    try {
      await deleteHeaterSchedule(device);
      if (!alive.current) return;
      setRemote(null);
      setDraft(null);
      notify(t('xiaomi.scheduleRemoved'), '', { type: 'success' });
    } catch (e) {
      if (alive.current) fail(t('xiaomi.scheduleRemoveFailed'), e);
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const disabled = busy !== null;
  const showEnableSwitch = load === 'ready' && remote?.schedule && !editing;

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Ionicons name="calendar-outline" size={18} color={colors.textTertiary} />
          <Text style={styles.title}>{t('xiaomi.scheduleTitle')}</Text>
        </View>
        {showEnableSwitch && (
          <Switch
            value={enabled}
            onValueChange={handleToggle}
            disabled={disabled}
            accessibilityLabel={t('xiaomi.scheduleEnabled')}
            trackColor={{ false: colors.muted, true: colors.accent }}
            thumbColor={colors.accentForeground}
            ios_backgroundColor={colors.muted}
          />
        )}
        {busy === 'toggle' && <ActivityIndicator size="small" color={colors.accent} />}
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
          {/* Nothing yet */}
          {!remote && !editing && (
            <View style={styles.statusCol}>
              <Text style={styles.hint}>{t('xiaomi.scheduleNone')}</Text>
              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => setDraft(DEFAULT_DRAFT)}
                accessibilityRole="button"
              >
                <Text style={styles.primaryLabel}>{t('xiaomi.scheduleSet')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Scene exists but was changed to something we can't show */}
          {remote?.custom && !editing && (
            <View style={styles.statusCol}>
              <View style={styles.warnRow}>
                <Ionicons name="warning-outline" size={16} color={colors.warning} />
                <Text style={[styles.hint, { flex: 1 }]}>{t('xiaomi.scheduleCustom')}</Text>
              </View>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setDraft(DEFAULT_DRAFT)} accessibilityRole="button">
                <Text style={styles.secondaryLabel}>{t('xiaomi.scheduleReplace')}</Text>
              </TouchableOpacity>
            </View>
          )}

          {times && (
            <View style={[styles.times, !editing && !enabled && styles.dimmed]}>
              <View style={styles.timeCol}>
                <Text style={styles.timeLabel}>{t('xiaomi.scheduleOnAt')}</Text>
                {editing ? (
                  <TimeField
                    label={t('xiaomi.scheduleOnAt')}
                    value={draft.on}
                    disabled={disabled}
                    onChange={(on) => setDraft((d) => ({ ...d, on }))}
                  />
                ) : (
                  <Text style={styles.timeValue}>{formatClock(times.on)}</Text>
                )}
              </View>
              <View style={styles.timeCol}>
                <Text style={styles.timeLabel}>{t('xiaomi.scheduleOffAt')}</Text>
                {editing ? (
                  <TimeField
                    label={t('xiaomi.scheduleOffAt')}
                    value={draft.off}
                    disabled={disabled}
                    onChange={(off) => setDraft((d) => ({ ...d, off }))}
                  />
                ) : (
                  <Text style={styles.timeValue}>{formatClock(times.off)}</Text>
                )}
              </View>
            </View>
          )}

          {invalidSame && <Text style={[styles.hint, { color: colors.danger }]}>{t('xiaomi.scheduleSameTime')}</Text>}

          <View style={styles.actions}>
            {editing && (
              <TouchableOpacity
                style={[styles.primaryBtn, (!dirty || invalidSame || disabled) && styles.btnDisabled]}
                onPress={handleSave}
                disabled={!dirty || invalidSame || disabled}
                accessibilityRole="button"
              >
                {busy === 'save' && <ActivityIndicator size="small" color={colors.accentForeground} />}
                <Text style={styles.primaryLabel}>{busy === 'save' ? t('xiaomi.scheduleSaving') : t('xiaomi.scheduleSave')}</Text>
              </TouchableOpacity>
            )}
            {editing && (
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => setDraft(null)} disabled={disabled} accessibilityRole="button">
                <Text style={styles.secondaryLabel}>{t('xiaomi.scheduleCancel')}</Text>
              </TouchableOpacity>
            )}
            {!editing && remote?.schedule && (
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => setDraft({ on: remote.schedule.on, off: remote.schedule.off })}
                disabled={disabled}
                accessibilityRole="button"
              >
                <Ionicons name="create-outline" size={14} color={colors.textSecondary} />
                <Text style={styles.secondaryLabel}>{t('common.edit')}</Text>
              </TouchableOpacity>
            )}
            {remote && (
              <TouchableOpacity style={styles.dangerBtn} onPress={handleRemove} disabled={disabled} accessibilityRole="button">
                {busy === 'remove'
                  ? <ActivityIndicator size="small" color={colors.danger} />
                  : <Ionicons name="trash-outline" size={14} color={colors.danger} />}
                <Text style={styles.dangerLabel}>{t('xiaomi.scheduleRemove')}</Text>
              </TouchableOpacity>
            )}
          </View>

          <Text style={styles.footnote}>{t('xiaomi.scheduleHint')}</Text>
        </>
      )}
    </View>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  wrap: { gap: spacing.md },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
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
