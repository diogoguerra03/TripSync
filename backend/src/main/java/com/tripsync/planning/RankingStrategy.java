package com.tripsync.planning;

/**
 * The tunable numbers of the deterministic candidate ranking. A strategy is data: no randomness, no clock, no provider
 * call. {@link #DEFAULT} is what the application uses; the others exist so that the offline evaluation can compare them
 * on the same saved answers.
 *
 * <p>None of these numbers measures popularity. {@code wikipediaBonus}, {@code heritageBonus} and {@code websiteBonus}
 * reward only that the provider holds more documentation about a place, and they are kept small next to the category
 * weights (1 to 3).
 *
 * <p>{@link #DEFAULT} ({@code significance-2}, Phase 12.3C.1H) was set from these principles before its effect was
 * measured, and not adjusted afterwards:
 * <ul>
 *   <li>nearness only orders places of like significance: its whole range (0.3) is less than one step between category
 *       weights (0.5), so a documented sight across the city is not lost to an undocumented one next to the centre;</li>
 *   <li>a heritage designation is documented significance, not a tie-breaker: 0.4, still under one category step;</li>
 *   <li>documentation breadth (sitelinks) is the only graded signal: at most 1.5, log scaled and full at 100 pages, so
 *       it cannot grow without bound. It is NOT verified popularity.</li>
 * </ul>
 *
 * @param name              a label for reports
 * @param distanceWeight    the most the nearness to the centre can add (it halves at a quarter of the radius)
 * @param demoteMinor       whether memorials and artworks without a sign of significance count as {@code minorWeight}
 * @param minorWeight       the category weight of such a place (a plaque, a small statue)
 * @param wikipediaBonus    added for a Wikipedia or Wikidata link
 * @param heritageBonus     added for a heritage listing
 * @param websiteBonus      added for a listed website
 * @param cellShare         the most of an interest's share one square of the area (a quarter of the radius wide) may
 *                          supply first; 1 or more switches the rule off
 * @param sitelinkWeight    the most the Wikimedia page count of a Wikidata place can add (log scaled, full at 100 pages):
 *                          documentation breadth, NOT popularity; a place without the count (every Geoapify place) gets 0
 */
public record RankingStrategy(String name, double distanceWeight, boolean demoteMinor, double minorWeight,
        double wikipediaBonus, double heritageBonus, double websiteBonus, double cellShare, double sitelinkWeight) {

    /** A strategy without the sitelink term (the strategies of the offline comparison). */
    public RankingStrategy(String name, double distanceWeight, boolean demoteMinor, double minorWeight,
            double wikipediaBonus, double heritageBonus, double websiteBonus, double cellShare) {
        this(name, distanceWeight, demoteMinor, minorWeight, wikipediaBonus, heritageBonus, websiteBonus, cellShare, 0);
    }

    /** The ranking of Phase 12.3B: categories and nearness only. */
    public static final RankingStrategy BASELINE = new RankingStrategy("baseline", 2.0, false, 0, 0, 0, 0, 1.0);

    /** The ranking of Phases 12.3C.1B to 1G, kept for the offline comparison. */
    public static final RankingStrategy SELECTED_V1 = new RankingStrategy("selected", 1.0, true, 0.6, 0.15, 0.1, 0.05,
            0.5, 1.0);

    /** What the application uses. */
    public static final RankingStrategy DEFAULT = new RankingStrategy("significance-2", 0.3, true, 0.6, 0.15, 0.4, 0.05,
            0.5, 1.5);

    public RankingStrategy {
        if (distanceWeight < 0 || minorWeight < 0 || wikipediaBonus < 0 || heritageBonus < 0 || websiteBonus < 0
                || sitelinkWeight < 0 || cellShare <= 0 || !Double.isFinite(distanceWeight + minorWeight + wikipediaBonus
                + heritageBonus + websiteBonus + cellShare + sitelinkWeight)) {
            throw new IllegalArgumentException("Invalid ranking strategy");
        }
    }
}
