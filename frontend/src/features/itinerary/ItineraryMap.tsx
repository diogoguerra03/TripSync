import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type ViewProps } from 'react-native';

import type { ActivityDto } from '@/api/activities';
import { ROUTE_MODES, type RouteMode } from '@/api/routes';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { ChipGroup } from '@/components/ChipGroup';
import { Text } from '@/components/Text';
import type { MapEntry } from '@/features/maps/markers';
import { TripMap } from '@/features/maps/TripMap';
import { PlaceAttribution } from '@/features/places/PlaceAttribution';
import { formatShortDate } from '@/features/trips/format';
import { colors, MIN_TOUCH, radii, spacing } from '@/theme';

import { CATEGORY, distinctLocation, STATUS_LABEL } from './labels';
import { emptyMessage } from './mapEmpty';
import { MODE_LABEL } from './routeLogic';
import type { DayRoutes } from './useDayRoutes';
import type { MapWorkspace } from './useMapWorkspace';

type ItineraryMapProps = Pick<ViewProps, 'role' | 'id' | 'aria-labelledby'> & {
  map: MapWorkspace;
  /** The routes of the day the itinerary is showing. */
  routes?: DayRoutes;
  activities: readonly ActivityDto[];
  /** The day the itinerary is showing. */
  day: string | null;
  /** The map is on screen, on the page in use. */
  visible: boolean;
  height: number;
  /** The list is not beside the map: say what is selected, and offer to edit it. */
  summary: boolean;
  /** An activity chosen on the map, by a marker or in the map's lists. */
  onPicked: (entry: MapEntry) => void;
  onEdit: (activityId: string) => void;
  /** Counts the requests to bring the keyboard here (the view was switched to the map). */
  focusRequest: number;
};

const date = (iso: string | null) => (iso ? (formatShortDate(iso) ?? iso) : '');

/** Where an entry is in the itinerary, in words; nothing for the day being shown. */
function context(entry: MapEntry, day: string | null): string {
  const parts = [
    entry.when === 'unscheduled'
      ? 'Unscheduled'
      : entry.when === 'outside'
        ? `Outside the trip dates, ${date(entry.date)}`
        : entry.date !== day
          ? date(entry.date)
          : '',
    entry.completed ? 'Completed' : '',
    entry.locationName ?? '',
  ];
  return parts.filter(Boolean).join(' · ');
}

const NO_LINES: DayRoutes['lines'] = [];

const LINE_LOOK = { WALK: 'dashed', DRIVE: 'solid' } as const;

/** A sample of each kind of line on the map, with its name. */
function Legend({ modes }: { modes: readonly RouteMode[] }) {
  const spoken = modes
    .map((mode) => `${LINE_LOOK[mode]} line is ${MODE_LABEL[mode].toLowerCase()}`)
    .join(', ');
  return (
    <View role="group" aria-label={`Route lines: ${spoken}`} style={styles.legend}>
      {modes.map((mode) => (
        <View key={mode} style={styles.key}>
          <View aria-hidden style={styles.sample}>
            {(mode === 'WALK' ? [0, 1, 2] : [0]).map((dash) => (
              <View key={dash} style={[styles.stroke, mode === 'WALK' && styles.onFoot]} />
            ))}
          </View>
          <Text variant="caption" color="muted">
            {MODE_LABEL[mode]}
          </Text>
        </View>
      ))}
    </View>
  );
}

/**
 * What the map says about the routes: how to read the lines and who they are credited to, or why
 * there are none. Only the calculated day has lines, never the whole trip.
 */
