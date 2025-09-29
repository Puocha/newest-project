// Points balance management: load, persist, and expose helpers
(function() {
  const pointsInput = document.getElementById('pointsBalance');
  const pointsTarget = document.getElementById('pointsTargetProfit');
  const pointsStop = document.getElementById('pointsStopLoss');

  const STORAGE_KEY = 'app.pointsBalance';
  const TARGET_KEY = 'app.pointsTarget';
  const STOP_KEY = 'app.pointsStop';

  function load() {
    if (pointsInput) {
      const stored = localStorage.getItem(STORAGE_KEY);
      pointsInput.value = stored !== null && stored !== undefined ? String(stored) : String(pointsInput.value || 50);
    }
    if (pointsTarget) {
      const stored = localStorage.getItem(TARGET_KEY);
      if (stored !== null && stored !== undefined) pointsTarget.value = String(stored);
    }
    if (pointsStop) {
      const stored = localStorage.getItem(STOP_KEY);
      if (stored !== null && stored !== undefined) pointsStop.value = String(stored);
    }
  }

  function savePoints() {
    if (!pointsInput) return;
    localStorage.setItem(STORAGE_KEY, String(pointsInput.value));
  }
  function saveTarget() {
    if (!pointsTarget) return;
    localStorage.setItem(TARGET_KEY, String(pointsTarget.value));
  }
  function saveStop() {
    if (!pointsStop) return;
    localStorage.setItem(STOP_KEY, String(pointsStop.value));
  }

  if (pointsInput) {
    pointsInput.addEventListener('change', savePoints);
    pointsInput.addEventListener('input', savePoints);
  }
  if (pointsTarget) {
    pointsTarget.addEventListener('change', saveTarget);
    pointsTarget.addEventListener('input', saveTarget);
  }
  if (pointsStop) {
    pointsStop.addEventListener('change', saveStop);
    pointsStop.addEventListener('input', saveStop);
  }

  load();
})();

