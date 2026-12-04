package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;

public final class PixivActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private WebView web;
    private boolean fullscreen;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xff10161d);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setDomStorageEnabled(true);
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            int top = fullscreen ? 0 : insets.getSystemWindowInsetTop();
            v.setPadding(insets.getSystemWindowInsetLeft(), top, insets.getSystemWindowInsetRight(),
                fullscreen ? 0 : insets.getSystemWindowInsetBottom());
            return insets;
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage msg) {
                if ("viewer:open".equals(msg.message()) || "viewer:close".equals(msg.message())) {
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
        setContentView(web);
        applyBars();
        web.loadUrl("https://" + HOST + "/index.html");
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
    }

    private WebResourceResponse remote(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection)new URL(url).openConnection();
        c.setConnectTimeout(12000);
        c.setReadTimeout(20000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Referer", "https://www.pixiv.net/");
        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36");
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
        web.requestApplyInsets();
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus && web != null) applyBars();
    }
    private void back() {
        web.evaluateJavascript("typeof closeViewer==='function' && closeViewer()", result -> {
            if (!"true".equals(result)) finish();
        });
    }
    @Override public void onBackPressed() { back(); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
