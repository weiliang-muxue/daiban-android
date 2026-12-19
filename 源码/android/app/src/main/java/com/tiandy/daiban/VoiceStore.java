package com.tiandy.daiban;

import android.content.Context;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.*;
import org.json.*;

/** One atomic metadata file per recording; raw audio stays in app-private storage. */
final class VoiceStore {
    final File dir;
    VoiceStore(Context c) { dir = new File(c.getFilesDir(), "voice"); if (!dir.exists()) dir.mkdirs(); }
    String now() { return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(new Date()); }
    JSONObject create(String title) throws Exception {
        return new JSONObject().put("id", UUID.randomUUID().toString()).put("title", title).put("created", now())
            .put("status", "待转写").put("speakers", new JSONObject()).put("segments", new JSONArray()).put("duration", 0);
    }
    File file(JSONObject row, String ext) throws JSONException {
        String id = row.getString("id");
        if (!id.matches("[a-zA-Z0-9-]{1,80}")) throw new JSONException("记录编号无效");
        return new File(dir, id + ext);
    }
    synchronized void save(JSONObject row) throws Exception {
        byte[] data = row.toString(2).getBytes(StandardCharsets.UTF_8);
        if (data.length > 2 * 1024 * 1024) throw new IOException("单条记录内容过大");
        AtomicFile f = new AtomicFile(file(row, ".json")); FileOutputStream out = null;
        try { out = f.startWrite(); out.write(data); f.finishWrite(out); }
        catch (Exception e) { if (out != null) f.failWrite(out); throw e; }
    }
    List<JSONObject> list() {
        List<JSONObject> rows = new ArrayList<>(); File[] files = dir.listFiles((d, n) -> n.endsWith(".json"));
        if (files != null) for (File f : files) try {
            if (f.length() > 2 * 1024 * 1024) continue;
            rows.add(new JSONObject(new String(new AtomicFile(f).readFully(), StandardCharsets.UTF_8)));
        } catch (Exception ignored) { /* Keep unreadable files untouched for recovery. */ }
        rows.sort((a,b) -> b.optString("created").compareTo(a.optString("created"))); return rows;
    }
    void delete(JSONObject row) throws Exception {
        new AtomicFile(file(row, ".json")).delete();
        File pcm = file(row, ".pcm"); if (pcm.exists() && !pcm.delete()) throw new IOException("音频删除失败");
    }
    static String speaker(JSONObject row, int id) { return row.optJSONObject("speakers").optString(String.valueOf(id), "发言人 " + id); }
    static String time(double seconds) { int s = Math.max(0, (int)seconds); return String.format(Locale.CHINA, "%02d:%02d", s/60, s%60); }
    static String text(JSONObject row) throws Exception {
        StringBuilder b = new StringBuilder(row.optString("title")).append('\n').append(row.optString("created")).append("\n\n");
        JSONArray list = row.getJSONArray("segments");
        for (int i=0; i<list.length(); i++) {
            JSONObject s = list.getJSONObject(i);
            if (s.has("overlapText") && s.optString("text").isEmpty()) continue;
            b.append('[').append(time(s.optDouble("start"))).append("–").append(time(s.optDouble("end"))).append("] ")
                .append(speaker(row,s.optInt("speaker",1))).append(s.optBoolean("overlap") ? "（重叠，待核对）" : "")
                .append('\n').append(s.optString("text")).append("\n\n");
        }
        return b.toString();
    }
    JSONObject validateImport(JSONObject input) throws Exception {
        if (input.optInt("voiceVersion") != 1) throw new IOException("请选择本应用导出的语音 JSON");
        JSONObject row = input.getJSONObject("record");
        double duration = row.getDouble("duration");
        if (!Double.isFinite(duration) || duration < 0 || duration > 600) throw new IOException("音频时长无效");
        JSONArray segs = row.getJSONArray("segments");
        if (segs.length() > 2500 || row.optString("title").length()>100 || row.optString("created").length()>40) throw new IOException("语音记录过大");
        JSONObject names = row.getJSONObject("speakers");
        if (names.length() > 100) throw new IOException("发言人过多");
        for (Iterator<String> it=names.keys();it.hasNext();) {String k=it.next();if(!k.matches("[0-9]{1,3}") || names.getString(k).length()>40) throw new IOException("发言人信息无效");}
        for (int i=0;i<segs.length();i++) {
            JSONObject s=segs.getJSONObject(i); double start=s.getDouble("start"),end=s.getDouble("end");
            if (s.has("overlapText") && (!(s.get("overlapText") instanceof String)
                    || s.getString("overlapText").length() > 10000)) throw new IOException("重叠段落无效");
            if (!Double.isFinite(start)||!Double.isFinite(end)||start<0||end<start||end>600||s.getInt("speaker")<1||s.getInt("speaker")>100||s.getString("text").length()>10000) throw new IOException("转写段落无效");
        }
        row.put("id",UUID.randomUUID().toString()); row.put("status","已导入文字（无原音频）");
        return row;
    }
}
