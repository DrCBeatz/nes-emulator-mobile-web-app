// A phone opening a plain HTTP Wi-Fi preview may have Web Audio but no
// AudioWorklet. Schedule short mono buffers on the existing frame clock.
// JSNES still handles stop/close; resume starts a fresh queue.
export function installLanAudio(browser, host) {
  if (host.isSecureContext !== false || !host.AudioContext || "audioWorklet" in host.AudioContext.prototype) return;

  const speakers = browser._speakers;
  speakers.start = async () => {
    const context = new host.AudioContext();
    speakers.audioCtx = context;
    const samples = new Float32Array(1024);
    let count = 0;
    let next = 0;
    browser.nes.opts.onAudioSample = (left, right) => {
      samples[count++] = (left + right) / 2;
      if (count < samples.length) return;
      count = 0;

      // Keep a little headroom for frame jitter. Drop stale catch-up audio
      // instead of allowing the sound to drift behind the controls.
      const now = context.currentTime;
      if (next > now + 0.1) return;
      if (next < now + 0.004) next = now + 0.04;
      const buffer = context.createBuffer(1, samples.length, context.sampleRate);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start(next);
      next += buffer.duration;
    };
  };
}
