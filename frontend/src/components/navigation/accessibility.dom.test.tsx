import { act, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Screen } from '@/components/Screen';
import { focus, focused, mount, press, unmount } from '@/test/dom';

import { SceneShield } from './SceneShield';

/**
 * UX.5 accessibility, in a real DOM: the compact title's disclosure (a keyboard can show the whole
 * title) and screens that are no longer current being out of reach during their transition.
 */

jest.mock('@/components/Icon', () => ({ Icon: () => null }));

afterEach(unmount);

/** jsdom lays nothing out: says whether text is wider than its box, as a browser would measure. */
function textIsCut(cut: boolean) {
  const width = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get');
  const box = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get');
  width.mockImplementation(() => (cut ? 400 : 200));
  box.mockImplementation(() => 200);
  return () => {
    width.mockRestore();
    box.mockRestore();
  };
}
const nextFrame = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

describe('compact trip title', () => {
  const page = (
    <Screen
      compactHeader
      title="A very long trip title that goes on across Central Europe"
      subtitle="Ljubljana, Slovenia"
    >
      <Text>Body</Text>
    </Screen>
  );
  const disclosure = () =>
    document.querySelector<HTMLElement>('[role="heading"] [role="button"][aria-expanded]');

  it('is a disclosure inside the heading when the title is cut off: Tab, Enter and Space', async () => {
    const restore = textIsCut(true);
    await mount(page);
    await nextFrame();
    const button = disclosure();
    expect(button).not.toBeNull();
    // One tab stop, named by the whole title, with the subtitle as its description.
    expect(button!.tabIndex).toBe(0);
    expect(button!.getAttribute('aria-label')).toBe(
      'A very long trip title that goes on across Central Europe',
    );
    expect(
      document.getElementById(button!.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Ljubljana, Slovenia');
    expect(button!.getAttribute('aria-expanded')).toBe('false');
    // Still the page's heading, with the whole title as its text.
    expect(button!.closest('[role="heading"]')?.textContent).toContain('Central Europe');

    await focus(button!);
    expect(focused()).toBe('A very long trip title that goes on across Central Europe');
    await press(button!, 'Enter');
    expect(disclosure()!.getAttribute('aria-expanded')).toBe('true');
    // Unfolded, the button stays (it folds the title again), even though nothing is cut now.
    restore();
    const restoreAgain = textIsCut(false);
    await nextFrame();
    await press(disclosure()!, ' ');
    expect(disclosure()?.getAttribute('aria-expanded') ?? 'gone').not.toBe('true');
    restoreAgain();
  });

  it('offers no button, so no tab stop that would do nothing, when the title fits', async () => {
    const restore = textIsCut(false);
    await mount(page);
    await nextFrame();
    expect(disclosure()).toBeNull();
    expect(document.querySelectorAll('[role="button"]')).toHaveLength(0);
    expect(document.querySelector('[role="heading"]')?.textContent).toContain('Central Europe');
    restore();
  });
});

/** A screen's navigation object, driven by the test. */
function fakeNavigation(focusedAtFirst: boolean) {
  let focusedNow = focusedAtFirst;
  const listeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
  return {
    isFocused: () => focusedNow,
    addListener: (event: 'focus' | 'blur', callback: () => void) => {
      listeners[event].add(callback);
      return () => void listeners[event].delete(callback);
    },
    set: (value: boolean) =>
      act(async () => {
        focusedNow = value;
        listeners[value ? 'focus' : 'blur'].forEach((callback) => callback());
      }),
  };
}

type FakeNavigation = ReturnType<typeof fakeNavigation>;

/** As `ScreenShield` does with `useIsFocused`: the shield follows the screen's focus. */
function Shield({ navigation, children }: { navigation: FakeNavigation; children: ReactNode }) {
  const active = useSyncExternalStore((onChange) => {
    const offFocus = navigation.addListener('focus', onChange);
    const offBlur = navigation.addListener('blur', onChange);
    return () => {
      offFocus();
      offBlur();
    };
  }, navigation.isFocused);
  return <SceneShield active={active}>{children}</SceneShield>;
}

describe('screens that are no longer current', () => {
  // A stand-in for a screen with state: its count must survive being hidden and shown again.
  let mounts = 0;
  function Page({ name }: { name: string }) {
    const [id] = useState(() => (mounts += 1));
    return (
      <View role="main" aria-label={name}>
        <View role="button" aria-label={`${name} action ${id}`} tabIndex={0} />
      </View>
    );
  }
  const shields = () => Array.from(document.querySelectorAll('[data-testid="scene-shield"]'));

  beforeEach(() => {
    mounts = 0;
  });

  it('is inert from the moment it is left, and reachable again, without remounting', async () => {
    const trips = fakeNavigation(true);
    const trip = fakeNavigation(false);
    await mount(
      <>
        <Shield navigation={trips}>
          <Page name="My Trips" />
        </Shield>
        <Shield navigation={trip}>
          <Page name="Trip" />
        </Shield>
      </>,
    );
    // First render (hydration, a deep link): only the current screen is reachable.
    expect(shields().map((s) => s.hasAttribute('inert'))).toEqual([false, true]);

    await trips.set(false);
    await trip.set(true);
    expect(shields().map((s) => s.hasAttribute('inert'))).toEqual([true, false]);

    // Rapid: back and forth before anything settles ends with exactly the current one reachable.
    await trip.set(false);
    await trips.set(true);
    await trips.set(false);
    await trip.set(true);
    expect(shields().map((s) => s.hasAttribute('inert'))).toEqual([true, false]);
    expect(mounts).toBe(2);
  });

  it('moves stranded focus to the new current screen, but never on the first render', async () => {
    const trips = fakeNavigation(true);
    const trip = fakeNavigation(false);
    await mount(
      <>
        <Shield navigation={trips}>
          <Page name="My Trips" />
        </Shield>
        <Shield navigation={trip}>
          <Page name="Trip" />
        </Shield>
      </>,
    );
    await nextFrame();
    // Loading a page leaves the focus where the browser put it.
    expect(document.activeElement).toBe(document.body);

    // A keyboard user opens the trip from a control of My Trips.
    await focus(document.querySelector<HTMLElement>('[aria-label="My Trips action 1"]')!);
    await trips.set(false);
    await trip.set(true);
    await nextFrame();
    expect(focused()).toBe('Trip');
    expect(document.activeElement!.closest('[inert]')).toBeNull();
  });

  it('hands the focus to a screen opened for the first time, once its content is drawn', async () => {
    const trips = fakeNavigation(true);
    const trip = fakeNavigation(true);
    // The trip draws its content a few frames after it is mounted (data, lazy parts).
    function LateTrip() {
      const [ready, setReady] = useState(false);
      useEffect(() => {
        const timer = setTimeout(() => setReady(true), 100);
        return () => clearTimeout(timer);
      }, []);
      return ready ? <Page name="Trip" /> : null;
    }
    const app = (opened: boolean) => (
      <>
        <Shield navigation={trips}>
          <Page name="My Trips" />
        </Shield>
        {opened && (
          <Shield navigation={trip}>
            <LateTrip />
          </Shield>
        )}
      </>
    );
    const { rerender } = await mount(app(false));
    await focus(document.querySelector<HTMLElement>('[aria-label="My Trips action 1"]')!);
    // Keyboard: Enter on a card. The trip is mounted already current; My Trips is left.
    await rerender(app(true));
    await trips.set(false);
    // The content arrives (React draws it when the waiting ends), then a frame later the focus.
    await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
    await nextFrame();
    expect(focused()).toBe('Trip');
    expect(document.activeElement!.closest('[inert]')).toBeNull();
  });

  it('leaves focus alone when the new screen already placed it', async () => {
    const trips = fakeNavigation(true);
    const trip = fakeNavigation(false);
    await mount(
      <>
        <Shield navigation={trips}>
          <Page name="My Trips" />
        </Shield>
        <Shield navigation={trip}>
          <Page name="Trip" />
        </Shield>
      </>,
    );
    await trips.set(false);
    await trip.set(true);
    await focus(document.querySelector<HTMLElement>('[aria-label="Trip action 2"]')!);
    await nextFrame();
    expect(focused()).toBe('Trip action 2');
  });
});
