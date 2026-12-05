package io.github.seungraecho.arcagallery;

import android.app.DownloadManager;
import android.content.*;
import android.database.Cursor;
import android.database.sqlite.*;
import android.net.Uri;
import android.os.Environment;
import android.util.Log;
import android.webkit.CookieManager;
import android.widget.Toast;
import org.json.*;
import java.util.*;

public final class SaveQueue extends android.app.job.JobService {
    private static final class Store extends SQLiteOpenHelper {
        Store(Context c) { super(c, "gallery-saves.db", null, 1); }
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE files(batch TEXT,page INTEGER,urls TEXT,agent TEXT,attempt INTEGER DEFAULT 0,job INTEGER DEFAULT 0,PRIMARY KEY(batch,page))");
            db.execSQL("CREATE INDEX jobs ON files(job)");
        }
        public void onUpgrade(SQLiteDatabase db,int oldVersion,int version) {}
    }
    private static Store store;
    private static SQLiteDatabase database(Context c) {
        if (store == null) store = new Store(c.getApplicationContext());
        return store.getWritableDatabase();
    }
    static synchronized int add(Context c, JSONArray files, String batch, String agent) {
        SQLiteDatabase db = database(c);
        int count = 0;
        db.beginTransaction();
        try {
            for (int i=0;i<files.length();i++) {
                JSONObject f = files.optJSONObject(i);
                if (f == null) continue;
                LinkedHashSet<String> urls = new LinkedHashSet<>();
                urls.add(f.optString("url"));
                JSONArray others = f.optJSONArray("alternatives");
                if (others != null) for (int j=0;j<others.length();j++) urls.add(others.optString(j));
                urls.removeIf(s -> !"https".equals(Uri.parse(s).getScheme()) || Uri.parse(s).getHost()==null);
                if (urls.isEmpty()) continue;
                db.execSQL("INSERT INTO files(batch,page,urls,agent) VALUES(?,?,?,?)",
                    new Object[]{batch,f.optInt("page"),new JSONArray(urls).toString(),agent});
                count++;
            }
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
        ensureWorker(c);
        advance(c,batch);
        return count;
    }
    static synchronized void resume(Context c) {
        if (hasFiles(c)) ensureWorker(c);
    }
    private static boolean hasFiles(Context c) {
        return android.database.DatabaseUtils.queryNumEntries(database(c),"files") > 0;
    }
    private static final int JOB = 413;
    private static void ensureWorker(Context c) {
        android.app.job.JobScheduler scheduler=c.getSystemService(android.app.job.JobScheduler.class);
        if (scheduler.getPendingJob(JOB)==null) scheduler.schedule(new android.app.job.JobInfo.Builder(
            JOB,new ComponentName(c,SaveQueue.class)).setRequiredNetworkType(android.app.job.JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true).build());
    }
    private final android.os.Handler main=new android.os.Handler(android.os.Looper.getMainLooper());
    private android.app.job.JobParameters active;
    private static synchronized boolean progress(Context c) {
        ArrayList<String> batches=new ArrayList<>();
        try (Cursor rows=database(c).rawQuery("SELECT DISTINCT batch FROM files",null)) {
            while(rows.moveToNext()) batches.add(rows.getString(0));
        }
        for(String batch:batches) advance(c,batch);
        return hasFiles(c);
    }
    private void poll(android.app.job.JobParameters params) {
        if(active!=params) return;
        new Thread(() -> {
            boolean remaining=progress(this);
            main.post(() -> {
                if(active!=params) return;
                synchronized(SaveQueue.class) {
                    if(remaining || hasFiles(this)) main.postDelayed(() -> poll(params),2000);
                    else { active=null; jobFinished(params,false); }
                }
            });
        }).start();
    }
    @Override public boolean onStartJob(android.app.job.JobParameters params) {
        active=params; poll(params); return true;
    }
    @Override public boolean onStopJob(android.app.job.JobParameters params) {
        active=null; main.removeCallbacksAndMessages(null); return true;
    }

    // One outstanding system transfer per post, so a second post can start immediately.
    private static void advance(Context c,String batch) {
        SQLiteDatabase db=database(c);
        DownloadManager manager=(DownloadManager)c.getSystemService(Context.DOWNLOAD_SERVICE);
        for (;;) {
            try(Cursor row=db.rawQuery("SELECT page,urls,agent,attempt,job FROM files WHERE batch=? ORDER BY page LIMIT 1",new String[]{batch})) {
                if(!row.moveToFirst()) return;
                int page=row.getInt(0), attempt=row.getInt(3);
                String[] key={batch,Integer.toString(page)};
                JSONArray urls=new JSONArray(row.getString(1));
                long job=row.getLong(4);
                int reason=0;
                if(job!=0) {
                    try(Cursor result=manager.query(new DownloadManager.Query().setFilterById(job))) {
                        if(result==null) return;
                        if(!result.moveToFirst()) { db.delete("files","batch=? AND page=?",key); continue; }
                        int status=result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                        if(status==DownloadManager.STATUS_SUCCESSFUL) { db.delete("files","batch=? AND page=?",key); continue; }
                        if(status!=DownloadManager.STATUS_FAILED) return;
                        reason=result.getInt(result.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                    }
                    Log.w("ArcaGallery","Download failed: page="+page+" reason="+reason);
                    attempt++;
                }
                if(attempt>=urls.length()+1 || reason==DownloadManager.ERROR_INSUFFICIENT_SPACE ||
                        reason==DownloadManager.ERROR_DEVICE_NOT_FOUND) {
                    String message=page+"번째 파일 저장 실패 (다운로드 관리자 코드 "+reason+")";
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() ->
                        Toast.makeText(c,message,Toast.LENGTH_LONG).show());
                    db.delete("files","batch=? AND page=?",key); continue;
                }
                // Retry the original once, then try the media URLs used by the viewer.
                Uri uri=Uri.parse(urls.getString(Math.max(0,attempt-1)));
                String path=uri.getLastPathSegment();
                String ext=path==null?"":path.substring(path.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
                String name=String.format(Locale.ROOT,"%s-%03d%s%s",batch,page,attempt==0?"":"-r"+attempt,
                    ext.matches("jpg|jpeg|png|gif|webp|avif|bmp|svg|mp4|webm|mov|m4v|ogv|zip")?"."+ext:"");
                DownloadManager.Request req=new DownloadManager.Request(uri);
                req.setTitle(name);
                req.addRequestHeader("User-Agent",row.getString(2));
                req.addRequestHeader("Referer","i.pximg.net".equals(uri.getHost()) ? "https://www.pixiv.net/" : "https://arca.live/");
                String cookie=CookieManager.getInstance().getCookie(uri.toString());
                if(cookie!=null && !cookie.isEmpty()) req.addRequestHeader("Cookie",cookie);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS,"ArcaGallery/"+name);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                long next;
                try {
                    next=manager.enqueue(req);
                } catch(RuntimeException e) {
                    Log.e("ArcaGallery","DownloadManager rejected page "+page,e);
                    String message=page+"번째 파일의 다운로드를 등록하지 못했어요.";
                    new android.os.Handler(android.os.Looper.getMainLooper()).post(() ->
                        Toast.makeText(c,message,Toast.LENGTH_LONG).show());
                    db.delete("files","batch=? AND page=?",key);
                    continue;
                }
                db.execSQL("UPDATE files SET attempt=?,job=? WHERE batch=? AND page=?",new Object[]{attempt,next,batch,page});
                return;
            } catch(JSONException | IllegalArgumentException e) {
                Log.e("ArcaGallery","Could not schedule saved batch",e);
                return;
            }
        }
    }
}
