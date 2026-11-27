import { act } from 'react';

import { click, focus, mount, named, press, unmount } from '@/test/dom';

import { Banner } from './Banner';
import { Button } from './Button';
import { FeedbackProvider } from './feedback';
import { FormActions } from './FormActions';
import { TextField } from './TextField';
import { useFocusWhenEditable } from './useFocusWhenEditable';

jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));

afterEach(unmount);

describe('an inactive button', () => {
  it('ignores click, Enter and Space, and acts again once it is active', async () => {
    const onPress = jest.fn();
    const element = (inactive: boolean) => (
      <Button label="Save" inactive={inactive} onPress={onPress} />
    );
    const view = await mount(element(true));
    await click(named('Save'));
    await press(named('Save'), 'Enter');
    await press(named('Save'), ' ');
    expect(onPress).not.toHaveBeenCalled();

    await view.rerender(element(false));
    await press(named('Save'), ' ');
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('FormActions', () => {
  const actions = (stacked: boolean) => (
    <FormActions
      stacked={stacked}
      cancel={<Button label="Cancel" variant="secondary" />}
      primary={<Button label="Save" />}
    />
  );
  const order = () =>
    Array.from(document.querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));

  it('puts Cancel first side by side and the primary first when stacked, keeping the buttons', async () => {
    const view = await mount(actions(false));
    expect(order()).toEqual(['Cancel', 'Save']);
    const save = named('Save');
    await focus(save);

    await view.rerender(actions(true));
    expect(order()).toEqual(['Save', 'Cancel']);
    // The same element: a change of layout does not make a new button.
    expect(named('Save')).toBe(save);
  });
});

describe('Banner', () => {
  const live = () =>
    Array.from(document.querySelectorAll('[aria-live="polite"]'))
      .map((region) => region.textContent)
      .join('|');

  it('keeps its action outside the message element', async () => {
    await mount(<Banner tone="error" message="Broke." action={<Button label="Try again" />} />);
    const alert = document.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe('Broke.');
    expect(alert.querySelector('button')).toBeNull();
    expect(named('Try again')).toBeTruthy();
  });

  it('announces through the lasting region, once, instead of its own live semantics', async () => {
    jest.useFakeTimers();
    try {
      // As in the app: the banner appears in a screen that is already up.
      const view = await mount(<FeedbackProvider>{null}</FeedbackProvider>);
      await act(async () => void jest.advanceTimersByTime(200));
      await view.rerender(
        <FeedbackProvider>
          <Banner tone="success" message="You are in." announce />
        </FeedbackProvider>,
      );
      await act(async () => void jest.advanceTimersByTime(200));
      expect(live()).toBe('You are in.');
      expect(
        Array.from(document.querySelectorAll('[role="status"]')).filter(
          (element) => element.textContent === 'You are in.',
        ),
      ).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps its own semantics where there is no shared region, and for errors', async () => {
    await mount(
      <>
        <Banner tone="info" message="Note." announce />
        <Banner tone="error" message="Broke." announce />
      </>,
    );
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Note.');
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('Broke.');
  });
});

describe('focus on a refused field', () => {
  let refuse: () => void;

  function Form({ saving, error }: { saving: boolean; error?: string }) {
    const focusField = useFocusWhenEditable(!saving);
    let input: { focus: () => void } | null = null;
    refuse = () => focusField(input);
    return (
      <TextField
        ref={(node) => {
          input = node;
        }}
        label="Name"
        editable={!saving}
        error={error}
      />
    );
  }

  it('waits until the field can be edited, and works again for the same refusal', async () => {
    const view = await mount(<Form saving />);
    await act(async () => refuse());
    expect(document.activeElement).toBe(document.body);

    await view.rerender(<Form saving={false} error="Taken." />);
    expect(document.activeElement).toBe(named('Name'));

    await act(async () => (document.activeElement as HTMLElement).blur());
    await act(async () => refuse());
    expect(document.activeElement).toBe(named('Name'));
  });
});
