import assert from "node:assert/strict";
import test from "node:test";
import { installLanAudio } from "../src/lan-audio.js";

test("Wi-Fi audio fallback leaves secure pages and existing worklet support alone", () => {
  const start = () => {};
  const browser = { _speakers: { start } };
  for (const host of [
    { isSecureContext: true, AudioContext: class {} },
    { isSecureContext: false, AudioContext: class { get audioWorklet() {} } },
    { isSecureContext: false },
  ]) {
    installLanAudio(browser, host);
    assert.equal(browser._speakers.start, start);
  }
});

test("Wi-Fi preview schedules mono cues, bounds backlog and starts fresh on resume", async () => {
  const played = [];
  class AudioContext {
    currentTime = 1;
    sampleRate = 48000;
    createBuffer(channels, count, rate) {
      assert.equal(channels, 1);
      const data = new Float32Array(count);
      return { duration: count / rate, getChannelData: () => data };
    }
    createBufferSource() {
      return {
        connect() {},
        start(time) { played.push({ time, sample: this.buffer.getChannelData(0)[0] }); },
      };
    }
  }
  const browser = { _speakers: {}, nes: { opts: {} } };
  installLanAudio(browser, { isSecureContext: false, AudioContext, AudioWorkletNode: class {} });
  const play = (count) => {
    for (let i = 0; i < count; i++) browser.nes.opts.onAudioSample(0.25, 0.75);
  };
  await browser._speakers.start();
  play(1024);
  assert.deepEqual(played, [{ time: 1.04, sample: 0.5 }]);
  play(1024 * 20);
  assert.ok(played.length > 1 && played.at(-1).time <= 1.1);
  browser._speakers.audioCtx.currentTime = 3;
  play(1024 + 512);
  assert.equal(played.at(-1).time, 3.04);
  await browser._speakers.start();
  play(512);
  assert.equal(played.at(-1).time, 3.04);
  play(512);
  assert.equal(played.at(-1).time, 1.04);
});
