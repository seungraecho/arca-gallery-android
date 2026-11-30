package io.github.seungraecho.arcagallery;

import android.app.Activity;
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
    private Button retry;
    private String script;
    private String failedUrl;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout screen = new FrameLayout(this);
        screen.setBackgroundColor(Color.rgb(9, 10, 11));
        browser = new WebView(this);
        screen.addView(browser);
        retry = new Button(this);
        retry.setText("페이지를 열 수 없어요. 다시 시도");
        retry.setVisibility(View.GONE);
        screen.addView(retry, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        retry.setOnClickListener(v -> { if (failedUrl != null) browser.loadUrl(failedUrl); });
        setContentView(screen);
        immersive();

        try (InputStream in = getAssets().open("reader.js")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int n;
            while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
            script = out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            throw new IllegalStateException("Missing packaged reader", e);
        }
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
                failedUrl = null;
                retry.setVisibility(View.GONE);
                view.setVisibility(View.VISIBLE);
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (isArca(Uri.parse(url)) && failedUrl == null) view.evaluateJavascript(script, null);
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (!req.isForMainFrame() || !isArca(req.getUrl())) return;
                failedUrl = req.getUrl().toString();
                view.setVisibility(View.INVISIBLE);
                retry.setVisibility(View.VISIBLE);
            }
        });
        if (state == null || browser.restoreState(state) == null) browser.loadUrl("https://arca.live/");
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::navigateBack);
        }
    }

    private static boolean isArca(Uri uri) {
        return "https".equals(uri.getScheme()) &&
            ("arca.live".equals(uri.getHost()) || "www.arca.live".equals(uri.getHost()));
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN |
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) immersive();
    }
    private void navigateBack() {
        if (browser.canGoBack()) browser.goBack();
        else finish();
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
        browser.destroy();
        super.onDestroy();
    }
}
