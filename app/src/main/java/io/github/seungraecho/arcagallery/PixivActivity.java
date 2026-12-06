package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebSettings;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;

public final class PixivActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://www.pixiv.net/";
    // Keep the exact search request per site URL, including Pixiv's account defaults.
    private final android.util.LruCache<String, String> siteSearches = new android.util.LruCache<>(32);
    private WebView browser;
    private WebView web;
    private LinearLayout screen, toolbar;
    private Button mode;
    private boolean galleryVisible;
    private boolean fullscreen;
    private String userAgent;
    private int viewerRevision;
    private AppUpdate updater;
    private final java.util.ArrayList<Runnable> awaitingStorage = new java.util.ArrayList<>();
    private final java.util.concurrent.ExecutorService downloadWorkers =
        java.util.concurrent.Executors.newSingleThreadExecutor();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        updater = new AppUpdate(this, state);
        downloadWorkers.execute(() -> SaveQueue.resume(this));
        screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setBackgroundColor(0xff10161d);
        toolbar = new LinearLayout(this);
        screen.addView(toolbar, new LinearLayout.LayoutParams(-1, -2));
        Button home = button("Pixiv 홈");
        mode = button("갤러리");
        FrameLayout content = new FrameLayout(this);
        screen.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));
        browser = createWebView();
        web = createWebView();
        userAgent = browser.getSettings().getUserAgentString();
        content.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        content.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.setVisibility(View.GONE);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser, true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        browser.setWebChromeClient(new WebChromeClient());
        browser.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if ("www.pixiv.net".equals(uri.getHost()) && "https".equals(uri.getScheme())
                        && uri.getEncodedPath().matches("/ajax/search/(artworks|illustrations|manga)/[^/]+")) {
                    for (java.util.Map.Entry<String, String> header : req.getRequestHeaders().entrySet()) {
                        if ("Referer".equalsIgnoreCase(header.getKey())) {
                            siteSearches.put(header.getValue(), uri.toString());
                            break;
                        }
                    }
                }
                return null;
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                if (!req.isForMainFrame()) return false;
                Uri uri = req.getUrl();
                String host = uri.getHost();
                if ("https".equals(uri.getScheme()) && uri.getPort() == -1 && host != null
                        && ("pixiv.net".equals(host) || host.endsWith(".pixiv.net"))) return false;
                if ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (ActivityNotFoundException e) {
                        Toast.makeText(PixivActivity.this, "링크를 열 브라우저가 없어요.", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }
            @Override public void onPageFinished(WebView v, String url) {
                CookieManager.getInstance().flush();
            }
        });
        home.setOnClickListener(v -> { showGallery(false); browser.loadUrl(HOME); });
        mode.setOnClickListener(v -> showGallery(!galleryVisible));
        screen.setOnApplyWindowInsetsListener((v, insets) -> {
            int top = fullscreen ? 0 : insets.getSystemWindowInsetTop();
            v.setPadding(insets.getSystemWindowInsetLeft(), top, insets.getSystemWindowInsetRight(),
                fullscreen ? 0 : insets.getSystemWindowInsetBottom());
            return insets;
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage msg) {
                if (galleryVisible && "arca-gallery:visibility".equals(msg.message())) {
                    int revision = ++viewerRevision;
                    web.evaluateJavascript("Boolean(window.__arcaGalleryIsVisible?.())", result -> {
                        if (revision != viewerRevision || !galleryVisible || isDestroyed()) return;
                        fullscreen = "true".equals(result);
                        applyBars();
                    });
                    return true;
                }
                return super.onConsoleMessage(msg);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                if (!req.isForMainFrame() || !req.hasGesture() || !isLocalPage()) return true;
                Uri uri = req.getUrl();
                if ("pixivgallery".equals(uri.getScheme()) && "artwork".equals(uri.getHost())) {
                    String id = uri.getLastPathSegment();
                    if (id != null && id.matches("[0-9]+") && uri.getPathSegments().size() == 1) {
                        showGallery(false);
                        browser.loadUrl(HOME + "artworks/" + id + ("1".equals(uri.getQueryParameter("comments")) ? "#comments" : ""));
                    }
                } else if ("arcagallery".equals(uri.getScheme()) && "save".equals(uri.getHost())) {
                    String id = uri.getLastPathSegment();
                    if (id != null && id.matches("[a-f0-9]{32}") && uri.getPathSegments().size() == 1) readDownloads(id);
                } else if ("arcagallery://update".equals(uri.toString())) updater.check();
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!"GET".equals(req.getMethod()) || !"https".equals(u.getScheme())) return error(403);
                try {
                    if (HOST.equals(u.getHost()) && u.getPort() == -1) {
                        String path = u.getPath();
                        if ("/shared-reader.js".equals(path))
                            return new WebResourceResponse("text/javascript", "UTF-8", getAssets().open("reader.js"));
                        if ("/index.html".equals(path) || "/reader.js".equals(path) || "/style.css".equals(path)
                                || "/animation.js".equals(path) || "/vendor/fflate-0.8.3.js".equals(path)) {
                            String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
                            return new WebResourceResponse(type, "UTF-8", getAssets().open("pixiv" + path));
                        }
                        if ("/ugoira.zip".equals(path)) {
                            String archive = u.getQueryParameter("url");
                            if (archive != null && isPixivImage(archive) && Uri.parse(archive).getPath().matches("/img-zip-ugoira/img/.*\\.zip")) return remote(archive);
                            return error(403);
                        }
                        if ("/rpc/cps.php".equals(path) || u.getEncodedPath().matches("/ajax/(illust/[0-9]+(?:/(pages|ugoira_meta))?|search/(artworks|illustrations|manga)/[^/]+|user/[0-9]+/(profile/(all|illusts)|illusts/(tag|bookmarks)))"))
                            return remote(u.buildUpon().authority("www.pixiv.net").build().toString());
                    }
                    if ("i.pximg.net".equals(u.getHost()) && u.getPort() == -1) return remote(u.toString());
                    return error(404);
                } catch (IOException e) { return error(502); }
            }
        });
        setContentView(screen);
        applyBars();
        web.loadUrl("https://" + HOST + "/index.html");
        Bundle history = state == null ? null : state.getBundle("pixivBrowser");
        if (history == null || browser.restoreState(history) == null) browser.loadUrl(HOME);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
    }

    private Button button(String label) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        toolbar.addView(button, new LinearLayout.LayoutParams(0, -2, 1));
        return button;
    }

    private WebView createWebView() {
        WebView view = new WebView(this);
        view.setBackgroundColor(0xff10161d);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        // Keep user-initiated target="_blank" links in this WebView, including login links.
        settings.setSupportMultipleWindows(false);
        return view;
    }

    private void showGallery(boolean visible) {
        viewerRevision++;
        galleryVisible = visible;
        fullscreen = false;
        browser.setVisibility(visible ? View.GONE : View.VISIBLE);
        web.setVisibility(visible ? View.VISIBLE : View.GONE);
        mode.setText(visible ? "사이트" : "갤러리");
        // Re-fetch after account or mute settings changed on the website.
        if (visible) {
            String url = browser.getUrl() == null ? HOME : browser.getUrl();
            String request = siteSearches.get(Uri.parse(url).buildUpon().fragment(null).build().toString());
            String script = "typeof loadGalleryContext==='function' && loadGalleryContext(" + JSONObject.quote(url) + "," + JSONObject.quote(request == null ? "" : request) + ")";
            web.evaluateJavascript(script, null);
        }
        applyBars();
    }

    private boolean isLocalPage() {
        String page = web.getUrl();
        if (page == null) return false;
        Uri uri = Uri.parse(page);
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) && uri.getPort() == -1
            && "/index.html".equals(uri.getPath());
    }

    private static boolean isPixivImage(String url) {
        Uri uri = Uri.parse(url);
        return "https".equals(uri.getScheme()) && "i.pximg.net".equals(uri.getHost())
            && uri.getPort() == -1 && uri.getUserInfo() == null;
    }

    private void readDownloads(String id) {
        String script = "(()=>{const q=window.__arcaGalleryDownloads;const d=q?.get('" + id + "');q?.delete('" + id + "');return d})()";
        web.evaluateJavascript(script, json -> {
            try {
                JSONObject payload = new JSONObject(json);
                JSONArray files = payload.getJSONArray("files"), safe = new JSONArray();
                for (int i = 0; i < files.length(); i++) {
                    JSONObject file = files.getJSONObject(i);
                    int page = file.getInt("page");
                    if (page < 1 || !isPixivImage(file.getString("url"))) continue;
                    JSONArray alternatives = file.optJSONArray("alternatives"), filtered = new JSONArray();
                    if (alternatives != null) for (int j = 0; j < alternatives.length(); j++) {
                        String url = alternatives.getString(j);
                        if (isPixivImage(url)) filtered.put(url);
                    }
                    safe.put(new JSONObject().put("url", file.getString("url")).put("page", page).put("alternatives", filtered));
                }
                if (isDestroyed() || safe.length() == 0) return;
                Runnable submit = () -> downloadWorkers.execute(() -> {
                    try {
                        int count = SaveQueue.add(this, safe, "pixiv-" + id, userAgent);
                        runOnUiThread(() -> Toast.makeText(this, "저장 대기열에 " + count + "개 추가", Toast.LENGTH_LONG).show());
                    } catch (RuntimeException e) {
                        runOnUiThread(() -> Toast.makeText(this, "저장 대기열을 열 수 없어요.", Toast.LENGTH_LONG).show());
                    }
                });
                if (Build.VERSION.SDK_INT < 29 && checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                    awaitingStorage.add(submit);
                    if (awaitingStorage.size() == 1) requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, 41);
                } else submit.run();
            } catch (JSONException e) {
                Toast.makeText(this, "저장할 이미지를 찾지 못했어요.", Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != 41) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) {
            for (Runnable submit : awaitingStorage) submit.run();
        } else Toast.makeText(this, "다운로드 폴더에 저장하려면 저장 권한이 필요해요.", Toast.LENGTH_LONG).show();
        awaitingStorage.clear();
    }

    private WebResourceResponse remote(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(12000);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Referer", HOME);
        c.setRequestProperty("User-Agent", userAgent);
        // Only Pixiv API requests receive the account cookie, never image or redirected hosts.
        if ("www.pixiv.net".equals(new URL(url).getHost())) {
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) c.setRequestProperty("Cookie", cookie);
        }
        try {
            int code = c.getResponseCode();
            if (code != 200) { c.disconnect(); return error(code >= 400 && code < 600 ? code : 502); }
            String type = c.getContentType();
            InputStream stream = new FilterInputStream(c.getInputStream()) {
                @Override public void close() throws IOException { try { super.close(); } finally { c.disconnect(); } }
            };
            java.util.Map<String,String> headers = new java.util.HashMap<>();
            String cache = c.getHeaderField("Cache-Control");
            if ("i.pximg.net".equals(new URL(url).getHost()) && cache != null) headers.put("Cache-Control", cache);
            else headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(type == null ? "application/octet-stream" : type.split(";")[0], null,
                200, "OK", headers, stream);
        } catch (IOException e) { c.disconnect(); throw e; }
    }

    private static WebResourceResponse error(int code) {
        return new WebResourceResponse("text/plain", "UTF-8", code, "Request failed",
            Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private void applyBars() {
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (fullscreen) flags |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        getWindow().getDecorView().setSystemUiVisibility(flags);
        toolbar.setVisibility(fullscreen ? View.GONE : View.VISIBLE);
        screen.requestApplyInsets();
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus && web != null) applyBars();
    }
    private void back() {
        if (!galleryVisible) {
            if (browser.canGoBack()) browser.goBack();
            else finish();
            return;
        }
        web.evaluateJavascript("typeof closeViewer==='function' && closeViewer()", result -> {
            if (!"true".equals(result)) showGallery(false);
        });
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onSaveInstanceState(Bundle state) {
        updater.saveState(state);
        super.onSaveInstanceState(state);
        Bundle history = new Bundle();
        browser.saveState(history);
        state.putBundle("pixivBrowser", history);
    }
    @Override protected void onPause() {
        CookieManager.getInstance().flush();
        browser.onPause();
        web.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        browser.onResume();
        web.onResume();
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == AppUpdate.PERMISSION_REQUEST) updater.afterPermission();
    }
    @Override protected void onDestroy() {
        awaitingStorage.clear();
        downloadWorkers.shutdown();
        browser.destroy();
        web.destroy();
        super.onDestroy();
    }
}
