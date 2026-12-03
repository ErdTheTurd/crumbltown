/**
 * Background-safe tick clock.
 * Chrome throttles rAF / setInterval hard in hidden tabs; a Worker setInterval
 * keeps host sim + Realtime snapshots alive when the host tab is backgrounded.
 */
export function createBgClock(onTick, intervalMs = 16) {
  let worker = null;
  let running = false;
  let fallbackId = 0;
  let channel = null;

  const fire = () => {
    if (!running) return;
    try {
      onTick();
    } catch {
      /* never let a tick crash the clock */
    }
  };

  const startWorker = () => {
    const src = `let id=null;onmessage=function(e){var d=e.data||{};if(d.type==='start'){if(id)clearInterval(id);id=setInterval(function(){postMessage(1)},d.ms||16)}else if(d.type==='stop'){if(id)clearInterval(id);id=null}};`;
    try {
      const blob = new Blob([src], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = fire;
      worker.postMessage({ type: 'start', ms: intervalMs });
      return true;
    } catch {
      worker = null;
      return false;
    }
  };

  const startMessageChannel = () => {
    // Fallback: MessageChannel recursive post — better than rAF when hidden.
    try {
      channel = new MessageChannel();
      channel.port1.onmessage = () => {
        fire();
        if (running && channel) channel.port2.postMessage(0);
      };
      channel.port2.postMessage(0);
      return true;
    } catch {
      channel = null;
      return false;
    }
  };

  return {
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      if (startWorker()) return;
      if (startMessageChannel()) return;
      // Last resort — still better than nothing when Workers are blocked.
      fallbackId = setInterval(fire, intervalMs);
    },
    stop() {
      if (!running) return;
      running = false;
      if (worker) {
        try {
          worker.postMessage({ type: 'stop' });
          worker.terminate();
        } catch {}
        worker = null;
      }
      if (channel) {
        try {
          channel.port1.onmessage = null;
          channel.port1.close();
          channel.port2.close();
        } catch {}
        channel = null;
      }
      if (fallbackId) {
        clearInterval(fallbackId);
        fallbackId = 0;
      }
    },
  };
}
