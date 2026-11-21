import { render, screen } from '@testing-library/react-native';

import { PasswordChecklist } from './PasswordChecklist';

const labels = [
  'At least 8 characters',
  'One uppercase letter (A-Z)',
  'One lowercase letter (a-z)',
  'One number (0-9)',
];

describe('PasswordChecklist', () => {
  it('shows every rule as not met when empty', async () => {
    await render(<PasswordChecklist password="" />);
    expect(screen.getByText('Your password must contain:')).toBeTruthy();
    for (const l of labels) {
      expect(screen.getByLabelText(`${l}, requirement not met`)).toBeTruthy();
    }
  });

  it('updates when the password changes', async () => {
    const { rerender } = await render(<PasswordChecklist password="abc" />);
    expect(screen.getByLabelText('One lowercase letter (a-z), requirement met')).toBeTruthy();
    expect(screen.getByLabelText('At least 8 characters, requirement not met')).toBeTruthy();
    await rerender(<PasswordChecklist password="Abcdef12" />);
    for (const l of labels) {
      expect(screen.getByLabelText(`${l}, requirement met`)).toBeTruthy();
    }
  });

  it('lists the byte limit only when exceeded', async () => {
    const { rerender } = await render(<PasswordChecklist password="Abcdef12" />);
    expect(screen.queryByLabelText(/At most 72 bytes/)).toBeNull();
    await rerender(<PasswordChecklist password={`Aa1${'x'.repeat(70)}`} />);
    expect(screen.getByLabelText('At most 72 bytes, requirement not met')).toBeTruthy();
  });
});
