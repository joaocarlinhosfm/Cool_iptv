package com.vorta.tv;

import androidx.annotation.NonNull;

import java.io.FilterOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.net.SocketAddress;
import java.net.SocketException;
import java.nio.channels.SocketChannel;

import javax.net.SocketFactory;

/**
 * SocketFactory Anti-DPI nativa da VORTA (v2.26.0).
 * - Ativa TCP_NODELAY e fragmenta automaticamente o primeiro envio em 2 segmentos TCP:
 *   - HTTPS (TLS ClientHello): divide a meio do domínio SNI (fallback no byte 2 do cabeçalho TLS).
 *   - HTTP/1.1 (GET/HEAD/POST): divide a meio do valor do cabeçalho Host:.
 * - Sem mutação de protocolo (100% compatível com RFC TCP/TLS/HTTP) e com bypass automático para LAN/localhost.
 */
final class AntiDpiSocketFactory extends SocketFactory {

    private final SocketFactory delegate = SocketFactory.getDefault();

    @Override
    public Socket createSocket() throws IOException {
        return new AntiDpiSocket(delegate.createSocket());
    }

    @Override
    public Socket createSocket(String host, int port) throws IOException {
        return wrapConnected(delegate.createSocket(host, port));
    }

    @Override
    public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
        return wrapConnected(delegate.createSocket(host, port, localHost, localPort));
    }

    @Override
    public Socket createSocket(InetAddress host, int port) throws IOException {
        return wrapConnected(delegate.createSocket(host, port));
    }

    @Override
    public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
        return wrapConnected(delegate.createSocket(address, port, localAddress, localPort));
    }

    private static Socket wrapConnected(Socket connected) {
        AntiDpiSocket wrapped = new AntiDpiSocket(connected);
        wrapped.configureAfterConnect(connected.getInetAddress());
        return wrapped;
    }

    static boolean isLocalAddress(InetAddress addr) {
        return addr == null
            || addr.isAnyLocalAddress()
            || addr.isLoopbackAddress()
            || addr.isLinkLocalAddress()
            || addr.isSiteLocalAddress();
    }

    static boolean isTlsClientHello(byte[] b, int off, int len) {
        if (len < 10) return false;
        int recordType = b[off] & 0xFF;
        int major = b[off + 1] & 0xFF;
        int minor = b[off + 2] & 0xFF;
        int handshakeType = b[off + 5] & 0xFF;
        return recordType == 0x16 && major == 0x03 && minor <= 0x04 && handshakeType == 0x01;
    }

    static int findTlsSniSplitOffset(byte[] b, int off, int len) {
        int end = off + len;
        int pos = off + 43; // 5 (record) + 4 (handshake) + 2 (version) + 32 (random)
        if (pos >= end) return Math.min(2, len - 1);

        int sidLen = b[pos] & 0xFF;
        pos += 1 + sidLen;
        if (pos + 2 > end) return 2;

        int csLen = ((b[pos] & 0xFF) << 8) | (b[pos + 1] & 0xFF);
        pos += 2 + csLen;
        if (pos + 1 > end) return 2;

        int compLen = b[pos] & 0xFF;
        pos += 1 + compLen;
        if (pos + 2 > end) return 2;

        int extTotalLen = ((b[pos] & 0xFF) << 8) | (b[pos + 1] & 0xFF);
        pos += 2;
        int extEnd = Math.min(end, pos + extTotalLen);

        while (pos + 4 <= extEnd) {
            int extType = ((b[pos] & 0xFF) << 8) | (b[pos + 1] & 0xFF);
            int extLen = ((b[pos + 2] & 0xFF) << 8) | (b[pos + 3] & 0xFF);
            pos += 4;
            if (pos + extLen > extEnd) break;

            // Extensão SNI (server_name = 0x0000)
            if (extType == 0x0000 && extLen >= 5) {
                int nameType = b[pos + 2] & 0xFF;
                int hostLen = ((b[pos + 3] & 0xFF) << 8) | (b[pos + 4] & 0xFF);
                int hostStart = pos + 5;
                if (nameType == 0x00 && hostLen >= 2 && hostStart + hostLen <= pos + extLen) {
                    return (hostStart - off) + (hostLen / 2);
                }
            }
            pos += extLen;
        }

        return 2;
    }

    static boolean isHttpRequestStart(byte[] b, int off, int len) {
        if (len < 16) return false;
        int c0 = b[off] & 0xFF;
        int c1 = b[off + 1] & 0xFF;
        int c2 = b[off + 2] & 0xFF;
        int c3 = b[off + 3] & 0xFF;
        // "GET ", "HEAD", "POST"
        return (c0 == 'G' && c1 == 'E' && c2 == 'T' && c3 == ' ')
            || (c0 == 'H' && c1 == 'E' && c2 == 'A' && c3 == 'D')
            || (c0 == 'P' && c1 == 'O' && c2 == 'S' && c3 == 'T');
    }

    static int findHttpHostSplitOffset(byte[] b, int off, int len) {
        int end = off + len;
        int limit = end - 7;
        for (int i = off; i <= limit; i++) {
            if (b[i] == '\r' && b[i + 1] == '\n') {
                // Fim dos cabeçalhos HTTP (\r\n\r\n)
                if (i + 3 < end && b[i + 2] == '\r' && b[i + 3] == '\n') {
                    return -1;
                }
                if (((b[i + 2] | 0x20) == 'h')
                    && ((b[i + 3] | 0x20) == 'o')
                    && ((b[i + 4] | 0x20) == 's')
                    && ((b[i + 5] | 0x20) == 't')
                    && b[i + 6] == ':') {
                    int valStart = i + 7;
                    while (valStart < end && (b[valStart] == ' ' || b[valStart] == '\t')) {
                        valStart++;
                    }
                    int valEnd = valStart;
                    while (valEnd < end && b[valEnd] != '\r' && b[valEnd] != '\n' && b[valEnd] != ':' && b[valEnd] != ' ') {
                        valEnd++;
                    }
                    int hostLen = valEnd - valStart;
                    if (hostLen >= 2) {
                        return (valStart - off) + (hostLen / 2);
                    }
                    return -1;
                }
            }
        }
        return -1;
    }

    private static final class AntiDpiOutputStream extends FilterOutputStream {
        private final AntiDpiSocket owner;
        private volatile boolean tlsClientHelloSplit = false;

        AntiDpiOutputStream(OutputStream out, AntiDpiSocket owner) {
            super(out);
            this.owner = owner;
        }

        @Override
        public void write(int b) throws IOException {
            out.write(b);
        }

        @Override
        public void write(@NonNull byte[] b) throws IOException {
            write(b, 0, b.length);
        }

        @Override
        public void write(@NonNull byte[] b, int off, int len) throws IOException {
            if (off < 0 || len < 0 || off + len > b.length) {
                throw new IndexOutOfBoundsException();
            }
            if (len == 0) return;

            if (owner.shouldBypass() || tlsClientHelloSplit || len < 10) {
                out.write(b, off, len);
                return;
            }

            if (isTlsClientHello(b, off, len)) {
                tlsClientHelloSplit = true;
                int splitAt = findTlsSniSplitOffset(b, off, len);
                if (splitAt > 0 && splitAt < len) {
                    writeSplit(b, off, len, splitAt);
                    return;
                }
            } else if (isHttpRequestStart(b, off, len)) {
                int splitAt = findHttpHostSplitOffset(b, off, len);
                if (splitAt > 0 && splitAt < len) {
                    writeSplit(b, off, len, splitAt);
                    return;
                }
            }

            out.write(b, off, len);
        }

        private void writeSplit(byte[] b, int off, int len, int splitAt) throws IOException {
            owner.ensureTcpNoDelay();
            out.write(b, off, splitAt);
            out.flush();
            out.write(b, off + splitAt, len - splitAt);
            out.flush();
        }
    }

    private static final class AntiDpiSocket extends Socket {
        private final Socket delegate;
        private volatile boolean bypassFragmentation = false;
        private volatile OutputStream wrappedOut;

        AntiDpiSocket(Socket delegate) {
            super();
            this.delegate = delegate;
        }

        void configureAfterConnect(InetAddress addr) {
            if (isLocalAddress(addr)) {
                bypassFragmentation = true;
            } else {
                bypassFragmentation = false;
                ensureTcpNoDelay();
            }
        }

        boolean shouldBypass() {
            return bypassFragmentation;
        }

        void ensureTcpNoDelay() {
            try {
                if (!delegate.getTcpNoDelay()) {
                    delegate.setTcpNoDelay(true);
                }
            } catch (SocketException ignored) {
                // Alguns kernels/stacks podem não suportar alteração dinâmica
            }
        }

        @Override
        public void connect(SocketAddress endpoint) throws IOException {
            delegate.connect(endpoint);
            configureAfterConnect(delegate.getInetAddress());
        }

        @Override
        public void connect(SocketAddress endpoint, int timeout) throws IOException {
            delegate.connect(endpoint, timeout);
            configureAfterConnect(delegate.getInetAddress());
        }

        @Override
        public void bind(SocketAddress bindpoint) throws IOException {
            delegate.bind(bindpoint);
        }

        @Override
        public InetAddress getInetAddress() {
            return delegate.getInetAddress();
        }

        @Override
        public InetAddress getLocalAddress() {
            return delegate.getLocalAddress();
        }

        @Override
        public int getPort() {
            return delegate.getPort();
        }

        @Override
        public int getLocalPort() {
            return delegate.getLocalPort();
        }

        @Override
        public SocketAddress getRemoteSocketAddress() {
            return delegate.getRemoteSocketAddress();
        }

        @Override
        public SocketAddress getLocalSocketAddress() {
            return delegate.getLocalSocketAddress();
        }

        @Override
        public SocketChannel getChannel() {
            // Devolver null garante que ConscryptEngineSocket usa getOutputStream() (onde corre a fragmentação SNI)
            return null;
        }

        @Override
        public InputStream getInputStream() throws IOException {
            return delegate.getInputStream();
        }

        @Override
        public OutputStream getOutputStream() throws IOException {
            OutputStream local = wrappedOut;
            if (local != null) return local;
            synchronized (this) {
                if (wrappedOut == null) {
                    wrappedOut = new AntiDpiOutputStream(delegate.getOutputStream(), this);
                }
                return wrappedOut;
            }
        }

        @Override
        public void setTcpNoDelay(boolean on) throws SocketException {
            delegate.setTcpNoDelay(on);
        }

        @Override
        public boolean getTcpNoDelay() throws SocketException {
            return delegate.getTcpNoDelay();
        }

        @Override
        public void setSoLinger(boolean on, int linger) throws SocketException {
            delegate.setSoLinger(on, linger);
        }

        @Override
        public int getSoLinger() throws SocketException {
            return delegate.getSoLinger();
        }

        @Override
        public void sendUrgentData(int data) throws IOException {
            delegate.sendUrgentData(data);
        }

        @Override
        public void setOOBInline(boolean on) throws SocketException {
            delegate.setOOBInline(on);
        }

        @Override
        public boolean getOOBInline() throws SocketException {
            return delegate.getOOBInline();
        }

        @Override
        public synchronized void setSoTimeout(int timeout) throws SocketException {
            delegate.setSoTimeout(timeout);
        }

        @Override
        public synchronized int getSoTimeout() throws SocketException {
            return delegate.getSoTimeout();
        }

        @Override
        public synchronized void setSendBufferSize(int size) throws SocketException {
            delegate.setSendBufferSize(size);
        }

        @Override
        public synchronized int getSendBufferSize() throws SocketException {
            return delegate.getSendBufferSize();
        }

        @Override
        public synchronized void setReceiveBufferSize(int size) throws SocketException {
            delegate.setReceiveBufferSize(size);
        }

        @Override
        public synchronized int getReceiveBufferSize() throws SocketException {
            return delegate.getReceiveBufferSize();
        }

        @Override
        public void setKeepAlive(boolean on) throws SocketException {
            delegate.setKeepAlive(on);
        }

        @Override
        public boolean getKeepAlive() throws SocketException {
            return delegate.getKeepAlive();
        }

        @Override
        public void setTrafficClass(int tc) throws SocketException {
            delegate.setTrafficClass(tc);
        }

        @Override
        public int getTrafficClass() throws SocketException {
            return delegate.getTrafficClass();
        }

        @Override
        public void setReuseAddress(boolean on) throws SocketException {
            delegate.setReuseAddress(on);
        }

        @Override
        public boolean getReuseAddress() throws SocketException {
            return delegate.getReuseAddress();
        }

        @Override
        public synchronized void close() throws IOException {
            delegate.close();
        }

        @Override
        public void shutdownInput() throws IOException {
            delegate.shutdownInput();
        }

        @Override
        public void shutdownOutput() throws IOException {
            delegate.shutdownOutput();
        }

        @Override
        public boolean isConnected() {
            return delegate.isConnected();
        }

        @Override
        public boolean isBound() {
            return delegate.isBound();
        }

        @Override
        public boolean isClosed() {
            return delegate.isClosed();
        }

        @Override
        public boolean isInputShutdown() {
            return delegate.isInputShutdown();
        }

        @Override
        public boolean isOutputShutdown() {
            return delegate.isOutputShutdown();
        }

        @Override
        public void setPerformancePreferences(int connectionTime, int latency, int bandwidth) {
            delegate.setPerformancePreferences(connectionTime, latency, bandwidth);
        }

        @NonNull
        @Override
        public String toString() {
            return "AntiDpiSocket[" + delegate + "]";
        }
    }
}
