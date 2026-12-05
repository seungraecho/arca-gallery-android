package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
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

public final class PixivActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String HOME = "https://www.pixiv.net/";
    private static final String LOGIN = "https://accounts.pixiv.net/login?return_to=https%3A%2F%2Fwww.pixiv.net%2F";
    private WebView browser;
    private WebView web;
    private LinearLayout screen, toolbar;
    private Button mode;
    private boolean galleryVisible;
    private boolean fullscreen;
    private String userAgent;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        screen = new LinearLayout(this);
        screen.setOrientation(LinearLayout.VERTICAL);
        screen.setBackgroundColor(0xff10161d);
        toolbar = new LinearLayout(this);
        screen.addView(toolbar, new LinearLayout.LayoutParams(-1, -2));
        Button home = button("Pixiv 홈");
        Button login = button("로그인");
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
        login.setOnClickListener(v -> { showGallery(false); browser.loadUrl(LOGIN); });
        mode.setOnClickListener(v -> showGallery(!galleryVisible));
        screen.setOnApplyWindowInsetsListener((v, insets) -> {
            int top = fullscreen ? 0 : insets.getSystemWindowInsetTop();
            v.setPadding(insets.getSystemWindowInsetLeft(), top, insets.getSystemWindowInsetRight(),
                fullscreen ? 0 : insets.getSystemWindowInsetBottom());
            return insets;
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage msg) {
                if (galleryVisible && ("viewer:open".equals(msg.message()) || "viewer:close".equals(msg.message()))) {
                    fullscreen = "viewer:open".equals(msg.message());
                    applyBars();
                    return true;
                }
                return super.onConsoleMessage(msg);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!"GET".equals(req.getMethod()) || !"https".equals(u.getScheme())) return error(403);
                try {
                    if (HOST.equals(u.getHost())) {
                        String path = u.getPath();
                        if ("/index.html".equals(path) || "/reader.js".equals(path) || "/style.css".equals(path)) {
                            String type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html";
                            return new WebResourceResponse(type, "UTF-8", getAssets().open("pixiv" + path));
                        }
                        if (u.getEncodedPath().matches("/ajax/(illust/[0-9]+/pages|search/artworks/[^/]+)"))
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
        galleryVisible = visible;
        fullscreen = false;
        browser.setVisibility(visible ? View.GONE : View.VISIBLE);
        web.setVisibility(visible ? View.VISIBLE : View.GONE);
        mode.setText(visible ? "사이트" : "갤러리");
        // Re-fetch after account or mute settings changed on the website.
        if (visible) web.evaluateJavascript("typeof refreshSearch==='function' && refreshSearch()", null);
        applyBars();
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
            return new WebResourceResponse(type == null ? "application/octet-stream" : type.split(";")[0], null, stream);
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
    @Override protected void onDestroy() {
        browser.destroy();
        web.destroy();
        super.onDestroy();
    }
}
