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
    effect(file) {
      const element = this.makeAudio(this.url(file));
      element.volume = this.seVolume / 100;
      return new Promise((resolve) => {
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

  return { GameAudio, MUSIC_GAIN };
});
