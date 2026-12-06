package com.tripsync.ai;

/** The provider when AI is switched off or has no key: not available, and it never opens a connection. */
final class NotConfiguredAiProvider implements AiProvider {

    @Override
    public boolean available() {
        return false;
    }

    @Override
    public Call prepare(AiRequest request) {
        throw new AiProviderException(AiProviderException.Category.NOT_CONFIGURED);
    }
}
