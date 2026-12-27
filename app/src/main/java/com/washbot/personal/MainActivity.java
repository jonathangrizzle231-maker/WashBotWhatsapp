package com.washbot.personal;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.Toast;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.graphics.Color;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;

/** Offline simulator. No SMS bridge or network permissions. Explicit WhatsApp chat links only. */
public final class MainActivity extends Activity {
    private WebView web;
    private static final int PICK_SHEET = 101;
    private ValueCallback<Uri[]> pendingFile;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setStatusBarColor(Color.rgb(8,22,36));
        getWindow().setNavigationBarColor(Color.rgb(8,22,36));
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(8,22,36));
        if (android.os.Build.VERSION.SDK_INT >= 35) {
            frame.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        web = new WebView(this);
        frame.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(frame);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        // Access is limited to files explicitly selected through Android’s document picker.
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pendingFile != null) pendingFile.onReceiveValue(null);
                pendingFile = callback;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("*/*");
                pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    "text/csv", "text/comma-separated-values", "application/csv", "text/plain",
                    "application/octet-stream"
                });
                pick.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { startActivityForResult(pick, PICK_SHEET); }
                catch (Exception e) {
                    pendingFile.onReceiveValue(null); pendingFile = null;
                    Toast.makeText(MainActivity.this, "No document picker available.", Toast.LENGTH_LONG).show();
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri uri = r.getUrl();
                if (uri.toString().startsWith("file:///android_asset/")) return false;
                if (r.isForMainFrame() && r.hasGesture() && "https".equals(uri.getScheme())
                        && "wa.me".equals(uri.getHost()) && uri.getPath() != null
                        && uri.getPath().matches("/1[2-9][0-9]{2}[2-9][0-9]{6}")
                        && uri.getQueryParameterNames().size() == 1
                        && uri.getQueryParameter("text") != null) {
                    Intent open = new Intent(Intent.ACTION_VIEW, uri);
                    open.setPackage("com.whatsapp");
                    try { startActivity(open); }
                    catch (Exception e) {
                        Toast.makeText(MainActivity.this, "Regular WhatsApp could not open this chat.", Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (r.getUrl().toString().startsWith("file:///android_asset/")) return null;
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        web.loadUrl("file:///android_asset/index.html");
    }
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK_SHEET || pendingFile == null) return;
        Uri uri = resultCode == RESULT_OK && data != null ? data.getData() : null;
        pendingFile.onReceiveValue(uri != null && "content".equals(uri.getScheme()) ? new Uri[]{uri} : null);
        pendingFile = null;
    }
    @Override protected void onDestroy(){
        if(pendingFile != null){pendingFile.onReceiveValue(null);pendingFile=null;}
        if(web!=null){web.destroy();web=null;}super.onDestroy();
    }
}
