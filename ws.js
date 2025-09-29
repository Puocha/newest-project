// Deriv WebSocket handler: connect/disconnect, ping, market loading, ticks subscription
(function() {
  const DERIV_WSS = 'wss://ws.derivws.com/websockets/v3?app_id=';

  const connectBtn = document.getElementById('connectBtn');
  const apiKeyInput = document.getElementById('apiKey');
  const appIdInput = document.getElementById('appId');
  const marketSelect = document.getElementById('market');
  const priceField = document.getElementById('price');
  const lastDigitField = document.getElementById('lastDigit');
  // Stake fields are user-controlled; do not auto-fill from ticks
  const actualBalanceInput = document.getElementById('actualBalance');
  const logContainer = document.getElementById('logContainer');
  const clearLogsBtn = document.getElementById('clearLogs');

  let ws = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let isManualClose = false;
  let currentSymbol = null;
  let pipBySymbol = new Map();
  let accountCurrency = 'USD';

  function log(message, type = 'info') {
    if (!logContainer) return;
    const line = document.createElement('div');
    line.className = type === 'error' ? 'text-red-700' : type === 'warn' ? 'text-navy/80' : 'text-navy';
    const time = new Date().toLocaleTimeString();
    line.textContent = `[${time}] ${message}`;
    logContainer.appendChild(line);
    logContainer.scrollTop = logContainer.scrollHeight;
  }

  if (clearLogsBtn && logContainer) {
    clearLogsBtn.addEventListener('click', () => (logContainer.innerHTML = ''));
  }

  function updateConnectUi(connected) {
    connectBtn.querySelector('span + span').textContent = connected ? 'Disconnect' : 'Connect';
    connectBtn.classList.toggle('bg-leaf', !connected);
    connectBtn.classList.toggle('bg-navy', connected);
  }

  function startPing() {
    stopPing();
    pingTimer = setInterval(() => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ ping: 1 }));
      }
    }, 30000);
  }

  function stopPing() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function scheduleReconnect() {
    if (isManualClose) return;
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      log('Reconnecting...');
      connect();
    }, 1000);
  }

  function connect() {
    const appId = (appIdInput && appIdInput.value || '').trim();
    const apiKey = (apiKeyInput && apiKeyInput.value || '').trim();
    if (!appId) { log('Missing App ID', 'error'); return; }

    try { ws && ws.close(); } catch (_) {}
    isManualClose = false;
    ws = new WebSocket(DERIV_WSS + encodeURIComponent(appId));

    ws.onopen = () => {
      updateConnectUi(true);
      log('Connected to Deriv WebSocket');
      startPing();
      if (apiKey) {
        ws.send(JSON.stringify({ authorize: apiKey }));
      } else {
        log('No API Key provided. Some endpoints may be restricted.', 'warn');
        // Still proceed to load markets and subscribe to public ticks
        loadMarkets();
      }
    };

    ws.onclose = () => {
      updateConnectUi(false);
      stopPing();
      log('Disconnected');
      scheduleReconnect();
    };

    ws.onerror = (e) => {
      log('WebSocket error occurred', 'error');
    };

    ws.onmessage = async (evt) => {
      try {
        const raw = evt.data;
        let text = '';
        if (typeof raw === 'string') {
          text = raw;
        } else if (raw instanceof Blob) {
          text = await raw.text();
        } else if (raw instanceof ArrayBuffer) {
          text = new TextDecoder().decode(raw);
        } else if (raw && typeof raw === 'object' && 'data' in raw) {
          // Fallback for unexpected shapes
          text = String(raw.data);
        }
        if (!text) return;
        const data = JSON.parse(text);
        handleMessage(data);
      } catch (_) {
        // Silently ignore unparsable frames
      }
    };
  }

  function disconnect() {
    isManualClose = true;
    try { ws && ws.close(); } catch (_) {}
    stopPing();
    updateConnectUi(false);
    log('Disconnected by user');
  }

  function handleMessage(msg) {
    if (msg.error) {
      log(`Error: ${msg.error.message || 'Unknown error'}`, 'error');
      return;
    }

    if (msg.msg_type === 'authorize') {
      log('Authorization success');
      requestBalance();
      loadMarkets();
      return;
    }

    if (msg.msg_type === 'balance') {
      const { balance } = msg;
      if (balance) {
        accountCurrency = balance.currency || accountCurrency;
        if (actualBalanceInput) {
          const display = `${accountCurrency} ${Number(balance.balance).toFixed(2)}`.trim();
          actualBalanceInput.value = display;
        }
      }
      return;
    }

    if (msg.msg_type === 'active_symbols') {
      const all = Array.isArray(msg.active_symbols) ? msg.active_symbols : [];
      // Prefer robust filtering using display names per user instruction
      const list = all.filter((s) => (
        (s.market_display_name === 'Synthetic Indices' || s.market === 'synthetic_index') &&
        (s.submarket_display_name === 'Continuous Indices' || (s.submarket && s.submarket.includes('continuous')))
      ));
      // Sort by display name
      list.sort((a,b) => a.display_name.localeCompare(b.display_name));
      // Build options and pip map
      pipBySymbol.clear();
      if (marketSelect) {
        marketSelect.innerHTML = '';
        for (const sym of list) {
          const opt = document.createElement('option');
          opt.value = sym.symbol;
          opt.textContent = sym.display_name;
          marketSelect.appendChild(opt);
          // pip value: prefer provided pip, else derive from spot_decimals/display_decimals
          let pip = undefined;
          if (sym.pip !== undefined && sym.pip !== null) {
            pip = Number(sym.pip);
          }
          if (!pip || Number.isNaN(pip)) {
            const decimals = (typeof sym.display_decimals === 'number' ? sym.display_decimals : sym.spot_decimals) || 2;
            pip = 1 / Math.pow(10, decimals);
          }
          pipBySymbol.set(sym.symbol, pip);
        }
        log(`Loaded ${list.length} markets with pip values`);
        if (list.length > 0) {
          currentSymbol = marketSelect.value;
          subscribeTicks(currentSymbol);
        }
      }
      return;
    }

    if (msg.msg_type === 'tick') {
      const { tick } = msg;
      if (!tick) return;
      if (tick.symbol !== currentSymbol) return; // ignore others
      const pip = pipBySymbol.get(tick.symbol) || 0.01;
      const price = Number(tick.quote);
      const decimals = Math.max(0, String(pip).split('.')[1]?.length || 2);
      const priceText = price.toFixed(decimals);
      if (priceField) priceField.value = priceText;
      // compute last digit respecting pip
      const normalized = priceText.split('.');
      const frac = normalized[1] || '';
      const last = decimals > 0 ? (frac.slice(-1) || '0') : String(Math.floor(price)).slice(-1);
      if (lastDigitField) lastDigitField.value = last;
      return;
    }
  }

  function requestBalance() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ balance: 1, subscribe: 1 }));
    }
  }

  function loadMarkets() {
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Request full details to ensure pip/decimals are available
      ws.send(JSON.stringify({ active_symbols: 'full', product_type: 'basic' }));
    }
  }

  function subscribeTicks(symbol) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // First, forget previous ticks
    ws.send(JSON.stringify({ forget_all: 'ticks' }));
    ws.send(JSON.stringify({ ticks: symbol, subscribe: 1 }));
    // subscription confirmed silently
  }

  if (marketSelect) {
    marketSelect.addEventListener('change', (e) => {
      currentSymbol = marketSelect.value;
      subscribeTicks(currentSymbol);
    });
  }

  if (connectBtn) {
    connectBtn.addEventListener('click', () => {
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        connect();
      } else if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        disconnect();
      }
    });
  }

  // Expose minimal API for trading.js
  window.AppWS = {
    send: (payload) => { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload)); },
    onMessage: (handler) => {
      const prev = ws && ws.onmessage;
      // Chain a lightweight dispatcher
      if (!ws) return () => {};
      const chained = ws.onmessage;
      ws.onmessage = async (evt) => {
        // keep internal processing
        if (typeof chained === 'function') { await chained.call(ws, evt); }
        try {
          const raw = evt.data;
          let text = '';
          if (typeof raw === 'string') text = raw;
          else if (raw instanceof Blob) text = await raw.text();
          else if (raw instanceof ArrayBuffer) text = new TextDecoder().decode(raw);
          if (!text) return;
          const msg = JSON.parse(text);
          handler(msg);
        } catch (_) { /* ignore */ }
      };
      return () => { if (ws) ws.onmessage = prev; };
    },
    getCurrentSymbol: () => currentSymbol,
    getPip: (symbol) => pipBySymbol.get(symbol || currentSymbol),
    getCurrency: () => accountCurrency,
    isOpen: () => !!ws && ws.readyState === WebSocket.OPEN,
    log
  };
})();

