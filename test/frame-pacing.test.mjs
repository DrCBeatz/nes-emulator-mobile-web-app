import assert from "node:assert/strict";
import test from "node:test";
import FrameTimer from "../node_modules/jsnes/src/browser/frame-timer.js";
import { installFramePacing } from "../src/frame-pacing.js";

function setup(msPerTick = 1) {
  const callbacks = new Map();
  const painted = [];
  let id = 0, ticks = 0, visibility;
  const host = {
    performance: { now: () => ticks * msPerTick },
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
  const nes = { opts: {}, papu: { setFrameRate(rate) { rates.push(rate); } } };
  installFramePacing({ _frameTimer: timer, _speakers: speakers, nes }, host);
  timer.start();
  return {
    timer, painted, speakers, rates, nes,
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
  const app = setup(19.18);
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
  assert.equal(app.ticks(), Math.floor(10000 / app.timer.interval));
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

test("30 Hz cadence resets after a pause or a return to 60 Hz", () => {
  const app = setup();
  for (const start of [0, 3000]) {
    app.draw(start);
    for (let i = 1; i <= 12; i++) app.draw(start + i * 1000 / 30);
    assert.ok(Math.abs(app.rates.at(-1) - 60 * 60 / 60.098) < 0.0001);
    if (start === 0) {
      app.timer.stop();
      assert.equal(app.pending(), 0);
      app.timer.start();
    } else {
      app.draw(start + 417);
    }
    assert.equal(app.rates.at(-1), 60);
  }
  assert.equal(app.ticks(), 49);
});

test("a missed refresh can recover one owed tick only with time to spare", () => {
  for (const cost of [1, 10]) {
    const app = setup(cost);
    app.draw(0);
    app.draw(67);
    assert.equal(app.ticks(), cost === 1 ? 3 : 2);
    // The next callback still owes a full tick. At 30 Hz this can
    // otherwise remain unpaid indefinitely.
    app.draw(100);
    assert.equal(app.ticks(), cost === 1 ? 6 : 4);
    app.draw(11000);
    assert.equal(app.ticks(), cost === 1 ? 8 : 6);
    assert.equal(app.painted.length, 3);
    assert.equal(app.pending(), 1);
  }
});

// Feed a continuous signal, tracking the played and queued sample counts
// separately. Count neither real musical rests nor silent worklet startup.
for (const sampleRate of [44100, 48000]) {
  for (const hz of [30, 60, 120]) {
    test(`continuous audio at ${sampleRate} Hz under uneven ${hz} Hz refreshes`, () => {
      const app = setup();
      const { speakers, nes, timer } = app;
      const context = { currentTime: 0, sampleRate, state: "running" };
      speakers.audioCtx = context;
      let sent = 0, start, packets = 0, fraction = 0;
      speakers.node = { port: {
        postMessage({ type, left, right }) {
          assert.equal(type, "samples");
          assert.equal(left, right);
          assert.equal(left[0], 0.25);
          assert.equal(left.at(-1), 0.25);
          start ??= context.currentTime;
          sent += left.length;
          packets++;
          assert.ok(sent - (context.currentTime - start) * sampleRate < 8192);
        },
      } };
      const tick = timer.onGenerateFrame;
      timer.onGenerateFrame = () => {
        tick();
        const rate = app.rates.at(-1) ?? 60;
        fraction += sampleRate * timer.interval / 1000 * 60 / rate;
        const count = Math.floor(fraction);
        fraction -= count;
        for (let i = 0; i < count; i++) nes.opts.onAudioSample(0.25, 0.25);
        speakers.flush();
      };
      for (let i = 0; i <= hz * 60; ++i) {
        const time = i * 1000 / hz + 3 * Math.sin(i * 1.713);
        context.currentTime = time / 1000;
        if (start !== undefined) {
          assert.ok(sent >= (context.currentTime - start) * sampleRate, `underrun at ${time} ms`);
        }
        app.draw(time);
      }
      assert.ok(Math.abs(sent / sampleRate - 60) < 0.04);
      assert.ok(packets > app.ticks() - 6 && packets <= app.ticks());
    });
  }
}

test("partial music never leaks past a pause, replacement node or interruption", () => {
  const app = setup();
  const { speakers, nes, timer } = app;
  const packets = [];
  const newNode = () => ({ port: { postMessage({ left }) { packets.push(left); } } });
  speakers.node = newNode();
  speakers.audioCtx = { state: "running", currentTime: 0, sampleRate: 48000 };
  function send(value, ticks) {
    for (let i = 0; i < ticks; i++) {
      for (let j = 0; j < 800; j++) nes.opts.onAudioSample(value, value);
      speakers.flush();
    }
  }
  send(0.125, 2);
  timer.stop();
  timer.start();
  send(0.25, 2);
  speakers.node = newNode();
  send(0.375, 2);
  speakers.audioCtx.state = "interrupted";
  send(0.5, 5);
  speakers.audioCtx.state = "running";
  send(0.625, 3);
  assert.equal(packets.length, 0);
  send(0.625, 1);
  assert.equal(packets.length, 1);
  assert.equal(packets[0].length, 3200);
  assert.ok(packets[0].every(value => value === 0.625));
  speakers.audioCtx.currentTime = 1;
  send(0.75, 3);
  assert.equal(packets.length, 1);
  send(0.75, 1);
  assert.equal(packets.length, 2);
  assert.ok(packets[1].every(value => value === 0.75));
});
