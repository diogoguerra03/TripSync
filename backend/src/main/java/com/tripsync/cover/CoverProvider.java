package com.tripsync.cover;

import com.tripsync.trip.TripCover;
import java.net.URI;
import java.util.List;

/** The photo provider. Every method is one outbound request and throws {@link CoverProviderException} only. */
interface CoverProvider {

    /** @param totalPages how many pages may be asked for, 0 to {@link #MAX_PAGE} */
    record SearchPage(List<TripCover> items, int totalPages) {
    }

    /**
     * A photograph resolved by its id.
     *
     * @param download the provider's download-tracking address for it, validated; never given to a client
     */
    record SelectedPhoto(TripCover cover, URI download) {
        @Override
        public String toString() {
            return "SelectedPhoto[" + cover.photoId() + "]";
        }
    }

    int MAX_PAGE = 5;
    int PAGE_SIZE = 12;

    /** False when there is no key: nothing else may be called. */
    boolean available();

    SearchPage search(String query, int page);

    SelectedPhoto photo(String photoId);

    /** Tells the provider that the photograph was chosen. */
    void trackDownload(URI download);
}
