import { act } from 'react';

import { mount, unmount } from '@/test/dom';

import {
  loadTurnstile,
  resetTurnstileLoader,
  SCRIPT_TIMEOUT_MS,
  TURNSTILE_SCRIPT_ID,
  TURNSTILE_SCRIPT_SRC,
  type TurnstileApi,
  type TurnstileRenderOptions,
} from './script';
import { TurnstileChallenge } from './TurnstileChallenge.web';

/** The Turnstile script and widget in a real DOM, against a fake of Cloudflare's API (nothing leaves the process). */

const KEY = 'k'.repeat(20);
const tags = () => document.querySelectorAll(`script[src="${TURNSTILE_SCRIPT_SRC}"]`);
const tag = () => document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement;

function fakeApi() {
  const rendered: { id: string; options: TurnstileRenderOptions; el: HTMLElement }[] = [];
  const api = {
    render: jest.fn((el: HTMLElement, options: TurnstileRenderOptions) => {
      const id = `w${rendered.length + 1}`;
      rendered.push({ id, options, el });
      return id;
    }),
    reset: jest.fn(),
    remove: jest.fn(),
  } satisfies TurnstileApi;
  return { api, rendered };
}

/** Lets the app's script tag "finish loading" with the given API (or none). */
async function finishLoading(api?: TurnstileApi) {
  await act(async () => {
    if (api) window.turnstile = api;
    tag().onload?.(new Event('load'));
  });
}

beforeEach(() => {
  resetTurnstileLoader();
  delete window.turnstile;
});
afterEach(async () => {
  await unmount();
  jest.useRealTimers();
  resetTurnstileLoader();
  delete window.turnstile;
});

describe('loadTurnstile', () => {
  it('adds one explicit-render script however many callers ask, and shares the result', async () => {
    const { api } = fakeApi();
    const a = loadTurnstile();
    const b = loadTurnstile();
    expect(tags()).toHaveLength(1);
    window.turnstile = api;
    tag().onload?.(new Event('load'));
    await expect(Promise.all([a, b])).resolves.toEqual([api, api]);
    expect(TURNSTILE_SCRIPT_SRC).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js');
    expect(TURNSTILE_SCRIPT_SRC).toContain('render=explicit');
    // Already defined: nothing more is added.
    await expect(loadTurnstile()).resolves.toBe(api);
    expect(tags()).toHaveLength(1);
  });

  it('a blocked script rejects, removes its own tag and lets a later attempt start clean', async () => {
    const first = loadTurnstile();
    tag().onerror?.(new Event('error'));
    await expect(first).rejects.toThrow();
    expect(tags()).toHaveLength(0);

    const { api } = fakeApi();
    const second = loadTurnstile();
    expect(tags()).toHaveLength(1);
    window.turnstile = api;
    tag().onload?.(new Event('load'));
    await expect(second).resolves.toBe(api);
  });

  it('a script that loads without defining the API is a failure', async () => {
    const pending = loadTurnstile();
    tag().onload?.(new Event('load'));
    await expect(pending).rejects.toThrow();
    expect(tags()).toHaveLength(0);
  });

  it('gives up after the timeout instead of waiting forever', async () => {
    jest.useFakeTimers();
    const pending = loadTurnstile();
    const outcome = expect(pending).rejects.toThrow(/timed out/);
    jest.advanceTimersByTime(SCRIPT_TIMEOUT_MS + 1);
    await outcome;
    expect(tags()).toHaveLength(0);
  });
});

function callbacks() {
  return {
    onToken: jest.fn(),
    onExpired: jest.fn(),
    onProblem: jest.fn(),
  };
}

