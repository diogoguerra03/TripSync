import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { ApiError } from '@/api/client';
import type { CreateTripInput } from '@/api/trips';

import { tripToFormInitial } from './buildUpdate';
import { TripForm, type TripFormNotice } from './TripForm';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const trip = {
  name: 'Old souks',
  destinationCity: 'Marrakech',
  destinationCountry: 'MA',
  startDate: '2020-05-20',
  endDate: '2020-05-27',
  description: 'Mint tea and spices.',
};
const initial = tripToFormInitial(trip);

const field = (label: string) => screen.getByLabelText(label);
const enter = () => fireEvent(field('End date'), 'submitEditing');
const primary = () => screen.getByRole('button', { name: 'Save' });

type Props = Partial<Parameters<typeof TripForm>[0]>;
const noticeFor = (error: unknown): TripFormNotice =>
  error instanceof ApiError && error.kind === 'network'
    ? { kind: 'lost', message: 'Lost.' }
    : { kind: 'error', message: 'Failed.' };

let platform: { restore: () => void };
beforeEach(() => {
  // Enter in the last field submits on the web only.
  platform = jest.replaceProperty(Platform, 'OS', 'web');
});
afterEach(() => platform.restore());

function form(props: Props = {}) {
  const onSubmit = props.onSubmit ?? jest.fn().mockResolvedValue(undefined);
  const element = (extra: Props = {}) => (
    <TripForm
      initial={initial}
      submitLabel="Save"
      requireDirty
      onSubmit={onSubmit}
      noticeFor={noticeFor}
      onCancel={jest.fn()}
      {...props}
      {...extra}
    />
  );
  return { onSubmit: onSubmit as jest.Mock, element };
}

describe('TripForm: Enter and the button share one submit path', () => {
  it('Enter on an unchanged edit form does nothing', async () => {
    const { onSubmit, element } = form();
    await render(element());
    await enter();
    await act(async () => {});
    expect(onSubmit).not.toHaveBeenCalled();
    expect(primary().props.accessibilityState.disabled).toBe(true);
  });

  it('Enter on a changed form submits the validated values once, like the button', async () => {
    const { onSubmit, element } = form();
    await render(element());
    await fireEvent.changeText(field('Trip name'), '  Renamed ');
    await enter();
    await act(async () => {});
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const sent: CreateTripInput = onSubmit.mock.calls[0][0];
    expect(sent).toMatchObject({ name: 'Renamed', destinationCountry: 'MA' });
  });

  it('Enter still validates a changed form', async () => {
    const { onSubmit, element } = form();
    await render(element());
    await fireEvent.changeText(field('Trip name'), '   ');
    await enter();
    expect(await screen.findByText('Enter a trip name.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter does nothing while the form is blocked, and neither does the button', async () => {
    const { onSubmit, element } = form({ submitBlocked: true });
    await render(element());
    await fireEvent.changeText(field('Trip name'), 'Renamed');
    expect(primary().props.accessibilityState.disabled).toBe(true);
    await enter();
    await fireEvent.press(primary());
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('Enter does nothing while a save is running, and no second request is made', async () => {
    const onSubmit = jest.fn().mockReturnValue(new Promise(() => {}));
    const { element } = form({ onSubmit });
    await render(element());
    await fireEvent.changeText(field('Trip name'), 'Renamed');
    await fireEvent.press(primary());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await enter();
    await fireEvent.press(primary());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('Enter does nothing while the recovery action ("Reload trip") is in flight', async () => {
    const onSubmit = jest.fn().mockRejectedValue(new ApiError('network', 0, 'x'));
    const lostAction = {
      label: 'Reload',
      onPress: jest.fn().mockReturnValue(new Promise(() => {})),
    };
    const { element } = form({ onSubmit, lostAction });
    await render(element());
    await fireEvent.changeText(field('Trip name'), 'Renamed');
    await fireEvent.press(primary());
    await fireEvent.press(await screen.findByRole('button', { name: 'Reload' }));
    expect(lostAction.onPress).toHaveBeenCalledTimes(1);
    await enter();
    await act(async () => {});
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // A second press of Reload while it runs is ignored too.
    await fireEvent.press(screen.getByRole('button', { name: 'Reload' }));
    expect(lostAction.onPress).toHaveBeenCalledTimes(1);
  });

  it('a form that does not require changes (create) still submits on Enter, empty or not', async () => {
    const { onSubmit, element } = form({ initial: undefined, requireDirty: false });
    await render(element());
    // Nothing typed: it validates and says what is missing, as before.
    await enter();
    expect(await screen.findByText('Enter a trip name.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('TripForm: latest server values', () => {
  const onDirtyChange = jest.fn();
  beforeEach(() => onDirtyChange.mockReset());
  const latest = tripToFormInitial({
    ...trip,
    name: 'Theirs',
    destinationCity: 'Fez',
    description: 'New text',
  });

  it('untouched fields follow the latest values; a typed field keeps its text', async () => {
    const { element } = form({ onDirtyChange });
    const view = await render(element());
    await fireEvent.changeText(field('Trip name'), 'Mine');
    await view.rerender(element({ latest }));
    expect(field('Trip name').props.value).toBe('Mine');
    expect(field('Destination city').props.value).toBe('Fez');
    expect(field('Description (optional)').props.value).toBe('New text');
    // Only the typed field is a change against the new baseline.
    expect(primary().props.accessibilityState.disabled).toBe(false);
  });

  it('typing the value the server now has leaves nothing to save', async () => {
    const { element } = form();
    const view = await render(element());
    await fireEvent.changeText(field('Trip name'), 'Theirs');
    await view.rerender(element({ latest }));
    expect(field('Destination city').props.value).toBe('Fez');
    expect(primary().props.accessibilityState.disabled).toBe(true);
  });

  it('a pristine form simply takes the latest values and stays unmodified', async () => {
    const { element } = form();
    const view = await render(element());
    await view.rerender(element({ latest }));
    expect(field('Trip name').props.value).toBe('Theirs');
    expect(primary().props.accessibilityState.disabled).toBe(true);
  });

  it('a later change on the server moves untouched fields again, never typed ones', async () => {
    const { element } = form();
    const view = await render(element({ latest }));
    await fireEvent.changeText(field('Trip name'), 'Mine');
    const later = tripToFormInitial({ ...trip, name: 'Third', destinationCity: 'Rabat' });
    await view.rerender(element({ latest: later }));
    expect(field('Trip name').props.value).toBe('Mine');
    expect(field('Destination city').props.value).toBe('Rabat');
  });
});
