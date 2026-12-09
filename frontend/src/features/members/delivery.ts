/**
 * Whether TripSync can actually deliver an invitation (an email or a push). It cannot yet: no
 * provider is installed, so an invitation is only recorded and shows up in the invitee's own
 * TripSync inbox ("Pending invitations" on My Trips).
 *
 * While this is false the owner is not offered "Resend", which would only record a new send
 * time, deliver nothing and not extend the invitation. The resend code, its messages and its
 * server route stay as they are: switching this on brings the action back.
 */
export const EMAIL_DELIVERY_AVAILABLE = false;
