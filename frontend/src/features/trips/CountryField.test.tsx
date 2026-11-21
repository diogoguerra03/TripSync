import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Text } from 'react-native';

import { CountryField, type CountryValue } from './CountryField';

const onAdvance = jest.fn();

function Harness({ initial = { text: '', code: null } }: { initial?: CountryValue }) {
  const [value, setValue] = useState<CountryValue>(initial);
  return (
    <>
      <CountryField value={value} onChange={setValue} error={null} onAdvance={onAdvance} />
      <Text testID="code">{value.code ?? 'none'}</Text>
    </>
  );
}

const input = () => screen.getByLabelText('Destination country');
async function type(text: string) {
  await fireEvent(input(), 'focus');
  await fireEvent.changeText(input(), text);
}

beforeEach(() => onAdvance.mockClear());

describe('CountryField', () => {
  it('has a labelled input and shows no list until the user types', async () => {
    await render(<Harness />);
    expect(input()).toBeTruthy();
    await fireEvent(input(), 'focus');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('lists matching countries as labelled buttons (at most six)', async () => {
    await render(<Harness />);
    await type('por');
    expect(screen.getByRole('button', { name: 'Portugal' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Singapore' })).toBeTruthy();
    await type('a');
    expect(screen.getAllByRole('button')).toHaveLength(6);
  });

  it('picking a row stores the code and shows the country name', async () => {
    await render(<Harness />);
    await type('portu');
    await fireEvent.press(screen.getByRole('button', { name: 'Portugal' }));
    expect(screen.getByTestId('code').props.children).toBe('PT');
    expect(input().props.value).toBe('Portugal');
    // The list closes once a country has been chosen.
    expect(screen.queryByRole('button', { name: 'Portugal' })).toBeNull();
  });

  it('editing the text after picking clears the code', async () => {
    await render(<Harness />);
    await type('portu');
    await fireEvent.press(screen.getByRole('button', { name: 'Portugal' }));
    await fireEvent.changeText(input(), 'Portuga');
    expect(screen.getByTestId('code').props.children).toBe('none');
    expect(screen.getByRole('button', { name: 'Portugal' })).toBeTruthy();
  });

  it('never selects a country by itself, not even for an exact name', async () => {
    await render(<Harness />);
    await type('Portugal');
    expect(screen.getByTestId('code').props.children).toBe('none');
    // The list stays open with the match, waiting for an explicit choice.
    expect(screen.getByRole('button', { name: 'Portugal' })).toBeTruthy();
    expect(screen.queryByText(/Selected:/)).toBeNull();
    await type('TURKIYE');
    expect(screen.getByTestId('code').props.children).toBe('none');
  });

  it('typing Guinea keeps the list open with every Guinea', async () => {
    await render(<Harness />);
    await type('Guinea');
    expect(screen.getByTestId('code').props.children).toBe('none');
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(names).toEqual(['Guinea', 'Guinea-Bissau', 'Equatorial Guinea', 'Papua New Guinea']);
  });

  it('confirms the choice with the country name and code', async () => {
    await render(<Harness />);
    await type('Guinea');
    await fireEvent.press(screen.getByRole('button', { name: 'Guinea-Bissau' }));
    expect(screen.getByTestId('code').props.children).toBe('GW');
    expect(input().props.value).toBe('Guinea-Bissau');
    expect(screen.getByText('Selected: Guinea-Bissau (GW)')).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    // Editing the text withdraws the choice and its confirmation.
    await fireEvent.changeText(input(), 'Guinea-Bissa');
    expect(screen.getByTestId('code').props.children).toBe('none');
    expect(screen.queryByText(/Selected:/)).toBeNull();
  });

  it('says so when nothing matches', async () => {
    await render(<Harness />);
    await type('zzzz');
    expect(screen.getByText('No countries found.', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('selects the highlighted row with the arrow keys and Enter', async () => {
    await render(<Harness />);
    await type('guine');
    await fireEvent(input(), 'keyPress', { nativeEvent: { key: 'ArrowDown' } });
    await fireEvent(input(), 'submitEditing');
    expect(screen.getByTestId('code').props.children).toBe('GW');
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it('Enter selects the first result when the arrow keys were not used', async () => {
    await render(<Harness />);
    await type('Guinea');
    await fireEvent(input(), 'submitEditing');
    expect(screen.getByTestId('code').props.children).toBe('GN');
    // A second Enter, with a country chosen, moves on to the next field.
    await fireEvent(input(), 'submitEditing');
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it('Enter with nothing to choose does not select and does not move on', async () => {
    await render(<Harness />);
    await type('zzzz');
    await fireEvent(input(), 'submitEditing');
    expect(screen.getByTestId('code').props.children).toBe('none');
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it('closes the list with Escape', async () => {
    await render(<Harness />);
    await type('por');
    await fireEvent(input(), 'keyPress', { nativeEvent: { key: 'Escape' } });
    expect(screen.queryByRole('button', { name: 'Portugal' })).toBeNull();
  });

  it('shows the error message from the form', async () => {
    await render(
      <CountryField value={{ text: 'x', code: null }} onChange={() => {}} error="Choose one." />,
    );
    expect(screen.getByText('Choose one.')).toBeTruthy();
  });

  describe('announcements', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('announces the number of matches once typing pauses, not on every key', async () => {
      await render(<Harness />);
      await type('port');
      await type('portu');
      expect(screen.queryByText(/found\./)).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(700);
      });
      expect(screen.getByText('1 country found.')).toBeTruthy();
      expect(screen.getByRole('status')).toBeTruthy();
    });
  });
});
