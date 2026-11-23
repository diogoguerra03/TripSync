package com.tripsync.invitation;

/** Default notifier: nothing is sent. Replaced by declaring another {@link InvitationNotifier} bean. */
class NoopInvitationNotifier implements InvitationNotifier {

    @Override
    public void onInvitationCreated(InvitationNotification notification) {
        // intentionally empty
    }
}
