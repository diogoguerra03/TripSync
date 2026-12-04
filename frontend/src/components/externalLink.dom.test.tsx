/** Leaving the app on the web: the other page gets no way back and no referrer. */
import { mount, unmount } from '@/test/dom';

import { ExternalLink, openExternal } from './ExternalLink';

afterEach(async () => {
  await unmount();
  jest.restoreAllMocks();
});

it('is a real anchor that opens apart, without opener or referrer', async () => {
  await mount(<ExternalLink url="https://example.com/x">Credits</ExternalLink>);
  const link = document.querySelector('a')!;
  expect(link.getAttribute('href')).toBe('https://example.com/x');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

it('opens from a control in a new tab, without opener or referrer', () => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => null);
  openExternal('https://example.com/x');
  expect(open.mock.calls).toEqual([['https://example.com/x', '_blank', 'noopener,noreferrer']]);
});
