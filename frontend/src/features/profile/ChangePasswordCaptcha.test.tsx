import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { FeedbackProvider } from '@/components/feedback';
import type { TurnstileChallengeProps } from '@/lib/turnstile/types';
import { CAPTCHA_WAIT_MESSAGE } from '@/lib/turnstile/useCaptcha';

import { ChangePasswordScreen } from './ChangePasswordScreen';
import { changePassword, loadPasswordAccount } from './changePassword';

/** Change password with the challenge ON: the current-password check is a sign-in request and needs its own token. */

const mockWidget: { props: TurnstileChallengeProps | null; renders: number } = {
  props: null,
  renders: 0,
};
jest.mock('@/lib/turnstile/config', () => ({
  turnstileConfig: () => ({ mode: 'on', siteKey: '1x00000000000000000000AA' }),
}));
jest.mock('@/lib/turnstile/TurnstileChallenge', () => ({
  TurnstileChallenge: (props: TurnstileChallengeProps) => {
    mockWidget.props = props;
    mockWidget.renders += 1;
    return null;
  },
}));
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
jest.mock('expo-router', () => ({
  router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn(), push: jest.fn() },
}));

const wrap = (ui: ReactNode) => render(<FeedbackProvider>{ui}</FeedbackProvider>);
const widget = () => mockWidget.props as TurnstileChallengeProps;
const token = (value: string) => act(async () => widget().onToken(value));
const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save password' }));

beforeEach(() => {
  jest.resetAllMocks();
  mockWidget.props = null;
  mockWidget.renders = 0;
  (loadPasswordAccount as jest.Mock).mockResolvedValue({
    kind: 'password',
    email: 'ana@example.com',
  });
});

async function fill() {
  await fireEvent.changeText(await screen.findByLabelText('Current password'), 'Old-pass-1');
  await fireEvent.changeText(screen.getByLabelText('New password'), 'New-pass-2x');
  await fireEvent.changeText(screen.getByLabelText('Confirm new password'), 'New-pass-2x');
}

describe('Change password with the challenge on', () => {
  it('does not ask a Google-only account for a challenge', async () => {
    (loadPasswordAccount as jest.Mock).mockResolvedValue({ kind: 'provider' });
    await wrap(<ChangePasswordScreen />);
    await screen.findByText(/no TripSync password to change/);
    expect(mockWidget.props).toBeNull();
  });

  it('waits for a token before the current-password check', async () => {
    await wrap(<ChangePasswordScreen />);
    await fill();
    await save();
    expect(changePassword).not.toHaveBeenCalled();
    expect(screen.getByText(CAPTCHA_WAIT_MESSAGE)).toBeTruthy();
  });

  it('passes one token to the check and starts a new challenge afterwards, whatever the outcome', async () => {
    (changePassword as jest.Mock).mockResolvedValue({
      ok: false,
      message: 'The current password is not correct.',
      field: 'current',
    });
    await wrap(<ChangePasswordScreen />);
    await fill();
    await token('tok-1');
    const before = widget().resetSignal;
    await save();
    expect(changePassword).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ana@example.com', captchaToken: 'tok-1', code: undefined }),
    );
    expect(widget().resetSignal).toBe(before + 1);

    // The retry needs the new challenge's token, not the spent one.
    await save();
    expect(changePassword).toHaveBeenCalledTimes(1);
    await token('tok-2');
    await save();
    expect(changePassword).toHaveBeenLastCalledWith(
      expect.objectContaining({ captchaToken: 'tok-2' }),
    );
  });

  it('the code step needs no token: it makes no sign-in request, and the widget is gone', async () => {
    (changePassword as jest.Mock)
      .mockResolvedValueOnce({
        ok: false,
        message: 'We emailed you a code. Enter it to confirm the change.',
        needsCode: true,
      })
      .mockResolvedValueOnce({ ok: true, others: 'signedOut' });
    await wrap(<ChangePasswordScreen />);
    await fill();
    await token('tok-1');
    await save();
    await fireEvent.changeText(await screen.findByLabelText('Confirmation code'), '123456');

    // No fresh token exists (the first was spent), and none is asked for.
    await save();
    expect(changePassword).toHaveBeenCalledTimes(2);
    expect(changePassword).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: '123456', captchaToken: undefined }),
    );
  });
});
