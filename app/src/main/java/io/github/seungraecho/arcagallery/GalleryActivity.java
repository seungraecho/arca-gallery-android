package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.pm.PackageManager;
import android.os.Environment;
import android.webkit.CookieManager;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;
import java.util.Locale;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public final class GalleryActivity extends Activity {
    private WebView browser;
    private boolean galleryVisible;
    private int modeRevision;
    private FrameLayout screen;
    private String lastUrl = "https://arca.live/";
    private long lastLoss = -30000L;
    private Button retry;
    private String script;
    private String failedUrl;
    private final java.util.ArrayList<Runnable> awaitingStorage = new java.util.ArrayList<>();
    private final java.util.concurrent.ExecutorService downloadWorkers =
        java.util.concurrent.Executors.newFixedThreadPool(2);

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        screen = new FrameLayout(this);
        screen.setBackgroundColor(Color.rgb(9, 10, 11));

        retry = new Button(this);
        retry.setText("페이지를 열 수 없어요. 다시 시도");
        retry.setVisibility(View.GONE);
        screen.addView(retry, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        retry.setOnClickListener(v -> { if (failedUrl != null) browser.loadUrl(failedUrl); });
        setContentView(screen);
        applySystemBars();

        try (InputStream in = getAssets().open("reader.js")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            script = out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            throw new IllegalStateException("Missing packaged reader", e);
        }
        createBrowser();
        if (state == null || browser.restoreState(state) == null) browser.loadUrl("https://arca.live/");
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
    }

    private void createBrowser() {
        browser = new WebView(this);
        screen.addView(browser, 0);
        resetReaderMode();
        browser.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message) {
                if ("arca-gallery:visibility".equals(message.message())) {
                    syncReaderMode(browser);
                    return true;
                }
                return super.onConsoleMessage(message);
            }
        });
        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                if (!req.isForMainFrame()) return false;
                Uri uri = req.getUrl();
                if ("arcagallery".equals(uri.getScheme()) && "save".equals(uri.getHost())) {
                    String id = uri.getLastPathSegment();
                    String page = view.getUrl();
                    if (req.hasGesture() && page != null && isArca(Uri.parse(page)) && id != null && id.matches("[a-f0-9]{32}")) readDownloads(page,id);
                    return true;
                }
                if (isArca(uri)) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException e) {
                        Toast.makeText(GalleryActivity.this, "링크를 열 브라우저가 없어요.", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                resetReaderMode();
                failedUrl = null;
                retry.setVisibility(View.GONE);
                view.setVisibility(View.VISIBLE);
            }

            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (view == browser && url != null && isArca(Uri.parse(url))) lastUrl = url;
            }

            @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                screen.removeView(view);
                view.destroy();
                if (view != browser) return true;
                long now = android.os.SystemClock.elapsedRealtime();
                Uri dest = Uri.parse(lastUrl);
                if (now - lastLoss < 30000) {
                    java.util.List<String> parts = dest.getPathSegments();
                    lastUrl = parts.size() >= 2 && "b".equals(parts.get(0))
                        ? new Uri.Builder().scheme("https").authority("arca.live").appendPath("b").appendPath(parts.get(1)).build().toString()
                        : "https://arca.live/";
                }
                lastLoss = now;
                failedUrl = null;
                createBrowser();
                browser.loadUrl(lastUrl);
                toast("메모리가 부족해 화면을 다시 열었어요.");
                return true;
            }

            @Override public void onPageCommitVisible(WebView view, String url) {
                if (isArca(Uri.parse(url)) && failedUrl == null) view.evaluateJavascript(script, null);
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (isArca(Uri.parse(url)) && failedUrl == null) view.evaluateJavascript(script, null);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (!req.isForMainFrame() || !isArca(req.getUrl())) return;
                resetReaderMode();
                failedUrl = req.getUrl().toString();
                view.setVisibility(View.INVISIBLE);
                retry.setVisibility(View.VISIBLE);
            }
        });
    }

    private static boolean isArca(Uri uri) {
        return "https".equals(uri.getScheme()) &&
            ("arca.live".equals(uri.getHost()) || "www.arca.live".equals(uri.getHost()));
    }

    private void readDownloads(String page, String id) {
        String key = JSONObject.quote(id);
        String script = "(()=>{const q=window.__arcaGalleryDownloads;const d=q?.get("+key+");q?.delete("+key+");return d})()";
        final String agent = browser.getSettings().getUserAgentString();
        browser.evaluateJavascript(script, json -> {
            try {
                JSONObject payload = new JSONObject(json);
                JSONArray files = payload.getJSONArray("files");
                int skipped = payload.optInt("skipped");
                String post = Uri.parse(page).getLastPathSegment();
                String batch = "arca-" + (post != null && post.matches("[0-9]+") ? post : "media") + "-" + id;
                Runnable submit = () -> downloadWorkers.execute(() -> enqueueDownloads(files, skipped, batch, agent));
                if (isDestroyed()) return;
                if (android.os.Build.VERSION.SDK_INT < 29 &&
                        checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    awaitingStorage.add(submit);
                    if (awaitingStorage.size() == 1) requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE},41);
                } else submit.run();
            } catch (JSONException e) { toast("저장할 미디어를 찾지 못했어요."); }
        });
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != 41) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            for (Runnable submit : awaitingStorage) submit.run();
        } else toast("다운로드 폴더에 저장하려면 저장 권한이 필요해요.");
        awaitingStorage.clear();
    }

    private void enqueueDownloads(JSONArray files, int skipped, String batch, String agent) {
        int saved = 0;
        DownloadManager manager = (DownloadManager)getSystemService(DOWNLOAD_SERVICE);
        for (int i = 0; i < files.length(); i++) {
            JSONObject entry = files.optJSONObject(i);
            if (entry == null) continue;
            Uri uri = Uri.parse(entry.optString("url"));
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null) continue;
            String path = uri.getLastPathSegment();
            String ext = path == null ? "" : path.substring(path.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
            String name = String.format(Locale.ROOT,"%s-%03d%s", batch, entry.optInt("page"),
                ext.matches("jpg|jpeg|png|gif|webp|avif|bmp|svg|mp4|webm|mov|m4v|ogv") ? "."+ext : "");
            try {
                DownloadManager.Request request = new DownloadManager.Request(uri);
                request.setTitle(name);
                request.addRequestHeader("User-Agent", agent);
                request.addRequestHeader("Referer", "https://arca.live/");
                String cookie = CookieManager.getInstance().getCookie(uri.toString());
                if (cookie != null && !cookie.isEmpty()) request.addRequestHeader("Cookie", cookie);
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "ArcaGallery/"+name);
                manager.enqueue(request);
                saved++;
            } catch (RuntimeException e) { /* Continue saving the remaining pages. */ }
        }
        int excluded = skipped + files.length() - saved;
        String summary = "다운로드 " + saved + "개 요청" + (excluded > 0 ? " · 제외 " + excluded + "개" : "");
        runOnUiThread(() -> toast(summary));
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    private void resetReaderMode() {
        modeRevision++;
        galleryVisible = false;
        applySystemBars();
    }

    private void syncReaderMode(WebView view) {
        String page = view.getUrl();
        if (page == null || !isArca(Uri.parse(page)) || failedUrl != null) return;
        int revision = ++modeRevision;
        view.evaluateJavascript("Boolean(window.__arcaGalleryIsVisible?.())", result -> {
            if (view != browser || revision != modeRevision || isDestroyed()) return;
            galleryVisible = "true".equals(result);
            applySystemBars();
        });
    }

    private void applySystemBars() {
        int flags = View.SYSTEM_UI_FLAG_FULLSCREEN;
        if (galleryVisible) flags |= View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) applySystemBars();
    }
    private void navigateBack() {
        browser.evaluateJavascript("Boolean(window.__arcaCloseGalleryPanel?.())", result -> {
            if ("true".equals(result)) return;
            if (browser.canGoBack()) browser.goBack();
            else finish();
        });
    }
    @Override public void onBackPressed() { navigateBack(); }
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        browser.saveState(out);
    }
    @Override protected void onPause() { browser.onPause(); super.onPause(); }
    @Override protected void onResume() { super.onResume(); browser.onResume(); }
    @Override protected void onDestroy() {
        ((FrameLayout) browser.getParent()).removeView(browser);
        downloadWorkers.shutdown();
        browser.destroy();
        super.onDestroy();
    }
}
