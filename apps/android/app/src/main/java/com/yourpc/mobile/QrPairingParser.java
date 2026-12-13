package com.yourpc.mobile;

import android.net.Uri;
import android.util.Log;

public final class QrPairingParser {
    private static final String TAG = "QrPairing";

    public static class ParsedPairing {
        public final String serverUrl;
        public final String pairingCode;
        public final long expiresAt;
        public final String certFingerprint;
        public final String pcName;
        public final String version;

        public ParsedPairing(String serverUrl, String pairingCode, long expiresAt, String certFingerprint, String pcName, String version) {
            this.serverUrl = serverUrl;
            this.pairingCode = pairingCode;
            this.expiresAt = expiresAt;
            this.certFingerprint = certFingerprint;
            this.pcName = pcName;
            this.version = version;
        }
    }

    /**
     * Validates and parses a scanned QR string:
     * Format: yourpc://pair?server=<url>&code=<code>&exp=<ts>&fp=<fingerprint>&name=<name>&v=1
     */
    public static ParsedPairing parse(String raw) {
        if (raw == null || raw.trim().isEmpty()) return null;
        try {
            Uri uri = Uri.parse(raw.trim());
            if (!"yourpc".equalsIgnoreCase(uri.getScheme()) || !"pair".equalsIgnoreCase(uri.getHost())) {
                return null;
            }

            String server = uri.getQueryParameter("server");
            String code = uri.getQueryParameter("code");
            String expStr = uri.getQueryParameter("exp");
            String fp = uri.getQueryParameter("fp");
            String name = uri.getQueryParameter("name");
            String v = uri.getQueryParameter("v");

            if (server == null || code == null || expStr == null || fp == null) return null;
            if (!code.matches("^[A-HJ-NP-Z2-9]{8}$")) return null;

            Uri serverUri = Uri.parse(server);
            if (!"https".equalsIgnoreCase(serverUri.getScheme()) || serverUri.getPort() != 4443) return null;
            String host = serverUri.getHost();
            if (host == null || !isPrivateOrLocalHost(host)) {
                Log.w(TAG, "Rejected QR with non-LAN address: " + host);
                return null;
            }

            long exp = 0;
            if (expStr != null) {
                try { exp = Long.parseLong(expStr); } catch (NumberFormatException ignored) {}
            }

            return new ParsedPairing(
                server,
                code.toUpperCase(),
                exp,
                fp != null ? fp : "",
                name != null ? name : "Windows PC",
                v != null ? v : "1"
            );
        } catch (Exception e) {
            Log.e(TAG, "Failed parsing QR: " + e.getMessage());
            return null;
        }
    }

    public static boolean isPrivateOrLocalHost(String h) {
        if ("localhost".equalsIgnoreCase(h) || "127.0.0.1".equals(h) || h.endsWith(".local")) return true;
        String[] parts = h.split("\\.");
        if (parts.length != 4) return false;
        try {
            int a = Integer.parseInt(parts[0]);
            int b = Integer.parseInt(parts[1]);
            int c = Integer.parseInt(parts[2]);
            int d = Integer.parseInt(parts[3]);
            if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) return false;
            return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31);
        } catch (NumberFormatException e) {
            return false;
        }
    }
}
