import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import type { TurnstileConfig } from './config';
import type { TurnstileChallengeProps } from './types';
import {
  CAPTCHA_FAILED_MESSAGE,
  CAPTCHA_NOT_CONFIGURED_MESSAGE,
  CAPTCHA_SCRIPT_MESSAGE,
  CAPTCHA_UNSUPPORTED_MESSAGE,
  CAPTCHA_WAIT_MESSAGE,
  useCaptcha,
  type Captcha,
} from './useCaptcha';

const mockState: {
  config: TurnstileConfig;
  props: TurnstileChallengeProps | null;
  mounted: number;
} = { config: { mode: 'off' }, props: null, mounted: 0 };

jest.mock('./config', () => ({ turnstileConfig: () => mockState.config }));
jest.mock('./TurnstileChallenge', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    TurnstileChallenge: (props: TurnstileChallengeProps) => {
      mockState.props = props;
      useEffect(() => {
        mockState.mounted += 1;
        return () => {
          mockState.mounted -= 1;
        };
      }, []);
      return null;
    },
  };
});

let captcha: Captcha;
function Probe() {
  // eslint-disable-next-line react-hooks/globals -- test probe exposing the hook value
  captcha = useCaptcha();
  return (
    <>
      {captcha.widget}
      <Text>probe</Text>
    </>
  );
}

const on = (siteKey = '1x00000000000000000000AA'): TurnstileConfig => ({ mode: 'on', siteKey });
const challenge = () => mockState.props as TurnstileChallengeProps;

beforeEach(() => {
  mockState.config = { mode: 'off' };
  mockState.props = null;
  mockState.mounted = 0;
});

describe('useCaptcha with the challenge off', () => {
  it('needs nothing: no widget, no token, nothing to restart', async () => {
    await render(<Probe />);
    expect(captcha.required).toBe(false);
    expect(captcha.widget).toBeNull();
    expect(captcha.take()).toEqual({ ok: true });
    captcha.refresh();
    expect(mockState.props).toBeNull();
  });
});

describe('useCaptcha with the challenge on', () => {
  beforeEach(() => {
    mockState.config = on();
  });

  it('renders the widget with the site key and refuses to submit until a token exists', async () => {
    await render(<Probe />);
    expect(captcha.required).toBe(true);
    expect(challenge().siteKey).toBe('1x00000000000000000000AA');
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
  });

  it('hands a token out exactly once', async () => {
    await render(<Probe />);
    await act(async () => challenge().onToken('tok-1'));
    expect(captcha.take()).toEqual({ ok: true, token: 'tok-1' });
    // Spent: a second request, a double click or a retry cannot reuse it.
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
  });

  it('a refused take leaves the challenge alone: the token that arrives later is still usable', async () => {
    await render(<Probe />);
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
    await act(async () => challenge().onToken('tok-late'));
    expect(captcha.take()).toEqual({ ok: true, token: 'tok-late' });
  });

  it('refresh asks the widget for a new challenge and forgets the old token', async () => {
    await render(<Probe />);
    await act(async () => challenge().onToken('tok-1'));
    const before = challenge().resetSignal;
    await act(async () => captcha.refresh());
    expect(challenge().resetSignal).toBe(before + 1);
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
    await act(async () => challenge().onToken('tok-2'));
    expect(captcha.take()).toEqual({ ok: true, token: 'tok-2' });
  });

  it('an expired token is dropped and a new challenge is requested', async () => {
    await render(<Probe />);
    await act(async () => challenge().onToken('tok-1'));
    const before = challenge().resetSignal;
    await act(async () => challenge().onExpired());
    expect(challenge().resetSignal).toBe(before + 1);
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
  });

  it('a failed challenge shows an alert with Try again, blocks submission and never hands out a token', async () => {
    await render(<Probe />);
    await act(async () => challenge().onToken('tok-1'));
    await act(async () => challenge().onProblem('challenge'));
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(CAPTCHA_FAILED_MESSAGE)).toBeTruthy();
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_FAILED_MESSAGE, shown: true });

    const before = challenge().resetSignal;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(challenge().resetSignal).toBe(before + 1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_WAIT_MESSAGE });
  });

  it('a blocked script has its own message and the same retry', async () => {
    await render(<Probe />);
    await act(async () => challenge().onProblem('script'));
    expect(screen.getByText(CAPTCHA_SCRIPT_MESSAGE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(captcha.take()).toEqual({ ok: false, message: CAPTCHA_SCRIPT_MESSAGE, shown: true });
  });

  it('an unsupported platform says so, offers no retry that cannot work, and never bypasses', async () => {
    await render(<Probe />);
    await act(async () => challenge().onProblem('unsupported'));
    expect(screen.getByText(CAPTCHA_UNSUPPORTED_MESSAGE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(captcha.take()).toEqual({
      ok: false,
      message: CAPTCHA_UNSUPPORTED_MESSAGE,
      shown: true,
    });
  });

  it('a token that arrives after a problem clears it (a successful retry)', async () => {
    await render(<Probe />);
    await act(async () => challenge().onProblem('challenge'));
    await act(async () => challenge().onToken('tok-9'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(captcha.take()).toEqual({ ok: true, token: 'tok-9' });
  });

  it('removes the widget with the form', async () => {
    const view = await render(<Probe />);
    expect(mockState.mounted).toBe(1);
    await view.unmount();
    expect(mockState.mounted).toBe(0);
  });
});

describe('useCaptcha misconfigured', () => {
  it('shows an explicit failure and refuses every request instead of going on without a token', async () => {
    mockState.config = { mode: 'misconfigured' };
    await render(<Probe />);
    expect(captcha.required).toBe(true);
    expect(screen.getByText(CAPTCHA_NOT_CONFIGURED_MESSAGE)).toBeTruthy();
    expect(captcha.take()).toEqual({
      ok: false,
      message: CAPTCHA_NOT_CONFIGURED_MESSAGE,
      shown: true,
    });
    expect(mockState.props).toBeNull();
  });
});
