package com.tiandy.daiban;

import java.util.Arrays;
import java.util.List;

public final class VoiceWindowTest {
    private static final int RATE = 16000;

    private static int passed;

    private static void check(boolean ok, String message) {
        if (!ok) throw new AssertionError(message);
        passed++;
    }

    public static void main(String[] args) {
        float[] audio = new float[60 * RATE];
        Arrays.fill(audio, .35f);
        Arrays.fill(audio, 23 * RATE, 23 * RATE + RATE / 5, 0f);
        List<VoiceWindow> windows = VoiceWindow.plan(
                List.of(new double[]{0, 60, 1}, new double[]{3.5, 4.5, 2}), audio, RATE);
        VoiceWindow first = windows.get(0);
        VoiceWindow nested = windows.get(1);
        check(windows.size() == 4 && nested.start == 3.5, "Keep interjections in chronological order");
        check(first.end >= 23.025 && first.end <= 23.175, "Center on a quiet interval");
        check(windows.get(2).start == first.end && windows.get(2).end == windows.get(3).start,
                "Cover every sample of continuous speech");
        check(windows.get(3).end == 60 && !windows.get(3).overlap, "Preserve the final interval");
        check(first.overlap && nested.overlap, "Mark both sides of the overlap");
        String sentence = "好今天分配任务以后大家各自完成";
        check(nested.repeats(first, sentence, "今天，分配"), "Nested copy with punctuation");
        check(!nested.repeats(first, sentence, "大家各自"), "Matching words at another time");
        check(!nested.repeats(first, sentence, "今天"), "Short reply must remain");
        check(!nested.repeats(first, sentence, "今天分工"), "Different words must remain");
        check(!nested.repeats(first, "今天分配", "今天分配"), "Simultaneous equal replies");
        List<VoiceWindow> responses = VoiceWindow.plan(List.of(
                new double[]{0, 8, 1}, new double[]{.15, 1.5, 2}, new double[]{6, 7.9, 3}), audio, RATE);
        check(!responses.get(1).repeats(responses.get(0), sentence, "今天分配"),
                "Two people may answer together at the start");
        check(!responses.get(2).repeats(responses.get(0), sentence, "家各自完"),
                "Preserve a simultaneous closing reply");
        check(!nested.repeats(first, "大家下午好请看下一项", "大家下午好"),
                "Keep a shared greeting even with a delayed speaker boundary");
        List<VoiceWindow> nearby = VoiceWindow.plan(List.of(
                new double[]{0, 8, 1}, new double[]{.1, 2, 1}, new double[]{6, 9, 2}), audio, RATE);
        check(!nearby.get(1).repeats(nearby.get(0), sentence, "今天分配"), "Same speaker repetition");
        check(!nearby.get(2).repeats(nearby.get(0), sentence, "各自完成"), "Partial overlap");
        check(VoiceWindow.plan(List.of(new double[]{0, 25, 1}), audio, RATE).size() == 1,
                "Do not split a turn exactly at the limit");
        List<VoiceWindow> endings = VoiceWindow.plan(List.of(
                new double[]{0, 12, 1}, new double[]{7.99, 12.1, 2},
                new double[]{8, 12.4, 3}, new double[]{8, 12, 4}), audio, RATE);
        String tail = "请大家明天上午准时到会议室参加评审";
        String full = "我们现在把本周的项目安排确认一下还有几个问题需要各位同事一起讨论" + tail;
        VoiceWindow main = endings.get(0);
        check(endings.get(1).repeats(main, full, tail), "Long matching suffix with small clock skew");
        check(!endings.get(2).repeats(main, full, tail), "Keep an ending with a later response");
        check(!endings.get(3).repeats(main, full, "参加评审"), "A short closing phrase stays");
        check(!endings.get(1).repeats(main, full, tail + "会"), "A different ending stays");
        check(!endings.get(1).repeats(main, "会议" + tail, tail), "Reject incompatible speech rates");
        System.out.println(passed + " checks passed");
    }
}