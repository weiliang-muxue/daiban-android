package com.tiandy.daiban;

import android.content.res.AssetManager;
import com.k2fsa.sherpa.onnx.*;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.CancellationException;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * CPU-only, asset-only speech pipeline. Nothing in this class performs I/O to a network.
 *
 * v1.7.0 离线多人转写（依据 tools/voice-eval 的实测；真实会议样本为 AliMeeting 远场 4 人片段）：
 * 1. 选了人数：沿用原生按人数聚类（实测最准，真实会议 DER 19.3%）。
 * 2. 自动判断：聚类阈值 0.5 → 0.65，并把总时长不足 5 秒的“小簇”并入声纹最相近的发言人。
 *    真实会议 DER 36.7% → 23.2%，人数误差 6.1 → 0.9 人；干净合成语音 DER 9.8% → 12.3%（略降，可接受）。
 * 3. 识别仍按发言轮次切段（v1.6.0 做法）。v1.6.1 草稿的“合并窗口 + 逐字归属”在评测中 CER / cpCER 略差，已回退。
 * 4. v1.7.2 识别结果清理（cleanText）：只有标点的段、短于 2 秒且只有日文假名 / 韩文的段不再显示；
 *    中文段开头误识别出的假名 / 韩文片段（如“でしよ。欧阳明…”）去掉。这些字符不计入 CER，所以评测指标不变，只减少界面上的垃圾短段。
 */
