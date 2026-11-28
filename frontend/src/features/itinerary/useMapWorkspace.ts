import { useState } from 'react';

import type { ActivityDto } from '@/api/activities';
import { deriveMapContent, type MapEntry, type MapScope } from '@/features/maps/markers';

type State = {
  /** The account and trip these choices belong to. */
  owner: string;
  scope: MapScope;
  selectedId: string | null;
  /** The marker that stands for several activities and is asking which one. */
  openKey: string | null;
  /** Choices made outside the map: each brings the selection into view, even the same one. */
  requests: number;
  /** Presses of "Show all places": each frames the map again. */
  refits: number;
};

const start = (owner: string): State => ({
  owner,
  scope: 'day',
  selectedId: null,
  openKey: null,
  requests: 0,
  refits: 0,
});

/**
 * What the list and the map of an itinerary share: the map's scope, the selected activity and the
 * markers derived from the activities already loaded. It outlives a switch between List and Map
 * and between layouts, and is forgotten for another account or trip. Nothing of it is in the URL.
 */
export function useMapWorkspace(
  owner: string,
  activities: readonly ActivityDto[] | undefined,
  dates: { startDate: string; endDate: string },
  day: string | null,
) {
  const [state, setState] = useState(() => start(owner));
  if (state.owner !== owner) setState(start(owner));
  const { scope, requests, refits } = state;
  const content = deriveMapContent(activities ?? [], dates, scope, day);
  const selected = content.entries.find((e) => e.activityId === state.selectedId) ?? null;
  const open = content.places.find((p) => p.key === state.openKey && p.entries.length > 1) ?? null;
  // What left the map is forgotten, so it cannot come back by itself. Not while still loading.
  if (activities && ((state.selectedId && !selected) || (state.openKey && !open))) {
    setState((now) => ({
      ...now,
      selectedId: selected ? now.selectedId : null,
      openKey: open ? now.openKey : null,
    }));
  }

  const change = (next: Partial<State>) => setState((now) => ({ ...now, ...next }));
  const choose = (activityId: string, next: Partial<State> = {}) =>
    setState((now) => ({
      ...now,
      ...next,
      selectedId: activityId,
      requests: now.requests + 1,
    }));

  return {
    scope,
    content,
    selected,
    open,
    requests,
    /** The camera is fitted when this changes. */
    fitKey: `${scope}:${scope === 'day' ? day : ''}:${refits}`,
    setScope: (next: MapScope) => change({ scope: next }),
    showAll: () => setState((now) => ({ ...now, refits: now.refits + 1 })),
    /** An activity chosen in the map's own lists. */
    choose: (entry: MapEntry) => choose(entry.activityId),
    /**
     * "Show on map" from a card. An activity outside what the map shows (unscheduled, another day,
     * outside the dates) widens it to the whole trip.
     */
    show(activityId: string) {
      const shown = content.entries.some((e) => e.activityId === activityId);
      choose(activityId, { openKey: null, ...(shown ? null : { scope: 'trip' }) });
    },
    /** A marker pressed. The entry it stands for, or null when it asks which one. */
    press(key: string): MapEntry | null {
      const place = content.places.find((p) => p.key === key);
      if (!place) return null;
      if (place.entries.length > 1) {
        change({ openKey: key });
        return null;
      }
      change({ openKey: null, selectedId: place.entries[0].activityId });
      return place.entries[0];
    },
    closeList: () => change({ openKey: null }),
    clear: () => change({ selectedId: null }),
  };
}

export type MapWorkspace = ReturnType<typeof useMapWorkspace>;
