package com.yourpc.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.content.Intent;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.JavascriptInterface;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.webkit.ConsoleMessage;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;

public final class MainActivity extends Activity {
    private static final String TAG = "YourPC";
    private static final int YOUR_PC_WEB_PORT = 3301;
    private static final String SERVER_KEY = "server_base";
    private static final String PINNED_FP_KEY = "pinned_fingerprint";
    private static final String EXPECTED_FP_KEY = "expected_fingerprint";
    private static final int CAMERA_PERMISSION_REQ = 101;

    private WebView webView;
    private String dashboardUrl;
    private FrameLayout scannerContainer;
    private SimpleQrScannerView scannerView;
    private static final int AUDIO_PERMISSION_REQ = 102;
    private SpeechRecognizer speechRecognizer;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        buildLayout();
        String saved = getPreferences(MODE_PRIVATE).getString(SERVER_KEY, "");
        if (saved.isEmpty()) {
            showConnectionMenu();
        } else {
            String isolatedServer = normalize(saved);
            if (isolatedServer == null) {
                getPreferences(MODE_PRIVATE).edit().remove(SERVER_KEY).apply();
                showConnectionMenu();
            } else {
                // Migrate legacy saved dashboard ports to the dedicated Your PC HTTPS endpoint.
                getPreferences(MODE_PRIVATE).edit().putString(SERVER_KEY, isolatedServer).apply();
                connect(isolatedServer);
            }
        }
    }

    private void buildLayout() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundResource(R.drawable.yourpc_wallpaper);

        // Top Navigation Bar
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(12), dp(4), dp(12), dp(4));
        bar.setBackgroundColor(Color.argb(224, 7, 24, 52));

        TextView title = new TextView(this);
        title.setText("Your PC");
        title.setTextColor(Color.WHITE);
        title.setTextSize(18);
        title.setTypeface(null, 1);
        bar.addView(title, new LinearLayout.LayoutParams(0, dp(48), 1));

        Button findBtn = new Button(this);
        findBtn.setText("Find My PC");
        findBtn.setOnClickListener(v -> startPcDiscovery());
        bar.addView(findBtn);

        Button scanBtn = new Button(this);
        scanBtn.setText("Scan QR");
        scanBtn.setOnClickListener(v -> checkCameraAndScan());
        bar.addView(scanBtn);

        Button serverBtn = new Button(this);
        serverBtn.setText("Connect");
        serverBtn.setOnClickListener(v -> showConnectionMenu());
        bar.addView(serverBtn);

        FrameLayout contentFrame = new FrameLayout(this);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.TRANSPARENT);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.addJavascriptInterface(new VoiceBridge(), "YourPCVoice");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                Log.d(TAG, "[WebView Console] " + cm.message());
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return true;
                Uri target = request.getUrl();
                if (dashboardUrl == null) return true;
                Uri allowed = Uri.parse(dashboardUrl);
                boolean sameScheme = allowed.getScheme() != null && allowed.getScheme().equalsIgnoreCase(target.getScheme());
                boolean sameHost = allowed.getHost() != null && allowed.getHost().equalsIgnoreCase(target.getHost());
                int allowedPort = allowed.getPort() != -1 ? allowed.getPort() : ("https".equalsIgnoreCase(allowed.getScheme()) ? 443 : 80);
                int targetPort = target.getPort() != -1 ? target.getPort() : ("https".equalsIgnoreCase(target.getScheme()) ? 443 : 80);
                if (sameScheme && sameHost && allowedPort == targetPort) {
                    return false;
                }
                Log.w(TAG, "Blocked navigation to external host: " + target);
                return true;
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                String actualFp = fingerprintOf(error.getCertificate());
                String pinnedFp = getPreferences(MODE_PRIVATE).getString(PINNED_FP_KEY, "").replace(":", "").replace(" ", "").toLowerCase(java.util.Locale.US);
                String expectedFp = getPreferences(MODE_PRIVATE).getString(EXPECTED_FP_KEY, "").replace(":", "").replace(" ", "").toLowerCase(java.util.Locale.US);
                if (actualFp.isEmpty()) {
                    handler.cancel();
                    Toast.makeText(MainActivity.this, "Could not verify the PC certificate. Connection rejected.", Toast.LENGTH_LONG).show();
                    return;
                }
                if (!expectedFp.isEmpty() && !expectedFp.equalsIgnoreCase(actualFp)) {
                    handler.cancel();
                    Toast.makeText(MainActivity.this, "The PC certificate does not match the scanned QR code. Connection rejected.", Toast.LENGTH_LONG).show();
                    return;
                }
                if (!pinnedFp.isEmpty()) {
                    if (pinnedFp.equalsIgnoreCase(actualFp)) {
                        getPreferences(MODE_PRIVATE).edit().remove(EXPECTED_FP_KEY).apply();
                        handler.proceed();
                    } else {
                        handler.cancel();
                        Toast.makeText(MainActivity.this, "PC certificate fingerprint changed. Connection rejected.", Toast.LENGTH_LONG).show();
                    }
                    return;
                }
                String trustMessage = "First connection to this PC. Verify and trust this SHA-256 certificate fingerprint?\n\n" + actualFp;
                if (!expectedFp.isEmpty()) trustMessage += "\n\nFingerprint matches the scanned QR code.";
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Verify Your PC Certificate")
                    .setMessage(trustMessage)
                    .setPositiveButton("Trust This PC", (d, w) -> {
                        getPreferences(MODE_PRIVATE).edit().putString(PINNED_FP_KEY, actualFp).remove(EXPECTED_FP_KEY).apply();
                        handler.proceed();
                    })
                    .setNegativeButton("Reject", (d, w) -> handler.cancel())
                    .show();
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                Log.e(TAG, "WebView Error: " + error.getDescription());
                Toast.makeText(MainActivity.this, "Connection Error: " + error.getDescription(), Toast.LENGTH_SHORT).show();
            }
        });

        scannerContainer = new FrameLayout(this);
        scannerContainer.setVisibility(View.GONE);
        scannerContainer.setBackgroundColor(Color.BLACK);

        contentFrame.addView(webView, new FrameLayout.LayoutParams(-1, -1));
        contentFrame.addView(scannerContainer, new FrameLayout.LayoutParams(-1, -1));

        root.addView(bar);
        root.addView(contentFrame, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
    }

    private String fingerprintOf(SslCertificate certificate) {
        try {
            Bundle state = SslCertificate.saveState(certificate);
            byte[] der = state == null ? null : state.getByteArray("x509-certificate");
            if (der == null || der.length == 0) return "";
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format(java.util.Locale.US, "%02x", b & 0xff));
            return hex.toString();
        } catch (Exception e) {
            Log.e(TAG, "Certificate fingerprint failed", e);
            return "";
        }
    }

    private void showConnectionMenu() {
        String[] options = { "Find PC Automatically (Wi-Fi)", "Scan QR Code", "Enter PC IP Manually", "Enter Pairing Code" };
        new AlertDialog.Builder(this)
            .setTitle("Connect to Your Windows PC")
            .setItems(options, (d, which) -> {
                if (which == 0) startPcDiscovery();
                else if (which == 1) checkCameraAndScan();
                else if (which == 2) showManualIpDialog();
                else if (which == 3) showManualPairingCodeDialog();
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void startPcDiscovery() {
        ProgressBar bar = new ProgressBar(this);
        AlertDialog progressDialog = new AlertDialog.Builder(this)
            .setTitle("Searching Local Network...")
            .setMessage("Looking for Your PC Windows agents on this Wi-Fi...")
            .setView(bar)
            .setCancelable(true)
            .show();

        PcDiscoveryManager.discoverPcs(this, 3000, new PcDiscoveryManager.DiscoveryCallback() {
            @Override
            public void onPcFound(PcDiscoveryManager.DiscoveredPc pc) {
                // Real-time notification
            }

            @Override
            public void onDiscoveryComplete(List<PcDiscoveryManager.DiscoveredPc> foundPcs) {
                try { progressDialog.dismiss(); } catch (Exception ignored) {}
                if (foundPcs.isEmpty()) {
                    new AlertDialog.Builder(MainActivity.this)
                        .setTitle("No Ready PC Found")
                        .setMessage("No Your PC computer with an active Windows Agent is ready on this Wi-Fi. Make sure the PC is awake and the Your PC Agent is running, then try again.")
                        .setPositiveButton("Find Again", (d, w) -> startPcDiscovery())
                        .setNegativeButton("Manual Connection", (d, w) -> showManualIpDialog())
                        .show();
                    return;
                }

                String[] items = new String[foundPcs.size()];
                for (int i = 0; i < foundPcs.size(); i++) {
                    items[i] = foundPcs.get(i).pcName + "  •  Ready  •  " + foundPcs.get(i).host;
                }

                final int[] selected = { 0 };
                new AlertDialog.Builder(MainActivity.this)
                    .setTitle("Your PC is Ready")
                    .setSingleChoiceItems(items, 0, (dialog, which) -> selected[0] = which)
                    .setPositiveButton("Connect", (dialog, which) -> {
                        PcDiscoveryManager.DiscoveredPc chosen = foundPcs.get(selected[0]);
                        String serverUrl = "https://" + chosen.host + ":" + chosen.webPort; // Use discovered Your PC web port
                        // Discovery is only a locator. Keep TLS certificate verification before loading the dashboard.
                        getPreferences(MODE_PRIVATE).edit()
                            .putString(SERVER_KEY, serverUrl)
                            .remove(PINNED_FP_KEY)
                            .remove(EXPECTED_FP_KEY)
                            .apply();
                        Toast.makeText(MainActivity.this, "Connecting to " + chosen.pcName + "...", Toast.LENGTH_SHORT).show();
                        connect(serverUrl);
                    })
                    .setNegativeButton("Cancel", null)
                    .show();
            }
        });
    }

    private void checkCameraAndScan() {
        if (checkSelfPermission(android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{ android.Manifest.permission.CAMERA }, CAMERA_PERMISSION_REQ);
        } else {
            startQrScanning();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == CAMERA_PERMISSION_REQ) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                startQrScanning();
            } else {
                Toast.makeText(this, "Camera permission is required to scan pairing QR code.", Toast.LENGTH_LONG).show();
            }
        } else if (requestCode == AUDIO_PERMISSION_REQ) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) startNativeSpeechRecognition();
            else runVoiceError("Microphone permission was denied.");
        }
    }

    private void startQrScanning() {
        scannerContainer.removeAllViews();
        scannerView = new SimpleQrScannerView(this, content -> {
            stopQrScanning();
            handleScannedQr(content);
        });

        scannerContainer.addView(scannerView, new FrameLayout.LayoutParams(-1, -1));

        Button cancel = new Button(this);
        cancel.setText("Close Scanner");
        cancel.setOnClickListener(v -> stopQrScanning());
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        lp.bottomMargin = dp(32);
        scannerContainer.addView(cancel, lp);

        scannerContainer.setVisibility(View.VISIBLE);
    }

    private void stopQrScanning() {
        if (scannerView != null) {
            scannerView.stopCamera();
            scannerView = null;
        }
        scannerContainer.removeAllViews();
        scannerContainer.setVisibility(View.GONE);
    }

    private void handleScannedQr(String rawContent) {
        QrPairingParser.ParsedPairing parsed = QrPairingParser.parse(rawContent);
        if (parsed == null) {
            new AlertDialog.Builder(this)
                .setTitle("Invalid QR Code")
                .setMessage("The scanned QR code is not a valid Your PC pairing payload.")
                .setPositiveButton("OK", null)
                .show();
            return;
        }
        if (parsed.expiresAt <= System.currentTimeMillis()) {
            Toast.makeText(this, "This pairing QR code has expired. Generate a new one on the PC.", Toast.LENGTH_LONG).show();
            return;
        }

        Uri u = Uri.parse(parsed.serverUrl);
        String host = u.getHost();
        boolean local = QrPairingParser.isPrivateOrLocalHost(host);
        String webUrl = local ? "https://" + host + ":" + YOUR_PC_WEB_PORT : "https://" + host;

        // A QR fingerprint is an expected value only; compare it during TLS validation,
        // then ask the user to approve pinning. Never silently pin data from the QR payload.
        getPreferences(MODE_PRIVATE).edit()
            .putString(SERVER_KEY, webUrl)
            .putString(EXPECTED_FP_KEY, parsed.certFingerprint)
            .remove(PINNED_FP_KEY)
            .apply();

        Toast.makeText(this, "QR Scanned! Pairing with " + parsed.pcName + "...", Toast.LENGTH_LONG).show();
        connect(webUrl);

        // Pre-fill pairing code into WebView via evaluateJavascript once loaded
        webView.postDelayed(() -> {
            String script = "try { const inp = document.getElementById('pairCodeInput'); if(inp){ inp.value='" + parsed.pairingCode + "'; const modal=document.getElementById('pairModal'); if(modal){modal.classList.remove('hidden');} } } catch(e){}";
            webView.evaluateJavascript(script, null);
        }, 1500);
    }

    private void showManualIpDialog() {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setHint("PC LAN IP or HTTPS domain");
        String current = getPreferences(MODE_PRIVATE).getString(SERVER_KEY, "");
        input.setText(current);

        new AlertDialog.Builder(this)
            .setTitle("Enter PC IP Address")
            .setMessage("Enter your PC's LAN IP or secure HTTPS domain:")
            .setView(input)
            .setPositiveButton("Connect", (d, w) -> {
                String raw = input.getText().toString().trim();
                String norm = normalize(raw);
                if (norm == null) {
                    Toast.makeText(this, "Invalid IP address.", Toast.LENGTH_SHORT).show();
                    return;
                }
                String previousServer = getPreferences(MODE_PRIVATE).getString(SERVER_KEY, "");
                android.content.SharedPreferences.Editor editor = getPreferences(MODE_PRIVATE).edit().putString(SERVER_KEY, norm);
                if (!norm.equals(previousServer)) editor.remove(PINNED_FP_KEY).remove(EXPECTED_FP_KEY);
                editor.apply();
                connect(norm);
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private void showManualPairingCodeDialog() {
        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setHint("8-character code (e.g. ABCDEFGH)");

        new AlertDialog.Builder(this)
            .setTitle("Enter Pairing Code")
            .setMessage("Enter the 8-character code shown on your Windows PC screen:")
            .setView(input)
            .setPositiveButton("Submit", (d, w) -> {
                String code = input.getText().toString().trim().toUpperCase();
                if (!code.matches("^[A-HJ-NP-Z2-9]{8}$")) {
                    Toast.makeText(this, "Invalid pairing code format.", Toast.LENGTH_SHORT).show();
                    return;
                }
                String script = "try { const inp = document.getElementById('pairCodeInput'); if(inp){ inp.value='" + code + "'; const btn = document.getElementById('btnSubmitPair'); if(btn) btn.click(); } } catch(e){}";
                webView.evaluateJavascript(script, null);
            })
            .setNegativeButton("Cancel", null)
            .show();
    }

    private String normalize(String value) {
        if (value == null || value.trim().isEmpty()) return null;
        value = value.trim();
        if (!value.startsWith("http://") && !value.startsWith("https://")) value = "https://" + value;
        try {
            Uri u = Uri.parse(value);
            String host = u.getHost();
            if (host == null || host.isEmpty()) return null;
            if (QrPairingParser.isPrivateOrLocalHost(host)) {
                return "https://" + host + ":" + YOUR_PC_WEB_PORT;
            }
            // Public access is accepted only through a standard HTTPS DNS hostname (443).
            if ("https".equalsIgnoreCase(u.getScheme()) && (u.getPort() == -1 || u.getPort() == 443)
                    && host.contains(".") && !host.matches("^[0-9.]+$")) {
                return "https://" + host;
            }
            return null;
        } catch (Exception e) {
            return null;
        }
    }

    private void connect(String server) {
        String isolatedServer = normalize(server);
        if (isolatedServer == null) {
            Toast.makeText(this, "Invalid Your PC address. Use a private LAN IP or configured HTTPS domain.", Toast.LENGTH_LONG).show();
            showConnectionMenu();
            return;
        }
        Uri u = Uri.parse(isolatedServer);
        String host = u.getHost();
        boolean local = QrPairingParser.isPrivateOrLocalHost(host);
        dashboardUrl = local ? "https://" + host + ":" + YOUR_PC_WEB_PORT : "https://" + host;
        String api = local ? "https://" + host + ":4443" : "https://" + host;

        webView.stopLoading();
        webView.clearHistory();
        webView.clearCache(true);
        String finalUrl = Uri.parse(dashboardUrl).buildUpon().appendQueryParameter("server", api).appendQueryParameter("ui", "20261202-clean-labels").build().toString();
        Log.i(TAG, "Connecting to Your PC dashboard only: " + finalUrl);
        webView.loadUrl(finalUrl);
    }

    private final class VoiceBridge {
        @JavascriptInterface public void startListening() {
            runOnUiThread(() -> {
                if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{ android.Manifest.permission.RECORD_AUDIO }, AUDIO_PERMISSION_REQ);
                } else startNativeSpeechRecognition();
            });
        }
        @JavascriptInterface public void stopListening() {
            runOnUiThread(() -> { if (speechRecognizer != null) speechRecognizer.stopListening(); });
        }
    }

    private void startNativeSpeechRecognition() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { runVoiceError("Speech recognition is not available on this Android device."); return; }
        if (speechRecognizer != null) { speechRecognizer.destroy(); speechRecognizer = null; }
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this);
        speechRecognizer.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) { }
            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rmsdB) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onError(int error) { runVoiceError("Speech recognition error (" + error + "). Please try again."); }
            @Override public void onResults(Bundle results) {
                ArrayList<String> matches = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (matches == null || matches.isEmpty()) { runVoiceError("I could not hear a clear instruction."); return; }
                String quoted = org.json.JSONObject.quote(matches.get(0));
                runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript("window.onNativeVoiceResult(" + quoted + ")", null); });
            }
            @Override public void onPartialResults(Bundle partialResults) { }
            @Override public void onEvent(int eventType, Bundle params) { }
        });
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US");
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        speechRecognizer.startListening(intent);
    }

    private void runVoiceError(String message) {
        String quoted = org.json.JSONObject.quote(message);
        runOnUiThread(() -> { if (webView != null) webView.evaluateJavascript("window.onNativeVoiceError(" + quoted + ")", null); });
    }

    @Override protected void onDestroy() {
        if (speechRecognizer != null) { speechRecognizer.destroy(); speechRecognizer = null; }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (scannerContainer != null && scannerContainer.getVisibility() == View.VISIBLE) {
            stopQrScanning();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }
}
