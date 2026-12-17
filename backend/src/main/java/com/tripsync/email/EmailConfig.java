package com.tripsync.email;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Wires application emails. OFF by default: the outbox bean exists (so invitations can call it) but queues nothing, and
 * neither the provider client nor the worker is created. Enabled with an incomplete configuration, startup fails.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(EmailProperties.class)
public class EmailConfig {

    private static final Logger log = LoggerFactory.getLogger(EmailConfig.class);

    @Bean
    EmailOutbox emailOutbox(JdbcClient jdbc, EmailProperties properties) {
        properties.validate();
        if (!properties.enabled()) {
            log.info("Application emails are off (TRIPSYNC_EMAIL_ENABLED is not true): invitations are not emailed.");
        }
        return new EmailOutbox(jdbc, properties.enabled());
    }

    @Bean
    EmailSender emailSender(EmailProperties properties) {
        properties.validate();
        return properties.enabled() ? new BrevoEmailSender(properties) : message -> SendResult.permanent("disabled");
    }

    @Bean
    @ConditionalOnProperty(prefix = "tripsync.email", name = "enabled", havingValue = "true")
    EmailOutboxWorker emailOutboxWorker(EmailOutbox outbox, EmailSender sender, EmailProperties properties,
            TransactionTemplate transaction) {
        return new EmailOutboxWorker(outbox, sender, properties, transaction);
    }
}
