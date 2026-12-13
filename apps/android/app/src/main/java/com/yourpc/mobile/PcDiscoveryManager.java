package com.yourpc.mobile;

import android.content.Context;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;

public final class PcDiscoveryManager {
    private static final String TAG = "PcDiscovery";
    public static final int DISCOVERY_PORT = 4011;
    public static final String DISCOVERY_MAGIC = "YOURPC_DISCOVERY_v1";
    public static final String DISCOVERY_RESPONSE_MAGIC = "YOURPC_ANNOUNCE_v1";

    public static class DiscoveredPc {
        public final String pcName;
        public final String host;
        public final int httpsPort;
        public final int webPort;
        public final String certFingerprint;
        public final String protocolVersion;
        public final boolean ready;

        public DiscoveredPc(String pcName, String host, int httpsPort, int webPort, String certFingerprint, String protocolVersion, boolean ready) {
            this.pcName = pcName;
            this.host = host;
            this.httpsPort = httpsPort;
            this.webPort = webPort;
            this.certFingerprint = certFingerprint;
            this.protocolVersion = protocolVersion;
            this.ready = ready;
        }

        @Override
        public String toString() {
            return pcName + " (" + host + ")";
        }
    }

    public interface DiscoveryCallback {
        void onPcFound(DiscoveredPc pc);
        void onDiscoveryComplete(List<DiscoveredPc> foundPcs);
    }

    public static void discoverPcs(Context context, int timeoutMs, DiscoveryCallback callback) {
        final Handler mainHandler = new Handler(Looper.getMainLooper());
        final List<DiscoveredPc> found = new ArrayList<>();

        new Thread(() -> {
            DatagramSocket socket = null;
            WifiManager.MulticastLock multicastLock = null;
            try {
                WifiManager wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) {
                    multicastLock = wifi.createMulticastLock("yourpc_discovery");
                    multicastLock.acquire();
                }

                socket = new DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(timeoutMs);

                byte[] queryData = DISCOVERY_MAGIC.getBytes("UTF-8");
                List<InetAddress> broadcastAddresses = getBroadcastAddresses(context);

                for (InetAddress addr : broadcastAddresses) {
                    try {
                        DatagramPacket packet = new DatagramPacket(queryData, queryData.length, addr, DISCOVERY_PORT);
                        socket.send(packet);
                        Log.d(TAG, "Sent discovery broadcast to " + addr.getHostAddress());
                    } catch (Exception e) {
                        Log.w(TAG, "Failed to send to " + addr + ": " + e.getMessage());
                    }
                }

                byte[] buffer = new byte[4096];
                long endTime = System.currentTimeMillis() + timeoutMs;

                while (System.currentTimeMillis() < endTime) {
                    try {
                        DatagramPacket receivePacket = new DatagramPacket(buffer, buffer.length);
                        socket.receive(receivePacket);

                        String respStr = new String(receivePacket.getData(), 0, receivePacket.getLength(), "UTF-8");
                        JSONObject json = new JSONObject(respStr);
                        if (DISCOVERY_RESPONSE_MAGIC.equals(json.optString("magic"))) {
                            String pcName = json.optString("pcName", "Windows PC");
                            String host = json.optString("host", receivePacket.getAddress().getHostAddress());
                            int httpsPort = json.optInt("httpsPort", 4443);
                            int webPort = json.optInt("webPort", 3301);
                            String certFingerprint = json.optString("certFingerprint", "");
                            String proto = json.optString("protocolVersion", "1.0");
                            boolean ready = json.optBoolean("ready", false);

                            // Only report PCs whose authenticated Windows Agent is connected.
                            if (!ready) continue;

                            // Avoid duplicate additions
                            boolean exists = false;
                            for (DiscoveredPc d : found) {
                                if (d.host.equals(host)) {
                                    exists = true;
                                    break;
                                }
                            }

                            if (!exists) {
                                DiscoveredPc pc = new DiscoveredPc(pcName, host, httpsPort, webPort, certFingerprint, proto, ready);
                                found.add(pc);
                                mainHandler.post(() -> callback.onPcFound(pc));
                            }
                        }
                    } catch (java.net.SocketTimeoutException e) {
                        break;
                    } catch (Exception e) {
                        Log.w(TAG, "Error receiving packet: " + e.getMessage());
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "Discovery socket failed: " + e.getMessage());
            } finally {
                if (socket != null && !socket.isClosed()) {
                    socket.close();
                }
                if (multicastLock != null && multicastLock.isHeld()) {
                    try { multicastLock.release(); } catch (Exception ignored) {}
                }
                mainHandler.post(() -> callback.onDiscoveryComplete(found));
            }
        }).start();
    }

    private static List<InetAddress> getBroadcastAddresses(Context ctx) {
        List<InetAddress> list = new ArrayList<>();
        try {
            list.add(InetAddress.getByName("255.255.255.255"));
            list.add(InetAddress.getByName("127.0.0.1"));
            Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
            while (interfaces != null && interfaces.hasMoreElements()) {
                NetworkInterface iface = interfaces.nextElement();
                if (iface.isLoopback() || !iface.isUp()) continue;
                for (InterfaceAddress ifaceAddr : iface.getInterfaceAddresses()) {
                    InetAddress broadcast = ifaceAddr.getBroadcast();
                    if (broadcast != null) {
                        list.add(broadcast);
                    }
                }
            }
        } catch (Exception e) {
            Log.w(TAG, "Failed resolving broadcast addresses: " + e.getMessage());
        }
        return list;
    }
}
