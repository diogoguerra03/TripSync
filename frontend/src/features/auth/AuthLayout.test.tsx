import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { useLayout } from '@/theme/useLayout';

import { AuthLayout } from './AuthLayout';
import { TAGLINE } from './AuthHero';
import { useKeyboardVisible } from './useKeyboardVisible';

jest.mock('@/theme/useLayout', () => ({
  ...jest.requireActual('@/theme/useLayout'),
  useLayout: jest.fn(),
}));
jest.mock('./useKeyboardVisible', () => ({ useKeyboardVisible: jest.fn() }));

const SUPPORTING = 'Shared itineraries and one map for the whole group.';

function layout(over: Partial<ReturnType<typeof useLayout>> = {}) {
  (useLayout as jest.Mock).mockReturnValue({
    isWide: false,
    isReady: true,
    windowHeight: 844,
    padding: 16,
    ...over,
  });
}

function renderLayout() {
  return render(
    <AuthLayout title="Sign in" subtitle="Welcome back" footer={<Text>No account? Register</Text>}>
      <Text>Form body</Text>
    </AuthLayout>,
  );
}

/** Height of the photo header, read from the tree of the mobile branch. */
function headerHeight() {
  const photo = screen.getByTestId('auth-photo', { includeHiddenElements: true });
  return photo.parent?.props.style?.find?.((s: object) => s && 'height' in s)?.height;
}

beforeEach(() => {
  jest.resetAllMocks();
  (useKeyboardVisible as jest.Mock).mockReturnValue(false);
  layout();
});

describe('AuthLayout', () => {
  it('renders title, subtitle, children and footer in the mobile branch', async () => {
    await renderLayout();
    expect(screen.getByRole('header', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByText('Welcome back')).toBeTruthy();
    expect(screen.getByText('Form body')).toBeTruthy();
    expect(screen.getByText('No account? Register')).toBeTruthy();
    expect(screen.getByText(TAGLINE)).toBeTruthy();
    expect(screen.queryByText(SUPPORTING)).toBeNull();
  });

  it('renders the photo panel with supporting copy in the wide branch', async () => {
    layout({ isWide: true, windowHeight: 900 });
    await renderLayout();
    expect(screen.getByText(SUPPORTING)).toBeTruthy();
    expect(screen.getByText('Form body')).toBeTruthy();
    expect(screen.getByText('No account? Register')).toBeTruthy();
    expect(screen.getAllByRole('header')).toHaveLength(1);
  });

  it('drops the supporting copy in a short wide window but keeps the form', async () => {
    layout({ isWide: true, windowHeight: 390 });
    await renderLayout();
    expect(screen.queryByText(SUPPORTING)).toBeNull();
    expect(screen.getByText('Form body')).toBeTruthy();
    expect(screen.getByText('No account? Register')).toBeTruthy();
  });

  it('hides the tagline in a short mobile window', async () => {
    layout({ windowHeight: 375 });
    await renderLayout();
    expect(screen.queryByText(TAGLINE)).toBeNull();
    expect(screen.getByText('TripSync')).toBeTruthy();
    expect(screen.getByText('Form body')).toBeTruthy();
  });

  it('collapses the header and hides the tagline while the keyboard is open', async () => {
    const closed = await renderLayout();
    const tall = headerHeight();
    await closed.unmount();

    (useKeyboardVisible as jest.Mock).mockReturnValue(true);
    await renderLayout();
    expect(screen.queryByText(TAGLINE)).toBeNull();
    expect(headerHeight()).toBeLessThan(tall);
    expect(screen.getByText('Form body')).toBeTruthy();
  });

  it('ignores the keyboard and window height until ready (hydration-safe fallback)', async () => {
    // Not ready: the hook reports the fixed fallback height whatever the real window is.
    layout({ isReady: false, windowHeight: 844 });
    (useKeyboardVisible as jest.Mock).mockReturnValue(true);
    const a = await renderLayout();
    const first = JSON.stringify(a.toJSON());
    await a.unmount();

    (useKeyboardVisible as jest.Mock).mockReturnValue(false);
    const b = await renderLayout();
    expect(JSON.stringify(b.toJSON())).toBe(first);
    expect(screen.getByText(TAGLINE)).toBeTruthy();
  });
});
