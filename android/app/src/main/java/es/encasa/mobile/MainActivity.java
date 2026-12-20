package es.encasa.mobile;

import android.app.Activity;
import android.os.Bundle;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.net.Uri;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

// Only bundled content under a dedicated HTTPS path is rendered. The
// server already permits this origin, so the existing authenticated API
// works without weakening its CORS or authorization checks.
public class MainActivity extends Activity {
    private static final String HOST = "popitop99.github.io";
    private static final String PREFIX = "/home/android-local/";
    private static final String START = "https://" + HOST + PREFIX + "index.html";
    private static final String API = "vbikzngdcupandassomf.supabase.co";
    private WebView web;
    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        web = new WebView(this);
        setContentView(web);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setBuiltInZoomControls(false);
        settings.setSafeBrowsingEnabled(true);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                return !local(u);
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (local(u)) {
                    String path = u.getPath().substring(PREFIX.length());
                    if (path.isEmpty()) path = "index.html";
                    if (path.contains("..") || !path.matches("[A-Za-z0-9_./-]+")) return blocked(404, "Not Found");
                    try {
                        InputStream in = getAssets().open(path);
                        String mime = path.endsWith(".html") ? "text/html" : path.endsWith(".css") ? "text/css" :
                                (path.endsWith(".js") || path.endsWith(".mjs")) ? "text/javascript" :
                                path.endsWith(".json") ? "application/json" : "text/plain";
                        Map<String,String> headers = new HashMap<>();
                        headers.put("Cache-Control", "no-store");
                        headers.put("X-Content-Type-Options", "nosniff");
                        return new WebResourceResponse(mime, "UTF-8", 200, "OK", headers, in);
                    } catch (Exception notFound) { return blocked(404, "Not Found"); }
                }
                if ("https".equals(u.getScheme()) && API.equals(u.getHost()) && !request.isForMainFrame()) return null;
                return blocked(403, "Forbidden");
            }
        });
        web.loadUrl(START);
    }
    private static boolean local(Uri u) {
        return "https".equals(u.getScheme()) && HOST.equals(u.getHost()) && (u.getPort()==-1 || u.getPort()==443)
                && u.getPath()!=null && u.getPath().startsWith(PREFIX);
    }
    private static WebResourceResponse blocked(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason, Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("(()=>{const b=document.querySelector('[data-action=close-modal]');if(b){b.click();return true;}return false;})()", handled -> { if (!"true".equals(handled)) moveTaskToBack(true); });
    }
    @Override protected void onDestroy() { if (web != null) { web.stopLoading(); web.destroy(); } super.onDestroy(); }
}
