package com.mgrxyal.comfystudio;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQ = 1001;
    private static final String APP_USER_AGENT = "ComfyStudio/4.3.3 (Android; WebView)";

    private String userAgentFor(URL url, String fallback) {
        String host = url.getHost().toLowerCase(java.util.Locale.US);
        if (host.contains("pinggy") || host.contains("ntfy.sh")) return APP_USER_AGENT;
        String saved = prefs.getString("server_url", "");
        if (saved != null && !saved.isEmpty()) {
            try {
                if (host.equalsIgnoreCase(new URL(saved).getHost())) return APP_USER_AGENT;
            } catch (Exception ignored) {
            }
        }
        return fallback;
    }
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private SharedPreferences prefs;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private String pendingDeepLinkUrl = null;
    private String pendingDeepLinkRelay = null;
    private boolean pageLoaded = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("comfy_studio_prefs", MODE_PRIVATE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            getWindow().setStatusBarColor(Color.parseColor("#0B0D14"));
            getWindow().setNavigationBarColor(Color.parseColor("#0B0D14"));
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0B0D14"));
        setContentView(webView);

        WebSettings ws = webView.getSettings();
        ws.setUserAgentString(APP_USER_AGENT);
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);

        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("file".equals(scheme)) {
                    return false;
                }
                if ("comfystudio".equalsIgnoreCase(scheme)) {
                    handleDeepLinkUri(uri);
                    return true;
                }
                openExternal(uri.toString());
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                dispatchPendingDeepLink();
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);

                String[] acceptTypes = params.getAcceptTypes();
                String mime = "*/*";
                if (acceptTypes != null && acceptTypes.length > 0 && acceptTypes[0] != null && !acceptTypes[0].isEmpty()) {
                    if (acceptTypes.length == 1) {
                        mime = acceptTypes[0];
                    } else {
                        mime = "*/*";
                        intent.putExtra(Intent.EXTRA_MIME_TYPES, acceptTypes);
                    }
                }
                intent.setType(mime);
                if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }

                try {
                    startActivityForResult(Intent.createChooser(intent, "Select File"), FILE_CHOOSER_REQ);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage consoleMessage) {
                return true;
            }
        });

        handleDeepLinkIntent(getIntent());
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLinkIntent(intent);
    }

    private void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        Uri data = intent.getData();
        if (data != null && "comfystudio".equalsIgnoreCase(data.getScheme()) && "connect".equalsIgnoreCase(data.getHost())) {
            handleDeepLinkUri(data);
        }
    }

    private void handleDeepLinkUri(Uri uri) {
        if (uri == null) return;
        String targetUrl = uri.getQueryParameter("url");
        String relayTopic = uri.getQueryParameter("relay");
        if (targetUrl != null && !targetUrl.trim().isEmpty()) {
            pendingDeepLinkUrl = targetUrl.trim();
            pendingDeepLinkRelay = (relayTopic != null && !relayTopic.trim().isEmpty()) ? relayTopic.trim() : "";
            if (prefs != null) {
                SharedPreferences.Editor ed = prefs.edit().putString("server_url", pendingDeepLinkUrl);
                if (!pendingDeepLinkRelay.isEmpty()) ed.putString("relay_topic", pendingDeepLinkRelay);
                ed.apply();
            }
            dispatchPendingDeepLink();
        }
    }

    private void dispatchPendingDeepLink() {
        if (pendingDeepLinkUrl == null || webView == null || !pageLoaded) return;
        final String u = pendingDeepLinkUrl;
        final String r = pendingDeepLinkRelay != null ? pendingDeepLinkRelay : "";
        pendingDeepLinkUrl = null;
        pendingDeepLinkRelay = null;
        mainHandler.postDelayed(() -> {
            if (webView != null) {
                webView.evaluateJavascript("if(window.onDeepLinkConnect){window.onDeepLinkConnect(" + JSONObject.quote(u) + "," + JSONObject.quote(r) + ");}", null);
            }
        }, 300);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            mainHandler.postDelayed(() -> {
                if (webView != null) {
                    webView.evaluateJavascript("if(window.__onAndroidResume){window.__onAndroidResume();}", null);
                }
            }, 350);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    results = new Uri[clip.getItemCount()];
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        results[i] = clip.getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private void openExternal(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            mainHandler.post(() -> Toast.makeText(this, "Could not open link: " + e.getMessage(), Toast.LENGTH_SHORT).show());
        }
    }

    private String saveBytesToDevice(String filename, String mimeType, byte[] bytes) throws Exception {
        String safeName = filename.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (mimeType == null || mimeType.isEmpty()) {
            mimeType = "application/octet-stream";
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContentResolver();
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);

            Uri collection;
            String relPath;
            if (mimeType.startsWith("image/")) {
                collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                relPath = Environment.DIRECTORY_PICTURES + "/ComfyStudio";
            } else if (mimeType.startsWith("video/")) {
                collection = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                relPath = Environment.DIRECTORY_MOVIES + "/ComfyStudio";
            } else {
                collection = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
                relPath = Environment.DIRECTORY_DOWNLOADS + "/ComfyStudio";
            }
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, relPath);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) {
                throw new Exception("MediaStore insert returned null");
            }
            try (OutputStream out = resolver.openOutputStream(itemUri)) {
                if (out == null) throw new Exception("Failed to open output stream");
                out.write(bytes);
                out.flush();
            }
            values.clear();
            values.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(itemUri, values, null, null);
            return relPath + "/" + safeName;
        } else {
            File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "ComfyStudio");
            if (!dir.exists()) dir.mkdirs();
            File outFile = new File(dir, safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(bytes);
                fos.flush();
            }
            MediaScannerConnection.scanFile(this, new String[]{outFile.getAbsolutePath()}, new String[]{mimeType}, null);
            return outFile.getAbsolutePath();
        }
    }

    private byte[] downloadBytes(String urlStr, int maxBytes) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setInstanceFollowRedirects(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", userAgentFor(url, "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"));
            int code = conn.getResponseCode();
            if (code >= 400) {
                throw new Exception("HTTP " + code);
            }
            try (InputStream in = conn.getInputStream();
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16384];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > maxBytes) {
                        throw new Exception("File exceeds limit (" + (maxBytes / (1024 * 1024)) + " MB)");
                    }
                    bos.write(buf, 0, n);
                }
                return bos.toByteArray();
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String extractMetaContent(String html, String propertyOrName) {
        String[] patterns = new String[]{
            "<meta[^>]+(?:property|name)=[\"\']" + Pattern.quote(propertyOrName) + "[\"\'][^>]+content=[\"\']([^\"\']+)[\"\']",
            "<meta[^>]+content=[\"\']([^\"\']+)[\"\'][^>]+(?:property|name)=[\"\']" + Pattern.quote(propertyOrName) + "[\"\']"
        };
        for (String p : patterns) {
            Matcher m = Pattern.compile(p, Pattern.CASE_INSENSITIVE).matcher(html);
            if (m.find()) {
                return m.group(1).replace("&amp;", "&");
            }
        }
        return null;
    }

    private String extractYouTubeId(String url) {
        String[] pats = new String[]{
            "(?:youtube\\.com/watch\\?.*v=|youtu\\.be/|youtube\\.com/shorts/|youtube\\.com/embed/)([A-Za-z0-9_-]{11})"
        };
        for (String p : pats) {
            Matcher m = Pattern.compile(p, Pattern.CASE_INSENSITIVE).matcher(url);
            if (m.find()) return m.group(1);
        }
        return null;
    }


    private void reportUpdateProgress(final int pct, final String status) {
        mainHandler.post(new Runnable() {
            @Override
            public void run() {
                if (webView == null) return;
                String js = "if(window.onUpdateProgress){window.onUpdateProgress(" + pct + "," + JSONObject.quote(status == null ? "" : status) + ");}";
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void launchApkInstaller() {
        try {
            File f = new File(new File(getCacheDir(), "updates"), "ComfyStudio-update.apk");
            if (!f.exists()) {
                Toast.makeText(this, "No downloaded update APK found", Toast.LENGTH_SHORT).show();
                return;
            }
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                Toast.makeText(this, "Allow Comfy Studio to install updates, then tap Install Update again", Toast.LENGTH_LONG).show();
                Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(settings);
                return;
            }
            Uri uri = Uri.parse("content://com.mgrxyal.comfystudio.apkprovider/update.apk");
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            intent.putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "Installer error: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private class AndroidBridge {
        @JavascriptInterface
        public String saveBase64File(String filename, String mimeType, String base64Data) {
            JSONObject res = new JSONObject();
            try {
                String clean = base64Data;
                int comma = clean.indexOf(',');
                if (comma >= 0) clean = clean.substring(comma + 1);
                byte[] bytes = Base64.decode(clean, Base64.DEFAULT);
                String savedPath = saveBytesToDevice(filename, mimeType, bytes);
                res.put("ok", true);
                res.put("path", savedPath);
                res.put("bytes", bytes.length);
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public String saveFromUrl(String urlStr, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                byte[] bytes = downloadBytes(urlStr, 120 * 1024 * 1024);
                String savedPath = saveBytesToDevice(filename, mimeType, bytes);
                res.put("ok", true);
                res.put("path", savedPath);
                res.put("bytes", bytes.length);
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public String fetchUrlBytes(String urlStr) {
            JSONObject res = new JSONObject();
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("User-Agent", userAgentFor(url, "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"));
                int code = conn.getResponseCode();
                if (code >= 400) throw new Exception("HTTP " + code);
                String ct = conn.getContentType();
                if (ct == null) ct = "application/octet-stream";
                if (ct.contains(";")) ct = ct.substring(0, ct.indexOf(';')).trim();

                try (InputStream in = conn.getInputStream();
                     ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[16384];
                    int n, total = 0;
                    int limit = 10 * 1024 * 1024;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > limit) throw new Exception("Response > 10MB");
                        bos.write(buf, 0, n);
                    }
                    String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    res.put("ok", true);
                    res.put("mimeType", ct);
                    res.put("base64", b64);
                }
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {}
            } finally {
                if (conn != null) conn.disconnect();
            }
            return res.toString();
        }

        @JavascriptInterface
        public String fetchUrlMeta(String urlStr) {
            JSONObject res = new JSONObject();
            HttpURLConnection conn = null;
            try {
                // Fast path for YouTube URLs
                String ytId = extractYouTubeId(urlStr);
                if (ytId != null) {
                    res.put("ok", true);
                    res.put("type", "webpage");
                    res.put("title", "YouTube Video (" + ytId + ")");
                    String thumbUrl = "https://i.ytimg.com/vi/" + ytId + "/maxresdefault.jpg";
                    byte[] imgBytes;
                    try {
                        imgBytes = downloadBytes(thumbUrl, 6 * 1024 * 1024);
                    } catch (Exception ex) {
                        thumbUrl = "https://i.ytimg.com/vi/" + ytId + "/hqdefault.jpg";
                        imgBytes = downloadBytes(thumbUrl, 6 * 1024 * 1024);
                    }
                    res.put("imageUrl", thumbUrl);
                    res.put("mimeType", "image/jpeg");
                    res.put("base64", Base64.encodeToString(imgBytes, Base64.NO_WRAP));
                    return res.toString();
                }

                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(15000);
                conn.setRequestProperty("User-Agent", userAgentFor(url, "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36"));
                int code = conn.getResponseCode();
                if (code >= 400) throw new Exception("HTTP " + code);
                String ct = conn.getContentType();
                if (ct == null) ct = "";
                String cleanCt = ct.contains(";") ? ct.substring(0, ct.indexOf(';')).trim() : ct.trim();
                String finalUrl = conn.getURL().toString();

                if (cleanCt.startsWith("video/") || finalUrl.matches("(?i).*\\.(mp4|webm|mov)(\\?.*)?$")) {
                    res.put("ok", true);
                    res.put("type", "video");
                    res.put("videoUrl", finalUrl);
                    res.put("mimeType", cleanCt.isEmpty() ? "video/mp4" : cleanCt);
                    return res.toString();
                }

                if (cleanCt.startsWith("image/")) {
                    try (InputStream in = conn.getInputStream();
                         ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[16384];
                        int n, total = 0;
                        while ((n = in.read(buf)) != -1) {
                            total += n;
                            if (total > 8 * 1024 * 1024) break;
                            bos.write(buf, 0, n);
                        }
                        res.put("ok", true);
                        res.put("type", "image");
                        res.put("mimeType", cleanCt);
                        res.put("base64", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
                        return res.toString();
                    }
                }

                // Parse HTML for og:video / og:image / title
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                try (InputStream in = conn.getInputStream()) {
                    byte[] buf = new byte[8192];
                    int n, total = 0;
                    while ((n = in.read(buf)) != -1 && total < 512 * 1024) {
                        bos.write(buf, 0, n);
                        total += n;
                    }
                }
                String html = new String(bos.toByteArray(), StandardCharsets.UTF_8);

                String title = extractMetaContent(html, "og:title");
                if (title == null) {
                    Matcher tm = Pattern.compile("<title[^>]*>([^<]+)</title>", Pattern.CASE_INSENSITIVE).matcher(html);
                    if (tm.find()) title = tm.group(1).trim();
                }
                String videoUrl = extractMetaContent(html, "og:video:secure_url");
                if (videoUrl == null) videoUrl = extractMetaContent(html, "og:video:url");
                if (videoUrl == null) videoUrl = extractMetaContent(html, "og:video");
                if (videoUrl == null) {
                    Matcher vm = Pattern.compile("<(?:video|source)[^>]+src=[\"\']([^\"\']+\\.(?:mp4|webm)[^\"\']*)[\"\']", Pattern.CASE_INSENSITIVE).matcher(html);
                    if (vm.find()) videoUrl = vm.group(1);
                }

                String imageUrl = extractMetaContent(html, "og:image:secure_url");
                if (imageUrl == null) imageUrl = extractMetaContent(html, "og:image");
                if (imageUrl == null) imageUrl = extractMetaContent(html, "twitter:image");

                res.put("ok", true);
                res.put("type", "webpage");
                if (title != null) res.put("title", title);
                if (videoUrl != null) {
                    if (videoUrl.startsWith("//")) videoUrl = "https:" + videoUrl;
                    res.put("videoUrl", videoUrl);
                }
                if (imageUrl != null) {
                    if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
                    res.put("imageUrl", imageUrl);
                    try {
                        byte[] imgBytes = downloadBytes(imageUrl, 6 * 1024 * 1024);
                        String imgMime = imageUrl.toLowerCase().contains(".png") ? "image/png" : "image/jpeg";
                        res.put("mimeType", imgMime);
                        res.put("base64", Base64.encodeToString(imgBytes, Base64.NO_WRAP));
                    } catch (Exception ignored) {}
                }
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {}
            } finally {
                if (conn != null) conn.disconnect();
            }
            return res.toString();
        }


        @JavascriptInterface
        public String httpRequest(String method, String urlStr, String headersJson, String body) {
            JSONObject res = new JSONObject();
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(180000);
                String m = (method == null || method.trim().isEmpty()) ? "GET" : method.trim().toUpperCase();
                conn.setRequestMethod(m);
                conn.setRequestProperty("User-Agent", APP_USER_AGENT);
                conn.setRequestProperty("Accept", "application/json, */*");
                if (headersJson != null && headersJson.trim().startsWith("{")) {
                    JSONObject h = new JSONObject(headersJson);
                    Iterator<String> keys = h.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, String.valueOf(h.get(k)));
                    }
                }
                if (body != null && !body.isEmpty() && !m.equals("GET") && !m.equals("HEAD")) {
                    conn.setDoOutput(true);
                    if (conn.getRequestProperty("Content-Type") == null) {
                        conn.setRequestProperty("Content-Type", "application/json");
                    }
                    byte[] out = body.getBytes(StandardCharsets.UTF_8);
                    try (OutputStream os = conn.getOutputStream()) {
                        os.write(out);
                        os.flush();
                    }
                }
                int code = conn.getResponseCode();
                InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                if (in != null) {
                    byte[] buf = new byte[16384];
                    int n;
                    int total = 0;
                    while ((n = in.read(buf)) != -1) {
                        total += n;
                        if (total > 25 * 1024 * 1024) break;
                        bos.write(buf, 0, n);
                    }
                    in.close();
                }
                String ct = conn.getContentType();
                res.put("ok", code >= 200 && code < 400);
                res.put("status", code);
                res.put("contentType", ct == null ? "" : ct);
                res.put("body", new String(bos.toByteArray(), StandardCharsets.UTF_8));
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("status", 0);
                    res.put("error", e.getMessage() == null ? e.toString() : e.getMessage());
                } catch (Exception ignored) {}
            } finally {
                if (conn != null) conn.disconnect();
            }
            return res.toString();
        }

        @JavascriptInterface
        public String fetchUrlBase64Large(String urlStr) {
            JSONObject res = new JSONObject();
            try {
                byte[] bytes = downloadBytes(urlStr, 150 * 1024 * 1024);
                res.put("ok", true);
                res.put("bytes", bytes.length);
                res.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            } catch (Exception e) {
                try {
                    res.put("ok", false);
                    res.put("error", e.getMessage());
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public String getAppVersionInfo() {
            JSONObject res = new JSONObject();
            try {
                android.content.pm.PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
                long code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                res.put("versionCode", code);
                res.put("versionName", pi.versionName);
                res.put("packageName", getPackageName());
            } catch (Exception e) {
                try {
                    res.put("versionCode", 16);
                    res.put("versionName", "4.3.3");
                    res.put("packageName", "com.mgrxyal.comfystudio");
                } catch (Exception ignored) {}
            }
            return res.toString();
        }

        @JavascriptInterface
        public boolean canInstallPackages() {
            if (Build.VERSION.SDK_INT >= 26) {
                return getPackageManager().canRequestPackageInstalls();
            }
            return true;
        }

        @JavascriptInterface
        public void openInstallPermissionSettings() {
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                }
            } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void downloadAndInstallApk(final String apkUrl) {
            new Thread(new Runnable() {
                @Override
                public void run() {
                    HttpURLConnection conn = null;
                    try {
                        reportUpdateProgress(0, "Starting download...");
                        File dir = new File(getCacheDir(), "updates");
                        if (!dir.exists() && !dir.mkdirs()) throw new Exception("Could not create updates folder");
                        File outFile = new File(dir, "ComfyStudio-update.apk");
                        File tmpFile = new File(dir, "ComfyStudio-update.apk.part");

                        URL url = new URL(apkUrl);
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setConnectTimeout(20000);
                        conn.setReadTimeout(60000);
                        conn.setRequestProperty("User-Agent", APP_USER_AGENT);
                        conn.setRequestProperty("Accept", "application/octet-stream, application/vnd.android.package-archive, */*");
                        int code = conn.getResponseCode();
                        if (code >= 400) throw new Exception("HTTP " + code);
                        long total = conn.getContentLength();
                        long done = 0;
                        int lastPct = -1;
                        try (InputStream in = conn.getInputStream();
                             FileOutputStream fos = new FileOutputStream(tmpFile)) {
                            byte[] buf = new byte[32768];
                            int n;
                            while ((n = in.read(buf)) != -1) {
                                fos.write(buf, 0, n);
                                done += n;
                                int pct = total > 0 ? (int) Math.min(99, (done * 100) / total) : 0;
                                if (pct != lastPct) {
                                    lastPct = pct;
                                    reportUpdateProgress(pct, "Downloading update... " + (done / 1024) + " KB" + (total > 0 ? " / " + (total / 1024) + " KB" : ""));
                                }
                            }
                            fos.flush();
                        }
                        byte[] head = new byte[4];
                        try (java.io.FileInputStream fis = new java.io.FileInputStream(tmpFile)) {
                            int r = fis.read(head);
                            if (r < 2 || head[0] != 'P' || head[1] != 'K') {
                                tmpFile.delete();
                                throw new Exception("Downloaded file is not a valid APK (missing PK header)");
                            }
                        }
                        if (outFile.exists()) outFile.delete();
                        if (!tmpFile.renameTo(outFile)) throw new Exception("Could not store update APK");
                        reportUpdateProgress(100, "Download complete. Opening installer...");
                        mainHandler.post(new Runnable() {
                            @Override
                            public void run() {
                                launchApkInstaller();
                            }
                        });
                    } catch (Exception e) {
                        reportUpdateProgress(-1, "Update failed: " + (e.getMessage() == null ? e.toString() : e.getMessage()));
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                }
            }, "cs-apk-update").start();
        }

        @JavascriptInterface
        public void installDownloadedApk() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    launchApkInstaller();
                }
            });
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            openExternal(url);
        }

        @JavascriptInterface
        public boolean copyToClipboard(String text) {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("ComfyStudio", text));
                    return true;
                }
            } catch (Exception ignored) {}
            return false;
        }

        @JavascriptInterface
        public String readClipboard() {
            try {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                    CharSequence cs = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                    return cs != null ? cs.toString() : "";
                }
            } catch (Exception ignored) {}
            return "";
        }

        @JavascriptInterface
        public String getPref(String key, String defVal) {
            return prefs.getString(key, defVal);
        }

        @JavascriptInterface
        public void setPref(String key, String val) {
            prefs.edit().putString(key, val).apply();
        }

        @JavascriptInterface
        public void showToast(String msg) {
            mainHandler.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show());
        }
    }
}
