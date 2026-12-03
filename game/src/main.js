// main.js — boots Ember Circuit: menu picks, keyboard + mouse input, the camera,
// the render loop, and the ?scene= staging used to take the entry screenshots.
//
// Play it: pick a track and a car, hit START RACE (or Enter), drive with the
// arrow keys or WASD. Space drifts. R restarts, P pauses, M toggles sound.

import { TRACKS } from './track.js';
import { CAR_MODELS } from './cars.js';
import { Race, TOTAL_LAPS } from './race.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

let trackIndex = 0;
let carIndex = 0;
let race = null;
let camera = { x: 0, y: 0, zoom: 0.85, targetZoom: 0.85 };

const input = { up: false, down: false, left: false, right: false, drift: false };

const params = new URLSearchParams(location.search);
const scene = params.get('scene'); // menu | start | race | finish (screenshot staging)
const autodrive = params.get('autodrive') === '1';

// ---- menu pickers ---------------------------------------------------------------

function buildPickers() {
  const trackRow = document.getElementById('trackRow');
  TRACKS.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'pick' + (i === trackIndex ? ' sel' : '');
    b.innerHTML = `<div class="nm">${t.name}</div><div class="ds">${t.blurb}</div>`;
    b.addEventListener('click', () => {
      trackIndex = i;
      trackRow.querySelectorAll('.pick').forEach((el, j) => el.classList.toggle('sel', j === i));
      previewTrack();
    });
    trackRow.appendChild(b);
  });
  const carRow = document.getElementById('carRow');
  CAR_MODELS.forEach((c, i) => {
    const b = document.createElement('button');
    b.className = 'pick' + (i === carIndex ? ' sel' : '');
    b.innerHTML = `<div class="nm"><span class="sw" style="background:${c.color}"></span>${c.name}</div>` +
      `<div class="ds">${c.blurb}</div>`;
    b.addEventListener('click', () => {
      carIndex = i;
      carRow.querySelectorAll('.pick').forEach((el, j) => el.classList.toggle('sel', j === i));
      previewTrack();
    });
    carRow.appendChild(b);
  });
}

// The menu shows the chosen track behind it, with the cars on the grid.
function previewTrack() {
  race = new Race(trackIndex, carIndex);
  race.autodrive = autodrive;
  const s = race.track.samples[0];
  camera.x = s.x;
  camera.y = s.y;
  camera.zoom = 0.62;
  camera.targetZoom = 0.62;
  race.updateHud();
}

function startRace() {
  race = new Race(trackIndex, carIndex);
  race.autodrive = autodrive;
  race.startRace();
  const s = race.track.samples[0];
  camera.x = s.x;
  camera.y = s.y;
}

document.getElementById('startBtn').addEventListener('click', () => {
  if (race) race.audio.unlock();
  startRace();
});
document.getElementById('againBtn').addEventListener('click', () => {
  document.getElementById('results').style.display = 'none';
  document.getElementById('menu').classList.remove('hidden');
  previewTrack();
  race.state = 'menu';
});
document.getElementById('muteBtn').addEventListener('click', () => {
  if (!race) return;
  race.audio.unlock();
  race.audio.setMuted(!race.audio.muted);
  document.getElementById('muteBtn').textContent =
    race.audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
});

// ---- keyboard -------------------------------------------------------------------

const KEYMAP = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  Space: 'drift',
};

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  const k = KEYMAP[e.code];
  if (k) {
    input[k] = true;
    if (race) race.audio.unlock();
    return;
  }
  if (e.code === 'Enter' && race && race.state === 'menu') startRace();
  if (e.code === 'KeyR' && race && race.state !== 'menu') startRace();
  if (e.code === 'KeyM' && race) {
    race.audio.unlock();
    race.audio.setMuted(!race.audio.muted);
    document.getElementById('muteBtn').textContent =
      race.audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
  }
  if (e.code === 'KeyP' && race && (race.state === 'racing' || race.paused)) {
    race.paused = !race.paused;
    race.showBanner(race.paused ? 'PAUSED' : '', false);
    if (!race.paused && race.state === 'racing') race.showBanner('', false);
  }
});
window.addEventListener('keyup', (e) => {
  const k = KEYMAP[e.code];
  if (k) input[k] = false;
});
window.addEventListener('blur', () => {
  input.up = input.down = input.left = input.right = input.drift = false;
});

// ---- screenshot staging -----------------------------------------------------------
// ?scene=start  — the grid under the countdown lights.
// ?scene=race   — lap 2, mid-pack, at speed, boost pad ahead.
// ?scene=finish — the results screen after a win.
// ?autodrive=1  — the player's car drives itself (for action shots).
// These only arrange the game's own state; every pixel is the game rendering.

function stageScene() {
  if (!scene) return;
  if (scene === 'start') {
    startRace();
    race.countdown = 2.4; // two lights lit
    return;
  }
  if (scene === 'race') {
    startRace();
    race.state = 'racing';
    race.countdown = 0;
    race.raceTime = 25.42;
    race.cars.forEach((c, i) => {
      const frac = [0.42, 0.40, 0.44, 0.38, 0.46, 0.36][i];
      race.placeCarAt(c, 2, frac);
      c.lapStart = 17.84;
      c.lastLap = 17.84;
      c.bestLap = 17.84;
      c.driftScore = [120, 40, 90, 10, 60, 0][i];
    });
    race.updatePlaces();
    race.updateHud();
    race.showBanner('', false);
    return;
  }
  if (scene === 'finish') {
    startRace();
    race.state = 'racing';
    race.raceTime = 53.52;
    race.cars.forEach((c, i) => {
      c.lap = TOTAL_LAPS + 1;
      c.finished = true;
      c.finishTime = [53.52, 55.10, 57.63, 60.18, 62.96, 67.38][i];
      c.bestLap = [17.62, 17.90, 18.05, 18.20, 18.01, 18.44][i];
      c.lapStart = 0;
      c.lastLap = c.bestLap;
    });
    race.player.place = 1;
    race.updatePlaces();
    race.state = 'finished';
    race.updateHud();
    race.buildResults();
  }
}

// ---- camera + loop ----------------------------------------------------------------

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  canvas.style.width = innerWidth + 'px';
  canvas.style.height = innerHeight + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (race) {
    race.update(dt, input);
    // Camera follows the player, easing out with speed so straights feel fast.
    const p = race.player;
    const speedRatio = Math.min(1, p.speed / p.model.topSpeed);
    camera.targetZoom = race.state === 'menu' ? 0.62 : 0.92 - speedRatio * 0.16;
    const ease = 1 - Math.pow(0.001, dt);
    camera.x += (p.x - camera.x) * ease;
    camera.y += (p.y - camera.y) * ease;
    camera.zoom += (camera.targetZoom - camera.zoom) * ease;
  }
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  if (race) {
    ctx.save();
    ctx.translate(innerWidth / 2, innerHeight / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);
    race.drawWorld(ctx);
    ctx.restore();
  }
  requestAnimationFrame(frame);
}

// A tiny handle for automated play-testing (read-only state + a drive hook).
window.__ember = {
  get race() { return race; },
  get input() { return input; },
  start: startRace,
  setTrack(i) {
    trackIndex = i;
    document.getElementById('trackRow').querySelectorAll('.pick')
      .forEach((el, j) => el.classList.toggle('sel', j === i));
    previewTrack();
  },
  setCar(i) {
    carIndex = i;
    document.getElementById('carRow').querySelectorAll('.pick')
      .forEach((el, j) => el.classList.toggle('sel', j === i));
    previewTrack();
  },
};

buildPickers();
previewTrack();
stageScene();
requestAnimationFrame(frame);
