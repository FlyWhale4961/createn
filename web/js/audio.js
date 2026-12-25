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

  // A sound effect is waited for at most this long (or its own length and a little more), so that a
  // device that plays nothing never holds the game (the 「=10」 of iPhone Safari with sound not allowed).
  const EFFECT_WAIT_MS = 4000;
  const EFFECT_GRACE_MS = 300;

  class GameAudio {
    // folder: where the mp3 files are, relative to the page. makeAudio is replaced in tests.
    constructor({ folder = "../audio/", config = { bgm_volume: 50, se_volume: 100 }, makeAudio } = {}) {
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
    release() {} // (nothing is kept)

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

    // ポーズ: the music stops where it is, and goes on from there.
    pauseMusic() {
      this.paused = true;
      if (this.music_) this.music_.element.pause();
    }

    resumeMusic() {
      this.paused = false;
      if (this.music_) this.play(this.music_.element);
    }

    // How far into this piece of music it is playing now (seconds; a loop starts again from 0), or null
    // when it is not the music playing (or it could not play). For pictures that keep time with the music.
    // (Paused by ポーズ, it stays where it stopped.)
    musicPosition(file) {
      const music = this.music_;
      if (!music || music.file !== file || music.element.error || (music.element.paused && !this.paused)) return null;
      return music.element.currentTime || 0;
    }

    // Jump within the music playing now (for the 開発用 timing panel).
    seekMusic(file, seconds) {
      if (this.music_ && this.music_.file === file) this.music_.element.currentTime = Math.max(0, seconds);
    }

    // A sound effect. The promise resolves when it has finished (or could not play).
    // level (0-1) plays it at another volume than the effects' own (e.g. the music's).
    // onStart(elapsed) is called once it is heard, with a function giving the seconds played so far
    // (for pictures that keep time with the sound).
    // The promise never waits for ever: a sound that cannot play (or never says it ended) lets go
    // after its length (once known) or EFFECT_WAIT_MS — the game must not stop on a silent device.
    // rate: played faster (and higher) or slower, 1 as it is.
    effect(file, { level = null, onStart = null, rate = 1 } = {}) {
      const element = this.makeAudio(this.url(file));
      element.volume = level ?? this.seVolume / 100;
      if (rate !== 1) {
        element.preservesPitch = false;
        element.playbackRate = rate;
      }
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, EFFECT_WAIT_MS);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        if (onStart) element.addEventListener("playing", () => onStart(() => element.currentTime), { once: true });
        element.addEventListener("ended", done);
        element.addEventListener("error", done);
        element.addEventListener("loadedmetadata", () => {
          if (Number.isFinite(element.duration)) {
            clearTimeout(timer);
            setTimeout(resolve, element.duration * 1000 + EFFECT_GRACE_MS);
          }
        });
        const attempt = element.play();
        if (attempt && attempt.catch) attempt.catch(done);
      });
    }

    // A sound to try the volume with (the settings): at once, even during ポーズ.
    preview(file) {
      return this.effect(file);
    }

    setVolume(channel, volume) {
      if (!["bgm", "se"].includes(channel) || !Number.isInteger(volume) || volume < 0 || volume > 100) {
        throw new RangeError("音量は0〜100の整数で指定してください");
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
    constructor({ folder = "../audio/", config = { bgm_volume: 50, se_volume: 100 }, makeContext, load } = {}) {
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

    // Call from a click, a touch or a key press: browsers start sound only after the player has done
    // something (iPhone and iPad also stop it — "interrupted" — after a call or the app was left).
    unlock() {
      const context = this.ensureContext();
      if (this.paused) return; // ポーズ: stays stopped until it is over
      if (context.state !== "running" && context.resume) {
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

    // Let these go (read again if they are played later); not the music playing now.
    release(files) {
      const playing = new Set(this.music_ ? this.music_.parts.map((part) => part.file) : []);
      for (const file of files) if (!playing.has(file)) this.buffers.delete(file);
    }

    startMusic(parts) {
      // parts: [{ file, loop }] played one after another, the last one looping if asked.
      this.stopMusic();
      const generation = this.generation;
      const context = this.ensureContext();
      const gain = context.createGain();
      gain.gain.value = this.bgmLevel(parts[0].file);
      gain.connect(context.destination);
      const music = (this.music_ = { sources: [], gain, file: parts[0].file, parts, starts: null, failed: false });
      Promise.all(parts.map((part) => this.buffer(part.file))).then((buffers) => {
        if (generation !== this.generation) return;
        if (buffers.some((buffer) => !buffer)) {
          music.failed = true;
          return;
        }
        let at = context.currentTime + 0.05;
        music.starts = parts.map((part, index) => {
          const begin = at + buffers.slice(0, index).reduce((sum, buffer) => sum + buffer.duration, 0);
          return { file: part.file, begin, duration: buffers[index].duration, loop: part.loop };
        });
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

    // ポーズ: everything the context plays stops where it is (its clock too, so the music's place and
    // what keeps time with it stay put), and goes on from there.
    pauseMusic() {
      this.paused = true;
      if (this.context && this.context.suspend) {
        const attempt = this.context.suspend();
        if (attempt && attempt.catch) attempt.catch(() => {});
      }
    }

    resumeMusic() {
      this.paused = false;
      this.unlock();
    }

    // How far into this piece of music it is playing now (seconds; a loop starts again from 0), or null
    // when it is not among the music playing (or it could not be read). 0 while it is still being read.
    musicPosition(file) {
      const music = this.music_;
      if (!music || music.failed || !music.parts.some((part) => part.file === file)) return null;
      if (!music.starts) return 0;
      const part = music.starts.find((each) => each.file === file);
      const t = this.context.currentTime - part.begin;
      if (t < 0) return 0;
      return part.loop ? t % part.duration : Math.min(t, part.duration);
    }

    // Jump within a looping piece played alone (for the 開発用 timing panel).
    seekMusic(file, seconds) {
      const music = this.music_;
      if (!music || !music.starts || music.parts.length !== 1 || music.file !== file) return;
      const part = music.starts[0];
      for (const source of music.sources) {
        try {
          source.stop();
        } catch (error) {
          // already stopped
        }
      }
      const context = this.context;
      const source = context.createBufferSource();
      source.buffer = music.sources[0].buffer;
      source.loop = part.loop;
      source.connect(music.gain);
      const offset = Math.max(0, seconds) % part.duration;
      source.start(context.currentTime, offset);
      part.begin = context.currentTime - offset;
      music.sources = [source];
    }

    // A sound effect. The promise resolves when it has finished (or could not play).
    // level (0-1) plays it at another volume than the effects' own (e.g. the music's).
    // Never waits for ever either: on iPhone and iPad a context that is not running (not yet allowed,
    // or interrupted) never says a sound ended, so it lets go after the sound's length.
    effect(file, { level = null, onStart = null, rate = 1 } = {}) {
      this.ensureContext();
      const loaded = Promise.race([this.buffer(file), new Promise((resolve) => setTimeout(() => resolve(null), EFFECT_WAIT_MS))]);
      return loaded.then((buffer) => new Promise((resolve) => {
        if (!buffer) return resolve();
        setTimeout(resolve, buffer.duration * 1000 + EFFECT_GRACE_MS);
        const source = this.context.createBufferSource();
        source.buffer = buffer;
        if (rate !== 1) source.playbackRate.value = rate;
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

    // A sound to try the volume with (the settings): at once, even during ポーズ — the game's sounds are
    // held then (its context is suspended), so it plays in a little context of its own.
    preview(file) {
      if (!this.paused) return this.effect(file);
      return this.buffer(file).then((buffer) => {
        if (!buffer) return;
        if (!this.previewContext) this.previewContext = this.makeContext();
        const context = this.previewContext;
        if (context.state !== "running" && context.resume) {
          const attempt = context.resume();
          if (attempt && attempt.catch) attempt.catch(() => {});
        }
        const source = context.createBufferSource();
        source.buffer = buffer;
        const gain = context.createGain();
        gain.gain.value = this.seVolume / 100;
        gain.connect(context.destination);
        source.connect(gain);
        source.start();
      });
    }

    setVolume(channel, volume) {
      if (!["bgm", "se"].includes(channel) || !Number.isInteger(volume) || volume < 0 || volume > 100) {
        throw new RangeError("音量は0〜100の整数で指定してください");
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
