import { AREAS, createParser, interpret, MAX_BUFFERED } from './protocol';

function parse(...chunks: string[]) {
  const events: [string, string][] = [];
  const parser = createParser((event, data) => events.push([event, data]));
  chunks.forEach((chunk) => parser.push(chunk));
  return events;
}

const STREAM = 'event: ready\ndata: {}\n\n:hb\n\nevent: change\ndata: {"areas":["trip"]}\n\n';
const EVENTS = [
  ['ready', '{}'],
  ['change', '{"areas":["trip"]}'],
];

describe('createParser', () => {
  it.each([
    ['LF', '\n'],
    ['CRLF', '\r\n'],
    ['CR', '\r'],
  ])('reads several messages and comments with %s line ends', (_name, end) => {
    expect(parse(STREAM.replace(/\n/g, end))).toEqual(EVENTS);
  });

  it.each(['\n', '\r\n', '\r'])('gives the same events however the text is cut (%j)', (end) => {
    const text = STREAM.replace(/\n/g, end);
    for (let at = 0; at <= text.length; at++) {
      expect(parse(text.slice(0, at), text.slice(at))).toEqual(EVENTS);
    }
    expect(parse(...text)).toEqual(EVENTS);
  });

  it('reads the exact form Spring writes, with no space after the colon', () => {
    expect(
      parse('event:ready\ndata:{}\n\n:hb\n\nevent:closed\ndata:{"reason":"lifetime"}\n\n'),
    ).toEqual([
      ['ready', '{}'],
      ['closed', '{"reason":"lifetime"}'],
    ]);
  });

  it('joins several data lines and ignores unknown fields', () => {
    expect(parse('id: 1\nretry: 5\nwhat\ndata: a\ndata:b\n\n')).toEqual([['message', 'a\nb']]);
  });

  it('delivers nothing until the blank line, and nothing for an event without data', () => {
    expect(parse('event: ready\ndata: {}\n')).toEqual([]);
    expect(parse('event: ready\n\ndata: x\n\n')).toEqual([['message', 'x']]);
  });

  it('refuses a line or an event that grows without end', () => {
    expect(() => parse('x'.repeat(MAX_BUFFERED + 1))).toThrow();
    expect(() => parse(`data: ${'x'.repeat(1000)}\n`.repeat(20))).toThrow();
  });

  it('does not count what was already delivered against the limit', () => {
    expect(parse(...Array<string>(100).fill(`data: ${'x'.repeat(1000)}\n\n`))).toHaveLength(100);
  });
});

describe('interpret', () => {
  it('reads the three messages of the server', () => {
    expect(interpret('ready', '{}')).toEqual({ type: 'ready' });
    expect(interpret('change', '{"areas":["finance","bookings"]}')).toEqual({
      type: 'change',
      areas: ['finance', 'bookings'],
    });
    expect(interpret('closed', '{"reason":"access_ended"}')).toEqual({
      type: 'closed',
      reason: 'access_ended',
    });
  });

  it.each(['', 'no json', 'null', '{}', '{"areas":"trip"}'])(
    'reads everything again for an unreadable change (%j)',
    (data) => {
      expect(interpret('change', data)).toEqual({ type: 'change', areas: [...AREAS] });
    },
  );

  it('ignores areas and events it does not know', () => {
    expect(interpret('change', '{"areas":["chat"]}')).toBeNull();
    expect(interpret('change', '{"areas":["chat","trip"]}')).toEqual({
      type: 'change',
      areas: ['trip'],
    });
    expect(interpret('presence', '{}')).toBeNull();
    expect(interpret('message', '{}')).toBeNull();
  });

  it.each(['{}', 'nonsense', '{"reason":"banned"}', '{"reason":7}'])(
    'never ends access for a close it does not understand (%j)',
    (data) => {
      expect(interpret('closed', data)).toEqual({ type: 'closed', reason: 'resync' });
    },
  );
});
