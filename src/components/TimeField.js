import React, { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, Platform, StyleSheet } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../context/ThemeContext';
import { spacing, radius, type } from '../theme/colors';
import { t } from '../i18n';
import { useLanguage } from '../context/LanguageContext';
import { clockToDate, dateToClock, formatClock, parseClock } from '../utils/heaterSchedule';

// 24-hour HH:MM field. `value` / `onChange` use { hour, minute }.
// Web: native <input type="time">. Android: system time dialog. iOS: inline spinner.
export default function TimeField({ value, onChange, label, disabled = false }) {
  const { colors, theme } = useTheme();
  useLanguage();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  const text = formatClock(value);
  const a11y = t('xiaomi.schedulePickTime', { label, time: text });

  if (Platform.OS === 'web') {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, height: 44, boxSizing: 'border-box',
        border: `1px solid ${colors.border}`, borderRadius: radius.md, padding: `0 ${spacing.md}px`,
        backgroundColor: colors.surfaceElevated, opacity: disabled ? 0.5 : 1,
      }}>
        <input
          type="time"
          step={60}
          value={text}
          disabled={disabled}
          aria-label={a11y}
          onChange={(e) => {
            const next = parseClock(e.target.value);
            if (next) onChange(next);
          }}
          style={{
            border: 'none', background: 'transparent', outline: 'none', fontSize: 16,
            color: colors.textPrimary, colorScheme: theme, cursor: disabled ? 'default' : 'pointer',
          }}
        />
      </div>
    );
  }

  const field = (
    <TouchableOpacity
      style={[styles.field, disabled && styles.disabled]}
      onPress={() => setOpen((v) => !v)}
      disabled={disabled}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={a11y}
    >
      <Ionicons name="time-outline" size={17} color={colors.textTertiary} />
      <Text style={styles.fieldText}>{text}</Text>
      {Platform.OS === 'ios' && (
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textTertiary} />
      )}
    </TouchableOpacity>
  );

  if (Platform.OS === 'android') {
    return (
      <View>
        {field}
        {open && (
          <DateTimePicker
            value={clockToDate(value)}
            mode="time"
            is24Hour
            display="default"
            onValueChange={(_, d) => {
              setOpen(false);
              const next = dateToClock(d);
              if (next) onChange(next);
            }}
            onDismiss={() => setOpen(false)}
          />
        )}
      </View>
    );
  }

  return (
    <View>
      {field}
      {open && (
        <View style={styles.spinnerWrap}>
          <View style={styles.spinnerHeader}>
            <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button">
              <Text style={[styles.action, { color: colors.accent }]}>{t('components.done')}</Text>
            </TouchableOpacity>
          </View>
          <DateTimePicker
            value={clockToDate(value)}
            mode="time"
            display="spinner"
            locale="en_GB"
            themeVariant={theme}
            onValueChange={(_, d) => {
              const next = dateToClock(d);
              if (next) onChange(next);
            }}
            style={styles.spinner}
          />
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors) => StyleSheet.create({
  field: {
    height: 44, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    paddingHorizontal: spacing.md, backgroundColor: colors.surfaceElevated,
  },
  disabled: { opacity: 0.5 },
  fieldText: { ...type.body, color: colors.textPrimary, flex: 1 },
  spinnerWrap: {
    marginTop: 4, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    backgroundColor: colors.surfaceElevated,
  },
  spinnerHeader: {
    flexDirection: 'row', justifyContent: 'flex-end',
    paddingHorizontal: spacing.lg, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: colors.border,
  },
  action: { ...type.bodyMed, fontWeight: '600' },
  spinner: { width: '100%', height: 180 },
});
