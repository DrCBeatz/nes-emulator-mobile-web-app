// The pinned JSNES AudioWorklet has an 8192-sample ring. Send one packet
// per NES tick instead of several small stereo packets. loadRomData centres
// all channels, so both outputs use the same mono samples.
export function installAudioBuffer(browser) {
  const speakers = browser._speakers;
  let node = null;
  const samples = new Float32Array(8192);
  let count = 0;
  let end = 0;
  let priming = true;
  let target = 0.06;

  // An empty worklet sends notifications even before a ROM starts. Only
  // the display clock can advance the game, including during recovery.
  speakers.onBufferUnderrun = () => {};

  function reset() {
    node = null;
    count = 0;
    end = 0;
    priming = true;
  }

  // The plain HTTP preview installs its own callback when opening audio.
  browser.nes.opts.onAudioSample = (left) => {
    if (!speakers.node) return;
    if (node !== speakers.node) {
      reset();
      node = speakers.node;
    }
    samples[count++] = left;
  };

  speakers.flush = () => {
    if (!count || !node || node !== speakers.node) return;
    const { currentTime, sampleRate, state } = speakers.audioCtx;
    if (state !== "running") {
      reset();
      return;
    }

    // Wait for real audio on startup and after a stall. Ignore a small
    // discrepancy between the main thread and audio clock.
    if (currentTime > end + 0.004) priming = true;
    // Leave room for the rest of this refresh at high output rates.
    const headroom = samples.length - 2 * Math.ceil(sampleRate / 59);
    if (priming && count < Math.min(sampleRate * target, headroom)) return;
    priming = false;

    const mono = samples.slice(0, count);
    node.port.postMessage({ type: "samples", left: mono, right: mono }, [mono.buffer]);
    end = Math.max(currentTime, end) + count / sampleRate;
    count = 0;
  };

  return {
    reset,
    // Prime with four ticks, or five if the browser delivers pairs.
    beginFrame(steps) { target = steps === 2 ? 0.075 : 0.06; },
  };
}
