package com.tripsync.email;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** The "you were invited to a trip" email, built from an {@link InvitationEmailData} and the public web address. */
final class InvitationEmail {

    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM uuuu", Locale.ENGLISH);
    private static final DateTimeFormatter INSTANT = DateTimeFormatter.ofPattern("d MMM uuuu", Locale.ENGLISH);

    private InvitationEmail() {
    }

    static EmailMessage build(InvitationEmailData d, String recipient, String webBase) {
        String inviter = EmailHtml.oneLine(d.inviterName(), 100);
        String trip = EmailHtml.oneLine(d.tripName(), 120);
        if (inviter.isEmpty()) {
            inviter = "A TripSync member";
        }
        String link = webBase + "/invitations/" + d.invitationId();
        String subject = EmailHtml.oneLine(inviter + " invited you to " + trip, 150);

        List<EmailLayout.Detail> plain = new ArrayList<>();
        List<EmailLayout.Detail> html = new ArrayList<>();
        add(plain, html, "Trip", trip);
        String where = destination(d);
        if (!where.isEmpty()) {
            add(plain, html, "Destination", where);
        }
        String dates = dates(d.startDate(), d.endDate());
        if (!dates.isEmpty()) {
            add(plain, html, "Dates", dates);
        }
        add(plain, html, "Invited by", inviter);
        add(plain, html, "Invitation expires", INSTANT.format(d.expiresAt().atOffset(ZoneOffset.UTC)) + " (UTC)");

        String intro = EmailHtml.escape(inviter) + " invited you to join <strong>" + EmailHtml.escape(trip)
                + "</strong> on TripSync, where friends plan trips together.";
        String introPlain = inviter + " invited you to join \"" + trip + "\" on TripSync, where friends plan trips together.";
        String how = "Opening the invitation lets you review it. You only join the trip if you choose to accept.";
        String account = "New to TripSync? Create an account with this email address, then open the invitation again.";
        String unexpected = "Didn't expect this? You can safely ignore this email. Nothing happens unless you accept the invitation.";

        String htmlBody = EmailLayout.html(subject, inviter + " invited you to " + trip, "You're invited to a trip",
                List.of(intro, EmailHtml.escape(how)), html, "View invitation", link,
                List.of(EmailHtml.escape(account), EmailHtml.escape(unexpected)));
        String textBody = EmailLayout.text("You're invited to a trip", List.of(introPlain, how), plain,
                "View invitation", link, List.of(account, unexpected));
        return new EmailMessage(recipient, subject, htmlBody, textBody);
    }

    private static void add(List<EmailLayout.Detail> plain, List<EmailLayout.Detail> html, String label, String value) {
        plain.add(new EmailLayout.Detail(label, value));
        html.add(new EmailLayout.Detail(label, EmailHtml.escape(value)));
    }

    private static String destination(InvitationEmailData d) {
        String city = EmailHtml.oneLine(d.destinationCity(), 100);
        String country = EmailHtml.oneLine(d.destinationCountry(), 2);
        if (!country.isEmpty() && country.length() == 2) {
            String name = new Locale.Builder().setRegion(country.toUpperCase(Locale.ROOT)).build().getDisplayCountry(Locale.ENGLISH);
            country = name.isEmpty() ? country : name;
        }
        if (city.isEmpty()) {
            return country;
        }
        return country.isEmpty() ? city : city + ", " + country;
    }

    private static String dates(LocalDate start, LocalDate end) {
        if (start == null || end == null) {
            return "";
        }
        return start.equals(end) ? DAY.format(start) : DAY.format(start) + " - " + DAY.format(end);
    }

    /** Link of an invitation, for tests. */
    static String link(String webBase, UUID id) {
        return webBase + "/invitations/" + id;
    }

}
