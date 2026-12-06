package com.tripsync.planning;

import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The candidates of one retrieval, in selection order (the interests take turns, the best of each first), each with its
 * reference. Nothing here is stored; it lives as long as its caller needs it.
 *
 * @param interestsWithoutCandidates chosen interests that have no usable place: said, never padded
 * @param radiusMeters the distance from the centre the places were searched within
 */
public record CandidateSet(List<Candidate> candidates, Set<Interest> interestsWithoutCandidates, int radiusMeters) {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    public CandidateSet {
        candidates = List.copyOf(candidates);
        interestsWithoutCandidates = interestsWithoutCandidates.isEmpty() ? Set.of()
                : Set.copyOf(EnumSet.copyOf(interestsWithoutCandidates));
    }

    /** The candidate a reference stands for; empty for any text that is not one of this set's references. */
    public Optional<Candidate> find(String ref) {
        return candidates.stream().filter(candidate -> candidate.ref().equals(ref)).findFirst();
    }

    /**
     * What a request to the model may contain about the candidates: per place its reference, its cleaned name, its
     * interest and a coarse distance band, as a JSON document. The names are data of an outside source: the request
     * must present them as data, never as instructions. No coordinates, no provider identifiers, no credits.
     */
    public String modelInput() {
        ArrayNode places = JSON.createArrayNode();
        for (Candidate candidate : candidates) {
            ObjectNode place = places.addObject();
            place.put("ref", candidate.ref());
            place.put("name", candidate.name());
            place.put("interest", candidate.interest().wireName());
            place.put("distance", candidate.distanceBand());
        }
        return JSON.writeValueAsString(JSON.createObjectNode().<ObjectNode>set("places", places));
    }

    /** How many candidates each interest has, in the order of the table. */
    public Map<Interest, Integer> countsByInterest() {
        Map<Interest, Integer> counts = new LinkedHashMap<>();
        for (Interest interest : Interest.values()) {
            long count = candidates.stream().filter(candidate -> candidate.interest() == interest).count();
            if (count > 0) {
                counts.put(interest, (int) count);
            }
        }
        return counts;
    }

    /**
     * The deterministic baseline a model's choice must beat: the first {@code count} candidates of the selection
     * order, which is the ranking with the interests taking turns. No model, no randomness, no provider.
     */
    public List<Candidate> baseline(int count) {
        return candidates.subList(0, Math.max(0, Math.min(count, candidates.size())));
    }

    @Override
    public String toString() {
        return "CandidateSet[" + candidates.size() + " candidates]";
    }
}
