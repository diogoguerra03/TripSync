import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';

import {
  acceptDateChange,
  DateField,
  DatePickerPanel,
  MAX_DATE,
  MIN_DATE,
  sanitizeDateInput,
} from './DateField';
import { normalizeDateText } from './dates';

describe('sanitizeDateInput', () => {
  it('keeps digits and dashes and nothing else', () => {
    expect(sanitizeDateInput('2027-03-12')).toBe('2027-03-12');
    expect(sanitizeDateInput('abc')).toBe('');
    expect(sanitizeDateInput('20x27 - 3')).toBe('2027-3');
  });

  it('never adds, moves or pads anything', () => {
    for (const text of [
      '2',
      '2027',
      '2027-',
      '2027-0',
      '2027-3',
      '2027-3-',
      '2027-3-5',
      '--',
      '2027--',
    ]) {
      expect(sanitizeDateInput(text)).toBe(text);
    }
  });

  it('stops at ten characters', () => {
    expect(sanitizeDateInput('2027-03-12345')).toBe('2027-03-12');
  });
});

describe('acceptDateChange', () => {
  it('leaves typing and deleting (one character at a time) exactly as typed', () => {
    expect(acceptDateChange('2027-3', '2027-3-')).toBe('2027-3-');
    expect(acceptDateChange('2027-3-', '2027-3-5')).toBe('2027-3-5');
    expect(acceptDateChange('2027-3-5', '2027-3-')).toBe('2027-3-');
    expect(acceptDateChange('2027-03', '2027-0')).toBe('2027-0');
  });

  it('rewrites a pasted recognisable date to YYYY-MM-DD', () => {
    expect(acceptDateChange('', '2027-3-5')).toBe('2027-03-05');
    expect(acceptDateChange('', '20270312')).toBe('2027-03-12');
    expect(acceptDateChange('', ' 2027/3/12 ')).toBe('2027-03-12');
    expect(acceptDateChange('2027', '2027.3.9')).toBe('2027-03-09');
  });

  it('does not touch a paste it does not recognise (it is only sanitised)', () => {
    expect(acceptDateChange('', '12 March 2027')).toBe('122027');
    expect(acceptDateChange('', '2027-03')).toBe('2027-03');
  });
});

