package com.tripsync.email;

import java.util.List;

/**
 * The one TripSync email shell: table layout, inline CSS, system fonts, 600 px card on a light background, teal button,
 * no JavaScript, no remote fonts, no images or SVG (the mark is a teal tile with a letter, drawn with a table cell).
 * Colors are the published email palette, matching the owner's customised Supabase templates and the app's teal: primary #0E7C86, text #14272e,
 * secondary text #52656c, background #f1f6f7, card #ffffff, border #D9E2E8; white button text on #0E7C86 is above AA (4.5:1).
 *
 * <p>Callers pass ALREADY ESCAPED fragments for {@code intro}/{@code details} (built only with {@link EmailHtml#escape});
 * the layout escapes everything else itself. The button's address is checked to be an http(s) URL with no quotes or
 * whitespace before it is put into an attribute.
 */
final class EmailLayout {

    static final String TAGLINE = "Plan together. Travel better.";
    private static final String FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

    private EmailLayout() {
    }

    /** One row of the details table: a plain label and an already-escaped value. */
    record Detail(String label, String escapedValue) {
    }

    static String html(String title, String preheader, String headingEscaped, List<String> paragraphsEscaped,
            List<Detail> details, String buttonLabel, String buttonUrl, List<String> footnotesEscaped) {
        String url = safeUrl(buttonUrl);
        StringBuilder b = new StringBuilder(4096);
        b.append("<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">")
                .append("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">")
                .append("<meta name=\"color-scheme\" content=\"light\"><meta name=\"supported-color-schemes\" content=\"light\">")
                .append("<title>").append(EmailHtml.escape(title)).append("</title></head>")
                .append("<body style=\"margin:0;padding:0;background:#f1f6f7;\">")
                .append("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;color:#f1f6f7;\">")
                .append(EmailHtml.escape(preheader)).append("</div>")
                .append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"background:#f1f6f7;\"><tr><td align=\"center\" style=\"padding:24px 12px;\">")
                .append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:600px;\">")
                // brand
                .append("<tr><td style=\"padding:0 4px 16px 4px;\"><table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\"><tr>")
                .append("<td width=\"36\" height=\"36\" align=\"center\" valign=\"middle\" style=\"background:#0E7C86;border-radius:10px;color:#FFFFFF;font:700 20px/36px ").append(FONT).append(";\">T</td>")
                .append("<td style=\"padding-left:10px;font:700 20px/24px ").append(FONT).append(";color:#14272e;\">TripSync</td>")
                .append("</tr></table></td></tr>")
                // card
                .append("<tr><td style=\"background:#FFFFFF;border:1px solid #D9E2E8;border-radius:16px;padding:32px 28px;\">")
                .append("<h1 style=\"margin:0 0 16px 0;font:700 24px/30px ").append(FONT).append(";color:#14272e;\">")
                .append(headingEscaped).append("</h1>");
        for (String p : paragraphsEscaped) {
            b.append("<p style=\"margin:0 0 16px 0;font:400 16px/24px ").append(FONT).append(";color:#14272e;\">")
                    .append(p).append("</p>");
        }
        if (!details.isEmpty()) {
            b.append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0 0 24px 0;background:#f1f6f7;border:1px solid #D9E2E8;border-radius:12px;\"><tr><td style=\"padding:16px 18px;\">");
            for (int i = 0; i < details.size(); i++) {
                Detail d = details.get(i);
                b.append("<div style=\"font:600 12px/16px ").append(FONT).append(";color:#52656c;text-transform:uppercase;letter-spacing:0.04em;")
                        .append(i > 0 ? "margin-top:12px;" : "").append("\">").append(EmailHtml.escape(d.label())).append("</div>")
                        .append("<div style=\"font:600 16px/22px ").append(FONT).append(";color:#14272e;word-break:break-word;\">")
                        .append(d.escapedValue()).append("</div>");
            }
            b.append("</td></tr></table>");
        }
        b.append("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0 0 24px 0;\"><tr>")
                .append("<td align=\"center\" bgcolor=\"#0E7C86\" style=\"background:#0E7C86;border-radius:10px;\">")
                .append("<a href=\"").append(url).append("\" style=\"display:inline-block;padding:14px 28px;font:700 16px/20px ").append(FONT)
                .append(";color:#FFFFFF;text-decoration:none;border-radius:10px;\">").append(EmailHtml.escape(buttonLabel)).append("</a>")
                .append("</td></tr></table>")
                .append("<p style=\"margin:0 0 16px 0;font:400 13px/19px ").append(FONT).append(";color:#52656c;\">")
                .append("Button not working? Copy this link into your browser:<br><a href=\"").append(url)
                .append("\" style=\"color:#0E7C86;word-break:break-all;\">").append(EmailHtml.escape(buttonUrl)).append("</a></p>");
        for (String f : footnotesEscaped) {
            b.append("<p style=\"margin:0 0 8px 0;font:400 13px/19px ").append(FONT).append(";color:#52656c;\">").append(f).append("</p>");
        }
        b.append("</td></tr>")
                .append("<tr><td align=\"center\" style=\"padding:20px 12px 0 12px;font:400 13px/19px ").append(FONT).append(";color:#52656c;\">")
                .append("<strong style=\"color:#14272e;\">TripSync</strong> &middot; ").append(TAGLINE).append("</td></tr>")
                .append("</table></td></tr></table></body></html>");
        return b.toString();
    }

    /** The text part: same content, plain. All inputs here are PLAIN text (not escaped). */
    static String text(String heading, List<String> paragraphs, List<Detail> plainDetails, String buttonLabel,
            String buttonUrl, List<String> footnotes) {
        StringBuilder b = new StringBuilder();
        b.append("TripSync\n\n").append(heading).append("\n\n");
        paragraphs.forEach(p -> b.append(p).append("\n\n"));
        plainDetails.forEach(d -> b.append(d.label()).append(": ").append(d.escapedValue()).append('\n'));
        if (!plainDetails.isEmpty()) {
            b.append('\n');
        }
        b.append(buttonLabel).append(":\n").append(buttonUrl).append("\n\n");
        footnotes.forEach(f -> b.append(f).append("\n\n"));
        b.append("--\nTripSync - ").append(TAGLINE).append('\n');
        return b.toString();
    }

    /** Only an absolute http(s) URL without quotes, angle brackets, backslashes or whitespace may reach an attribute. */
    static String safeUrl(String url) {
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://localhost") || url.startsWith("http://127.0.0.1"))
                || url.chars().anyMatch(c -> c <= 32 || c == '"' || c == '\'' || c == '<' || c == '>' || c == '\\' || c == '`' || c == 127)) {
            throw new IllegalArgumentException("unsafe link");
        }
        return url.replace("&", "&amp;");
    }
}
