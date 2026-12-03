package com.tiandy.daiban;

import android.content.Context;
import android.os.ParcelFileDescriptor;

import com.k2fsa.sherpa.onnx.DenoisedAudio;
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiser;
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserConfig;
import com.k2fsa.sherpa.onnx.OfflineSpeechDenoiserVoxLockModelConfig;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** Select enrollment audio from this recording and replace only intervals with competing speakers. */
final class VoxLock implements AutoCloseable {
    private static final int RATE = VoiceEngine.RATE;
    private static final int REFERENCE_LENGTH = 3 * RATE;
    private final Context context;
    private final float[] audio;
    private final int threads;
    private final Map<Integer, List<Span>> overlaps = new HashMap<>();
    private final Map<Integer, Span> references = new HashMap<>();
    private OfflineSpeechDenoiser denoiser;
    private int enrolled = -1;

    private static final class Span {
        final int start;
        int end;
        Span(int start, int end) { this.start = start; this.end = end; }
    }

    VoxLock(Context context, float[] audio, List<double[]> segments, Map<Integer, Integer> ids, int threads) {
        this.context = context;
        this.audio = audio;
        this.threads = threads;
        TreeMap<Integer, Map<Integer, Integer>> events = new TreeMap<>();
        for (double[] segment : segments) {
            Integer speaker = ids.get((int)segment[2]);
            if (speaker == null) continue;
            int start = (int)(segment[0] * RATE);
            int end = Math.min(audio.length, (int)(segment[1] * RATE));
            if (end <= start) continue;
            events.computeIfAbsent(start, k -> new HashMap<>()).merge(speaker, 1, Integer::sum);
            events.computeIfAbsent(end, k -> new HashMap<>()).merge(speaker, -1, Integer::sum);
        }
        Map<Integer, Integer> active = new HashMap<>();
        Map<Integer, List<Span>> solo = new HashMap<>();
        int previous = 0;
        for (Map.Entry<Integer, Map<Integer, Integer>> point : events.entrySet()) {
            int next = point.getKey();
            for (int speaker : active.keySet()) {
                List<Span> spans = (active.size() == 1 ? solo : overlaps)
                    .computeIfAbsent(speaker, k -> new ArrayList<>());
                if (!spans.isEmpty() && spans.get(spans.size() - 1).end == previous)
                    spans.get(spans.size() - 1).end = next;
                else spans.add(new Span(previous, next));
            }
            for (Map.Entry<Integer, Integer> change : point.getValue().entrySet()) {
                int speaker = change.getKey();
                if (active.merge(speaker, change.getValue(), Integer::sum) == 0) active.remove(speaker);
            }
            previous = next;
        }
        for (Map.Entry<Integer, List<Span>> entry : solo.entrySet()) {
            Span best = null;
            for (Span span : entry.getValue()) {
                if (span.end - span.start >= REFERENCE_LENGTH &&
                    (best == null || span.end - span.start > best.end - best.start)) best = span;
            }
            if (best != null) references.put(entry.getKey(), best);
        }
    }

    boolean hasOverlap(int speaker, int start, int end) {
        List<Span> spans = overlaps.get(speaker);
        if (spans == null) return false;
        for (Span span : spans) if (Math.min(end, span.end) - Math.max(start, span.start) > RATE / 10) return true;
        return false;
    }

    /** sampleOffset is the unmodified ASR slice's start, including its usual context padding. */
    boolean apply(int speaker, int start, int end, int sampleOffset, float[] slice, VoiceEngine.Progress progress) throws IOException {
        if (!references.containsKey(speaker) || !hasOverlap(speaker, start, end)) return false;
        enroll(speaker);
        boolean applied = false;
        for (Span span : overlaps.get(speaker)) {
            int left = Math.max(start, span.start);
            int right = Math.min(end, span.end);
            if (right - left <= RATE / 10) continue;
            VoiceEngine.check(progress);
            int from = Math.max(0, left - RATE / 2);
            int to = Math.min(audio.length, right + RATE / 2);
            DenoisedAudio output = denoiser.run(Arrays.copyOfRange(audio, from, to), RATE);
            if (output.getSampleRate() != RATE || output.getSamples().length != to - from)
                throw new IOException("VoxLock 输出音频的长度或采样率异常");
            float[] filtered = output.getSamples();
            for (int i = left; i < right; i++) {
                float wet = Math.min(1f, Math.min(i - left + 1, right - i) / (RATE * .010f));
                slice[i - sampleOffset] = audio[i] * (1 - wet) + filtered[i - from] * wet;
            }
            applied = true;
        }
        return applied;
    }

    private void enroll(int speaker) throws IOException {
        if (speaker == enrolled) return;
        close();
        OfflineSpeechDenoiserConfig config = new OfflineSpeechDenoiserConfig();
        config.getModel().setNumThreads(threads);
        OfflineSpeechDenoiserVoxLockModelConfig model = config.getModel().getVoxlock();
        model.setEnrollModel(modelFile("voxlock-enroll.onnx", 12476014).getAbsolutePath());
        model.setChunkModel(modelFile("voxlock-chunk.onnx", 66608910).getAbsolutePath());
        Span solo = references.get(speaker);
        int start = solo.start + (solo.end - solo.start - REFERENCE_LENGTH) / 2;
        File temp = File.createTempFile("voice-reference-", ".wav", context.getCacheDir());
        // Open first, then unlink before writing audio. Even force-stop cannot leave a voice sample behind.
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(temp, ParcelFileDescriptor.MODE_READ_WRITE);
             FileOutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(ParcelFileDescriptor.dup(fd.getFileDescriptor()))) {
            if (!temp.delete()) throw new IOException("无法创建私有声音样本");
            ByteBuffer wav = ByteBuffer.allocate(44 + REFERENCE_LENGTH * 2).order(ByteOrder.LITTLE_ENDIAN);
            VoiceAudio.wavHeader(wav, REFERENCE_LENGTH * 2);
            for (int i = 0; i < REFERENCE_LENGTH; i++)
                wav.putShort((short)Math.max(-32768, Math.min(32767, Math.round(audio[start + i] * 32768f))));
            out.write(wav.array());
            model.setVoiceSample("/proc/self/fd/" + fd.getFd());
            denoiser = new OfflineSpeechDenoiser(null, config);
            if (denoiser.getSampleRate() != RATE) throw new IOException("VoxLock 模型采样率异常");
            enrolled = speaker;
        } finally {
            if (temp.exists() && !temp.delete()) temp.deleteOnExit();
        }
    }

    // The JNI file constructor reads the dynamic reference WAV and both ONNX files from paths.
    // A private, versioned cache holds only the two verified APK assets. Publish after a full copy.
    private File modelFile(String name, int size) throws IOException {
        File dir = new File(context.getCacheDir(), "voxlock-bcb947f9");
        synchronized (VoxLock.class) {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("无法创建 VoxLock 模型缓存");
            File dest = new File(dir, name);
            if (dest.isFile() && dest.length() == size) return dest;
            File part = File.createTempFile(name, ".tmp", dir);
            try {
                try (InputStream in = context.getAssets().open("voice-models/" + name);
                     FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[131072];
                    int n;
                    while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                }
                if (part.length() != size || !part.renameTo(dest)) throw new IOException("无法准备 VoxLock 模型");
            } finally {
                if (part.exists() && !part.delete()) part.deleteOnExit();
            }
            return dest;
        }
    }

    @Override public void close() {
        if (denoiser != null) denoiser.release();
        denoiser = null;
        enrolled = -1;
    }
}
