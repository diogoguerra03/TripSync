package com.tripsync.common;

import java.util.ArrayList;
import java.util.List;

/**
 * The referral parameters Unsplash requires on every link back to it. Other parameters are kept as they are; an
 * existing {@code utm_source} or {@code utm_medium} is replaced. For URLs already validated, without a fragment.
 */
public final class Referral {

    private Referral() {
    }

    public static String add(String url) {
        int mark = url.indexOf('?');
        List<String> parameters = new ArrayList<>();
        if (mark >= 0) {
            for (String parameter : url.substring(mark + 1).split("&")) {
                String name = parameter.contains("=") ? parameter.substring(0, parameter.indexOf('=')) : parameter;
                if (!parameter.isEmpty() && !name.equals("utm_source") && !name.equals("utm_medium")) {
                    parameters.add(parameter);
                }
            }
        }
        parameters.add("utm_source=tripsync");
        parameters.add("utm_medium=referral");
        return (mark < 0 ? url : url.substring(0, mark)) + "?" + String.join("&", parameters);
    }
}
