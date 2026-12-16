jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-native-community/datetimepicker', () => () => null);
jest.mock('../services/xiaomi', () => ({
  getHeaterSchedule: jest.fn(),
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
  getHeaterSchedule, saveHeaterSchedule, setHeaterScheduleEnabled, deleteHeaterSchedule,
} from '../services/xiaomi';

const DEVICE = { did: '582750941', model: 'leshow.heater.nfj3lx' };
const SCHEDULE = { on: { hour: 7, minute: 30 }, off: { hour: 22, minute: 0 }, enabled: true };

const renderEditor = () => render(<ThemeProvider><HeaterScheduleEditor device={DEVICE} /></ThemeProvider>);

beforeEach(() => {
  jest.clearAllMocks();
  getHeaterSchedule.mockResolvedValue(null);
});

describe('HeaterScheduleEditor', () => {
  it('shows a loading state, then the empty state', async () => {
    let resolve;
    getHeaterSchedule.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    await renderEditor();
    expect(screen.getByText('Loading schedule…')).toBeTruthy();
    await act(async () => { resolve(null); });
    expect(await screen.findByText('No daily schedule set.')).toBeTruthy();
    expect(getHeaterSchedule).toHaveBeenCalledWith(DEVICE);
  });

  it('shows the load error with a working retry', async () => {
    getHeaterSchedule.mockRejectedValueOnce(new Error('boom'));
    await renderEditor();
    expect(await screen.findByText('Could not load the schedule')).toBeTruthy();
    expect(screen.getByText('boom')).toBeTruthy();
    await fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('No daily schedule set.')).toBeTruthy();
    expect(getHeaterSchedule).toHaveBeenCalledTimes(2);
  });

  it('shows the saved times in 24h', async () => {
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: SCHEDULE, custom: false });
    await renderEditor();
    expect(await screen.findByText('07:30')).toBeTruthy();
    expect(screen.getByText('22:00')).toBeTruthy();
  });

  it('still loads after StrictMode replays effect setup and cleanup', async () => {
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: SCHEDULE, custom: false });
    await render(
      <React.StrictMode>
        <ThemeProvider><HeaterScheduleEditor device={DEVICE} /></ThemeProvider>
      </React.StrictMode>,
    );
    expect(await screen.findByText('07:30')).toBeTruthy();
  });

  it('creates a schedule with the defaults, then reloads', async () => {
    await renderEditor();
    await fireEvent.press(await screen.findByText('Set schedule'));
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: { ...SCHEDULE, on: { hour: 7, minute: 0 } }, custom: false });
    await fireEvent.press(screen.getByText('Save schedule'));
    await waitFor(() => expect(saveHeaterSchedule).toHaveBeenCalledWith(DEVICE, {
      on: { hour: 7, minute: 0 }, off: { hour: 22, minute: 0 }, enabled: true,
    }));
    await waitFor(() => expect(mockNotify).toHaveBeenCalledWith('Schedule saved', '', { type: 'success' }));
    expect(getHeaterSchedule).toHaveBeenCalledTimes(2);
  });

  it('reports a save failure and keeps the draft', async () => {
    saveHeaterSchedule.mockRejectedValueOnce(new Error('nope'));
    await renderEditor();
    await fireEvent.press(await screen.findByText('Set schedule'));
    await fireEvent.press(screen.getByText('Save schedule'));
    await waitFor(() => expect(mockNotify).toHaveBeenCalledWith('Could not save the schedule', 'nope', { type: 'error' }));
    expect(screen.getByText('Save schedule')).toBeTruthy();
  });

  it('toggles enabled without changing the times', async () => {
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: SCHEDULE, custom: false });
    await renderEditor();
    await screen.findByText('07:30');
    await fireEvent(screen.getByLabelText('Schedule enabled'), 'valueChange', false);
    await waitFor(() => expect(setHeaterScheduleEnabled).toHaveBeenCalledWith(DEVICE, false));
  });

  it('only removes after confirmation', async () => {
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: SCHEDULE, custom: false });
    mockConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await renderEditor();
    await fireEvent.press(await screen.findByText('Remove schedule'));
    await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
    expect(deleteHeaterSchedule).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Remove schedule'));
    await waitFor(() => expect(deleteHeaterSchedule).toHaveBeenCalledWith(DEVICE));
    expect(await screen.findByText('No daily schedule set.')).toBeTruthy();
  });

  it('warns about a timer edited in Mi Home and offers to replace it', async () => {
    getHeaterSchedule.mockResolvedValue({ usId: '5', schedule: null, custom: true });
    await renderEditor();
    expect(await screen.findByText(/changed in the Mi Home app/)).toBeTruthy();
    await fireEvent.press(screen.getByText('Replace with a daily schedule'));
    expect(screen.getByText('Save schedule')).toBeTruthy();
  });
});
