package com.tripsync.email;

/** Sends one email through a provider. Never throws for a provider outcome; blocking, called outside any transaction. */
public interface EmailSender {

    SendResult send(EmailMessage message);
}
