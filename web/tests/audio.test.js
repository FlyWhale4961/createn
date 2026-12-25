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

// ---------- Web Audio ----------
class FakeNode {
  constructor(log, name) {
    this.log = log;
    this.name = name;
    this.gain = { value: 1 };
  }
  connect(target) {
    this.target = target;
  }
  disconnect() {
    this.log.push(`disconnect ${this.name}`);
  }
}

function makeWebAudio(config = { bgm_volume: 50, se_volume: 80 }) {
  const log = [];
  const sources = [];
  const context = {
    state: "suspended",
    currentTime: 10,
    destination: "speaker",
    resume() { this.state = "running"; log.push("resume"); return Promise.resolve(); },
    createGain() { return new FakeNode(log, "gain"); },
    createBufferSource() {
      const source = new FakeNode(log, "source");
      source.start = (at) => log.push(`start ${source.buffer.name} at ${at ?? "now"} loop=${source.loop}`);
      source.stop = () => log.push(`stop ${source.buffer.name}`);
      sources.push(source);
      return source;
    },
    decodeAudioData(data, resolve) { resolve({ name: data.name, duration: data.duration }); },
  };
  const loads = [];
  const audio = new WebGameAudio({ folder: "audio/", config, makeContext: () => context,
    load: (url) => {
      loads.push(url);
      if (url.includes("missing")) return Promise.reject(new Error("404"));
      return Promise.resolve({ name: url.slice("audio/".length), duration: url.includes("intro") ? 4 : 1 });
    } });
  return { audio, log, sources, loads, context };
}

const { WebGameAudio, createAudio } = require("../js/audio.js");
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("Web Audio: an intro hands over to its loop exactly when it ends", async () => {
  const { audio, log } = makeWebAudio();
  audio.musicWithIntro("Vision_intro.mp3", "Vision_loop.mp3");
  await settle();
  assert.deepEqual(log.filter((line) => line.startsWith("start")), [
    "start Vision_intro.mp3 at 10.05 loop=false",
    "start Vision_loop.mp3 at 14.05 loop=true",
  ]);
});

test("Web Audio: volumes, a file read once, and a missing file stays silent", async () => {
  const { audio, loads, context } = makeWebAudio();
  audio.unlock();
  assert.equal(context.state, "running");
  audio.music("createn.mp3");
  await settle();
  assert.equal(audio.music_.gain.gain.value, 0.3); // 50% x 0.6
  audio.setVolume("bgm", 100);
  assert.equal(audio.music_.gain.gain.value, 0.6);
  audio.setVolume("se", 40);
  assert.equal(audio.seGain.gain.value, 0.4);
  await Promise.all([audio.buffer("draw.mp3"), audio.buffer("draw.mp3")]);
  assert.equal(loads.filter((url) => url === "audio/draw.mp3").length, 1);
  await audio.effect("missing.mp3"); // resolves without sound
});

test("Web Audio: music changed before it was read never starts", async () => {
  const { audio, log } = makeWebAudio();
  audio.music("createn.mp3");
  audio.music("gameover.mp3", { loop: false });
  await settle();
  assert.deepEqual(log.filter((line) => line.startsWith("start")), ["start gameover.mp3 at 10.05 loop=false"]);
});

test("the page uses <audio> when opened from a folder", () => {
  assert.ok(createAudio({ folder: "../", config: { bgm_volume: 50, se_volume: 50 }, protocol: "file:", hasWebAudio: true }) instanceof GameAudio);
  assert.ok(createAudio({ folder: "audio/", config: { bgm_volume: 50, se_volume: 50 }, protocol: "https:", hasWebAudio: true }) instanceof WebGameAudio);
  assert.ok(createAudio({ folder: "audio/", config: { bgm_volume: 50, se_volume: 50 }, protocol: "https:", hasWebAudio: false }) instanceof GameAudio);
});

test("an effect can be played at the music's volume", () => {
  const { audio, elements } = makeAudio({ bgm_volume: 30, se_volume: 90 });
  audio.effect("gameover.mp3", { level: audio.bgmLevel("gameover.mp3") });
  audio.effect("error.mp3");
  assert.deepEqual(elements.map((element) => element.volume), [0.3, 0.9]);
});

test("a sound effect never holds the game: a context that does not run still lets go after the sound's length", async () => {
  const { audio, context } = makeWebAudio();
  context.state = "interrupted"; // iPhone: no sound allowed (or after a call); onended never comes
  const started = Date.now();
  await audio.effect("short.mp3"); // its length: 1 s in the fake
  const waited = Date.now() - started;
  assert.ok(waited >= 1000 && waited < 2500, `waited ${waited} ms`);
  audio.unlock();
  assert.equal(context.state, "running"); // any later tap wakes it, not only a suspended one
});

test("ポーズ: the music stops where it is (its place stays known) and goes on from there", () => {
  const { audio, elements } = makeAudio();
  audio.music("boss_5.mp3");
  elements[0].currentTime = 12.5;
  audio.pauseMusic();
  assert.equal(elements[0].paused, true);
  assert.equal(audio.musicPosition("boss_5.mp3"), 12.5); // what keeps time with the music waits there
  audio.resumeMusic();
  assert.equal(elements[0].paused, false);
});

test("trying the volume during ポーズ: the sound plays at once, in a context of its own (not held for the game)", async () => {
  const contexts = [];
  const makeContext = () => {
    const log = [];
    const context = {
      log, state: "suspended", currentTime: 0, destination: "speaker",
      resume() { this.state = "running"; return Promise.resolve(); },
      suspend() { this.state = "suspended"; log.push("suspend"); return Promise.resolve(); },
      createGain() { return new FakeNode(log, "gain"); },
      createBufferSource() {
        const source = new FakeNode(log, "source");
        source.start = () => log.push(`start ${source.buffer.name}`);
        return source;
      },
      decodeAudioData(data, resolve) { resolve({ name: data.name, duration: 1 }); },
    };
    contexts.push(context);
    return context;
  };
  const audio = new WebGameAudio({ folder: "audio/", config: { bgm_volume: 50, se_volume: 30 }, makeContext,
    load: (url) => Promise.resolve({ name: url.slice("audio/".length) }) });
  audio.unlock();
  audio.pauseMusic();
  await audio.preview("item.mp3");
  assert.equal(contexts.length, 2);
  assert.equal(contexts[0].state, "suspended"); // the game's sounds stay held
  assert.deepEqual(contexts[0].log.filter((line) => line.startsWith("start")), []);
  assert.deepEqual(contexts[1].log.filter((line) => line.startsWith("start")), ["start item.mp3"]);
  assert.equal(contexts[1].state, "running");
  audio.resumeMusic();
  audio.preview("item.mp3"); // not paused: an ordinary effect
  await settle();
  assert.deepEqual(contexts[0].log.filter((line) => line.startsWith("start")), ["start item.mp3"]);
});
