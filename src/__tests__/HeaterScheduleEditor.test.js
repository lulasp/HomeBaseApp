jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('../services/xiaomi', () => ({
  getHeaterSchedules: jest.fn(),
  saveHeaterSchedule: jest.fn(),
  setHeaterScheduleEnabled: jest.fn(),
  deleteHeaterSchedule: jest.fn(),
}));
const mockNotify = jest.fn();
const mockConfirm = jest.fn();
jest.mock('../context/NotificationContext', () => ({ useNotification: () => ({ notify: mockNotify }) }));
jest.mock('../context/AlertContext', () => ({ useAlert: () => ({ showConfirm: mockConfirm, showAlert: jest.fn() }) }));

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react-native';
import HeaterScheduleEditor from '../components/HeaterScheduleEditor';
import { ThemeProvider } from '../context/ThemeContext';
import {
  getHeaterSchedules, saveHeaterSchedule, setHeaterScheduleEnabled, deleteHeaterSchedule,
} from '../services/xiaomi';

const DEVICE = { did: '582750941', model: 'leshow.heater.nfj3lx' };
const SCHEDULE = { on: { hour: 7, minute: 30 }, off: { hour: 22, minute: 0 }, days: [0, 1, 2, 3, 4, 5, 6], enabled: true };
const ITEM = { usId: '5', schedule: SCHEDULE, custom: false };

const renderEditor = () => render(<ThemeProvider><HeaterScheduleEditor device={DEVICE} /></ThemeProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  getHeaterSchedules.mockResolvedValue([]);
});

describe('HeaterScheduleEditor', () => {
  it('shows a loading state, then the empty state', async () => {
    let resolve;
    getHeaterSchedules.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await renderEditor();
    expect(screen.getByText('Loading schedule…')).toBeTruthy();
    await act(async () => { resolve([]); });
    expect(await screen.findByText('No schedules set.')).toBeTruthy();
    expect(getHeaterSchedules).toHaveBeenCalledWith(DEVICE);
  });

  it('shows the load error with a working retry', async () => {
    getHeaterSchedules.mockRejectedValueOnce(new Error('boom'));
    await renderEditor();
    expect(await screen.findByText('Could not load the schedule')).toBeTruthy();
    expect(screen.getByText('boom')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('No schedules set.')).toBeTruthy();
    expect(getHeaterSchedules).toHaveBeenCalledTimes(2);
  });

  it('shows the saved times in 24h', async () => {
    getHeaterSchedules.mockResolvedValue([ITEM]);
    await renderEditor();
    expect(await screen.findByText('07:30 – 22:00')).toBeTruthy();
    expect(screen.getByText('Every day')).toBeTruthy();
  });

  it('still loads after StrictMode replays effect setup and cleanup', async () => {
    getHeaterSchedules.mockResolvedValue([ITEM]);
    await render(
      <React.StrictMode>
        <ThemeProvider><HeaterScheduleEditor device={DEVICE} /></ThemeProvider>
      </React.StrictMode>,
    );
    expect(await screen.findByText('07:30 – 22:00')).toBeTruthy();
  });

  it('creates a schedule with the defaults, then reloads', async () => {
    await renderEditor();
    await fireEvent.press(await screen.findByText('Add schedule'));
    getHeaterSchedules.mockResolvedValue([ITEM]);
    await fireEvent.press(screen.getByText('Save schedule'));
    await waitFor(() => expect(saveHeaterSchedule).toHaveBeenCalledWith(DEVICE, {
      on: { hour: 7, minute: 0 }, off: { hour: 22, minute: 0 }, days: [0, 1, 2, 3, 4, 5, 6], enabled: true,
    }, null));
    await waitFor(() => expect(mockNotify).toHaveBeenCalledWith('Schedule saved', '', { type: 'success' }));
    expect(getHeaterSchedules).toHaveBeenCalledTimes(2);
  });

  it('reports a save failure and keeps the draft', async () => {
    saveHeaterSchedule.mockRejectedValueOnce(new Error('nope'));
    await renderEditor();
    await fireEvent.press(await screen.findByText('Add schedule'));
    await fireEvent.press(screen.getByText('Save schedule'));
    await waitFor(() => expect(mockNotify).toHaveBeenCalledWith('Could not save the schedule', 'nope', { type: 'error' }));
    expect(screen.getByText('Save schedule')).toBeTruthy();
  });

  it('toggles enabled without changing the times', async () => {
    getHeaterSchedules.mockResolvedValue([ITEM]);
    await renderEditor();
    await screen.findByText('07:30 – 22:00');
    await fireEvent(screen.getByLabelText('Schedule enabled'), 'valueChange', false);
    await waitFor(() => expect(setHeaterScheduleEnabled).toHaveBeenCalledWith(DEVICE, '5', false));
  });

  it('only removes after confirmation', async () => {
    getHeaterSchedules.mockResolvedValue([ITEM]);
    mockConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await renderEditor();
    await fireEvent.press(await screen.findByText('Remove'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(deleteHeaterSchedule).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Remove'));
    await waitFor(() => expect(deleteHeaterSchedule).toHaveBeenCalledWith(DEVICE, '5'));
    expect(await screen.findByText('No schedules set.')).toBeTruthy();
  });

  it('warns about a timer edited in Mi Home and offers to replace it', async () => {
    getHeaterSchedules.mockResolvedValue([{ usId: '5', schedule: null, custom: true }]);
    await renderEditor();
    expect(await screen.findByText(/changed in the Mi Home app/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Replace'));
    expect(screen.getByText('Save schedule')).toBeTruthy();
  });

  it('lists several schedules and edits one, including its days', async () => {
    const sunday = { usId: '6', custom: false, schedule: { ...SCHEDULE, on: { hour: 11, minute: 0 }, days: [0], enabled: false } };
    const monday = { usId: '5', custom: false, schedule: { ...SCHEDULE, on: { hour: 9, minute: 0 }, days: [1] } };
    getHeaterSchedules.mockResolvedValue([monday, sunday]);
    await renderEditor();
    expect(await screen.findByText('09:00 – 22:00')).toBeTruthy();
    expect(screen.getByText('11:00 – 22:00')).toBeTruthy();
    expect(screen.getByText('Mon')).toBeTruthy();
    await fireEvent.press(screen.getAllByText('Edit')[1]);
    await fireEvent.press(screen.getByLabelText('Saturday'));
    await fireEvent.press(screen.getByText('Save schedule'));
    await waitFor(() => expect(saveHeaterSchedule).toHaveBeenCalledWith(DEVICE, { ...sunday.schedule, days: [0, 6] }, '6'));
  });

  it('will not save without any day', async () => {
    getHeaterSchedules.mockResolvedValue([{ ...ITEM, schedule: { ...SCHEDULE, days: [1] } }]);
    await renderEditor();
    await fireEvent.press(await screen.findByText('Edit'));
    await fireEvent.press(screen.getByLabelText('Monday'));
    expect(screen.getByText('Pick at least one day.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Save schedule'));
    expect(saveHeaterSchedule).not.toHaveBeenCalled();
  });
});
