import assert from "node:assert/strict";
import test from "node:test";
import FrameTimer from "../node_modules/jsnes/src/browser/frame-timer.js";
import { installFramePacing } from "../src/frame-pacing.js";

function setup() {
  const callbacks = new Map();
  const painted = [];
  let id = 0, ticks = 0, visibility;
  const host = {
    document: {
      hidden: false,
      addEventListener(name, listener) {
        assert.equal(name, "visibilitychange");
        visibility = listener;
      },
    },
    requestAnimationFrame(callback) {
      callbacks.set(++id, callback);
      return id;
    },
    cancelAnimationFrame(key) { callbacks.delete(key); },
  };
  const timer = new FrameTimer({
    onGenerateFrame: () => ticks++,
    onWriteFrame: () => painted.push(ticks),
  });
  const speakers = {};
  const rates = [];
  const nes = { papu: { setFrameRate(rate) { rates.push(rate); } } };
  installFramePacing({ _frameTimer: timer, _speakers: speakers, nes }, host);
  timer.start();
  return {
    timer, painted, speakers, rates,
    ticks: () => ticks,
    pending: () => callbacks.size,
    hide(value) { host.document.hidden = value; visibility(); },
    draw(time) {
      assert.equal(callbacks.size, 1);
      const [[key, callback]] = callbacks;
      callbacks.delete(key);
      callback(time);
    },
  };
}

for (const hz of [30, 60, 120]) {
  test(`NES ticks follow elapsed time on a ${hz} Hz display`, () => {
    const app = setup();
    for (let i = 0; i <= 10 * hz; i++) app.draw(i * 1000 / hz);
    assert.ok(Math.abs(app.ticks() - 10000 / app.timer.interval) < 1);
    assert.equal(app.painted.at(-1), app.ticks());
    assert.equal(app.painted.length, Math.min(10 * hz, app.ticks()));
  });
}

test("under sustained load each callback paints the latest tick and bounds catch-up", () => {
  const app = setup();
  app.draw(0);
  for (let i = 1; i <= 384; ++i) {
    app.draw(i * 2 * 19.18);
    assert.equal(app.ticks(), 2 * i);
    assert.equal(app.painted.at(-1), 2 * i);
  }
  app.draw(30000);
  assert.equal(app.ticks(), 770);
  app.draw(30017);
  assert.equal(app.ticks(), 771);
  app.timer.stop();
  assert.equal(app.pending(), 0);
});

test("repeated audio requests stay on the same clock and cannot run away", () => {
  const app = setup();
  app.draw(0);
  for (let i = 1; i <= 600; i++) {
    const last = app.ticks();
    for (let n = 0; n < 100; n++) app.speakers.onBufferUnderrun();
    assert.equal(app.ticks(), last);
    app.draw(i * 1000 / 60);
    assert.equal(app.painted.at(-1), app.ticks());
  }
  assert.equal(app.ticks(), Math.floor(10000 / app.timer.interval) + 2);
});

test("backgrounding, pause and cartridge changes discard stale steps and audio requests", () => {
  const app = setup();
  app.draw(10);
  app.draw(27);
  app.speakers.onBufferUnderrun();
  app.hide(true);
  app.draw(500);
  app.hide(false);
  app.draw(3000);
  assert.equal(app.ticks(), 1);
  app.draw(3017);
  app.speakers.onBufferUnderrun();
  app.timer.stop();
  app.speakers.onBufferUnderrun();
  assert.equal(app.pending(), 0);
  app.timer.start();
  app.timer.start();
  app.draw(8000);
  app.draw(8017);
  assert.deepEqual(app.painted, [1, 2, 3]);
});

test("emulation errors stop before the second tick or a canvas write", () => {
  const app = setup();
  let calls = 0;
  app.timer.onGenerateFrame = () => { calls++; app.timer.stop(); };
  app.draw(0);
  app.draw(40);
  assert.equal(calls, 1);
  assert.equal(app.painted.length, 0);
  assert.equal(app.pending(), 0);
});

test("30 Hz worklet refill is bounded and never runs an extra NES tick", () => {
  const app = setup();
  const batches = [];
  app.speakers.node = { port: { postMessage: message => batches.push(message) } };
  app.speakers.audioCtx = { sampleRate: 48000 };
  app.draw(0);
  for (let i = 1; i <= 100; i++) {
    app.speakers.onBufferUnderrun();
    app.draw(i * 1000 / 30);
    assert.equal(app.ticks(), 2 * i);
  }
  assert.equal(batches.length, 1);
  assert.equal(batches[0].type, "samples");
  assert.equal(batches[0].left.length, Math.ceil(2 * app.timer.interval * 48));
  assert.ok(batches[0].left.every(n => n === 0));
  assert.deepEqual(batches[0].left, batches[0].right);
  app.speakers.onBufferUnderrun();
  app.draw(4000);
  assert.equal(batches.length, 1);
  assert.equal(app.ticks(), 202);
  assert.equal(app.rates.length, 1);
  assert.ok(Math.abs(app.rates[0] - 60 * 60 / 60.098) < 0.0001);
  app.draw(4017);
  assert.equal(app.rates.at(-1), 60);
  assert.equal(app.rates.length, 2);
});

test("a new cartridge starts at the normal audio rate and has a fresh refill budget", () => {
  const app = setup();
  const lengths = [];
  app.speakers.node = { port: { postMessage: ({ left }) => lengths.push(left.length) } };
  app.speakers.audioCtx = { sampleRate: 44100 };
  for (const start of [0, 3000]) {
    app.draw(start);
    app.speakers.onBufferUnderrun();
    for (let i = 1; i <= 12; i++) app.draw(start + i * 1000 / 30);
    assert.ok(app.rates.at(-1) < 60);
    app.timer.stop();
    assert.equal(app.rates.at(-1), 60);
    assert.equal(app.pending(), 0);
    if (start === 0) app.timer.start();
  }
  assert.equal(app.ticks(), 48);
  assert.deepEqual(lengths, [1468, 1468]);
});
