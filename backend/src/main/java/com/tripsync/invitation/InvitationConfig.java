package com.tripsync.invitation;

import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration(proxyBeanMethods = false)
class InvitationConfig {

    @Bean
    @ConditionalOnMissingBean(InvitationNotifier.class)
    InvitationNotifier noopInvitationNotifier() {
        return new NoopInvitationNotifier();
    }
}
