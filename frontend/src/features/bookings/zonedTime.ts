/**
 * What a local date and time in an IANA zone is as an instant, by the device's own zone data
 * (`Intl`). Mirrors the server's reading (`BookingRules`): a time the clocks skip or repeat is not
 * one instant. The server stays the authority: where the device cannot tell, the answer is null.
 */
export type ZonedInstant = { kind: 'instant'; at: number } | { kind: 'gap' } | { kind: 'overlap' };

const DAY = 86_400_000;

function formatter(zone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** How far the zone's clocks are ahead of UTC at this instant, in milliseconds. */
function offsetAt(format: Intl.DateTimeFormat, at: number): number {
  const parts: Record<string, number> = {};
  for (const { type, value } of format.formatToParts(new Date(at))) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  const { year, month, day, hour, minute, second } = parts;
  // Some engines write midnight as 24 whatever `hourCycle` says.
  return Date.UTC(year, month - 1, day, hour % 24, minute, second) - at;
}

/** `date` is a real YYYY-MM-DD from 1900 on, `time` a HH:mm. */
export function zonedInstant(date: string, time: string, zone: string): ZonedInstant | null {
  try {
    const [y, m, d] = date.split('-').map(Number);
    const [h, min] = time.split(':').map(Number);
    const local = Date.UTC(y, m - 1, d, h, min);
    const format = formatter(zone);
    // The offsets in force around that day; a change of clocks lies between them.
    const offsets = new Set([offsetAt(format, local - DAY), offsetAt(format, local + DAY)]);
    const found = new Set<number>();
    for (const offset of offsets) {
      const at = local - offset;
      if (offsetAt(format, at) === offset) found.add(at);
    }
    if (Number.isNaN(local)) return null;
    if (found.size === 0) return { kind: 'gap' };
    if (found.size > 1) return { kind: 'overlap' };
    return { kind: 'instant', at: [...found][0] };
  } catch {
    return null;
  }
}
