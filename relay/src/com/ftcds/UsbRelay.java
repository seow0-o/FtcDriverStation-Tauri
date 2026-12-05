package com.ftcds;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;

/**
 * Runs on the Control Hub (started over adb with app_process) and bridges the
 * Robocol UDP protocol onto a TCP stream so it can travel through `adb forward`.
 *
 * The Robot Controller app binds UDP 20884 only on the Wi-Fi address
 * (192.168.43.1), so this relay can bind 127.0.0.1:20884 and talk to the RC
 * over loopback. The RC then sees a Driver Station at 127.0.0.1 and replies to it.
 *
 * TCP framing: [u16 big-endian length][payload], one frame per datagram.
 */
public final class UsbRelay {
    private static final int MAX_DATAGRAM = 65535;

    private static volatile DataOutputStream client;
    private static final Object clientLock = new Object();

    public static void main(String[] args) throws Exception {
        int tcpPort = args.length > 0 ? Integer.parseInt(args[0]) : 20885;
        String rcHost = args.length > 1 ? args[1] : "192.168.43.1";
        int rcPort = 20884;

        final InetSocketAddress rc = new InetSocketAddress(InetAddress.getByName(rcHost), rcPort);
        final DatagramSocket udp = bindUdp(rcPort);

        ServerSocket server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), tcpPort));

        Thread fromRc = new Thread(new Runnable() {
            public void run() {
                byte[] buf = new byte[MAX_DATAGRAM];
                DatagramPacket packet = new DatagramPacket(buf, buf.length);
                while (true) {
                    try {
                        packet.setLength(buf.length);
                        udp.receive(packet);
                        DataOutputStream out = client;
                        if (out == null) continue;
                        synchronized (clientLock) {
                            out.writeShort(packet.getLength());
                            out.write(buf, 0, packet.getLength());
                            out.flush();
                        }
                    } catch (IOException e) {
                        // client went away mid-write; the accept loop will replace it
                    }
                }
            }
        }, "rc->tcp");
        fromRc.setDaemon(true);
        fromRc.start();

        System.out.println("READY " + udp.getLocalSocketAddress() + " tcp=" + tcpPort + " rc=" + rc);
        System.out.flush();

        while (true) {
            Socket s = server.accept();
            s.setTcpNoDelay(true);
            System.out.println("CLIENT " + s.getRemoteSocketAddress());
            System.out.flush();

            DataOutputStream out = new DataOutputStream(new BufferedOutputStream(s.getOutputStream()));
            synchronized (clientLock) { client = out; }

            DataInputStream in = new DataInputStream(new BufferedInputStream(s.getInputStream()));
            byte[] buf = new byte[MAX_DATAGRAM];
            try {
                while (true) {
                    int len = in.readUnsignedShort();
                    in.readFully(buf, 0, len);
                    udp.send(new DatagramPacket(buf, len, rc));
                }
            } catch (IOException e) {
                // disconnected
            } finally {
                synchronized (clientLock) { if (client == out) client = null; }
                try { s.close(); } catch (IOException ignored) {}
                System.out.println("CLIENT_GONE");
                System.out.flush();
            }
        }
    }

    private static DatagramSocket bindUdp(int port) throws IOException {
        DatagramSocket udp = new DatagramSocket(null);
        udp.setReuseAddress(true);
        try {
            udp.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port));
        } catch (IOException e) {
            // RC is listening on the wildcard address; fall back to an ephemeral
            // port and rely on the RC replying to the packet's source port.
            System.out.println("WARN could not bind 127.0.0.1:" + port + " (" + e.getMessage() + "), using ephemeral port");
            udp.close();
            udp = new DatagramSocket(0, InetAddress.getByName("127.0.0.1"));
        }
        return udp;
    }
}
