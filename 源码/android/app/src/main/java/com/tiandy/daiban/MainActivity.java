package com.tiandy.daiban;

import android.app.Activity;
import android.app.AlertDialog;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.JsPromptResult;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import android.widget.EditText;
import android.util.Base64;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Offline WebView; native document picker provides permission-free JSON backups. */
public class MainActivity extends Activity {
    private static final int EXPORT = 41, IMPORT = 42, VOICE = 43, LIMIT = 5 * 1024 * 1024;
    private static final int SHEET_LIMIT = 20 * 1024 * 1024;
    private static final String ASSETS = "file:///android_asset/";
    private WebView webView;
    private boolean ready, picking, voiceOpen;
    private String queuedImport, queuedVoice;

    // JavaScript is required by the bundled app. Navigation and non-asset requests
    // are blocked, untrusted backup values are validated, and HTML has a CSP.
    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        picking = state != null && state.getBoolean("picking");
        voiceOpen = state != null && state.getBoolean("voiceOpen");
        webView = new WebView(this);
        setContentView(webView);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        if (android.os.Build.VERSION.SDK_INT >= 26)
            webView.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // android_asset stays accessible with file access disabled. Keep the v1 origin
        // so installed users keep their localStorage after the upgrade.
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        webView.addJavascriptInterface(new BackupBridge(), "AndroidBackup");
        webView.addJavascriptInterface(new VoiceBridge(), "AndroidVoice");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setTitle("每日任务").setMessage(message)
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this).setTitle("每日任务").setMessage(message)
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setNegativeButton("取消", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                EditText input = new EditText(MainActivity.this);
                input.setSingleLine(true);
                input.setText(defaultValue);
                new AlertDialog.Builder(MainActivity.this).setTitle("每日任务").setMessage(message).setView(input)
                    .setPositiveButton("保存", (d, w) -> result.confirm(input.getText().toString()))
                    .setNegativeButton("取消", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request.getUrl().toString().startsWith(ASSETS)) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView view, String url) {
                ready = true;
                if (queuedImport != null) { deliverImport(queuedImport); queuedImport = null; }
                if (queuedVoice != null) { deliverVoice(queuedVoice); queuedVoice = null; }
            }
        });
        webView.loadUrl(ASSETS + "index.html");
    }

    private File pendingExport() { return new File(getCacheDir(), "pending-export.bin"); }
    private void notifyResult(String message) {
        runOnUiThread(() -> {
            if (isFinishing() || isDestroyed()) return;
            Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        });
    }
    private void deliverImport(String json) {
        if (!ready) { queuedImport = json; return; }
        webView.evaluateJavascript("window.receiveBackup(" + JSONObject.quote(json) + ")", null);
    }
    private void saveDocument(String filename, String mime, byte[] bytes) {
        runOnUiThread(() -> {
            if (picking || isFinishing() || isDestroyed()) return;
            picking = true;
            new Thread(() -> {
                try (FileOutputStream out = new FileOutputStream(pendingExport())) {
                    out.write(bytes);
                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType(mime);
                        intent.putExtra(Intent.EXTRA_TITLE, filename.replaceAll("[^a-zA-Z0-9\\-\\u4e00-\\u9fff.]", "_"));
                        try { startActivityForResult(intent, EXPORT); }
                        catch (RuntimeException ex) { picking = false; pendingExport().delete(); notifyResult("无法打开文件保存器"); }
                    });
                } catch (Exception e) { runOnUiThread(() -> picking = false); notifyResult("文件准备失败，请检查存储空间"); }
            }, "prepare-export").start();
        });
    }
    public final class BackupBridge {
        @JavascriptInterface public void exportBackup(String filename, String json) {
            if (json == null || json.getBytes(StandardCharsets.UTF_8).length > LIMIT) {
                notifyResult("备份过大，不能超过 5 MB"); return;
            }
            if (filename == null) return;
            saveDocument(filename, "application/json", json.getBytes(StandardCharsets.UTF_8));
        }
        @JavascriptInterface public void exportSpreadsheet(String filename, String encoded) {
            if (filename == null || encoded == null || encoded.length() > ((SHEET_LIMIT + 2) / 3) * 4) {
                notifyResult("表格过大，请缩小筛选范围"); return;
            }
            try {
                byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
                if (bytes.length < 4 || bytes.length > SHEET_LIMIT || bytes[0] != 'P' || bytes[1] != 'K') {
                    notifyResult("表格文件无效"); return;
                }
                saveDocument(filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes);
            } catch (IllegalArgumentException e) { notifyResult("表格文件无效"); }
        }
        @JavascriptInterface public void importBackup() {
            runOnUiThread(() -> {
                if (picking) return;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                // JSON may be labelled text/plain by a document provider.
                intent.setType("*/*");
                picking = true;
                try { startActivityForResult(intent, IMPORT); }
                catch (RuntimeException e) { picking = false; notifyResult("无法打开文件选择器"); }
            });
        }
        @JavascriptInterface public void setDarkMode(boolean dark) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                getWindow().setStatusBarColor(Color.parseColor(dark ? "#14161D" : "#4A67E8"));
                getWindow().setNavigationBarColor(Color.parseColor(dark ? "#1D202A" : "#FFFFFF"));
                if (android.os.Build.VERSION.SDK_INT >= 26) getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
            });
        }
    }
    public final class VoiceBridge {
        @JavascriptInterface public void open(boolean dark) {
            runOnUiThread(() -> {
                if (!isFinishing() && !isDestroyed() && !picking && !voiceOpen) {
                    voiceOpen = true;
                    startActivityForResult(new Intent(MainActivity.this, VoiceActivity.class).putExtra("dark", dark), VOICE);
                }
            });
        }
    }
    private void deliverVoice(String text) {
        if (!ready) { queuedVoice = text; return; }
        webView.evaluateJavascript("window.receiveVoice(" + JSONObject.quote(text) + ")", null);
    }
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == VOICE) {
            voiceOpen = false;
            if (resultCode == RESULT_OK && data != null) {
                String transcript = data.getStringExtra("transcript");
                if (transcript != null && transcript.length() <= 10000)
                    deliverVoice(transcript);
            }
            return;
        }
        if (requestCode != EXPORT && requestCode != IMPORT) return;
        if (resultCode != RESULT_OK || data == null || data.getData() == null) {
            picking = false;
            if (requestCode == EXPORT) { pendingExport().delete(); notifyResult("已取消导出"); }
            return;
        }
        Uri uri = data.getData();
        new Thread(() -> {
            try {
                if (requestCode == EXPORT) {
                    try (InputStream in = new FileInputStream(pendingExport()); OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) throw new IllegalStateException("No output stream");
                        byte[] buffer = new byte[8192]; int n;
                        while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                    }
                    pendingExport().delete();
                    notifyResult("文件已保存");
                } else {
                    try (InputStream in = getContentResolver().openInputStream(uri); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                        if (in == null) throw new IllegalStateException("No input stream");
                        byte[] buffer = new byte[8192]; int n;
                        while ((n = in.read(buffer)) != -1) {
                            if (out.size() + n > LIMIT) throw new IllegalArgumentException("备份不能超过 5 MB");
                            out.write(buffer, 0, n);
                        }
                        String json = out.toString("UTF-8");
                        runOnUiThread(() -> { if (!isFinishing() && !isDestroyed()) deliverImport(json); });
                    }
                }
            } catch (Exception e) { notifyResult(requestCode == EXPORT ? "保存失败，请重试" : "读取失败，请选择不超过 5 MB 的 JSON 备份"); }
            finally { runOnUiThread(() -> picking = false); }
        }, "backup-io").start();
    }
    @Override protected void onSaveInstanceState(Bundle out) {
        out.putBoolean("picking", picking);
        out.putBoolean("voiceOpen", voiceOpen);
        super.onSaveInstanceState(out);
    }
    @Override public void onBackPressed() {
        webView.evaluateJavascript("(function(){for(var id of ['choiceSheet','ideaSheet','taskSheet','searchSheet']){var s=document.getElementById(id);if(s&&!s.hidden){document.getElementById(id==='choiceSheet'?'choiceClose':id==='ideaSheet'?'ideaClose':id==='taskSheet'?'sheetClose':'searchClose').click();return true;}}return false;})()",
            value -> { if (!"true".equals(value)) finish(); });
    }
    @Override protected void onDestroy() {
        if (webView != null) { webView.removeJavascriptInterface("AndroidVoice"); webView.removeJavascriptInterface("AndroidBackup"); webView.destroy(); }
        super.onDestroy();
    }
}
