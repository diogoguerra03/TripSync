import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';

import { setUsername, type Me } from '@/api/me';
import { FeedbackProvider } from '@/components/feedback';
import { click, mount, named, unmount } from '@/test/dom';

import { UsernameSection } from './UsernameSection';

/** Where the focus goes when the inline username form closes. */

jest.mock('@/api/me', () => ({ setUsername: jest.fn() }));
jest.mock('@/components/Icon', () => ({ Icon: () => null }));
jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));
jest.mock('@/features/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'signedIn', user: { id: 'u1' } }),
}));

afterEach(unmount);

const me = { id: 'u1', username: 'ana', usernameChangeableAt: null } as Me;
const CANCEL = 'Cancel changing username';

async function open() {
  const client = new QueryClient();
  await mount(
    <QueryClientProvider client={client}>
      <FeedbackProvider>
        <UsernameSection me={me} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
  await click(named('Change username'));
}

it('returns to "Change username" after Cancel', async () => {
  await open();
  await act(async () => named(CANCEL).focus());
  await click(named(CANCEL));
  expect(document.activeElement).toBe(named('Change username'));
  expect(setUsername).not.toHaveBeenCalled();
});
