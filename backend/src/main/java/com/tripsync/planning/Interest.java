package com.tripsync.planning;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * The interests a traveller may choose (at most five at once), each a fixed list of the provider's documented
 * categories and the kind of activity a place of it becomes. A closed table in code: what a client sends selects an
 * interest, never a category string. The order is the order of the table: a place that fits two chosen interests
 * stays with the first.
 *
 * <p>Religious buildings arrive through {@code tourism.sights}; {@code religion.*} would return every local place of
 * worship, so it is not used. Zoos, theme parks and sport have no interest.
 */
public enum Interest {
    LANDMARKS("SIGHTSEEING", "tourism.sights", "tourism.attraction.viewpoint", "heritage.unesco"),
    MUSEUMS("SIGHTSEEING", "entertainment.museum", "entertainment.culture.gallery", "entertainment.culture.arts_centre"),
    FOOD("FOOD_AND_DRINK", "catering.restaurant", "catering.cafe", "commercial.marketplace"),
    NATURE("NATURE", "leisure.park", "leisure.park.garden", "natural.protected_area", "beach"),
    SHOPPING("SHOPPING", "commercial.marketplace", "commercial.shopping_mall", "commercial.department_store",
            "commercial.gift_and_souvenir"),
    NIGHTLIFE("NIGHTLIFE", "catering.bar", "catering.pub", "adult.nightclub");

    private static final String MARKETPLACE = "commercial.marketplace";

    private final String activityCategory;
    private final List<String> categories;

    Interest(String activityCategory, String... categories) {
        this.activityCategory = activityCategory;
        this.categories = List.of(categories);
    }

    /** The name of the activity category a place of this interest becomes. */
    public String activityCategory() {
        return activityCategory;
    }

    /** The provider's category keys of this interest. */
    public List<String> categories() {
        return categories;
    }

    /**
     * The categories to ask for when {@code chosen} are chosen: the marketplace belongs to Food when both Food and
     * Shopping are, so Shopping does not ask for it again.
     */
    public List<String> categoriesAmong(Set<Interest> chosen) {
        if (this == SHOPPING && chosen.contains(FOOD)) {
            List<String> without = new ArrayList<>(categories);
            without.remove(MARKETPLACE);
            return List.copyOf(without);
        }
        return categories;
    }

    /** The wire name, as a client would send it. */
    public String wireName() {
        return name().toLowerCase(java.util.Locale.ROOT);
    }
}
