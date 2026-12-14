// CreaTEN: music and sound effects with the browser's <audio> elements.
// They also work when index.html is opened straight from a folder. Browsers only allow sound
// after the player has clicked or pressed a key, so the game starts its music from a click.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CreaTEN = Object.assign(root.CreaTEN || {}, api);
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Tracks played quieter than the BGM setting (the same as MUSIC_GAIN in createn.py).
  const MUSIC_GAIN = { "createn.mp3": 0.6 };

  class GameAudio {
    // folder: where the mp3 files are, relative to the page. makeAudio is replaced in tests.
    constructor({ folder = "../", config = { bgm_volume: 50, se_volume: 100 }, makeAudio } = {}) {
      this.folder = folder;
      this.bgmVolume = config.bgm_volume;
      this.seVolume = config.se_volume;
      this.makeAudio = makeAudio || ((src) => new Audio(src));
      this.music_ = null; // { element, file }
      this.generation = 0; // bumped by every new piece of music, so a pending intro → loop switch is dropped
    }

    url(file) {
      return this.folder + file;
    }

    bgmLevel(file) {
      return Math.min(1, (this.bgmVolume / 100) * (MUSIC_GAIN[file] ?? 1));
    }

    unlock() {} // <audio> needs nothing beyond the click itself

    preload() {} // each sound is read when it plays

    play(element) {
      const attempt = element.play();
      if (attempt && attempt.catch) attempt.catch(() => {}); // blocked before the first click: stay silent
    }

    music(file, { loop = true } = {}) {
      this.stopMusic();
      const generation = this.generation;
      const element = this.makeAudio(this.url(file));
      element.loop = loop;
      element.volume = this.bgmLevel(file);
      this.music_ = { element, file };
      if (generation === this.generation) this.play(element);
    }

    // Play intro once, then loop forever.
    musicWithIntro(intro, loop) {
      this.stopMusic();
      const generation = this.generation;
      const element = this.makeAudio(this.url(intro));
      element.volume = this.bgmLevel(intro);
      element.addEventListener("ended", () => {
        if (generation === this.generation) this.music(loop);
      });
      this.music_ = { element, file: intro };
      this.play(element);
    }

    stopMusic() {
      this.generation += 1;
      if (this.music_) {
        this.music_.element.pause();
        this.music_ = null;
      }
    }

    // A sound effect. The promise resolves when it has finished (or could not play).
    // level (0-1) plays it at another volume than the effects' own (e.g. the music's).
    // onStart(elapsed) is called once it is heard, with a function giving the seconds played so far
    // (for pictures that keep time with the sound).
    effect(file, { level = null, onStart = null } = {}) {
      const element = this.makeAudio(this.url(file));
      element.volume = level ?? this.seVolume / 100;
      return new Promise((resolve) => {
        if (onStart) element.addEventListener("playing", () => onStart(() => element.currentTime), { once: true });
        element.addEventListener("ended", resolve);
        element.addEventListener("error", resolve);
        const attempt = element.play();
        if (attempt && attempt.catch) attempt.catch(resolve);
      });
    }

    setVolume(channel, volume) {
      if (!["bgm", "se"].includes(channel) || !Number.isInteger(volume) || volume < 0 || volume > 100) {
        throw new RangeError("音量は0〜100の整数で指定してください。");
      }
      if (channel === "bgm") {
        this.bgmVolume = volume;
        if (this.music_) this.music_.element.volume = this.bgmLevel(this.music_.file);
      } else {
        this.seVolume = volume;
      }
    }
  }

  // The same, with the Web Audio API: loops join without a gap, an intro hands over to its loop
  // exactly on time, and the volume also works on iPhone and iPad (where <audio> ignores it).
  // It reads the mp3 files with fetch(), which browsers refuse for pages opened straight from
  // a folder (file://), so the page uses it only when served from a web address.
  class WebGameAudio {
    // makeContext and load are replaced in tests.
    constructor({ folder = "../", config = { bgm_volume: 50, se_volume: 100 }, makeContext, load } = {}) {
      this.folder = folder;
      this.bgmVolume = config.bgm_volume;
      this.seVolume = config.se_volume;
      this.makeContext = makeContext || (() => new (self.AudioContext || self.webkitAudioContext)());
      this.load_ = load || ((url) => fetch(url).then((response) => {
        if (!response.ok) throw new Error(`${url}: ${response.status}`);
        return response.arrayBuffer();
      }));
      this.context = null;
      this.buffers = new Map(); // file -> Promise<AudioBuffer | null>
      this.music_ = null; // { sources, gain, file }
      this.generation = 0;
    }

    url(file) {
      return this.folder + file;
    }

    bgmLevel(file) {
      return Math.min(1, (this.bgmVolume / 100) * (MUSIC_GAIN[file] ?? 1));
    }

    ensureContext() {
      if (!this.context) {
        this.context = this.makeContext();
        this.seGain = this.context.createGain();
        this.seGain.gain.value = this.seVolume / 100;
        this.seGain.connect(this.context.destination);
      }
      return this.context;
    }

    // Call from a click or key press: browsers start sound only after the player has done something.
    unlock() {
      const context = this.ensureContext();
      if (context.state === "suspended" && context.resume) {
        const attempt = context.resume();
        if (attempt && attempt.catch) attempt.catch(() => {});
      }
    }

    // Read and decode once; later plays start at once. A file that cannot be read stays silent.
    buffer(file) {
      if (!this.buffers.has(file)) {
        const context = this.ensureContext();
        this.buffers.set(file, this.load_(this.url(file))
          .then((data) => new Promise((resolve, reject) => {
            const attempt = context.decodeAudioData(data, resolve, reject);
            if (attempt && attempt.then) attempt.then(resolve, reject);
          }))
          .catch(() => null));
      }
      return this.buffers.get(file);
    }

    preload(files) {
      for (const file of files) this.buffer(file);
    }

    startMusic(parts) {
      // parts: [{ file, loop }] played one after another, the last one looping if asked.
      this.stopMusic();
      const generation = this.generation;
      const context = this.ensureContext();
      const gain = context.createGain();
      gain.gain.value = this.bgmLevel(parts[0].file);
      gain.connect(context.destination);
      this.music_ = { sources: [], gain, file: parts[0].file };
      Promise.all(parts.map((part) => this.buffer(part.file))).then((buffers) => {
        if (generation !== this.generation || buffers.some((buffer) => !buffer)) return;
        let at = context.currentTime + 0.05;
        parts.forEach((part, index) => {
          const source = context.createBufferSource();
          source.buffer = buffers[index];
          source.loop = part.loop;
          source.connect(gain);
          source.start(at);
          at += buffers[index].duration;
          this.music_.sources.push(source);
        });
      });
    }

    music(file, { loop = true } = {}) {
      this.startMusic([{ file, loop }]);
    }

    // Play intro once, then loop forever, joined without a gap.
    musicWithIntro(intro, loop) {
      this.startMusic([{ file: intro, loop: false }, { file: loop, loop: true }]);
    }

    stopMusic() {
      this.generation += 1;
      if (this.music_) {
        for (const source of this.music_.sources) {
          try {
            source.stop();
          } catch {
            // never started
          }
        }
        this.music_.gain.disconnect();
        this.music_ = null;
      }
    }

    // A sound effect. The promise resolves when it has finished (or could not play).
    // level (0-1) plays it at another volume than the effects' own (e.g. the music's).
    effect(file, { level = null, onStart = null } = {}) {
      this.ensureContext();
      return this.buffer(file).then((buffer) => new Promise((resolve) => {
        if (!buffer) return resolve();
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        if (level === null) source.connect(this.seGain);
        else {
          const gain = this.context.createGain();
          gain.gain.value = level;
          gain.connect(this.context.destination);
          source.connect(gain);
        }
        source.onended = () => resolve();
        source.start();
        if (onStart) {
          const begun = this.context.currentTime;
          onStart(() => this.context.currentTime - begun);
        }
      }));
    }

    setVolume(channel, volume) {
      if (!["bgm", "se"].includes(channel) || !Number.isInteger(volume) || volume < 0 || volume > 100) {
        throw new RangeError("音量は0〜100の整数で指定してください。");
      }
      if (channel === "bgm") {
        this.bgmVolume = volume;
        if (this.music_) this.music_.gain.gain.value = this.bgmLevel(this.music_.file);
      } else {
        this.seVolume = volume;
        if (this.seGain) this.seGain.gain.value = volume / 100;
      }
    }
  }

  // Web Audio when the page comes from a web address, <audio> when it was opened from a folder.
  function createAudio({ folder, config, protocol, hasWebAudio }) {
    if (hasWebAudio && protocol !== "file:") return new WebGameAudio({ folder, config });
    return new GameAudio({ folder, config });
  }

  return { GameAudio, WebGameAudio, createAudio, MUSIC_GAIN };
});
