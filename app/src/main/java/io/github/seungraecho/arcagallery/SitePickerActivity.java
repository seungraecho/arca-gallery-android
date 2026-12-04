package io.github.seungraecho.arcagallery;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public final class SitePickerActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.site_picker);
        findViewById(R.id.open_arca).setOnClickListener(v ->
            startActivity(new Intent(this, GalleryActivity.class)));
        findViewById(R.id.open_pixiv).setOnClickListener(v ->
            startActivity(new Intent(this, PixivActivity.class)));
    }
}
