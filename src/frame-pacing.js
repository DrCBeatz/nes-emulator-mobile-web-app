// Use one presentation clock for JSNES. Its stock timer queues extra NES
// ticks via setTimeout; under sustained load those can starve canvas updates
// and survive a pause or a cartridge change.
export function installFramePacing(browser, host) {
  const timer = browser._frameTimer;
  const interval = timer.interval;
  let request = null;
  let last = null;
  let remainder = 0;
  let audioLead = 0;
  let refill = false;

  // At a steady 30 Hz, two ticks per display callback give 60.0 instead
  // of 60.098 NES ticks/s. Let the audio core compensate for that small
  // rate difference, or it will gradually exhaust the initial buffer.
  let doubleTicks = 0;
  function syncAudioCadence(steps) {
    if (!browser._speakers.node) return;
    const previous = doubleTicks;
    doubleTicks = steps === 2 ? Math.min(12, previous + 1) : 0;
    if (previous < 12 && doubleTicks === 12) {
      browser.nes.papu.setFrameRate(60 * 60 * interval / 1000);
    } else if (previous === 12 && doubleTicks === 0) {
      browser.nes.papu.setFrameRate(60);
    }
  }

  function resetClock() {
    syncAudioCadence(0);
    doubleTicks = 0;
    last = null;
    remainder = 0;
    audioLead = 0;
    refill = false;
  }

  function draw(time) {
    if (!timer.running) return;
    // Register the next screen update before doing any emulation work.
    request = host.requestAnimationFrame(draw);
    if (host.document.hidden) return;
    if (last === null) {
      last = time;
      return;
    }
    if (time <= last) return;
    remainder += time - last;
    last = time;
    const due = Math.floor(remainder / interval);
    remainder -= due * interval;

    // Keep the fractional phase, discarding excess wall-clock debt. Two
    // sequential ticks allow 60 Hz emulation on a 30 Hz display callback.
    let steps = Math.min(2, due);
    if (steps) syncAudioCadence(steps);
    if (due > steps) audioLead = Math.max(0, audioLead - (due - steps));
    // Allow up to two ticks of audio headroom. A burst of worklet
    // notifications must never create a second emulation loop.
    if (refill && audioLead < 2) {
      const { node, audioCtx } = browser._speakers;
      if (steps < 2) {
        steps++;
        audioLead++;
      } else if (node && audioCtx && due === 2) {
        // A 30 Hz browser needs both ticks just to keep up. Prime the
        // empty worklet with the missing headroom before sending sound.
        // Skip padding on callbacks already dropping overdue ticks.
        const samples = Math.ceil((2 - audioLead) * interval * audioCtx.sampleRate / 1000);
        const silence = new Float32Array(samples);
        node.port.postMessage({ type: "samples", left: silence, right: silence });
        audioLead = 2;
      }
    }
    refill = false;
    if (!steps) return;
    for (let i = 0; i < steps; i++) {
      timer.onGenerateFrame();
      if (!timer.running) return; // JSNES stopped after an emulation error.
    }
    timer.onWriteFrame();
  }

  timer.running = false;
  timer.start = () => {
    if (timer.running) return;
    resetClock();
    timer.running = true;
    request = host.requestAnimationFrame(draw);
  };
  timer.stop = () => {
    timer.running = false;
    if (request !== null) host.cancelAnimationFrame(request);
    request = null;
    resetClock();
  };
  browser._speakers.onBufferUnderrun = () => {
    if (timer.running && !host.document.hidden) refill = true;
  };
  host.document.addEventListener("visibilitychange", resetClock);
}
