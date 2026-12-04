package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.util.Arrays;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONObject;

final class AppUpdate {
    static final int PERMISSION_REQUEST = 178;
    private static final String REPO = "seungraecho/arca-gallery-android";
    private final Activity activity;
    private boolean busy;
    private String pending;

    AppUpdate(Activity activity, Bundle state) {
        this.activity = activity;
        pending = state == null ? null : state.getString("pendingUpdateApk");
    }
    void saveState(Bundle state) { state.putString("pendingUpdateApk", pending); }

    private void tell(String message) { Toast.makeText(activity, message, Toast.LENGTH_LONG).show(); }
    private void finish(Runnable action) {
        activity.runOnUiThread(() -> {
            busy = false;
            if (!activity.isFinishing() && !activity.isDestroyed()) action.run();
        });
    }

    static int compareVersion(String left, String right) {
        String[] a = left.split("\\."), b = right.split("\\.");
        for (int i = 0; i < 3; i++) {
            int order = Integer.compare(Integer.parseInt(a[i]), Integer.parseInt(b[i]));
            if (order != 0) return order;
        }
        return 0;
    }

    private HttpsURLConnection connect(String address) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection)new URL(address).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setRequestProperty("User-Agent", "ArcaGallery-Android");
        return connection;
    }

    void check() {
        if (busy) { tell("업데이트를 확인하거나 다운로드하는 중이에요."); return; }
        busy = true;
        tell("최신 버전을 확인하고 있어요.");
        new Thread(() -> {
            try {
                HttpsURLConnection api = connect("https://api.github.com/repos/" + REPO + "/releases/latest");
                JSONObject release;
                try (InputStream in = api.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    int n;
                    while ((n = in.read(buffer)) != -1) out.write(buffer, 0, n);
                    release = new JSONObject(out.toString(StandardCharsets.UTF_8.name()));
                } finally { api.disconnect(); }
                String tag = release.getString("tag_name");
                if (!tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+")) throw new IOException();
                String version = tag.substring(1);
                PackageInfo installed = activity.getPackageManager().getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNATURES);
                if (compareVersion(version, installed.versionName) <= 0) {
                    finish(() -> tell("최신 버전을 사용하고 있어요. (" + installed.versionName + ")"));
                    return;
                }
                String name = "arca-gallery-" + version + ".apk";
                String url = "https://github.com/" + REPO + "/releases/download/" + tag + "/" + name;
                JSONArray assets = release.getJSONArray("assets");
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject asset = assets.getJSONObject(i);
                    String digest = asset.optString("digest");
                    if (!url.equals(asset.optString("browser_download_url")) || !digest.matches("sha256:[0-9a-f]{64}")) continue;
                    finish(() -> new AlertDialog.Builder(activity).setTitle("앱 업데이트")
                        .setMessage(installed.versionName + " → " + version + "\n새 버전을 다운로드할까요?")
                        .setNegativeButton("취소", null).setPositiveButton("다운로드", (d, w) -> download(url, digest.substring(7), installed, version)).show());
                    return;
                }
                finish(() -> tell("새 버전의 설치 파일이 아직 준비되지 않았어요."));
            } catch (Exception e) { finish(() -> tell("최신 버전을 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.")); }
        }, "update-check").start();
    }

    private void download(String url, String digest, PackageInfo installed, String version) {
        busy = true;
        tell("업데이트를 다운로드하고 있어요.");
        new Thread(() -> {
            File temp = null;
            try {
                File dir = new File(activity.getCacheDir(), "updates");
                Files.createDirectories(dir.toPath());
                temp = File.createTempFile("download-", ".apk", dir);
                MessageDigest hash = MessageDigest.getInstance("SHA-256");
                HttpsURLConnection apk = connect(url);
                try (InputStream in = apk.getInputStream(); FileOutputStream out = new FileOutputStream(temp)) {
                    byte[] buffer = new byte[32768];
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        hash.update(buffer, 0, n);
                        out.write(buffer, 0, n);
                    }
                } finally { apk.disconnect(); }
                StringBuilder hex = new StringBuilder();
                for (byte b : hash.digest()) hex.append(Character.forDigit((b & 255) >> 4, 16)).append(Character.forDigit(b & 15, 16));
                if (!digest.contentEquals(hex)) throw new IOException();
                PackageInfo candidate = activity.getPackageManager().getPackageArchiveInfo(temp.getPath(), PackageManager.GET_SIGNATURES);
                if (candidate == null || !installed.packageName.equals(candidate.packageName) ||
                    !version.equals(candidate.versionName) || candidate.versionCode <= installed.versionCode ||
                    installed.signatures == null || !Arrays.equals(installed.signatures, candidate.signatures)) throw new IOException();
                String name = digest + ".apk";
                Files.move(temp.toPath(), new File(dir, name).toPath(), StandardCopyOption.REPLACE_EXISTING);
                finish(() -> {
                    pending = name;
                    if (activity.getPackageManager().canRequestPackageInstalls()) afterPermission();
                    else {
                        try { activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + activity.getPackageName())), PERMISSION_REQUEST); }
                        catch (RuntimeException e) { tell("설정에서 이 앱의 ‘이 출처 허용’을 켜 주세요."); }
                    }
                });
            } catch (Exception e) { finish(() -> tell("설치 파일을 다운로드하거나 검증하지 못했어요. 다시 시도해 주세요.")); }
            finally { if (temp != null) temp.delete(); }
        }, "update-download").start();
    }

    void afterPermission() {
        if (pending == null) return;
        String name = pending;
        pending = null;
        if (!activity.getPackageManager().canRequestPackageInstalls()) { tell("업데이트 설치를 취소했어요."); return; }
        Uri uri = new Uri.Builder().scheme("content").authority(UpdateApkProvider.AUTHORITY).appendPath(name).build();
        Intent install = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, UpdateApkProvider.MIME)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try { activity.startActivity(install); }
        catch (RuntimeException e) { tell("Android 설치 화면을 열지 못했어요."); }
    }
}