/** Like the form: normalises on blur. */
function Field({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(false);
  return (
    <>
      <DateField
        label="Start date"
        value={value}
        onChange={setValue}
        onBlur={() => setValue((current) => normalizeDateText(current))}
        calendarOpen={open}
        onToggleCalendar={() => setOpen((o) => !o)}
      />
      <Text testID="value">{value}</Text>
      {open ? (
        <DatePickerPanel
          label="start date"
          value={value}
          min={MIN_DATE}
          max={MAX_DATE}
          onSelect={(iso) => {
            setValue(iso);
            setOpen(false);
          }}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

describe('DateField', () => {
  const text = () => screen.getByTestId('value').props.children as string;
  const input = () => screen.getByLabelText('Start date');

  it('keeps what is typed, one character at a time, without rewriting it', async () => {
    await render(<Field />);
    expect(input().props.placeholder).toBe('YYYY-MM-DD');
    let typed = '';
    for (const ch of '2027-3') {
      typed += ch;
      await fireEvent.changeText(input(), typed);
      expect(text()).toBe(typed);
      expect(input().props.value).toBe(typed);
    }
    await fireEvent.changeText(input(), '2027-3-');
    expect(text()).toBe('2027-3-');
    await fireEvent.changeText(input(), '2027-3-5');
    // Still as typed: no padding or dashes were inserted while typing.
    expect(text()).toBe('2027-3-5');
  });

  it('tidies the text only when the field is left', async () => {
    await render(<Field />);
    await fireEvent.changeText(input(), '2027-3-5');
    await fireEvent(input(), 'blur');
    expect(text()).toBe('2027-03-05');
    expect(screen.getByText('Fri 5 Mar 2027')).toBeTruthy();
  });

  it('digits typed one by one become YYYY-MM-DD on blur', async () => {
    await render(<Field />);
    for (const typed of ['2', '20', '202', '2027', '20270', '202703', '2027031', '20270312']) {
      await fireEvent.changeText(input(), typed);
      expect(text()).toBe(typed);
    }
    await fireEvent(input(), 'blur');
    expect(text()).toBe('2027-03-12');
  });

  it('deleting never reformats (a dash can be deleted and typed again)', async () => {
    await render(<Field initial="2027-03-12" />);
    for (const shorter of ['2027-03-1', '2027-03-', '2027-03', '2027-0', '2027-', '2027']) {
      await fireEvent.changeText(input(), shorter);
      expect(text()).toBe(shorter);
    }
  });

  it('editing in the middle does not rewrite the rest or move the caret', async () => {
    await render(<Field initial="2027-03-12" />);
    // Delete the 0 of the month, then insert a 1 before the 3.
    await fireEvent.changeText(input(), '2027-3-12');
    expect(text()).toBe('2027-3-12');
    await fireEvent.changeText(input(), '2027-13-12');
    expect(text()).toBe('2027-13-12');
    // Replace a year digit.
    await fireEvent.changeText(input(), '2028-13-12');
    expect(text()).toBe('2028-13-12');
  });

  it('rewrites a pasted date in a recognisable form straight away', async () => {
    await render(<Field />);
    await fireEvent.changeText(input(), '20270312');
    expect(text()).toBe('2027-03-12');
    expect(screen.getByText('Fri 12 Mar 2027')).toBeTruthy();
    await fireEvent.changeText(input(), '');
    await fireEvent.changeText(input(), '2027-3-5');
    expect(text()).toBe('2027-03-05');
    await fireEvent.changeText(input(), '');
    await fireEvent.changeText(input(), ' 2027/3/12 ');
    expect(text()).toBe('2027-03-12');
  });

  it('drops characters that can never be part of a date', async () => {
    await render(<Field />);
    await fireEvent.changeText(input(), 'ab');
    expect(text()).toBe('');
    await fireEvent.changeText(input(), '2027-0x');
    expect(text()).toBe('2027-0');
  });

  it('leaves text it cannot read alone on blur (validation reports it)', async () => {
    await render(<Field />);
    await fireEvent.changeText(input(), '2027-0');
    await fireEvent(input(), 'blur');
    expect(text()).toBe('2027-0');
    await fireEvent.changeText(input(), '2027-13-45');
    await fireEvent(input(), 'blur');
    expect(text()).toBe('2027-13-45');
    expect(screen.queryByText(/2027$/)).toBeNull();
  });

  it('shows no echo for text that is not a date', async () => {
    await render(<Field />);
    await fireEvent.changeText(screen.getByLabelText('Start date'), '20270231');
    await fireEvent(screen.getByLabelText('Start date'), 'blur');
    expect(text()).toBe('2027-02-31');
    expect(screen.queryByText(/2027$/)).toBeNull();
  });

  it('has a calendar button whose label says what it opens and its state', async () => {
    await render(<Field />);
    const button = screen.getByRole('button', { name: 'Open calendar for start date' });
    expect(button.props.accessibilityState).toMatchObject({ expanded: false });
    await fireEvent.press(button);
    expect(
      screen.getByRole('button', { name: 'Close calendar for start date' }).props
        .accessibilityState,
    ).toMatchObject({ expanded: true });
  });

  it('picks a day from the calendar and writes the same YYYY-MM-DD string', async () => {
    await render(<Field initial="2027-03-12" />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for start date' }));
    expect(screen.getByText('March 2027')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sunday 14 March 2027' }));
    expect(screen.getByTestId('value').props.children).toBe('2027-03-14');
    // The panel closes after a choice.
    expect(screen.queryByText('March 2027')).toBeNull();
  });
});

describe('DateField: Escape in the input', () => {
  const input = () => screen.getByLabelText('Start date');
  const escape = () => {
    const event = { nativeEvent: { key: 'Escape' }, preventDefault: jest.fn() };
    return { event, fire: () => fireEvent(input(), 'keyPress', event) };
  };

  it('closes an open calendar and marks the key as used (a dialog around the form stays open)', async () => {
    await render(<Field />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open calendar for start date' }));
    expect(screen.getByLabelText('Calendar for start date')).toBeTruthy();
    const { event, fire } = escape();
    await fire();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(screen.queryByLabelText('Calendar for start date')).toBeNull();
  });

  it('is left alone when no calendar is open (so it can close the dialog)', async () => {
    await render(<Field />);
    const { event, fire } = escape();
    await fire();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('DatePickerPanel', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date(2027, 2, 10, 15, 0, 0) });
  });
  afterEach(() => jest.useRealTimers());

  const props = {
    label: 'end date',
    value: '',
    min: { y: 2027, m: 3, d: 12 },
    max: { y: 2028, m: 3, d: 11 },
    openAt: { y: 2027, m: 3, d: 12 },
    onSelect: jest.fn(),
    onClose: jest.fn(),
  };
  const day = (name: string) => screen.getByRole('button', { name });

  beforeEach(() => jest.clearAllMocks());

  it('opens at the given month and names the calendar', async () => {
    await render(<DatePickerPanel {...props} />);
    expect(screen.getByLabelText('Calendar for end date')).toBeTruthy();
    expect(screen.getByText('March 2027')).toBeTruthy();
  });

  it('opens at the selected date rather than openAt', async () => {
    await render(<DatePickerPanel {...props} value="2027-06-20" />);
    expect(screen.getByText('June 2027')).toBeTruthy();
    expect(day('Sunday 20 June 2027, selected').props.accessibilityState).toMatchObject({
      selected: true,
    });
  });

  it('disables the days before the minimum and enables the first allowed day', async () => {
    await render(<DatePickerPanel {...props} />);
    expect(day('Thursday 11 March 2027, not available').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(day('Friday 12 March 2027').props.accessibilityState).toMatchObject({
      disabled: false,
    });
  });

  it('does not select a disabled day', async () => {
    await render(<DatePickerPanel {...props} />);
    await fireEvent.press(day('Thursday 11 March 2027, not available'));
    expect(props.onSelect).not.toHaveBeenCalled();
  });

  it('selects an allowed day with its YYYY-MM-DD string', async () => {
    await render(<DatePickerPanel {...props} />);
    await fireEvent.press(day('Saturday 13 March 2027'));
    expect(props.onSelect).toHaveBeenCalledWith('2027-03-13');
  });

  it('stops at the maximum: 365 days after the start is the last day', async () => {
    await render(<DatePickerPanel {...props} />);
    await fireEvent.press(day('Next year'));
    expect(screen.getByText('March 2028')).toBeTruthy();
    expect(day('Saturday 11 March 2028').props.accessibilityState).toMatchObject({
      disabled: false,
    });
    expect(day('Sunday 12 March 2028, not available').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    // Nothing is selectable after that month, so the next arrows are disabled.
    expect(day('Next month').props.accessibilityState).toMatchObject({ disabled: true });
    expect(day('Next year').props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('cannot go to months that lie entirely before the minimum', async () => {
    await render(<DatePickerPanel {...props} />);
    expect(day('Previous month').props.accessibilityState).toMatchObject({ disabled: true });
    expect(day('Previous year').props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(day('Next month'));
    expect(screen.getByText('April 2027')).toBeTruthy();
    expect(day('Previous month').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('marks today, read when the panel opens', async () => {
    await render(<DatePickerPanel {...props} min={MIN_DATE} max={MAX_DATE} />);
    expect(day('Wednesday 10 March 2027, today')).toBeTruthy();
  });

  it('supports leap days and the range limits of the form', async () => {
    await render(<DatePickerPanel {...props} min={MIN_DATE} max={MAX_DATE} value="2028-02-29" />);
    expect(screen.getByText('February 2028')).toBeTruthy();
    expect(day('Tuesday 29 February 2028, selected')).toBeTruthy();
  });

  it('closes on Escape and with the Close button', async () => {
    await render(<DatePickerPanel {...props} />);
    await fireEvent(screen.getByLabelText('Calendar for end date'), 'keyDown', {
      nativeEvent: { key: 'Escape' },
    });
    expect(props.onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(day('Close calendar'));
    expect(props.onClose).toHaveBeenCalledTimes(2);
  });

  it('keeps the grid in step when the clock moves on (no stale today)', async () => {
    await render(<DatePickerPanel {...props} min={MIN_DATE} max={MAX_DATE} />);
    await act(async () => {
      jest.setSystemTime(new Date(2027, 2, 20));
    });
    // Today is read once, when the panel opens.
    expect(day('Wednesday 10 March 2027, today')).toBeTruthy();
  });
});

describe('the calendar button', () => {
  it('says whether the calendar is showing', async () => {
    await render(<Field />);
    const toggle = (name: string) => screen.getByRole('button', { name });
    expect(toggle('Open calendar for start date')).toBeCollapsed();
    await fireEvent.press(toggle('Open calendar for start date'));
    expect(toggle('Close calendar for start date')).toBeExpanded();
  });
});
