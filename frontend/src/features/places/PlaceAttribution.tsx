import { StyleSheet, View } from 'react-native';

import { ExternalLink } from '@/components/ExternalLink';
import { Text } from '@/components/Text';
import { spacing } from '@/theme';

type Credit = { text: string; url?: string };

const GEOAPIFY = { text: 'Powered by Geoapify', url: 'https://www.geoapify.com/' };
const OSM_URL = 'https://www.openstreetmap.org/copyright';
const OSM_START = '© OpenStreetMap';
const GEONAMES_URL = 'https://www.geonames.org/';
const WIKIDATA_URL = 'https://www.wikidata.org/';
const WIKIDATA_START = 'Wikidata';

/**
 * The credits of SAVED locations, from the attribution stored with each. The provider's own credit
 * and OpenStreetMap's are always required; a stored text is shown as it is, linked only where its
 * source is a known one (GeoNames, Wikidata). No address is ever made up from stored text.
 */
export function savedCredits(attributions: (string | null)[]): Credit[] {
  const stored = [...new Set(attributions.filter((a): a is string => !!a))];
  // Locations saved without a credit are the provider's (the default); only places that are ALL from Wikidata leave
  // the provider's and OpenStreetMap's credits out, because none of their data came from either.
  const wikidataOnly =
    stored.length > 0 && attributions.every((a) => a !== null && a.startsWith(WIKIDATA_START));
  const osm = stored.filter((a) => a.startsWith(OSM_START));
  const providers: Credit[] = wikidataOnly
    ? []
    : [
        GEOAPIFY,
        ...(osm.length > 0 ? osm : [`${OSM_START} contributors`]).map((text) => ({
          text,
          url: OSM_URL,
        })),
      ];
  return [
    ...providers,
    ...stored
      .filter((a) => wikidataOnly || !a.startsWith(OSM_START))
      .map((text) =>
        text.startsWith('GeoNames')
          ? { text, url: GEONAMES_URL }
          : text.startsWith(WIKIDATA_START)
            ? { text, url: WIKIDATA_URL }
            : { text },
      ),
  ];
}

/** A compact, always visible line of credits. Texts are rendered as text, never as markup. */
export function PlaceAttribution({
  credits,
  label,
  touch = false,
}: {
  credits: Credit[];
  label?: string;
  /** Links tall enough to press with a finger (a dialog that must meet the 44 dp rule). */
  touch?: boolean;
}) {
  return (
    <View style={[styles.line, touch && styles.touchLine]}>
      {label ? (
        <Text variant="caption" color="muted">
          {label}
        </Text>
      ) : null}
      {credits.map(({ text, url }) =>
        url ? (
          <ExternalLink key={text} url={url} touch={touch}>
            {text}
          </ExternalLink>
        ) : (
          <Text key={text} variant="caption" color="muted">
            {text}
          </Text>
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.md,
    rowGap: spacing.xs,
  },
  // Each link is 44 dp tall (its padding), so the line pulls in over the space round it instead of
  // adding to it: the targets stay whole while the page does not look gappy.
  touchLine: { rowGap: 0, marginVertical: -spacing.sm },
});
