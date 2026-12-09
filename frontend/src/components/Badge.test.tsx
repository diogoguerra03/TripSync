import { cleanup, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { colors } from '@/theme';

import { Badge } from './Badge';
import { StatusChip } from './StatusChip';

afterEach(cleanup);

const fill = (label: string) => {
  const text = screen.getByText(label);
  return StyleSheet.flatten(text.parent!.props.style).backgroundColor;
};

describe('Badge tones', () => {
  it.each([
    ['neutral', colors.statusNeutralSoft],
    ['brand', colors.statusBrandSoft],
    ['success', colors.statusSuccessSoft],
    ['warning', colors.warningSoft],
  ] as const)('%s uses its own soft fill', async (tone, background) => {
    await render(<Badge label="Label" tone={tone} />);
    expect(fill('Label')).toBe(background);
  });

  it('is neutral by default: amber is for warnings only', async () => {
    await render(<Badge label="Pending" />);
    expect(fill('Pending')).toBe(colors.statusNeutralSoft);
  });
});

describe('StatusChip', () => {
  it('draws nothing for the default state', async () => {
    await render(<StatusChip status="upcoming" defaultStatus="upcoming" label="Upcoming" />);
    expect(screen.queryByText('Upcoming')).toBeNull();
  });

  it('draws the chip for any other state, in the tone given', async () => {
    await render(
      <StatusChip status="active" defaultStatus="upcoming" label="Active" tone="brand" />,
    );
    expect(screen.getByText('Active')).toBeTruthy();
    expect(fill('Active')).toBe(colors.statusBrandSoft);
  });
});