describe('TurnstileChallenge (web)', () => {
  it('renders one widget with the site key, hidden unless interaction is needed, and reports the token', async () => {
    const { api, rendered } = fakeApi();
    const cb = callbacks();
    await mount(<TurnstileChallenge siteKey="1x00000000000000000000AA" resetSignal={0} {...cb} />);
    await finishLoading(api);

    expect(rendered).toHaveLength(1);
    expect(rendered[0].options).toMatchObject({
      sitekey: '1x00000000000000000000AA',
      appearance: 'interaction-only',
      retry: 'never',
      'refresh-expired': 'manual',
    });
    act(() => rendered[0].options.callback('tok-1'));
    expect(cb.onToken).toHaveBeenCalledWith('tok-1');
  });

  it('reports expiry, a failed challenge, a timeout and an unsupported browser as problems or expiry', async () => {
    const { api, rendered } = fakeApi();
    const cb = callbacks();
    await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await finishLoading(api);
    const o = rendered[0].options;
    act(() => o['expired-callback']());
    expect(cb.onExpired).toHaveBeenCalledTimes(1);
    expect(o['error-callback']('300010')).toBe(true);
    act(() => o['timeout-callback']());
    act(() => o['unsupported-callback']());
    expect(cb.onProblem).toHaveBeenCalledTimes(3);
    expect(cb.onProblem).toHaveBeenCalledWith('challenge');
  });

  it('a new resetSignal resets the same widget instead of drawing a second one', async () => {
    const { api, rendered } = fakeApi();
    const cb = callbacks();
    const view = await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await finishLoading(api);
    await view.rerender(<TurnstileChallenge siteKey={KEY} resetSignal={1} {...cb} />);
    expect(api.reset).toHaveBeenCalledWith('w1');
    expect(rendered).toHaveLength(1);
  });

  it('removes its widget on unmount, and a script that finishes afterwards draws nothing', async () => {
    const { api, rendered } = fakeApi();
    const cb = callbacks();
    await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await finishLoading(api);
    await unmount();
    expect(api.remove).toHaveBeenCalledWith('w1');

    // Unmounted while the script was still loading.
    resetTurnstileLoader();
    delete window.turnstile;
    const late = fakeApi();
    await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await unmount();
    await finishLoading(late.api);
    expect(late.rendered).toHaveLength(0);
    expect(rendered).toHaveLength(1);
  });

  it('two mounted widgets share one script and keep separate instances', async () => {
    const { api, rendered } = fakeApi();
    const a = callbacks();
    const b = callbacks();
    await mount(
      <>
        <TurnstileChallenge siteKey={'a'.repeat(20)} resetSignal={0} {...a} />
        <TurnstileChallenge siteKey={'b'.repeat(20)} resetSignal={0} {...b} />
      </>,
    );
    expect(tags()).toHaveLength(1);
    await finishLoading(api);
    expect(rendered).toHaveLength(2);
    act(() => rendered[1].options.callback('tok-b'));
    expect(b.onToken).toHaveBeenCalledWith('tok-b');
    expect(a.onToken).not.toHaveBeenCalled();
  });

  it('a blocked script is reported, and a reset tries the whole load again', async () => {
    const cb = callbacks();
    const view = await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await act(async () => tag().onerror?.(new Event('error')));
    expect(cb.onProblem).toHaveBeenCalledWith('script');

    await view.rerender(<TurnstileChallenge siteKey={KEY} resetSignal={1} {...cb} />);
    expect(tags()).toHaveLength(1); // a fresh tag, not a second one next to a dead one
    const { api, rendered } = fakeApi();
    await finishLoading(api);
    expect(rendered).toHaveLength(1);
  });

  it('a render that returns no widget id is a problem, not a silent success', async () => {
    const cb = callbacks();
    const api: TurnstileApi = {
      render: jest.fn(() => undefined),
      reset: jest.fn(),
      remove: jest.fn(),
    };
    await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await finishLoading(api);
    expect(cb.onProblem).toHaveBeenCalledWith('challenge');
  });

  it('never writes a token to web storage or cookies', async () => {
    const { api, rendered } = fakeApi();
    const cb = callbacks();
    await mount(<TurnstileChallenge siteKey={KEY} resetSignal={0} {...cb} />);
    await finishLoading(api);
    act(() => rendered[0].options.callback('secret-token-value'));
    expect(JSON.stringify({ ...localStorage })).not.toContain('secret-token-value');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('secret-token-value');
    expect(document.cookie).not.toContain('secret-token-value');
  });
});
