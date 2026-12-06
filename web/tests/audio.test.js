"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { GameAudio } = require("../js/audio.js");

// A stand-in for <audio>: records what was asked of it.
class FakeAudio {
  constructor(src, log) {
    this.src = src;
    this.loop = false;
    this.volume = 1;
    this.paused = true;
    this.listeners = {};
    this.log = log;
  }
  addEventListener(name, callback) {
    (this.listeners[name] ??= []).push(callback);
  }
  emit(name) {
    for (const callback of this.listeners[name] || []) callback();
  }
  play() {
    this.paused = false;
    this.log.push(`play ${this.src}`);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.log.push(`pause ${this.src}`);
  }
}

function makeAudio(config = { bgm_volume: 50, se_volume: 80 }) {
  const log = [];
  const elements = [];
  const audio = new GameAudio({ folder: "../", config, makeAudio: (src) => {
    const element = new FakeAudio(src, log);
    elements.push(element);
    return element;
  } });
  return { audio, log, elements };
}

test("music loops at the BGM volume, quieter for createn.mp3", () => {
  const { audio, elements } = makeAudio();
  audio.music("createn.mp3");
  assert.equal(elements[0].src, "../createn.mp3");
  assert.equal(elements[0].loop, true);
  assert.equal(elements[0].volume, 0.3); // 50% x 0.6
  audio.music("gameover.mp3", { loop: false });
  assert.equal(elements[0].paused, true); // the old music stops
  assert.equal(elements[1].loop, false);
  assert.equal(elements[1].volume, 0.5);
});

test("an intro plays once and then the loop starts, unless the music changed meanwhile", () => {
  const { audio, elements } = makeAudio();
  audio.musicWithIntro("Vision_intro.mp3", "Vision_loop.mp3");
  elements[0].emit("ended");
  assert.equal(elements[1].src, "../Vision_loop.mp3");
  assert.equal(elements[1].loop, true);
  audio.musicWithIntro("Vision_intro.mp3", "Vision_loop.mp3");
  audio.stopMusic();
  elements[2].emit("ended");
  assert.equal(elements.length, 3); // no loop after the stop
});

test("effects use the SE volume and say when they are over", async () => {
  const { audio, elements } = makeAudio();
  const done = audio.effect("draw.mp3");
  assert.equal(elements[0].volume, 0.8);
  elements[0].emit("ended");
  await done;
});

test("volume changes reach the music that is playing", () => {
  const { audio, elements } = makeAudio();
  audio.music("Vision_loop.mp3");
  audio.setVolume("bgm", 20);
  assert.equal(elements[0].volume, 0.2);
  audio.setVolume("se", 0);
  assert.equal(audio.seVolume, 0);
  assert.throws(() => audio.setVolume("se", 101));
});

test("a blocked play (before the first click) stays silent instead of failing", async () => {
  const audio = new GameAudio({ makeAudio: () => ({
    addEventListener() {},
    play: () => Promise.reject(new Error("NotAllowedError")),
    pause() {},
  }) });
  audio.music("createn.mp3");
  await audio.effect("draw.mp3"); // resolves even though it could not play
});
