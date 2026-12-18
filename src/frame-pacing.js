import { installAudioBuffer } from "./audio-buffer.js";

// Use one presentation clock for JSNES. Its stock timer queues extra NES
// ticks via setTimeout; under sustained load those can starve canvas updates
// and survive a pause or a cartridge change.
export function installFramePacing(browser, host) {
  const timer = browser._frameTimer;
  let interval = timer.interval;
  let request = null;
  let last = null;
  let remainder = 0;
  const audio = installAudioBuffer(browser);

  // Match a display consistently delivering two ticks per refresh.
  // Adjust both clocks together so neither drifts by 0.098 ticks/s.
  let doubleTicks = 0;
  function syncAudioCadence(steps) {
    doubleTicks = steps === 2 ? Math.min(12, doubleTicks + 1) : 0;
    const next = doubleTicks === 12 ? 1000 / 60 : timer.interval;
    if (next === interval) return;
    interval = next;
    browser.nes.papu.setFrameRate(60 * timer.interval / interval);
  }

  function resetClock() {
    syncAudioCadence(0);
    last = null;
    remainder = 0;
    audio.reset();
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
    const elapsed = time - last;
    remainder += elapsed;
    last = time;
    // Carry late ticks over to the next display callback. Rounding near
    // 30 Hz otherwise gives 3 then 1, losing every third tick in such pairs.
    // Never replay a long pause or bank more than two missed ticks.
    if (elapsed > 100) remainder = 2 * interval + remainder % interval;
    const due = Math.floor(remainder / interval);
    if (!due) return;
    const steps = Math.min(2, due);
    audio.beginFrame(steps);
    const start = due >= 3 ? host.performance.now() : undefined;
    for (let i = 0; i < steps; i++) {
      timer.onGenerateFrame();
      if (!timer.running) return; // JSNES stopped after an emulation error.
    }
    remainder -= steps * interval;
    // At 30 Hz, two ticks alone cannot recover a missed refresh. Repay
    // just one owed tick if both ticks took less than half a 60 Hz frame.
    if (start !== undefined && host.performance.now() - start < interval / 2) {
      timer.onGenerateFrame();
      if (!timer.running) return;
      remainder -= interval;
    }
    remainder = Math.min(remainder, 2 * interval);
    syncAudioCadence(steps);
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
  host.document.addEventListener("visibilitychange", resetClock);
}
