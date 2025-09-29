// Continuous trading for Over 1 Normal and Under 8 Normal
(function() {
  const wsApi = window.AppWS;
  if (!wsApi) return;

  const btnOver1 = document.getElementById('btnActualOver1Normal');
  const btnUnder8 = document.getElementById('btnActualUnder8Normal');
  const stakeInput = document.getElementById('actualTradeStake');
  const tpInput = document.getElementById('actualTargetProfit');
  const slInput = document.getElementById('actualStopLoss');
  const resultsBody = document.getElementById('resultsBody');
  const overallPnLEl = document.getElementById('overallPnL');

  let running = false;
  let currentMode = null; // 'over1' | 'under8'
  let cumulativePnL = 0;
  let activeContractId = null;
  let unsubscribe = null;

  function log(msg) { if (wsApi && wsApi.log) wsApi.log(msg); }

  function addResultRow(type, entry, exit, pnl, decimals) {
    if (!resultsBody) return;
    const tr = document.createElement('tr');
    tr.className = 'bg-mint/40';
    const pnlNum = Number(pnl || 0);
    const d = Math.max(0, Number(decimals || 2));
    tr.innerHTML = `
      <td class="px-3 py-2 rounded-l-md">${type}</td>
      <td class="px-3 py-2">${entry != null ? Number(entry).toFixed(d) : '—'}</td>
      <td class="px-3 py-2">${exit != null ? Number(exit).toFixed(d) : '—'}</td>
      <td class="px-3 py-2 rounded-r-md ${pnlNum >= 0 ? 'text-leaf' : 'text-red-600'}">${pnlNum.toFixed(2)}</td>
    `;
    resultsBody.appendChild(tr);
    if (overallPnLEl) {
      overallPnLEl.textContent = cumulativePnL.toFixed(2);
      overallPnLEl.classList.toggle('text-leaf', cumulativePnL >= 0);
      overallPnLEl.classList.toggle('text-red-600', cumulativePnL < 0);
    }
  }

  function getDecimalsForSymbol(symbol) {
    try {
      const pip = wsApi.getPip(symbol);
      if (!pip) return 2;
      const parts = String(pip).split('.');
      return parts[1] ? parts[1].length : 0;
    } catch (_) { return 2; }
  }

  function getContractLabel(c) {
    const ct = c.contract_type;
    const barrier = c.barrier != null ? String(c.barrier) : '';
    if (ct === 'DIGITOVER') return `Over ${barrier}`;
    if (ct === 'DIGITUNDER') return `Under ${barrier}`;
    return ct || '-';
  }

  function withinLimits() {
    const tp = Number(tpInput?.value || 0);
    const sl = Number(slInput?.value || 0);
    if (tp > 0 && cumulativePnL >= tp) return false;
    if (sl > 0 && cumulativePnL <= -Math.abs(sl)) return false;
    return true;
  }

  function buyNext(contractType) {
    if (!running) return;
    if (!wsApi.isOpen()) { log('WS not open, waiting to buy...'); setTimeout(() => buyNext(contractType), 500); return; }
    const symbol = wsApi.getCurrentSymbol();
    if (!symbol) { log('No market selected'); return; }
    const stake = Number(stakeInput?.value || 0);
    if (!(stake > 0)) { log('Invalid stake', 'error'); return; }

    // Proposal: buy digit match contract over/under
    // Over 1 => DIGITOVER with barrier 1; Under 8 => DIGITUNDER with barrier 8
    const req = {
      proposal: 1,
      amount: stake,
      basis: 'stake',
      contract_type: contractType,
      currency: wsApi.getCurrency() || 'USD',
      duration: 1,
      duration_unit: 't',
      symbol,
      barrier: contractType === 'DIGITOVER' ? 1 : 8
    };
    wsApi.send(req);
  }

  function handle(msg, handlerMode) {
    if (msg.error) return;

    if (msg.msg_type === 'proposal') {
      const p = msg.proposal;
      if (!p || !running || handlerMode !== currentMode) return;
      // Immediately buy the contract from proposal id
      activeContractId = null;
      log(`Buying ${handlerMode === 'over1' ? 'Over 1' : 'Under 8'} @ ${p.display_value || p.ask_price}`);
      wsApi.send({
        buy: p.id,
        price: Number(p.ask_price)
      });
      return;
    }

    if (msg.msg_type === 'buy') {
      const b = msg.buy;
      if (!b || !running || handlerMode !== currentMode) return;
      activeContractId = b.contract_id;
      log(`Bought contract ${activeContractId}`);
      // Subscribe to contract updates
      wsApi.send({ proposal_open_contract: 1, contract_id: activeContractId, subscribe: 1 });
      return;
    }

    if (msg.msg_type === 'proposal_open_contract') {
      const c = msg.proposal_open_contract;
      if (!c || c.contract_id !== activeContractId) return;
      if (c.status === 'sold' || c.is_sold) {
        const pnl = Number(c.profit);
        cumulativePnL += pnl;
        const typeLabel = getContractLabel(c);
        const entry = (c.entry_tick != null) ? c.entry_tick : c.buy_price;
        const exit = (c.exit_tick != null) ? c.exit_tick : c.sell_price;
        const decimals = getDecimalsForSymbol(c.underlying || wsApi.getCurrentSymbol());
        addResultRow(typeLabel, entry, exit, pnl, decimals);
        log(`Contract ${activeContractId} closed. P/L: ${pnl.toFixed(2)}. Cumulative: ${cumulativePnL.toFixed(2)}`);
        activeContractId = null;
        if (running && withinLimits()) {
          // Continue trading
          const nextType = currentMode === 'over1' ? 'DIGITOVER' : 'DIGITUNDER';
          buyNext(nextType);
        } else {
          if (running) {
            log('Target reached. Stopping.');
          } else {
            log('Stopped.');
          }
          running = false;
          // stop listening when idle
          if (unsubscribe) { unsubscribe(); unsubscribe = null; }
          setButtonState(null, false);
        }
      }
      return;
    }
  }

  function setButtonState(mode, isRunning) {
    const map = {
      over1: btnOver1,
      under8: btnUnder8
    };
    // Reset both first
    [btnOver1, btnUnder8].forEach(btn => {
      if (!btn) return;
      btn.textContent = btn === map[mode] && isRunning ? 'Stop' : (btn === btnOver1 ? 'Over 1 Normal' : 'Under 8 Normal');
      btn.classList.toggle('bg-navy', btn === map[mode] && isRunning);
      btn.classList.toggle('bg-leaf', !(btn === map[mode] && isRunning));
    });
  }

  function stop() {
    running = false;
    // Do not place new contracts; allow current to finish and log
    setButtonState(null, false);
  }

  function start(mode) {
    if (running) {
      // toggle off if same button pressed
      if (mode === currentMode) { stop(); return; }
      // if different mode pressed, stop first then start new
      stop();
    }
    cumulativePnL = 0;
    running = true;
    currentMode = mode;
    setButtonState(mode, true);
    const type = mode === 'over1' ? 'DIGITOVER' : 'DIGITUNDER';
    // Listen to WS messages
    if (unsubscribe) unsubscribe();
    unsubscribe = wsApi.onMessage((m) => handle(m, mode));
    buyNext(type);
  }

  if (btnOver1) btnOver1.addEventListener('click', () => start('over1'));
  if (btnUnder8) btnUnder8.addEventListener('click', () => start('under8'));
})();

