document.addEventListener('DOMContentLoaded', () => {
  const cap = window.Capacitor;
  const isNative = Boolean(cap && cap.isNativePlatform && cap.isNativePlatform());
  const platform = cap && cap.getPlatform ? cap.getPlatform() : 'web';
  const hasNativeHttp = Boolean(cap && cap.Plugins && cap.Plugins.CapacitorHttp);

  document.getElementById('env-badge').textContent = isNative ? 'APK Nativo' : 'Browser';
  document.getElementById('status-platform').textContent = platform;
  document.getElementById('status-http').textContent = hasNativeHttp ? 'Disponível' : 'Fallback fetch()';

  // Captura de teclas do comando D-Pad / teclado
  const keyEl = document.getElementById('status-key');
  window.addEventListener('keydown', (event) => {
    keyEl.textContent = `${event.key} (code: ${event.code})`;
  });

  // Teste rápido de pedido HTTP (usa ponte nativa no APK, fetch no browser)
  const testBtn = document.getElementById('btn-test-http');
  const outputEl = document.getElementById('test-output');

  testBtn.addEventListener('click', async () => {
    outputEl.textContent = 'A testar pedido HTTP...';
    const testUrl = 'http://httpbin.org/get';

    try {
      if (hasNativeHttp) {
        const res = await cap.Plugins.CapacitorHttp.get({ url: testUrl });
        outputEl.textContent = `Sucesso via CapacitorHttp (HTTP ${res.status})`;
      } else {
        const res = await fetch('https://httpbin.org/get');
        outputEl.textContent = `Sucesso via fetch() no browser (HTTP ${res.status})`;
      }
    } catch (err) {
      outputEl.textContent = `Erro: ${err.message || err}`;
    }
  });
});
