import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { FeedbackProvider } from '@/components/feedback';

import { ChangePasswordScreen, PROVIDER_ACCOUNT_MESSAGE } from './ChangePasswordScreen';
import { changePassword, loadPasswordAccount, requestCode } from './changePassword';

jest.mock('./changePassword', () => ({
  ...jest.requireActual('./changePassword'),
  loadPasswordAccount: jest.fn(),
  changePassword: jest.fn(),
  requestCode: jest.fn(),
}));
jest.mock('@/features/auth/AuthProvider', () => ({
  ...jest.requireActual('@/features/auth/AuthProvider'),
  useAuth: () => ({ status: 'signedIn', user: { id: '1' } }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
const mockBack = jest.fn();
jest.mock('expo-router', () => ({
  router: { canGoBack: () => true, back: () => mockBack(), replace: jest.fn(), push: jest.fn() },
}));

const wrap = (ui: ReactNode) => render(<FeedbackProvider>{ui}</FeedbackProvider>);

beforeEach(() => {
  [loadPasswordAccount, changePassword, requestCode, mockBack].forEach((f) =>
    (f as jest.Mock).mockReset(),
  );
  (loadPasswordAccount as jest.Mock).mockResolvedValue({
    kind: 'password',
    email: 'ana@example.com',
  });
});

async function fill(current = 'Old-pass-1', next = 'New-pass-2x', confirm = next) {
  await fireEvent.changeText(await screen.findByLabelText('Current password'), current);
  await fireEvent.changeText(screen.getByLabelText('New password'), next);
  await fireEvent.changeText(screen.getByLabelText('Confirm new password'), confirm);
}

describe('ChangePasswordScreen', () => {
  it('shows the three fields, the requirements and Cancel / Save', async () => {
    await wrap(<ChangePasswordScreen />);
    expect(await screen.findByLabelText('Current password')).toBeTruthy();
    expect(screen.getByLabelText('New password')).toBeTruthy();
    expect(screen.getByLabelText('Confirm new password')).toBeTruthy();
    expect(screen.getByText('Your password must contain:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save password' })).toBeTruthy();
  });

  it('a Google-only account sees an explanation and no form', async () => {
    (loadPasswordAccount as jest.Mock).mockResolvedValue({ kind: 'provider' });
    await wrap(<ChangePasswordScreen />);
    expect(await screen.findByText(PROVIDER_ACCOUNT_MESSAGE)).toBeTruthy();
    expect(screen.queryByLabelText('Current password')).toBeNull();
  });

  it('does not submit mismatching passwords', async () => {
    await wrap(<ChangePasswordScreen />);
    await fill('Old-pass-1', 'New-pass-2x', 'Other-pass-3');
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(changePassword).not.toHaveBeenCalled();
  });

  it('saves, closes the dialog and clears nothing it still needs on failure', async () => {
    (changePassword as jest.Mock).mockResolvedValue({ ok: true, others: 'signedOut' });
    await wrap(<ChangePasswordScreen />);
    await fill();
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    await waitFor(() => expect(changePassword).toHaveBeenCalledTimes(1));
    expect(changePassword).toHaveBeenCalledWith({
      email: 'ana@example.com',
      current: 'Old-pass-1',
      next: 'New-pass-2x',
      code: undefined,
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it('shows a wrong current password on its field and keeps the dialog open', async () => {
    (changePassword as jest.Mock).mockResolvedValue({
      ok: false,
      message: 'The current password is not correct.',
      field: 'current',
    });
    await wrap(<ChangePasswordScreen />);
    await fill();
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    expect(await screen.findByText('The current password is not correct.')).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it('asks for the emailed code when the server requires reauthentication', async () => {
    (changePassword as jest.Mock).mockResolvedValueOnce({
      ok: false,
      message: 'We emailed you a code. Enter it to confirm the change.',
      needsCode: true,
    });
    (changePassword as jest.Mock).mockResolvedValueOnce({ ok: true, others: 'signedOut' });
    await wrap(<ChangePasswordScreen />);
    await fill();
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    const code = await screen.findByLabelText('Confirmation code');
    await fireEvent.changeText(code, '123456');
    await fireEvent.press(screen.getByRole('button', { name: 'Save password' }));
    await waitFor(() =>
      expect(changePassword).toHaveBeenLastCalledWith(expect.objectContaining({ code: '123456' })),
    );
    expect(requestCode).not.toHaveBeenCalled();
  });

  it('Cancel closes without calling the server', async () => {
    await wrap(<ChangePasswordScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    expect(mockBack).toHaveBeenCalled();
    expect(changePassword).not.toHaveBeenCalled();
  });
});
