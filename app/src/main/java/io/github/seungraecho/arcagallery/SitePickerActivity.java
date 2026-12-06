package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public final class SitePickerActivity extends Activity {
    private AppUpdate updater;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        updater = new AppUpdate(this, state);
        setContentView(R.layout.site_picker);
        findViewById(R.id.open_arca).setOnClickListener(v ->
            startActivity(new Intent(this, GalleryActivity.class)));
        findViewById(R.id.open_pixiv).setOnClickListener(v ->
            startActivity(new Intent(this, PixivActivity.class)));
        findViewById(R.id.check_update).setOnClickListener(v -> updater.check());
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        updater.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == AppUpdate.PERMISSION_REQUEST) updater.afterPermission();
    }
}