final class VoiceEngine {
    interface Progress { void update(String text); boolean cancelled(); void segment(JSONObject row) throws Exception; }
    static final int RATE = 16000, MAX_SECONDS = 600;
    /** 自动判断人数时的聚类阈值与小簇并入阈值（秒）。 */
    static final float AUTO_THRESHOLD = 0.65f;
    static final double MIN_CLUSTER_SECONDS = 5, CENTROID_MAX_SECONDS = 20;
    /** 小簇门槛按占比：max(MIN_CLUSTER_SECONDS, 比例 × 全部发言总时长)。C-010 评测取 0.05。 */
    static final double MIN_CLUSTER_RATIO = 0.05;
    static void check(Progress p) { if (p.cancelled()) throw new CancellationException(); }
    // sherpa's JNI looks up invoke(IIJ)Ljava/lang/Integer;, which is not emitted
    // by a Java lambda implementing Kotlin's generic Function3 interface.
    public static final class ProgressCallback implements kotlin.jvm.functions.Function3<Integer,Integer,Long,Integer> {
        private final Progress progress;
        ProgressCallback(Progress progress) { this.progress = progress; }
        @Override public Integer invoke(Integer done, Integer total, Long arg) { return invoke(done.intValue(), total.intValue(), arg.longValue()); }
        public Integer invoke(int done, int total, long arg) {
            progress.update("正在区分发言人 " + done + "/" + total);
            return progress.cancelled() ? 1 : 0;
        }
    }
    private static int threads() { return Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)); }

    static JSONArray transcribe(AssetManager assets, float[] samples, int speakers, Progress p) throws Exception {
        check(p);
        p.update("正在加载本机发言人模型…");
        OfflineSpeakerDiarizationConfig dc = new OfflineSpeakerDiarizationConfig();
        dc.getSegmentation().getPyannote().setModel("voice-models/segmentation.onnx");
        dc.getSegmentation().setNumThreads(threads());
        dc.setEmbedding(new SpeakerEmbeddingExtractorConfig("voice-models/speaker.onnx", threads(), false, "cpu"));
        dc.getClustering().setNumClusters(speakers > 0 ? speakers : -1);
        dc.getClustering().setThreshold(speakers > 0 ? 0.5f : AUTO_THRESHOLD);
        OfflineSpeakerDiarizationSegment[] raw;
        OfflineSpeakerDiarization diarizer = new OfflineSpeakerDiarization(assets, dc);
        try {
            raw = diarizer.processWithCallback(samples, new ProgressCallback(p), 0);
        } finally { diarizer.release(); }
        check(p);
        Arrays.sort(raw, Comparator.comparingDouble(OfflineSpeakerDiarizationSegment::getStart));
        final double total = samples.length / (double) RATE;
        List<double[]> segs = new ArrayList<>();
        for (OfflineSpeakerDiarizationSegment s : raw) {
            double start = Math.max(0, s.getStart()), end = Math.min(total, s.getEnd());
            if (end - start >= .05) segs.add(new double[]{start, end, s.getSpeaker()});
        }
        if (speakers <= 0 && segs.size() > 1) {
            p.update("正在核对发言人…");
            mergeSmallClusters(assets, samples, segs, p);
        }
        check(p);
        // Keep speaker IDs consistent across the full recording (numbered by first appearance); merge only adjacent same-speaker turns.
        List<double[]> turns = new ArrayList<>();
        LinkedHashMap<Integer, Integer> ids = new LinkedHashMap<>();
        for (double[] s : segs) {
            double start = s[0], end = s[1];
            if (end - start < .15) continue;
            int id = ids.computeIfAbsent((int) s[2], k -> ids.size() + 1);
            double[] last = turns.isEmpty() ? null : turns.get(turns.size() - 1);
            if (last != null && (int)last[2] == id && start - last[1] <= .45 && end - last[0] <= 25) last[1] = Math.max(last[1], end);
            else turns.add(new double[]{start, end, id});
        }
        JSONArray result = new JSONArray();
        if (turns.isEmpty()) return result;
        p.update("正在加载本机 Fun-ASR-Nano 模型…");
        OfflineRecognizerConfig rc = new OfflineRecognizerConfig();
        OfflineFunAsrNanoModelConfig nano = rc.getModelConfig().getFunasrNano();
        // One turn is capped at 25 seconds before decode.
        nano.setMaxNewTokens(256);
        nano.setEncoderAdaptor("voice-models/encoder_adaptor.int8.onnx");
        nano.setLlm("voice-models/llm.int8.onnx");
        nano.setEmbedding("voice-models/embedding.int8.onnx");
        nano.setTokenizer("voice-models/Qwen3-0.6B");
        rc.getModelConfig().setNumThreads(threads());
        OfflineRecognizer recognizer = new OfflineRecognizer(assets, rc);
        try {
            for (int i = 0; i < turns.size(); i++) {
                double[] turn = turns.get(i);
                for (double start = turn[0]; start < turn[1]; start += 25) {
                    check(p);
                    double end = Math.min(turn[1], start + 25);
                    p.update("正在转写第 " + (i + 1) + "/" + turns.size() + " 段");
                    int a = Math.max(0, (int)((start - .08) * RATE));
                    int b = Math.min(samples.length, (int)((end + .08) * RATE));
                    float[] audio = Arrays.copyOfRange(samples, a, b);
                    String text = decode(recognizer, audio);
                    check(p);
                    boolean needsReview = false;
                    if (hasRunawayRepetition(text)) {
                        // Recompute once with a different feature-frame alignment, keeping all speech.
                        float[] padded = new float[audio.length + RATE];
                        System.arraycopy(audio, 0, padded, RATE, audio.length);
                        text = decode(recognizer, padded);
                        check(p);
                        needsReview = cleanText(text, end - start) == null || hasRunawayRepetition(text);
                    }
                    text = cleanText(text, end - start);
                    if (text == null && !needsReview) continue;
                    boolean overlap = false;
                    for (double[] other : turns) if (other != turn && other[2] != turn[2] && Math.min(end, other[1]) - Math.max(start, other[0]) > .1) { overlap = true; break; }
                    JSONObject row = new JSONObject().put("start", start).put("end", end).put("speaker", (int)turn[2])
                        .put("text", needsReview ? "" : text).put("overlap", overlap);
                    if (needsReview) row.put("needsReview", true);
                    result.put(row); p.segment(row);
                }
            }
        } finally { recognizer.release(); }
        return result;
    }

    private static String decode(OfflineRecognizer recognizer, float[] audio) {
        OfflineStream stream = recognizer.createStream();
        try {
            stream.acceptWaveform(audio, RATE);
            recognizer.decode(stream);
            return recognizer.getResult(stream).getText().trim();
        } finally {
            stream.release();
        }
    }

    // Require a long contiguous loop so short stutters and spoken serial numbers survive.
    private static final java.util.regex.Pattern REPETITION =
        java.util.regex.Pattern.compile("(.{1,32}?)\\1{7,}", java.util.regex.Pattern.DOTALL);

    static boolean hasRunawayRepetition(String text) {
        if (text.length() < 40) return false;
        java.util.regex.Matcher matcher = REPETITION.matcher(text);
        while (matcher.find()) {
            int length = matcher.end() - matcher.start();
            if (length >= 40 && length * 2 >= text.length()) return true;
        }
        return false;
    }

    private static final java.util.regex.Pattern FOREIGN_PREFIX =
        java.util.regex.Pattern.compile("^[\\p{IsHiragana}\\p{IsKatakana}\\p{IsHangul}\\u30FC\\s]+[。？！，、.?!,]+\\s*");
    /**
     * 识别结果清理，返回 null 表示丢弃该段。
     * “正文”指假名 / 韩文 / 长音符以外的任何字母或数字（Unicode 字母、数字、字母数字）。
     * 没有正文的段：只有标点 → 丢弃；只有假名 / 韩文且短于 2 秒 → 丢弃（更长的保留，以免真在说日语 / 韩语时丢内容）。
     * 有正文时，去掉开头“假名 / 韩文 + 标点”的误识别片段（后文仍有假名 / 韩文则整段保留）。
     * 取舍：本 App 面向中文 / 英文会议，短于 2 秒的纯日韩短回复（如“はい。”“네.”）会被当作幻觉丢弃，已在 README 已知限制说明。
     */
    static String cleanText(String text, double seconds) {
        String t = text == null ? "" : text.trim();
        boolean core = false, foreign = false;
        for (int i = 0; i < t.length(); ) {
            int c = t.codePointAt(i);
            i += Character.charCount(c);
            Character.UnicodeScript s = Character.UnicodeScript.of(c);
            int type = Character.getType(c);
            if (c == 0x30FC || s == Character.UnicodeScript.HIRAGANA || s == Character.UnicodeScript.KATAKANA || s == Character.UnicodeScript.HANGUL) foreign = true;
            // 其余任何文字 / 数字都算正文（汉字、拉丁、西里尔、希腊、阿拉伯…，以及“〇”这类字母数字、①这类其他数字）
            else if (Character.isLetterOrDigit(c) || type == Character.LETTER_NUMBER || type == Character.OTHER_NUMBER) core = true;
        }
        if (!core) return foreign && seconds >= 2 ? t : null;
        java.util.regex.Matcher m = FOREIGN_PREFIX.matcher(t);
        if (!m.find()) return t;
        String rest = t.substring(m.end()).trim();
        // 后文仍有假名 / 韩文，说明可能真在说日语 / 韩语（汉字也算 HAN），整段保留
        return FOREIGN_ANY.matcher(rest).find() ? t : rest;
    }
    private static final java.util.regex.Pattern FOREIGN_ANY =
        java.util.regex.Pattern.compile("[\\p{IsHiragana}\\p{IsKatakana}\\p{IsHangul}]");

    /**
     * 自动判断人数时，把总时长不足 max(MIN_CLUSTER_SECONDS, MIN_CLUSTER_RATIO×发言总时长) 的簇逐个并入声纹中心最相近的簇；
     * 算不出声纹（太短 / 全在重叠中）时并入时间上最近的发言人。segs 的第 3 项为簇编号，原地修改。
     */
    static void mergeSmallClusters(AssetManager assets, float[] x, List<double[]> segs, Progress p) {
        java.util.Map<Integer, float[]> cen = new LinkedHashMap<>();
        java.util.TreeSet<Integer> keys = new java.util.TreeSet<>();
        for (double[] s : segs) keys.add((int) s[2]);
        if (keys.size() < 2) return;
        double speech = 0; for (double[] s : segs) speech += s[1] - s[0];
        double minSeconds = Math.max(MIN_CLUSTER_SECONDS, MIN_CLUSTER_RATIO * speech);
        SpeakerEmbeddingExtractor ex = new SpeakerEmbeddingExtractor(assets, new SpeakerEmbeddingExtractorConfig("voice-models/speaker.onnx", threads(), false, "cpu"));
        try {
            for (int k : keys) cen.put(k, centroid(ex, x, segs, k));
            while (cen.size() > 1) {
                check(p);
                int small = -1; double minDur = Double.MAX_VALUE;
                for (int k : cen.keySet()) { double d = duration(segs, k); if (d < minSeconds && d < minDur) { minDur = d; small = k; } }
                if (small < 0) break;
                float[] c = cen.get(small);
                int keep = -1; double best = -2;
                if (c != null) for (java.util.Map.Entry<Integer, float[]> e : cen.entrySet()) {
                    if (e.getKey() == small || e.getValue() == null) continue;
                    double sim = dot(c, e.getValue());
                    if (sim > best) { best = sim; keep = e.getKey(); }
                }
                if (keep < 0) keep = nearestInTime(segs, small, cen.keySet());
                if (keep < 0) break;
                for (double[] s : segs) if ((int) s[2] == small) s[2] = keep;
                cen.remove(small);
                float[] merged = centroid(ex, x, segs, keep);
                if (merged != null) cen.put(keep, merged);
            }
        } finally { ex.release(); }
    }
    private static double duration(List<double[]> segs, int k) { double d = 0; for (double[] s : segs) if ((int) s[2] == k) d += s[1] - s[0]; return d; }
    private static double dot(float[] a, float[] b) { double s = 0; for (int i = 0; i < Math.min(a.length, b.length); i++) s += a[i] * b[i]; return s; }
    private static int nearestInTime(List<double[]> segs, int k, java.util.Set<Integer> alive) {
        int best = -1; double bestDist = Double.MAX_VALUE;
        for (double[] a : segs) {
            if ((int) a[2] != k) continue;
            double mid = (a[0] + a[1]) / 2;
            for (double[] b : segs) {
                int id = (int) b[2];
                if (id == k || !alive.contains(id)) continue;
                double d = Math.abs((b[0] + b[1]) / 2 - mid);
                if (d < bestDist) { bestDist = d; best = id; }
            }
        }
        return best;
    }
    /** 簇 k 的声纹中心：该人不与他人重叠、≥0.5 秒的区间，从长到短累计不超过 CENTROID_MAX_SECONDS 秒，拼接后算一次并归一化。 */
    private static float[] centroid(SpeakerEmbeddingExtractor ex, float[] x, List<double[]> segs, int k) {
        List<double[]> parts = new ArrayList<>();
        for (double[] s : segs) {
            if ((int) s[2] != k) continue;
            List<double[]> cur = new ArrayList<>(); cur.add(new double[]{s[0], s[1]});
            for (double[] o : segs) {
                if ((int) o[2] == k) continue;
                List<double[]> next = new ArrayList<>();
                for (double[] c : cur) {
                    if (o[1] <= c[0] || o[0] >= c[1]) { next.add(c); continue; }
                    if (o[0] > c[0]) next.add(new double[]{c[0], o[0]});
                    if (o[1] < c[1]) next.add(new double[]{o[1], c[1]});
                }
                cur = next;
            }
            for (double[] c : cur) if (c[1] - c[0] >= .5) parts.add(c);
        }
        if (parts.isEmpty()) return null;
        parts.sort((a, b) -> Double.compare(b[1] - b[0], a[1] - a[0]));
        List<double[]> use = new ArrayList<>(); double acc = 0;
        for (double[] c : parts) {
            if (acc >= CENTROID_MAX_SECONDS) break;
            double e = Math.min(c[1], c[0] + CENTROID_MAX_SECONDS - acc);
            use.add(new double[]{c[0], e}); acc += e - c[0];
        }
        use.sort(Comparator.comparingDouble(a -> a[0]));
        OnlineStream st = ex.createStream();
        try {
            for (double[] c : use) {
                int a = Math.max(0, (int) (c[0] * RATE)), b = Math.min(x.length, (int) (c[1] * RATE));
                if (b > a) st.acceptWaveform(Arrays.copyOfRange(x, a, b), RATE);
            }
            st.inputFinished();
            if (!ex.isReady(st)) return null;
            float[] v = ex.compute(st);
            double n = 0; for (float f : v) n += f * f; n = Math.sqrt(n);
            if (!(n > 0) || Double.isNaN(n)) return null;
            for (int i = 0; i < v.length; i++) v[i] /= n;
            return v;
        } finally { st.release(); }
    }
}
