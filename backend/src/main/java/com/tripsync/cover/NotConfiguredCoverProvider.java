package com.tripsync.cover;

import java.net.URI;

/** Without a key: not available, and never asked. */
final class NotConfiguredCoverProvider implements CoverProvider {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public SearchPage search(String query, int page) {
        throw new CoverProviderException(CoverProviderException.Category.CLIENT_SETUP);
    }

    @Override
    public SelectedPhoto photo(String photoId) {
        throw new CoverProviderException(CoverProviderException.Category.CLIENT_SETUP);
    }

    @Override
    public void trackDownload(URI download) {
        throw new CoverProviderException(CoverProviderException.Category.CLIENT_SETUP);
    }
}
