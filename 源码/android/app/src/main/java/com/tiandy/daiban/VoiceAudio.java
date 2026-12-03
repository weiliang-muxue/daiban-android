package com.tiandy.daiban;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import java.io.*;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/** Streaming decode to mono 16 kHz PCM, with a hard duration bound before allocating samples. */
final class VoiceAudio {
    static final int MAX_BYTES = VoiceEngine.RATE * VoiceEngine.MAX_SECONDS * 2;
    static float[] read(File file) throws IOException {
        if (file.length() > MAX_BYTES || file.length() < 3200) throw new IOException("音频需为 0.1 秒至 10 分钟");
        float[] samples = new float[(int)file.length() / 2];
        try (DataInputStream in = new DataInputStream(new BufferedInputStream(new FileInputStream(file)))) {
            for (int i = 0; i < samples.length; i++) samples[i] = Short.reverseBytes(in.readShort()) / 32768f;
        }
        return samples;
    }
    /** 二阶 Butterworth 低通（RBJ 双二阶）。 */
    static final class Biquad {
        final double b0, b1, b2, a1, a2; double x1, x2, y1, y2;
        Biquad(double rate, double cutoff, double q) {
            double w = 2 * Math.PI * cutoff / rate, alpha = Math.sin(w) / (2 * q), cos = Math.cos(w), a0 = 1 + alpha;
            b0 = (1 - cos) / 2 / a0; b1 = (1 - cos) / a0; b2 = b0; a1 = -2 * cos / a0; a2 = (1 - alpha) / a0;
        }
        float apply(float x) { double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return (float) y; }
    }
    static final class Resampler {
        final OutputStream out; final double step; long inputIndex; double next; float previous; int written;
        // 44.1 / 48 kHz 等高采样率先做 4 阶低通（截止 7 kHz）再降到 16 kHz，避免高频折叠成噪声影响识别。
        final Biquad lp1, lp2;
        Resampler(OutputStream out, int rate) {
            this.out = out; step = rate / 16000.0;
            boolean filter = rate > 17000;
            lp1 = filter ? new Biquad(rate, 7000, 0.5412) : null; lp2 = filter ? new Biquad(rate, 7000, 1.3066) : null;
        }
        void accept(float value) throws IOException {
            if (lp1 != null) value = lp2.apply(lp1.apply(value));
            if (inputIndex == 0) previous = value;
            while (next <= inputIndex) {
                double fraction = inputIndex == 0 ? 1 : next - (inputIndex - 1);
                float sample = (float)(previous + Math.max(0, Math.min(1, fraction)) * (value - previous));
                int n = Math.max(-32768, Math.min(32767, Math.round(sample * 32767)));
                if (written + 2 > MAX_BYTES) throw new IOException("音频超过 10 分钟，请先分段");
                out.write(n & 255); out.write((n >>> 8) & 255); written += 2; next += step;
            }
            previous = value; inputIndex++;
        }
    }
    static void decode(Context context, Uri uri, File target, VoiceEngine.Progress progress) throws Exception {
        MediaExtractor extractor = new MediaExtractor(); MediaCodec codec = null;
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(target))) {
            extractor.setDataSource(context, uri, null);
            int track = -1; MediaFormat format = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat f = extractor.getTrackFormat(i);
                if (f.getString(MediaFormat.KEY_MIME).startsWith("audio/")) { track = i; format = f; break; }
            }
            if (track < 0) throw new IOException("文件中没有可读取的音轨");
            if (format.containsKey(MediaFormat.KEY_DURATION) && format.getLong(MediaFormat.KEY_DURATION) > (long)VoiceEngine.MAX_SECONDS * 1000000)
                throw new IOException("音频超过 10 分钟，请先分段");
            extractor.selectTrack(track);
            int rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE), channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            int encoding = AudioFormat.ENCODING_PCM_16BIT;
            if (rate < 8000 || rate > 192000 || channels < 1 || channels > 8) throw new IOException("音频参数不支持");
            codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME));
            codec.configure(format, null, null, 0); codec.start();
            Resampler resampler = new Resampler(out, rate);
            boolean inputDone = false, outputDone = false;
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            long lastOutput = System.nanoTime();
            while (!outputDone) {
                VoiceEngine.check(progress);
                if (!inputDone) {
                    int id = codec.dequeueInputBuffer(10000);
                    if (id >= 0) {
                        ByteBuffer b = codec.getInputBuffer(id);
                        int size = extractor.readSampleData(b, 0);
                        if (size < 0) { codec.queueInputBuffer(id, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inputDone = true; }
                        else { codec.queueInputBuffer(id, 0, size, extractor.getSampleTime(), 0); extractor.advance(); }
                    }
                }
                int id = codec.dequeueOutputBuffer(info, 10000);
                if (id == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat f = codec.getOutputFormat();
                    rate = f.getInteger(MediaFormat.KEY_SAMPLE_RATE); channels = f.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    encoding = f.containsKey(MediaFormat.KEY_PCM_ENCODING) ? f.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;
                    if (rate < 8000 || rate > 192000 || channels < 1 || channels > 8 || (encoding != AudioFormat.ENCODING_PCM_16BIT && encoding != AudioFormat.ENCODING_PCM_FLOAT)) throw new IOException("暂不支持该音频编码");
                    if (resampler.written == 0) resampler = new Resampler(out, rate);
                } else if (id >= 0) {
                    lastOutput = System.nanoTime();
                    ByteBuffer b = codec.getOutputBuffer(id).order(ByteOrder.LITTLE_ENDIAN);
                    b.position(info.offset); b.limit(info.offset + info.size);
                    int width = encoding == AudioFormat.ENCODING_PCM_FLOAT ? 4 : 2;
                    while (b.remaining() >= width * channels) {
                        float total = 0;
                        for (int c = 0; c < channels; c++) total += width == 4 ? b.getFloat() : b.getShort() / 32768f;
                        resampler.accept(total / channels);
                    }
                    outputDone = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    codec.releaseOutputBuffer(id, false);
                }
                if (System.nanoTime() - lastOutput > 30_000_000_000L) throw new IOException("音频解码超时");
            }
        } finally {
            if (codec != null) { try { codec.stop(); } catch (Exception ignored) {} codec.release(); }
            extractor.release();
        }
    }
    static void wavHeader(ByteBuffer h, int size) {
        h.put(new byte[]{'R','I','F','F'}).putInt(size + 36).put(new byte[]{'W','A','V','E','f','m','t',' '})
                .putInt(16).putShort((short)1).putShort((short)1).putInt(16000).putInt(32000).putShort((short)2).putShort((short)16)
                .put(new byte[]{'d','a','t','a'}).putInt(size);
    }
    static File wav(File pcm, File target) throws IOException {
        int size = (int)pcm.length();
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(target)); InputStream in = new FileInputStream(pcm)) {
            ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
            wavHeader(h, size);
            out.write(h.array()); byte[] b = new byte[8192]; int n; while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
        return target;
    }
}
