package com.tiandy.daiban;

import android.app.Activity;
import android.app.AlertDialog;
import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.drawable.ColorDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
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
    private static final String UI_PREFS = "daiban_ui";
    // 与 app.css 一致：--surface（顶栏 / 底栏，系统栏取同色）和 --bg（页面背景）
    private static final int SURFACE_LIGHT = 0xFFFFFFFF, SURFACE_DARK = 0xFF1D202A, BG_LIGHT = 0xFFF9FAFC, BG_DARK = 0xFF14161D;
    // 调用网页 window.handleBack；网页未提供或脚本出错时返回 'exit'，保证返回键总能退出
    static final String BACK_SCRIPT = "(function(){try{return window.handleBack?window.handleBack():'exit';}catch(e){return 'exit';}})()";
    private WebView webView;
    private boolean ready, picking, voiceOpen, followSystem = true, pageDark;
    private volatile boolean systemDark;
    private boolean splashSynced; // 每次进程启动至少同步一次启动画面主题（兼容从旧版本升级）
    private int gestureLeft = -1, gestureRight = -1; // 系统侧边返回手势区宽度（CSS px），-1 表示尚未读取
    private String queuedImport, queuedVoice;

    // JavaScript is required by the bundled app. Navigation and non-asset requests
    // are blocked, untrusted backup values are validated, and HTML has a CSP.
    @SuppressLint("SetJavaScriptEnabled")
    @Override public void onCreate(Bundle state) {
        systemDark = isNight(getResources().getConfiguration());
        // 冷启动：加载页面前按上次记住的深浅色（“跟随系统”时按当前系统）设置主题、系统栏、窗口背景和 WebView 底色，避免先白后黑；
        // 主题同时决定网页确认框等系统对话框的深浅，与 App 当前选择一致
        SharedPreferences ui = getSharedPreferences(UI_PREFS, MODE_PRIVATE);
        followSystem = ui.getBoolean("followSystem", true);
        boolean startDark = followSystem ? systemDark : ui.getBoolean("dark", false);
        setTheme(startDark ? R.style.AppThemeDark : R.style.AppThemeLight);
        super.onCreate(state);
        picking = state != null && state.getBoolean("picking");
        voiceOpen = state != null && state.getBoolean("voiceOpen");
        webView = new WebView(this);
        applyTheme(startDark);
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
                dialog().setTitle("每日任务").setMessage(message)
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
            @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                dialog().setTitle("每日任务").setMessage(message)
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setNegativeButton("取消", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
            @Override public boolean onJsPrompt(WebView view, String url, String message, String defaultValue, JsPromptResult result) {
                AlertDialog.Builder builder = dialog();
                EditText input = new EditText(builder.getContext());
                input.setSingleLine(true);
                input.setText(defaultValue);
                builder.setTitle("每日任务").setMessage(message).setView(input)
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
                deliverGestureInsets();
            }
        });
        // API 29+：在 DecorView 上读取未被消费的系统手势区（内容视图收到的 insets 已被系统栏留白消费）；
        // 监听器里调用 v.onApplyWindowInsets 保留默认处理，系统栏留白和 adjustResize 不受影响
        if (Build.VERSION.SDK_INT >= 29) getWindow().getDecorView().setOnApplyWindowInsetsListener((v, insets) -> {
            updateGestureInsets(insets);
            return v.onApplyWindowInsets(insets);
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
        /** Read the installed APK version so the settings page cannot drift from the package. */
        @JavascriptInterface public String getVersionName() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (android.content.pm.PackageManager.NameNotFoundException e) {
                return "";
            }
        }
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
        /** 网页主题变化时调用：切换系统栏与背景，并记住深浅色供下次冷启动使用。 */
        @JavascriptInterface public void setDarkMode(boolean dark, boolean followsSystem) {
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                applyTheme(dark);
                rememberTheme(dark, followsSystem);
            });
        }
        /** 系统当前是否深色。Android 13+ 的 WebView 按应用主题（浅色）回答 prefers-color-scheme，网页“跟随系统”以此为准。 */
        @JavascriptInterface public boolean isSystemDark() { return systemDark; }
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
    /**
     * 系统栏配色（非 edge-to-edge：系统栏区域由系统保留，WebView 配合 adjustResize 处理输入法）。
     * 状态栏、导航栏取 barColor；浅色主题用深色图标 / 按键，深色主题用浅色图标。
     * 浅色导航栏按键在代码里从 API 26 起才有（主题属性从 API 27 起），API 24–25 浅色时导航栏改用黑色，避免白底白键。
     * VoiceActivity 也调用这里，两页规则一致。
     */
    static void applySystemBars(Window window, boolean dark, int barColor) {
        View decor = window.getDecorView();
        window.setStatusBarColor(barColor);
        int flags = decor.getSystemUiVisibility() & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (!dark) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= 26) {
            window.setNavigationBarColor(barColor);
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if (!dark) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            window.setNavigationBarColor(dark ? barColor : Color.BLACK);
        }
        decor.setSystemUiVisibility(flags);
        if (Build.VERSION.SDK_INT >= 30) {
            // Android 11+ 再经 WindowInsetsController 设置一次，避免主题里的浅色系统栏属性在窗口附着时盖过代码设置
            WindowInsetsController controller = window.getInsetsController();
            int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if (controller != null) controller.setSystemBarsAppearance(dark ? 0 : mask, mask);
        }
    }
    /** 网页确认 / 提示框按页面当前深浅色选对话框主题：前台切换深浅色（不重启 Activity）后，确认框也与页面一致，不停留在启动时的主题。 */
    private AlertDialog.Builder dialog() {
        return new AlertDialog.Builder(this, pageDark ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert);
    }
    /** 系统栏、窗口背景与 WebView 底色一起切换，颜色与网页深 / 浅主题一致。 */
    private void applyTheme(boolean dark) {
        pageDark = dark;
        applySystemBars(getWindow(), dark, dark ? SURFACE_DARK : SURFACE_LIGHT);
        int background = dark ? BG_DARK : BG_LIGHT;
        getWindow().setBackgroundDrawable(new ColorDrawable(background));
        if (webView != null) webView.setBackgroundColor(background);
    }
    /** 记住深浅色与是否跟随系统；Android 13+ 同步系统启动画面主题，深色用户冷启动不再先闪白。 */
    private void rememberTheme(boolean dark, boolean followsSystem) {
        followSystem = followsSystem;
        SharedPreferences ui = getSharedPreferences(UI_PREFS, MODE_PRIVATE);
        boolean darkChanged = !ui.contains("dark") || ui.getBoolean("dark", false) != dark;
        boolean followChanged = ui.getBoolean("followSystem", true) != followsSystem;
        if (darkChanged || followChanged)
            ui.edit().putBoolean("dark", dark).putBoolean("followSystem", followsSystem).apply();
        if ((darkChanged || followChanged || !splashSynced) && Build.VERSION.SDK_INT >= 33) {
            splashSynced = true;
            // 跟随系统：交回清单主题（values / values-night 随系统深浅色）；手动选择：固定为对应深 / 浅启动画面
            int splash = followsSystem ? Resources.ID_NULL : (dark ? R.style.AppThemeDark : R.style.AppThemeLight);
            try { getSplashScreen().setSplashScreenTheme(splash); }
            catch (RuntimeException ignored) { /* 系统不支持自定义启动画面主题时保持默认 */ }
        }
    }
    private static boolean isNight(Configuration config) {
        return (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }
    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        boolean night = isNight(config);
        if (night == systemDark) return;
        systemDark = night;
        // 系统深浅色切换（清单声明了 uiMode，页面不重建）：网页“跟随系统”时由网页重新应用主题
        if (ready) webView.evaluateJavascript("window.systemThemeChanged&&window.systemThemeChanged()", null);
        else if (followSystem) applyTheme(night);
    }
    /** 读取系统侧边返回手势区左右宽度（px 换算为 CSS px），变化时通知网页，左滑删除起手避开该区域。 */
    @TargetApi(29)
    private void updateGestureInsets(WindowInsets insets) {
        Insets gesture = Build.VERSION.SDK_INT >= 30 ? insets.getInsets(WindowInsets.Type.systemGestures()) : insets.getSystemGestureInsets();
        float density = getResources().getDisplayMetrics().density;
        int left = Math.round(gesture.left / density), right = Math.round(gesture.right / density);
        if (left == gestureLeft && right == gestureRight) return;
        gestureLeft = left;
        gestureRight = right;
        deliverGestureInsets();
    }
    private void deliverGestureInsets() {
        if (ready && gestureLeft >= 0)
            webView.evaluateJavascript("window.setGestureInsets&&window.setGestureInsets(" + gestureLeft + "," + gestureRight + ")", null);
    }
    @Override public void onBackPressed() {
        // 页面未加载完直接退出；否则交给网页：只关最上层、未保存内容先确认、任务首页 2 秒内连按两次才退出
        if (!ready) { finish(); return; }
        webView.evaluateJavascript(BACK_SCRIPT, value -> { if ("\"exit\"".equals(value) && !isFinishing()) finish(); });
    }
    @Override protected void onDestroy() {
        if (webView != null) { webView.removeJavascriptInterface("AndroidVoice"); webView.removeJavascriptInterface("AndroidBackup"); webView.destroy(); }
        super.onDestroy();
    }
}
