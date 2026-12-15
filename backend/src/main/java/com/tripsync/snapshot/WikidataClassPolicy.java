package com.tripsync.snapshot;

import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Which Wikidata items a destination snapshot keeps, and the one SPARQL template that asks for them. The policy is DATA
 * and is versioned: a snapshot records {@link #VERSION} and {@link #QUERY_VERSION}, so a changed list is never confused
 * with an older one.
 *
 * <p><b>The rule</b> (written before, and independently of, any evaluation reference list): include the GENERIC classes of
 * places a visitor can walk up to and see, named at the level of the kind of place and across cultures and religions,
 * never a destination, an item or a landmark; exclude the generic classes that are not such a place. Items are matched
 * through {@code instance of} then any number of {@code subclass of} steps ({@code wdt:P31/wdt:P279*}), so a subclass of a
 * listed class (a Buddhist temple is a temple) is also found. There is NO hardcoded landmark, destination or reference
 * entry, here or anywhere in production retrieval. Whether a class is the real cause of any recall shortfall is not
 * assumed: the list is judged by the acceptance run on references it was not tuned on.
 *
 * <p>Every identifier was read on its own Wikidata item page (the label and description matched the intended kind) on
 * 2026-12-09, see the {@code docs/} validation notes. One earlier guess was wrong and caught by that check (Q160742 is
 * "abbey", not a Buddhist temple; Q93352 is "coast", not an arch), so a QID is never written from memory.
 *
 * <p>World Heritage status is NOT a way in on its own: such an item is kept only when it is also an instance of a listed
 * class. That drops aggregate entries (a serial listing such as "Historic Monuments of ..." is an instance of
 * "World Heritage Site" only, with no single place to visit); the designation stays as a flag on the places that are kept.
 */
public final class WikidataClassPolicy {

    /** Bump when {@link #INCLUDED} or {@link #EXCLUDED} change. */
    public static final String VERSION = "wd-classes-2";
    /** Bump when {@link #query} changes. */
    public static final String QUERY_VERSION = "wd-sparql-2";

    /** A class: its QID and the label and description read on its Wikidata page (documentation, not used at run time). */
    public record Class(String qid, String label) {
    }

    /** Generic classes of places to visit. Order is documentation only (the query sorts nothing by it). */
    public static final List<Class> INCLUDED = List.of(
            new Class("Q33506", "museum"),
            new Class("Q570116", "tourist attraction"),
            new Class("Q4989906", "monument"),
            new Class("Q1081138", "historic site"),
            new Class("Q839954", "archaeological site"),
            new Class("Q23413", "castle"),
            new Class("Q16560", "palace"),
            new Class("Q57821", "fortification"),
            new Class("Q24398318", "religious building"),
            new Class("Q1370598", "structure of worship"),
            new Class("Q16970", "church building"),
            new Class("Q2977", "cathedral"),
            new Class("Q163687", "basilica"),
            new Class("Q44613", "monastery"),
            new Class("Q160742", "abbey"),
            new Class("Q44539", "temple"),
            new Class("Q5393308", "Buddhist temple"),
            new Class("Q845945", "Shinto shrine"),
            new Class("Q842402", "Hindu temple"),
            new Class("Q697295", "shrine"),
            new Class("Q32815", "mosque"),
            new Class("Q34627", "synagogue"),
            new Class("Q174782", "square"),
            new Class("Q1107656", "garden"),
            new Class("Q12518", "tower"));

    /**
     * Generic classes that are not a place to visit as a landmark or museum: lodging, administration, settlements and
     * their ancient records, utilities and transport stops, and the attractions the provider covers better (animals).
     * An item that is an instance of one of these (or a subclass) is left out even when it is also an included class.
     */
    public static final List<Class> EXCLUDED = List.of(
            new Class("Q27686", "hotel"),
            new Class("Q56061", "administrative territorial entity"),
            new Class("Q486972", "human settlement"),
            new Class("Q15661340", "ancient city"),
            new Class("Q159719", "power station"),
            new Class("Q55488", "railway station"),
            new Class("Q43501", "zoo"),
            new Class("Q2281788", "public aquarium"));

    /** The museum class: an item of it is a museum, any other kept item a landmark. */
    public static final String MUSEUM = "Q33506";

    /**
     * The included classes that name a sight in its own right (a building, a ruin, a square, a garden), as opposed to a
     * museum or the catch-all "tourist attraction" (which many museums carry and says nothing more). A museum that is also
     * one of these is eligible as a landmark too (a castle that holds a museum). Every other museum is a museum only.
     */
    public static final List<Class> LANDMARK_CLASSES = INCLUDED.stream()
            .filter(c -> !c.qid().equals("Q33506") && !c.qid().equals("Q570116")).toList();

    private static final Pattern QID = Pattern.compile("Q[1-9][0-9]{0,15}");
    private static final Pattern LANGUAGE = Pattern.compile("[a-z]{2,3}(-[a-z0-9]{2,8})?");
    public static final int MAX_LANGUAGES = 6;

    private WikidataClassPolicy() {
    }

    /** Whether the text is a plain language tag as the labels of Wikidata use ({@code en}, {@code pt}, {@code zh-hans}). */
    public static boolean validLanguage(String tag) {
        return tag != null && LANGUAGE.matcher(tag).matches();
    }

    /** The query for one destination. Every inserted value is a validated number, QID or language tag. */
    public static String query(double latitude, double longitude, int radiusMeters, List<String> languages, int limit) {
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180
                || radiusMeters < 1 || radiusMeters > 50_000 || limit < 1 || limit > 5000 || languages.isEmpty()
                || languages.size() > MAX_LANGUAGES || !languages.stream().allMatch(WikidataClassPolicy::validLanguage)) {
            throw new IllegalArgumentException("Invalid snapshot query");
        }
        StringBuilder labels = new StringBuilder();
        StringBuilder variables = new StringBuilder();
        for (int i = 0; i < languages.size(); i++) {
            variables.append(" ?l").append(i);
            labels.append("  OPTIONAL { ?item rdfs:label ?l").append(i).append(" . FILTER(LANG(?l").append(i).append(") = \"")
                    .append(languages.get(i)).append("\") }\n");
        }
        return "PREFIX geo: <http://www.opengis.net/ont/geosparql#>\n"
                + "PREFIX geof: <http://www.opengis.net/def/function/geosparql/>\n"
                + "PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>\n"
                + "SELECT ?item ?loc ?sitelinks ?museum ?landmarkClass ?heritage ?unesco" + variables + " ?lmul WHERE {\n"
                + "  {\n"
                + "    SELECT DISTINCT ?item ?loc ?dist WHERE {\n"
                + "      VALUES ?class { " + list(INCLUDED) + " }\n"
                + "      ?item wdt:P31/wdt:P279* ?class .\n"
                + "      ?item wdt:P625 ?loc .\n"
                + "      BIND(\"POINT(" + number(longitude) + " " + number(latitude) + ")\"^^geo:wktLiteral AS ?centre)\n"
                + "      BIND(geof:distance(?centre, ?loc) AS ?dist)\n"
                + "      FILTER(?dist <= xsd:decimal(\"" + number(radiusMeters / 1000.0) + "\"))\n"
                + "    }\n"
                + "  }\n"
                + "  BIND(EXISTS { VALUES ?excluded { " + list(EXCLUDED) + " } ?item wdt:P31/wdt:P279* ?excluded } AS ?isExcluded)\n"
                + "  FILTER(!?isExcluded)\n"
                + "  OPTIONAL { ?item wikibase:sitelinks ?sitelinks . }\n"
                + "  BIND(EXISTS { ?item wdt:P31/wdt:P279* wd:" + MUSEUM + " } AS ?museum)\n"
                + "  BIND(EXISTS { VALUES ?kind { " + list(LANDMARK_CLASSES) + " } ?item wdt:P31/wdt:P279* ?kind } AS ?landmarkClass)\n"
                + "  BIND(EXISTS { ?item wdt:P1435 ?designation } AS ?heritage)\n"
                + "  BIND(EXISTS { ?item wdt:P757 ?worldHeritageId } AS ?unesco)\n"
                + labels
                // "mul" is Wikidata's default label for every language: some items have no per-language label at all.
                + "  OPTIONAL { ?item rdfs:label ?lmul . FILTER(LANG(?lmul) = \"mul\") }\n"
                + "}\n"
                + "ORDER BY DESC(?sitelinks) ?item\n"
                + "LIMIT " + limit + "\n";
    }

    private static String list(List<Class> classes) {
        StringBuilder out = new StringBuilder();
        for (Class c : classes) {
            if (!QID.matcher(c.qid()).matches()) {
                throw new IllegalStateException("Invalid class identifier");
            }
            out.append(out.length() == 0 ? "" : " ").append("wd:").append(c.qid());
        }
        return out.toString();
    }

    /** A plain decimal number (never an exponent or a locale comma). */
    private static String number(double value) {
        return new java.math.BigDecimal(value).setScale(7, java.math.RoundingMode.HALF_UP).stripTrailingZeros().toPlainString()
                .toLowerCase(Locale.ROOT);
    }
}
