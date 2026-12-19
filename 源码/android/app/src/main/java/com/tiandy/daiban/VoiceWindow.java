package com.tiandy.daiban;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/** Plans recognition boundaries without changing the diarizer's speaker intervals. */
final class VoiceWindow {
    final double start;
    final double end;
    final int speaker;
    final boolean overlap;

    private VoiceWindow(double start, double end, int speaker, List<double[]> turns) {
        this.start = start;
        this.end = end;
        this.speaker = speaker;
        boolean mixed = false;
        for (double[] other : turns) {
            if (speaker != (int) other[2] && Math.min(end, other[1]) - Math.max(start, other[0]) > .1) {
                mixed = true;
                break;
            }
        }
        overlap = mixed;
    }

    static List<VoiceWindow> plan(List<double[]> turns, float[] samples, int rate) {
        List<VoiceWindow> windows = new ArrayList<>();
        for (double[] turn : turns) {
            double start = turn[0];
            int speaker = (int) turn[2];
            while (turn[1] - start > 25) {
                double cut = quietCut(samples, rate, start);
                windows.add(new VoiceWindow(start, cut, speaker, turns));
                start = cut;
            }
            windows.add(new VoiceWindow(start, turn[1], speaker, turns));
        }
        // An interjection can start before the next chunk of a longer turn.
        windows.sort(Comparator.comparingDouble((VoiceWindow w) -> w.start)
                .thenComparingDouble(w -> -w.end));
        return windows;
    }

    // Locate a low-energy pause near the end of a long turn. Keep the usual
    // 80 ms of audio context around the shared cut for both recognition passes.
    private static double quietCut(float[] samples, int rate, double start) {
        int first = (int) Math.round((start + 21) * rate);
        int limit = (int) Math.round((start + 25) * rate);
        int width = rate / 20;
        double minimum = Double.POSITIVE_INFINITY;
        int center = limit;
        for (int i = first; i + width <= limit; i += rate / 100) {
            double energy = 0;
            for (int j = i; j < i + width; j++) energy += samples[j] * samples[j];
            if (energy < minimum) {
                minimum = energy;
                center = i + width / 2;
            }
        }
        return center / (double) rate;
    }

    // AED has no per-character timing. Use the audio interval and the text
    // position together, and preserve the original words for manual review.
    boolean repeats(VoiceWindow outer, String outerText, String text) {
        double length = end - start;
        double duration = outer.end - outer.start;
        if (!overlap || speaker == outer.speaker || start - outer.start < .5
                || length > 6 || duration < 1.5 * length) return false;

        String phrase = compact(text);
        int count = phrase.codePointCount(0, phrase.length());
        if (count < 4) return false;
        String longer = compact(outerText);
        if (longer.length() <= phrase.length()) return false;

        // A second speaker track may extend slightly past a long shared ending.
        // Require near-identical end times, a long exact suffix and compatible
        // speaking rates. Short closing replies and simultaneous openings stay.
        if (outer.end - end < .5) {
            if (Math.abs(end - outer.end) > .2 || length < 2.5 || count < 15
                    || !longer.endsWith(phrase)) return false;
            double expected = duration * phrase.length() / longer.length();
            return Math.abs(expected - length) <= length * .30;
        }

        double tolerance = Math.min(3, 1 + duration * .08);
        for (int pos = longer.indexOf(phrase); pos >= 0; pos = longer.indexOf(phrase, pos + 1)) {
            if (pos == 0 || pos + phrase.length() == longer.length()) continue;
            double estimate = outer.start + duration * (pos + phrase.length() / 2.0) / longer.length();
            if (Math.abs(estimate - (start + end) / 2) <= tolerance) return true;
        }
        return false;
    }

    private static String compact(String text) {
        StringBuilder result = new StringBuilder();
        for (int i = 0; i < text.length();) {
            int ch = text.codePointAt(i);
            if (Character.isLetterOrDigit(ch)) result.appendCodePoint(Character.toLowerCase(ch));
            i += Character.charCount(ch);
        }
        return result.toString();
    }
}
