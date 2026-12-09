import { Badge, type BadgeTone } from '@/components/Badge';

type StatusChipProps<T extends string> = {
  /** The subject's current state. */
  status: T;
  /** The state everything is in unless something happened: it is not worth a chip. */
  defaultStatus: T;
  label: string;
  tone?: BadgeTone;
};

/**
 * A badge for a state that is not the default one. A default state (an Upcoming trip, a Member)
 * is what the reader expects, and saying it on every row is noise: it draws nothing.
 *
 * Whatever the state means to someone who cannot see the chip must be said some other way (the
 * accessible name of the row, for instance); a chip is never the only carrier of information.
 */
export function StatusChip<T extends string>({
  status,
  defaultStatus,
  label,
  tone = 'neutral',
}: StatusChipProps<T>) {
  if (status === defaultStatus) return null;
  return <Badge label={label} tone={tone} />;
}
