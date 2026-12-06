package com.tripsync.planning;

import com.tripsync.planning.CandidateRules.Pool;
import com.tripsync.planning.DestinationRules.Resolution;
import com.tripsync.places.CandidateProvider.DestinationMatch;
import com.tripsync.places.CandidateProvider.PlacesAnswer;
import com.tripsync.places.GeoapifyCandidates;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Offline replay of the raw answers saved by the Geoapify live validation: it runs the parser, the destination rules
 * and the ranking over them and writes a quality table. It makes no request and needs no key. Usage:
 * {@code CandidateReplay <raw-directory> <output.md>}. A program, not a test; not reachable from the application.
 */
public final class CandidateReplay {

    private static final Map<String, String[]> DESTINATIONS = Map.of(
            "lisbon", new String[] {"Lisbon", "PT"}, "porto", new String[] {"Porto", "PT"},
            "madrid", new String[] {"Madrid", "ES"}, "paris", new String[] {"Paris", "FR"},
            "rome", new String[] {"Rome", "IT"}, "kyoto", new String[] {"Kyoto", "JP"},
            "reykjavik", new String[] {"Reykjavik", "IS"}, "obidos", new String[] {"Obidos", "PT"});
    private static final List<Interest> INTERESTS = List.of(Interest.LANDMARKS, Interest.MUSEUMS, Interest.FOOD,
            Interest.NATURE);

    private CandidateReplay() {
    }

    public static void main(String[] args) throws Exception {
        if (args.length != 2) {
            System.err.println("usage: CandidateReplay <raw-directory> <output.md>");
            System.exit(2);
        }
        Path raw = Path.of(args[0]);
        StringBuilder out = new StringBuilder("# Candidate replay (offline)\n\n");
        out.append("| destination | resolution | interest | returned | usable | top 5 (name, distance band) |\n")
                .append("|---|---|---|---|---|---|\n");
        for (var entry : new java.util.TreeMap<>(DESTINATIONS).entrySet()) {
            Path geocoding = raw.resolve(entry.getKey() + "-geocoding.json");
            if (!Files.exists(geocoding)) {
                continue;
            }
            String city = entry.getValue()[0];
            String country = entry.getValue()[1];
            List<DestinationMatch> matches = GeoapifyCandidates.destinations(Files.readAllBytes(geocoding));
            Resolution resolution = DestinationRules.resolve(city, country, matches);
            if (!(resolution instanceof Resolution.Found found)) {
                out.append("| ").append(entry.getKey()).append(" | ").append(resolution.getClass().getSimpleName())
                        .append(" | | | | |\n");
                continue;
            }
            List<Pool> pools = new ArrayList<>();
            for (Interest interest : INTERESTS) {
                Path file = raw.resolve(entry.getKey() + "-" + interest.wireName() + ".json");
                if (!Files.exists(file)) {
                    continue;
                }
                PlacesAnswer answer = GeoapifyCandidates.places(Files.readAllBytes(file));
                pools.add(new Pool(interest, answer.places()));
                var one = CandidateRules.select(List.of(new Pool(interest, answer.places())),
                        found.centre().latitude(), found.centre().longitude(), 8000, List.of(), 5);
                StringBuilder top = new StringBuilder();
                one.set().candidates().forEach(c -> top.append(c.name().replace("|", "/")).append(" (")
                        .append(c.distanceBand()).append("); "));
                out.append("| ").append(entry.getKey()).append(" | Found | ").append(interest.wireName())
                        .append(" | ").append(answer.returned()).append(" | ").append(answer.places().size())
                        .append(" | ").append(top).append(" |\n");
            }
            var all = CandidateRules.select(pools, found.centre().latitude(), found.centre().longitude(), 8000,
                    List.of(), 60);
            out.append("| ").append(entry.getKey()).append(" | **all interests** | | | ")
                    .append(all.set().candidates().size()).append(" | considered ").append(all.considered())
                    .append(", rejected ").append(all.rejected()).append(", duplicates ").append(all.duplicates())
                    .append(" |\n");
        }
        Files.writeString(Path.of(args[1]), out.toString(), StandardCharsets.UTF_8);
        System.out.println("written " + args[1]);
    }
}
