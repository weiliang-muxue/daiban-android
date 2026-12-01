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

/** CPU-only, asset-only speech pipeline. Nothing in this class performs I/O to a network. */
final class VoiceEngine {
    interface Progress { void update(String text); boolean cancelled(); void segment(JSONObject row) throws Exception; }
    static final int RATE = 16000, MAX_SECONDS = 600;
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

    static JSONArray transcribe(AssetManager assets, float[] samples, int speakers, Progress p) throws Exception {
        check(p);
        p.update("正在加载本机发言人模型…");
        OfflineSpeakerDiarizationConfig dc = new OfflineSpeakerDiarizationConfig();
        dc.getSegmentation().getPyannote().setModel("voice-models/segmentation.onnx");
        dc.getSegmentation().setNumThreads(2);
        dc.setEmbedding(new SpeakerEmbeddingExtractorConfig("voice-models/speaker.onnx", 2, false, "cpu"));
        dc.getClustering().setNumClusters(speakers > 0 ? speakers : -1);
        dc.getClustering().setThreshold(0.5f);
        OfflineSpeakerDiarizationSegment[] raw;
        OfflineSpeakerDiarization diarizer = new OfflineSpeakerDiarization(assets, dc);
        try {
            raw = diarizer.processWithCallback(samples, new ProgressCallback(p), 0);
        } finally { diarizer.release(); }
        check(p);
        Arrays.sort(raw, Comparator.comparingDouble(OfflineSpeakerDiarizationSegment::getStart));
        // Keep speaker IDs consistent across the full recording; merge only adjacent same-speaker turns.
        List<double[]> turns = new ArrayList<>();
        LinkedHashMap<Integer, Integer> ids = new LinkedHashMap<>();
        for (OfflineSpeakerDiarizationSegment s : raw) {
            double start = Math.max(0, s.getStart()), end = Math.min(samples.length / (double)RATE, s.getEnd());
            if (end - start < .15) continue;
            int id = ids.computeIfAbsent(s.getSpeaker(), k -> ids.size() + 1);
            double[] last = turns.isEmpty() ? null : turns.get(turns.size() - 1);
            if (last != null && (int)last[2] == id && start - last[1] <= .45 && end - last[0] <= 25) last[1] = Math.max(last[1], end);
            else turns.add(new double[]{start, end, id});
        }
        JSONArray result = new JSONArray();
        if (turns.isEmpty()) return result;
        p.update("正在加载本机文字识别模型…");
        OfflineRecognizerConfig rc = new OfflineRecognizerConfig();
        rc.getModelConfig().getSenseVoice().setModel("voice-models/asr.onnx");
        rc.getModelConfig().getSenseVoice().setLanguage("auto");
        rc.getModelConfig().getSenseVoice().setUseInverseTextNormalization(true);
        rc.getModelConfig().setTokens("voice-models/tokens.txt");
        rc.getModelConfig().setNumThreads(2);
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
                    OfflineStream stream = recognizer.createStream();
                    String text;
                    try {
                        stream.acceptWaveform(Arrays.copyOfRange(samples, a, b), RATE);
                        recognizer.decode(stream);
                        text = recognizer.getResult(stream).getText().trim();
                    } finally { stream.release(); }
                    check(p);
                    boolean overlap = false;
                    for (double[] other : turns) if (other != turn && other[2] != turn[2] && Math.min(end, other[1]) - Math.max(start, other[0]) > .1) { overlap = true; break; }
                    JSONObject row = new JSONObject().put("start", start).put("end", end).put("speaker", (int)turn[2])
                        .put("text", text).put("overlap", overlap);
                    result.put(row); p.segment(row);
                }
            }
        } finally { recognizer.release(); }
        return result;
    }
}