function RouteNote({ routes, dayShown }: { routes: DayRoutes; dayShown: boolean }) {
  const { state, view, lines } = routes;
  // With nothing left to travel between there is no button to point at, and nothing to say.
  if (!state.shown || !state.result || view.legs.length === 0) return null;
  const note = !dayShown
    ? 'Route lines show the selected day only.'
    : view.stale
      ? 'Routes out of date. Update them in the list.'
      : view.modeChanged
        ? 'Some routes out of date. Update them in the list.'
        : routes.expired
          ? 'Routes over 24 hours old. Update them in the list.'
          : null;
  const drawn = dayShown && lines.length > 0;
  return (
    <View style={styles.routes}>
      {note ? (
        <Text variant="caption" color="muted">
          {note}
        </Text>
      ) : null}
      {drawn ? (
        <>
          <Legend modes={ROUTE_MODES.filter((mode) => lines.some((l) => l.mode === mode))} />
          <PlaceAttribution touch label="Routes:" credits={state.result.response.attribution} />
        </>
      ) : null}
    </View>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The selected activity, in short. Everything else about it is in the list. */
function Summary({
  entry,
  activity,
  onEdit,
  onClear,
}: {
  entry: MapEntry;
  activity: ActivityDto;
  onEdit: () => void;
  onClear: () => void;
}) {
  const when =
    entry.when === 'unscheduled'
      ? 'Unscheduled'
      : entry.when === 'outside'
        ? `Outside the trip dates, ${date(entry.date)}`
        : date(entry.date);
  const location = distinctLocation(activity.title, activity.locationName);
  const time = activity.startTime
    ? `${activity.startTime}${activity.endTime ? ` – ${activity.endTime}` : ''}`
    : '';
  return (
    <View role="group" aria-label="Selected activity" style={styles.summary}>
      <Text variant="label">{`${entry.number}. ${activity.title}`}</Text>
      {location ? <Text variant="caption">{location}</Text> : null}
      <Text variant="caption" color="muted">
        {[CATEGORY[activity.category].label, when, time, STATUS_LABEL[activity.status]]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <View style={styles.actions}>
        <Button
          label="Edit"
          accessibilityLabel={`Edit ${activity.title}`}
          variant="secondary"
          onPress={onEdit}
        />
        <Button label="Clear selection" variant="ghost" onPress={onClear} />
      </View>
    </View>
  );
}

/**
 * The map of the itinerary with its scope. The map's places are also offered as a list that is shown
 * when asked for: the way to them by keyboard and screen reader, and when no map can be drawn.
 */
export function ItineraryMap({
  map,
  routes,
  activities,
  day,
  visible,
  height,
  summary,
  onPicked,
  onEdit,
  focusRequest,
  ...panel
}: ItineraryMapProps) {
  const { content, selected, open, scope } = map;
  const [listing, setListing] = useState(false);
  const web = Platform.OS === 'web';
  const root = useRef<ComponentRef<typeof View>>(null);
  const chooser = useRef<ComponentRef<typeof View>>(null);
  const listButton = useRef<ComponentRef<typeof View>>(null);
  const activity = selected ? activities.find((a) => a.id === selected.activityId) : undefined;
  const listed = listing && content.entries.length > 0 && !open;

  // Web: switching to the map takes the keyboard (and the page) to it.
  useEffect(() => {
    if (focusRequest <= 0 || Platform.OS !== 'web') return;
    const node = root.current as unknown as
      (Element & { focus: (options: { preventScroll: boolean }) => void }) | null;
    node?.focus({ preventScroll: true });
    node?.scrollIntoView?.({ block: 'start' });
  }, [focusRequest]);

  // Web: the list of a shared marker appears below the map, so the keyboard is taken to it.
  const openKey = open?.key ?? null;
  useEffect(() => {
    if (openKey !== null && Platform.OS === 'web') chooser.current?.focus();
  }, [openKey]);

  function choose(entry: MapEntry) {
    map.choose(entry);
    onPicked(entry);
    if (listing) {
      // The row goes with its list: the focus returns to the button that opened it.
      if (web) listButton.current?.focus();
      setListing(false);
    }
  }

  function press(key: string) {
    const entry = map.press(key);
    if (entry) onPicked(entry);
    // A marker that asks which one takes the place of the list of everything.
    else setListing(false);
  }

  function closeChooser() {
    if (web) listButton.current?.focus();
    map.closeList();
  }

  const row = (entry: MapEntry) => {
    const on = entry.activityId === selected?.activityId;
    const detail = context(entry, day);
    return (
      <Pressable
        key={entry.activityId}
        role="button"
        accessibilityRole="button"
        accessibilityLabel={`Select ${entry.number}. ${entry.title}${detail ? `, ${detail}` : ''}`}
        accessibilityState={{ selected: on }}
        aria-pressed={on}
        onPress={() => choose(entry)}
        style={({ pressed }) => [styles.row, (on || pressed) && styles.rowSelected]}
      >
        <Text variant="label" color={entry.completed ? 'muted' : 'primary'} style={styles.number}>
          {entry.number}
        </Text>
        <View style={styles.text}>
          <Text variant="label" color={entry.completed ? 'muted' : 'text'}>
            {entry.title}
          </Text>
          {detail ? (
            <Text variant="caption" color="muted">
              {detail}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  };

  const shown = scope === 'day' && day ? date(day) : 'the whole trip';

  return (
    <View ref={root} tabIndex={-1} style={styles.root} {...panel}>
      {/* On its own (phones) the map is the page: no box around it. The same element either way,
          so a change of layout never makes the map again. */}
      <Card padding="dense" style={[styles.panel, summary && styles.flat]}>
        <ChipGroup
          label="Map shows"
          kind="segmented"
          value={scope}
          onChange={map.setScope}
          options={[
            { value: 'day', label: 'Selected day' },
            { value: 'trip', label: 'Whole trip' },
          ]}
        />
        <TripMap
          places={content.places}
          lines={scope === 'day' && routes ? routes.lines : NO_LINES}
          selectedId={selected?.activityId ?? null}
          selectionRequest={map.requests}
          onPressPlace={press}
          fitKey={map.fitKey}
          label={`Map of ${shown}`}
          emptyMessage={emptyMessage(content.withoutLocation, activities, scope, day)}
          visible={visible}
          height={height}
        />
        {routes ? <RouteNote routes={routes} dayShown={scope === 'day'} /> : null}
        <View role="status">
          {selected && !summary ? (
            <Text variant="caption">{`Selected: ${selected.number}. ${selected.title}`}</Text>
          ) : null}
        </View>
        {summary && selected && activity ? (
          <Summary
            entry={selected}
            activity={activity}
            onEdit={() => onEdit(activity.id)}
            onClear={() => {
              if (web) root.current?.focus();
              map.clear();
            }}
          />
        ) : null}
        {content.places.length > 0 ? (
          <View style={styles.actions}>
            <Button
              ref={listButton}
              label={`Activities on the map (${content.entries.length})`}
              variant="ghost"
              expanded={listed}
              onPress={() => {
                map.closeList();
                setListing(!listed);
              }}
            />
            <Button label="Show all places" variant="ghost" onPress={map.showAll} />
          </View>
        ) : null}
        {open ? (
          <View
            ref={chooser}
            tabIndex={-1}
            role="group"
            aria-label="Activities at this place"
            style={styles.list}
          >
            <Text variant="label">{`${open.entries.length} activities at this place`}</Text>
            <ScrollView style={styles.scroller} nestedScrollEnabled>
              <View style={styles.list}>{open.entries.map(row)}</View>
            </ScrollView>
            <View style={styles.actions}>
              <Button label="Close list" variant="ghost" onPress={closeChooser} />
            </View>
          </View>
        ) : null}
        {listed ? (
          // Bounded, so that hundreds of activities never push the map away.
          <ScrollView style={styles.scroller} nestedScrollEnabled>
            <View role="group" aria-label="Places on the map" style={styles.list}>
              {content.entries.map(row)}
            </View>
          </ScrollView>
        ) : null}
        {content.withoutLocation > 0 ? (
          <Text variant="caption" color="muted">
            {`${count(content.withoutLocation, 'activity has', 'activities have')} no map location.`}
          </Text>
        ) : null}
        {content.beyondMap > 0 ? (
          <Text variant="caption" color="muted">
            {`${count(content.beyondMap, 'location is', 'locations are')} too close to a pole to draw on this map.`}
          </Text>
        ) : null}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  routes: { gap: spacing.xs },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg },
  key: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sample: { flexDirection: 'row', gap: 3, width: 24 },
  // The colours of the lines themselves (`routeLayers`).
  stroke: { flex: 1, height: 3, backgroundColor: colors.primary },
  onFoot: { backgroundColor: colors.primaryPressed },
  root: { borderRadius: radii.lg },
  panel: { gap: spacing.md },
  flat: {
    padding: 0,
    gap: spacing.sm,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
    boxShadow: 'none',
    overflow: 'visible',
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  list: { gap: spacing.xs },
  scroller: { maxHeight: 240 },
  summary: {
    gap: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radii.md,
    cursor: 'pointer',
  },
  rowSelected: { backgroundColor: colors.primarySoft },
  number: { minWidth: 20, textAlign: 'center' },
  text: { flex: 1, minWidth: 0 },
});
