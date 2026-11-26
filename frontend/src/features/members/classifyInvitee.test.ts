import { classifyInvitee } from './classifyInvitee';

describe('classifyInvitee', () => {
  it.each([
    ['person@example.com', 'person@example.com'],
    ['  New.Person@Example.com  ', 'New.Person@Example.com'],
    ['a+tag@sub.example.pt', 'a+tag@sub.example.pt'],
    ['guerra.22@mail.co', 'guerra.22@mail.co'],
  ])('%p is an email', (raw, email) => {
    expect(classifyInvitee(raw)).toStrictEqual({ email });
  });

  it.each([
    ['guerra22', 'guerra22'],
    ['@guerra22', '@guerra22'],
    ['guerra.22', 'guerra.22'],
    ['  @Guerra_22  ', '@Guerra_22'],
    // "@" followed by dots is a username, not an email: there is nothing before the "@".
    ['@john.doe', '@john.doe'],
    // Shaped like one: whether it is a valid username is for the server to say.
    ['ab', 'ab'],
    ['bo.example.com', 'bo.example.com'],
  ])('%p is a username, sent as typed', (raw, username) => {
    expect(classifyInvitee(raw)).toStrictEqual({ username });
  });

  it.each([
    '',
    '   ',
    '@',
    'person@',
    'person@example',
    'person@@example.com',
    '@@guerra22',
    'person@example.com@',
    'a b',
    '@ guerra22',
    'guerra-22',
    'person+tag',
    'josé',
    'Bo <bo@example.com>',
    `${'a'.repeat(250)}@example.com`,
  ])('%p is neither', (raw) => {
    expect(classifyInvitee(raw)).toBeNull();
  });
});
