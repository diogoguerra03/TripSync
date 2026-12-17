package com.tripsync.email;

/** One email, ready for the provider. Never printed: the address and the content are personal data. */
public record EmailMessage(String to, String subject, String html, String text) {

    public EmailMessage {
        if (to == null || to.isBlank() || to.chars().anyMatch(c -> c <= 32 || c == '<' || c == '>' || c == ',' || c == ';' || c == '"')) {
            throw new IllegalArgumentException("unusable recipient");
        }
        if (subject == null || subject.isBlank() || subject.chars().anyMatch(c -> c == '\r' || c == '\n' || Character.isISOControl(c))) {
            throw new IllegalArgumentException("unusable subject");
        }
    }

    @Override
    public String toString() {
        return "EmailMessage[redacted]";
    }
}
