// Optional API/WebSocket overrides. The Android app supplies the API origin
// as a non-secret query parameter; desktop development defaults to same host.
(() => {
  const params = new URLSearchParams(window.location.search);
  const supplied = params.get('server');
  if (supplied) {
    try {
      const parsed = new URL(supplied);
      if (['http:', 'https:'].includes(parsed.protocol) && parsed.host && !parsed.username && !parsed.password && (parsed.pathname === '/' || parsed.pathname === '')) {
        localStorage.setItem('your_pc_api_origin', parsed.origin);
      }
    } catch {
      // Ignore malformed overrides and retain the last valid configuration.
    }
  }

  const configured = localStorage.getItem('your_pc_api_origin');
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.host || parsed.username || parsed.password) {
        localStorage.removeItem('your_pc_api_origin');
      } else {
        const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        window.YOUR_PC_API_BASE = parsed.origin + '/api';
        window.YOUR_PC_WS_URL = wsProtocol + '//' + parsed.host;
        return;
      }
    } catch {
      localStorage.removeItem('your_pc_api_origin');
    }
  }

  window.YOUR_PC_API_BASE = '';
  window.YOUR_PC_WS_URL = '';
})();
