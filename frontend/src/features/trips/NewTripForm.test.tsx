import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Platform, View } from 'react-native';

import { clearQueryClient, createQueryClient } from '@/api/queryClient';
import { ApiError } from '@/api/client';
import { createTrip, type TripDto } from '@/api/trips';

import { LOST_RESPONSE_MESSAGE, NewTripForm } from './NewTripForm';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/api/trips', () => ({ createTrip: jest.fn() }));
let mockAuth: { user: { id: string } | null; status: string } = {
  user: { id: 'user-1' },
  status: 'signedIn',
};
jest.mock('@/features/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

const created: TripDto = {
  id: 'trip-1',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: null,
  ownerId: 'user-1',
  createdAt: '2026-11-21T10:00:00Z',
  updatedAt: '2026-11-21T10:00:00Z',
};

const onCancel = jest.fn();
const onCreated = jest.fn();
const onViewTrips = jest.fn();
const onSavingChange = jest.fn();
const createTripMock = createTrip as jest.Mock;

let client = createQueryClient();
afterEach(() => client && clearQueryClient(client));

const tree = () => (
  <QueryClientProvider client={client}>
    <NewTripForm
      onCancel={onCancel}
      onCreated={onCreated}
      onViewTrips={onViewTrips}
      onSavingChange={onSavingChange}
    />
  </QueryClientProvider>
);

async function renderForm() {
  client = createQueryClient({ retryDelay: 0 });
  const view = await render(tree());
  return Object.assign(client, { view });
}

const field = (label: string) => screen.getByLabelText(label);
const create = () => screen.getByRole('button', { name: 'Create trip' });

async function chooseCountry(name = 'Portugal') {
  await fireEvent(field('Destination country'), 'focus');
  await fireEvent.changeText(field('Destination country'), name);
  await fireEvent.press(screen.getByRole('button', { name }));
}

async function fillValid() {
  await fireEvent.changeText(field('Trip name'), '  Spring in Lisbon ');
  await fireEvent.changeText(field('Destination city'), 'Lisbon');
  await chooseCountry();
  await fireEvent.changeText(field('Start date'), '20270312');
  await fireEvent.changeText(field('End date'), '20270318');
}

beforeEach(() => {
  jest.resetAllMocks();
  mockAuth = { user: { id: 'user-1' }, status: 'signedIn' };
});

describe('NewTripForm', () => {
  it('shows every field with a label and the actions', async () => {
    await renderForm();
    for (const label of [
      'Trip name',
      'Destination city',
      'Destination country',
      'Start date',
      'End date',
      'Description (optional)',
    ]) {
      expect(field(label)).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(create()).toBeTruthy();
  });

  it('an empty submit shows every error and sends nothing', async () => {
    await renderForm();
    await fireEvent.press(create());
    expect(screen.getByText('Enter a trip name.')).toBeTruthy();
    expect(screen.getByText('Enter a destination city.')).toBeTruthy();
    expect(screen.getByText('Choose a country from the list.')).toBeTruthy();
    expect(screen.getByText('Enter a start date (YYYY-MM-DD).')).toBeTruthy();
    expect(screen.getByText('Enter an end date (YYYY-MM-DD).')).toBeTruthy();
    expect(createTripMock).not.toHaveBeenCalled();
  });

  it('clears a field error when the field is edited, and re-checks it on blur after a submit', async () => {
    await renderForm();
    await fireEvent.press(create());
    await fireEvent.changeText(field('Trip name'), 'T');
    expect(screen.queryByText('Enter a trip name.')).toBeNull();
    // Others keep theirs.
    expect(screen.getByText('Enter a destination city.')).toBeTruthy();

    await fireEvent.changeText(field('Trip name'), '');
    expect(screen.queryByText('Enter a trip name.')).toBeNull();
    await fireEvent(field('Trip name'), 'blur');
    expect(screen.getByText('Enter a trip name.')).toBeTruthy();
  });

  it('does not show errors on blur before the first submit', async () => {
    await renderForm();
    await fireEvent(field('Trip name'), 'blur');
    expect(screen.queryByText('Enter a trip name.')).toBeNull();
  });

  it('submits the normalised payload, then reports the created trip', async () => {
    createTripMock.mockResolvedValue(created);
    await renderForm();
    await fillValid();
    await fireEvent.press(create());
    expect(createTripMock).toHaveBeenCalledTimes(1);
    expect(createTripMock.mock.calls[0][0]).toEqual({
      name: 'Spring in Lisbon',
      destinationCity: 'Lisbon',
      destinationCountry: 'PT',
      startDate: '2027-03-12',
      endDate: '2027-03-18',
    });
    expect(onCreated).toHaveBeenCalledWith(created);
  });

  it('invalidates the trips list after a successful creation', async () => {
    createTripMock.mockResolvedValue(created);
    const client = await renderForm();
    client.setQueryData(['trips', 'user-1', 'list'], []);
    await fillValid();
    await fireEvent.press(create());
    expect(client.getQueryState(['trips', 'user-1', 'list'])?.isInvalidated).toBe(true);
    // The new trip is already in the cached list.
    expect(client.getQueryData(['trips', 'user-1', 'list'])).toEqual([created]);
  });

  it('sends the description only when there is one', async () => {
    createTripMock.mockResolvedValue(created);
    await renderForm();
    await fillValid();
    await fireEvent.changeText(field('Description (optional)'), 'Pastéis de nata.\nTram 28.');
    await fireEvent.press(create());
    expect(createTripMock.mock.calls[0][0].description).toBe('Pastéis de nata.\nTram 28.');
  });

  it('ignores a second press while the first request is running', async () => {
    let resolve!: (trip: TripDto) => void;
    createTripMock.mockReturnValue(new Promise<TripDto>((r) => (resolve = r)));
    await renderForm();
    await fillValid();
    await fireEvent.press(create());
    await fireEvent.press(create());
    await fireEvent.press(create());
    expect(createTripMock).toHaveBeenCalledTimes(1);
    expect(create().props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    expect(screen.getByRole('button', { name: 'Cancel' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await act(async () => resolve(created));
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it('shows server field errors under their fields', async () => {
    createTripMock.mockRejectedValue(
      new ApiError('http', 400, 'Invalid request', {
        fieldErrors: [
          {
            field: 'name',
            message: 'contains characters that are not allowed or has no visible character',
          },
          { field: 'endDate', message: 'must not be before startDate' },
        ],
      }),
    );
    await renderForm();
    await fillValid();
    await fireEvent.press(create());
    expect(
      screen.getByText(
        'Trip name contains characters that are not allowed or has no visible character.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('End date must not be before startDate.')).toBeTruthy();
    expect(screen.getByText('Check the highlighted fields and try again.')).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
    // Editing the field clears its server message.
    await fireEvent.changeText(field('Trip name'), 'Other');
    expect(screen.queryByText(/Trip name contains/)).toBeNull();
  });

  it('shows a 400 without field errors in the banner', async () => {
    createTripMock.mockRejectedValue(
      new ApiError('http', 400, 'Malformed request.', { detail: 'Malformed request.' }),
    );
    await renderForm();
    await fillValid();
    await fireEvent.press(create());
    expect(screen.getByText('Malformed request.')).toBeTruthy();
  });

  describe('an outcome that is unknown', () => {
    const cases: [string, () => Error][] = [
      ['a network error', () => new ApiError('network', 0, 'Could not reach the server.')],
      ['a timeout', () => new ApiError('timeout', 0, 'Too slow.')],
      ['a 500', () => new ApiError('http', 500, 'boom')],
      ['a 502', () => new ApiError('http', 502, 'Bad gateway')],
      ['a 504', () => new ApiError('http', 504, 'Gateway timeout')],
      ['a 2xx with an unreadable body', () => new ApiError('invalid_response', 201, 'unreadable')],
      ['a 2xx with the wrong shape', () => new ApiError('invalid_response', 0, 'shape')],
    ];

    it.each(cases)(
      '%s: one message, My Trips offered, list marked invalid, nothing re-sent',
      async (_label, makeError) => {
        createTripMock.mockRejectedValue(makeError());
        const client = await renderForm();
        client.setQueryData(['trips', 'user-1', 'list'], [created]);
        await fillValid();
        await fireEvent.press(create());

        expect(screen.getByText(LOST_RESPONSE_MESSAGE)).toBeTruthy();
        expect(LOST_RESPONSE_MESSAGE).toMatch(/Check My Trips before trying again/);
        expect(onCreated).not.toHaveBeenCalled();
        // The cached list can no longer be trusted: it is marked invalid, and the old items stay.
        expect(client.getQueryState(['trips', 'user-1', 'list'])?.isInvalidated).toBe(true);
        expect(client.getQueryData(['trips', 'user-1', 'list'])).toEqual([created]);

        await fireEvent.press(screen.getByRole('button', { name: 'View My Trips' }));
        expect(onViewTrips).toHaveBeenCalledTimes(1);
        // Never re-sent by itself, not even after waiting.
        await act(async () => {
          await new Promise((r) => setTimeout(r, 50));
        });
        expect(createTripMock).toHaveBeenCalledTimes(1);
        // The form keeps what was typed so the user can try again on purpose.
        expect(field('Trip name').props.value).toBe('  Spring in Lisbon ');
      },
    );

    it('cancels a list request that was already running (its answer could predate the trip)', async () => {
      createTripMock.mockRejectedValue(new ApiError('timeout', 0, 'Too slow'));
      const client = await renderForm();
      let abort = false;
      void client
        .fetchQuery({
          queryKey: ['trips', 'user-1', 'list'],
          queryFn: ({ signal }) =>
            new Promise<TripDto[]>((_resolve, reject) =>
              signal.addEventListener('abort', () => {
                abort = true;
                reject(new Error('aborted'));
              }),
            ),
        })
        .catch(() => {});
      await fillValid();
      await fireEvent.press(create());
      expect(abort).toBe(true);
    });
  });

  describe('a definitive answer', () => {
    const cases: [string, ApiError, string][] = [
      [
        '401',
        new ApiError('session_expired', 401, 'x'),
        'Your session has expired. Please sign in again.',
      ],
      ['403', new ApiError('http', 403, 'no'), 'You do not have access to that.'],
      ['404', new ApiError('http', 404, 'no'), 'That could not be found.'],
      ['409', new ApiError('http', 409, 'conflict'), 'Something went wrong. Try again.'],
      ['422', new ApiError('http', 422, 'unprocessable'), 'Something went wrong. Try again.'],
      [
        '429',
        new ApiError('http', 429, 'slow down'),
        'Too many requests. Please wait a moment and try again.',
      ],
    ];

    it.each(cases)(
      '%s keeps its own message, with no "check My Trips" advice',
      async (_s, error, message) => {
        createTripMock.mockRejectedValue(error);
        const client = await renderForm();
        client.setQueryData(['trips', 'user-1', 'list'], []);
        await fillValid();
        await fireEvent.press(create());
        expect(screen.getByText(message)).toBeTruthy();
        expect(screen.queryByText(LOST_RESPONSE_MESSAGE)).toBeNull();
        expect(screen.queryByRole('button', { name: 'View My Trips' })).toBeNull();
        // Nothing was created: the cached list is still trusted.
        expect(client.getQueryState(['trips', 'user-1', 'list'])?.isInvalidated).toBe(false);
      },
    );
  });

  it('can submit again after a failure', async () => {
    createTripMock
      .mockRejectedValueOnce(new ApiError('http', 500, 'boom'))
      .mockResolvedValueOnce(created);
    await renderForm();
    await fillValid();
    await fireEvent.press(create());
    await fireEvent.press(create());
    expect(createTripMock).toHaveBeenCalledTimes(2);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  describe('leaving or switching account while the request runs', () => {
    let resolve!: (trip: TripDto) => void;
    beforeEach(() => {
      createTripMock.mockReturnValue(new Promise<TripDto>((r) => (resolve = r)));
    });

    it('reports saving so the screen can lock Back and the gestures', async () => {
      await renderForm();
      await fillValid();
      await fireEvent.press(create());
      expect(onSavingChange).toHaveBeenLastCalledWith(true);
      await act(async () => resolve(created));
      expect(onSavingChange).toHaveBeenLastCalledWith(false);
    });

    it('does not report the result after the form was left', async () => {
      const client = await renderForm();
      client.setQueryData(['trips', 'user-1', 'list'], [created]);
      await fillValid();
      await fireEvent.press(create());
      await client.view.unmount();
      await act(async () => resolve({ ...created, id: 'trip-2' }));
      expect(onCreated).not.toHaveBeenCalled();
      // The initiating user's cache is still kept in step.
      expect(client.getQueryState(['trips', 'user-1', 'list'])?.isInvalidated).toBe(true);
    });

    it('does not report the result after signing out', async () => {
      const client = await renderForm();
      await fillValid();
      await fireEvent.press(create());
      mockAuth = { user: null, status: 'signedOut' };
      await act(async () => client.view.rerender(tree()));
      await act(async () => resolve(created));
      expect(onCreated).not.toHaveBeenCalled();
    });

    it('does not report the result after another account signed in, and leaves its cache alone', async () => {
      const client = await renderForm();
      client.setQueryData(['trips', 'user-2', 'list'], []);
      await fillValid();
      await fireEvent.press(create());
      mockAuth = { user: { id: 'user-2' }, status: 'signedIn' };
      await act(async () => client.view.rerender(tree()));
      await act(async () => resolve(created));
      expect(onCreated).not.toHaveBeenCalled();
      expect(screen.getByText(/account changed/)).toBeTruthy();
      // The trip is not put into user 2's list, and user 2's list is not marked invalid.
      expect(client.getQueryData(['trips', 'user-2', 'list'])).toEqual([]);
      expect(client.getQueryState(['trips', 'user-2', 'list'])?.isInvalidated).toBe(false);
    });

    it('sends the request for the user who pressed the button', async () => {
      await renderForm();
      await fillValid();
      await fireEvent.press(create());
      expect(createTripMock.mock.calls[0][2]).toBe('user-1');
    });
  });

  describe('dates', () => {
    it('shorthand dates are accepted and sent as YYYY-MM-DD', async () => {
      createTripMock.mockResolvedValue(created);
      await renderForm();
      await fillValid();
      await fireEvent.changeText(field('Start date'), '2027-3-9');
      await fireEvent.changeText(field('End date'), '2027-3-9');
      expect(field('Start date').props.value).toBe('2027-03-09'); // pasted whole: rewritten
      // Typed one character at a time they stay as typed until the field is left or submitted.
      await fireEvent.changeText(field('End date'), '');
      let typed = '';
      for (const ch of '2027-3-18') {
        typed += ch;
        await fireEvent.changeText(field('End date'), typed);
      }
      expect(field('End date').props.value).toBe('2027-3-18');
      await fireEvent.press(create());
      expect(createTripMock.mock.calls[0][0]).toMatchObject({
        startDate: '2027-03-09',
        endDate: '2027-03-18',
      });
      expect(field('End date').props.value).toBe('2027-03-18');
    });

    it('checks a date strictly when the field is left, before any submit', async () => {
      await renderForm();
      await fireEvent.changeText(field('Start date'), '2027-0');
      await fireEvent(field('Start date'), 'blur');
      expect(screen.getByText('Use the format YYYY-MM-DD.')).toBeTruthy();
      await fireEvent.changeText(field('Start date'), '2027-02-31');
      expect(screen.queryByText('Use the format YYYY-MM-DD.')).toBeNull();
      await fireEvent(field('Start date'), 'blur');
      expect(screen.getByText('That date does not exist.')).toBeTruthy();
      await fireEvent.changeText(field('Start date'), '1999-01-01');
      await fireEvent(field('Start date'), 'blur');
      expect(screen.getByText('Use a year between 2000 and 2100.')).toBeTruthy();
    });

    it('tidies a shorthand date on blur without showing an error', async () => {
      await renderForm();
      await fireEvent.changeText(field('Start date'), '2027-3-');
      await fireEvent.changeText(field('Start date'), '2027-3-5');
      expect(field('Start date').props.value).toBe('2027-3-5');
      await fireEvent(field('Start date'), 'blur');
      expect(field('Start date').props.value).toBe('2027-03-05');
      expect(screen.queryByText(/format|exist/)).toBeNull();
    });

    it('an empty date field shows no error on blur before the first submit', async () => {
      await renderForm();
      await fireEvent(field('Start date'), 'blur');
      expect(screen.queryByText('Enter a start date (YYYY-MM-DD).')).toBeNull();
    });
  });

  describe('country', () => {
    it('typing a country name without choosing it does not pass validation', async () => {
      await renderForm();
      await fillValid();
      await fireEvent.changeText(field('Destination country'), 'Portugal');
      await fireEvent.press(create());
      expect(screen.getByText('Choose a country from the list.')).toBeTruthy();
      expect(createTripMock).not.toHaveBeenCalled();
    });
  });

  describe('keyboard', () => {
    it('Enter in the end date submits on the web', async () => {
      createTripMock.mockResolvedValue(created);
      const replace = jest.replaceProperty(Platform, 'OS', 'web');
      try {
        await renderForm();
        await fillValid();
        await fireEvent(field('End date'), 'submitEditing');
        expect(createTripMock).toHaveBeenCalledTimes(1);
      } finally {
        replace.restore();
      }
    });

    it('Enter in the description (multiline) has no submit of its own', async () => {
      await renderForm();
      await fillValid();
      expect(field('Description (optional)').props.onSubmitEditing).toBeUndefined();
    });
  });

  it('Cancel calls onCancel', async () => {
    await renderForm();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  describe('description', () => {
    it('has no native length limit (it would cut pasted text) and counts near the limit', async () => {
      await renderForm();
      const description = field('Description (optional)');
      expect(description.props.maxLength).toBeUndefined();
      expect(description.props.multiline).toBe(true);
      expect(screen.queryByText(/\/ 2000/)).toBeNull();
      await fireEvent.changeText(description, 'a'.repeat(1800));
      expect(screen.getByText('1800 / 2000')).toBeTruthy();
    });

    it('counts code points and rejects 2001 on submit', async () => {
      await renderForm();
      await fillValid();
      await fireEvent.changeText(field('Description (optional)'), '😀'.repeat(2000));
      expect(screen.getByText('2000 / 2000')).toBeTruthy();
      await fireEvent.changeText(field('Description (optional)'), '😀'.repeat(2001));
      expect(screen.getByText('2001 / 2000')).toBeTruthy();
      await fireEvent.press(create());
      expect(screen.getByText('Use at most 2000 characters.')).toBeTruthy();
      expect(createTripMock).not.toHaveBeenCalled();
    });
  });

  describe('calendar', () => {
    it('the end calendar opens at the start month and only allows start to start + 365 days', async () => {
      await renderForm();
      await fireEvent.changeText(field('Start date'), '20270312');
      await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for end date' }));
      expect(screen.getByLabelText('Calendar for end date')).toBeTruthy();
      expect(screen.getByText('March 2027')).toBeTruthy();
      expect(
        screen.getByRole('button', { name: 'Thursday 11 March 2027, not available' }).props
          .accessibilityState,
      ).toMatchObject({ disabled: true });
      await fireEvent.press(screen.getByRole('button', { name: 'Next year' }));
      expect(
        screen.getByRole('button', { name: 'Saturday 11 March 2028' }).props.accessibilityState,
      ).toMatchObject({ disabled: false });
      expect(
        screen.getByRole('button', { name: 'Sunday 12 March 2028, not available' }).props
          .accessibilityState,
      ).toMatchObject({ disabled: true });
    });

    it('picking a day fills the field with the same YYYY-MM-DD string that is sent', async () => {
      createTripMock.mockResolvedValue(created);
      await renderForm();
      await fireEvent.changeText(field('Trip name'), 'Spring in Lisbon');
      await fireEvent.changeText(field('Destination city'), 'Lisbon');
      await chooseCountry();

      // The calendar opens at the current month, whatever it is: pick the 15th, then the 16th.
      await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for start date' }));
      await fireEvent.press(screen.getByRole('button', { name: /^\w+ 15 \w+ \d{4}/ }));
      const start = field('Start date').props.value as string;
      expect(start).toMatch(/^\d{4}-\d{2}-15$/);

      await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for end date' }));
      await fireEvent.press(screen.getByRole('button', { name: /^\w+ 16 \w+ \d{4}/ }));
      expect(field('End date').props.value).toBe(start.replace(/15$/, '16'));

      await fireEvent.press(create());
      expect(createTripMock.mock.calls[0][0]).toMatchObject({
        startDate: start,
        endDate: start.replace(/15$/, '16'),
      });
    });

    it('opening one calendar closes the other and the toggle closes it', async () => {
      await renderForm();
      await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for start date' }));
      expect(screen.getByLabelText('Calendar for start date')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for end date' }));
      expect(screen.queryByLabelText('Calendar for start date')).toBeNull();
      expect(screen.getByLabelText('Calendar for end date')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Close calendar for end date' }));
      expect(screen.queryByLabelText('Calendar for end date')).toBeNull();
    });
  });
});

describe('NewTripForm with a host layout', () => {
  type Parts = Parameters<NonNullable<React.ComponentProps<typeof NewTripForm>['children']>>[0];
  let latest: Parts;

  async function renderHosted() {
    client = createQueryClient({ retryDelay: 0 });
    await render(
      <QueryClientProvider client={client}>
        <NewTripForm
          onCancel={onCancel}
          onCreated={onCreated}
          onViewTrips={onViewTrips}
          onSavingChange={onSavingChange}
        >
          {(parts) => {
            latest = parts;
            return (
              <>
                <View testID="host-body">{parts.body}</View>
                <View testID="host-footer">{parts.footer}</View>
              </>
            );
          }}
        </NewTripForm>
      </QueryClientProvider>,
    );
  }

  it('hands the host the fields and the buttons separately', async () => {
    await renderHosted();
    const body = within(screen.getByTestId('host-body'));
    const footer = within(screen.getByTestId('host-footer'));
    expect(body.getByLabelText('Trip name')).toBeTruthy();
    expect(body.queryByRole('button', { name: 'Create trip' })).toBeNull();
    expect(footer.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(footer.getByRole('button', { name: 'Create trip' })).toBeTruthy();
  });

  it('reports whether anything has been typed or chosen', async () => {
    await renderHosted();
    expect(latest.dirty).toBe(false);
    await fireEvent.changeText(field('Trip name'), 'x');
    expect(latest.dirty).toBe(true);
    await fireEvent.changeText(field('Trip name'), '');
    expect(latest.dirty).toBe(false);
    await fireEvent.changeText(field('Destination country'), 'Por');
    expect(latest.dirty).toBe(true);
  });

  it('puts the result banner with the buttons, and reports saving', async () => {
    createTripMock.mockRejectedValue(new ApiError('network', 0, 'offline'));
    await renderHosted();
    await fireEvent.changeText(field('Trip name'), 'Spring in Lisbon');
    await fireEvent.changeText(field('Destination city'), 'Lisbon');
    await fireEvent(field('Destination country'), 'focus');
    await fireEvent.changeText(field('Destination country'), 'Portugal');
    await fireEvent.press(screen.getByRole('button', { name: 'Portugal' }));
    await fireEvent.changeText(field('Start date'), '20270312');
    await fireEvent.changeText(field('End date'), '20270318');
    await fireEvent.press(create());
    const footer = within(screen.getByTestId('host-footer'));
    expect(await footer.findByText(LOST_RESPONSE_MESSAGE)).toBeTruthy();
    expect(footer.getByRole('button', { name: 'View My Trips' })).toBeTruthy();
    expect(onSavingChange).toHaveBeenCalledWith(true);
    expect(onSavingChange).toHaveBeenLastCalledWith(false);
  });
});
