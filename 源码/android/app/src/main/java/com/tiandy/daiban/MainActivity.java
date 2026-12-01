package com.tiandy.daiban;

import android.app.Activity;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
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
    private static final int EXPORT = 41, IMPORT = 42, LIMIT = 5 * 1024 * 1024;
    private static final String ASSETS = "file:///android_asset/";
    private WebView webView;
    private boolean ready, picking;
    private String queuedImport;

    // JavaScript is required by the bundled app. Navigation and non-asset requests
    // are blocked, untrusted backup values are validated, and HTML has a CSP.
    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        picking = state != null && state.getBoolean("picking");
        webView = new WebView(this);
        setContentView(webView);
        webView.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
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
        webView.setWebChromeClient(new WebChromeClient());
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
            }
        });
        webView.loadUrl(ASSETS + "index.html");
    }

    private File pendingExport() { return new File(getCacheDir(), "pending-backup.json"); }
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
    public final class BackupBridge {
        @JavascriptInterface public void exportBackup(String filename, String json) {
            if (json == null || json.getBytes(StandardCharsets.UTF_8).length > LIMIT) {
                notifyResult("备份过大，不能超过 5 MB"); return;
            }
            runOnUiThread(() -> {
                if (picking) return;
                picking = true;
                new Thread(() -> {
                    try (FileOutputStream out = new FileOutputStream(pendingExport())) {
                        out.write(json.getBytes(StandardCharsets.UTF_8));
                        runOnUiThread(() -> {
                            if (isFinishing() || isDestroyed()) return;
                            Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                            intent.addCategory(Intent.CATEGORY_OPENABLE);
                            intent.setType("application/json");
                            intent.putExtra(Intent.EXTRA_TITLE, filename.replaceAll("[^a-zA-Z0-9\\-\\u4e00-\\u9fff.]", "_"));
                            try { startActivityForResult(intent, EXPORT); }
                            catch (RuntimeException ex) { picking = false; notifyResult("无法打开文件保存器"); }
                        });
                    } catch (Exception e) { runOnUiThread(() -> picking = false); notifyResult("备份准备失败，请检查存储空间"); }
                }, "prepare-backup").start();
            });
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
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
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
                    notifyResult("备份已保存");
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
        super.onSaveInstanceState(out);
    }
    @Override public void onBackPressed() {
        webView.evaluateJavascript("(function(){for(var id of ['taskSheet','searchSheet']){var s=document.getElementById(id);if(s&&!s.hidden){document.getElementById(id==='taskSheet'?'sheetClose':'searchClose').click();return true;}}return false;})()",
            value -> { if (!"true".equals(value)) finish(); });
    }
    @Override protected void onDestroy() {
        if (webView != null) { webView.removeJavascriptInterface("AndroidBackup"); webView.destroy(); }
        super.onDestroy();
    }
}
