// race.js — the race itself: countdown, laps, positions, particles and the HUD.
//
// A race is 3 laps. Four checkpoint gates (start, quarter, half, three-quarter)
// must be crossed in order, so cutting across the infield never counts as a lap.
// Places come from laps, then gates, then distance along the track.

import { TRACKS, buildTrack, drawTrack, paintGround, ROAD_HALF } from './track.js';
import { CAR_MODELS, RACERS, makeCar, stepCar, aiDrive, drawCar } from './cars.js';
import { RaceAudio } from './audio.js';

export const TOTAL_LAPS = 3;
const GATE_FRACTIONS = [0, 0.25, 0.5, 0.75];
const GATE_RADIUS = 120;

const $ = (id) => document.getElementById(id);

function fmtTime(t) {
  if (!t || !isFinite(t)) return '—';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}

function ordinal(n) {
  if (n === 1) return '1st';
  if (n === 2) return '2nd';
  if (n === 3) return '3rd';
  return `${n}th`;
}

export class Race {
  constructor(trackIndex, carIndex) {
    this.trackDef = TRACKS[trackIndex];
    this.track = buildTrack(this.trackDef);
    this.ground = paintGround(this.track);
    this.carModel = CAR_MODELS[carIndex];
    this.audio = new RaceAudio();
    this.cars = RACERS.map((r, i) => {
      const model = i === 0 ? this.carModel : CAR_MODELS[RACERS[i].model];
      return makeCar(r, model, this.track, i);
    });
    this.player = this.cars[0];
    this.state = 'menu'; // menu | countdown | racing | finished
    this.paused = false;
    this.time = 0;
    this.raceTime = 0;
    this.countdown = 0;
    this.countStep = -1;
    this.marks = []; // tyre marks {x1,y1,x2,y2,a}
    this.particles = []; // smoke / sparks {x,y,vx,vy,life,max,size,color}
    this.bannerUntil = 0;
    this.wrongWay = 0;
    this.lastProgress = 0;
    this.autodrive = false;
    this.results = null;
    this._lastHud = '';
  }

  get playerLap() { return Math.min(this.player.lap, TOTAL_LAPS); }

  startRace() {
    this.state = 'countdown';
    this.countdown = 3.6;
    this.countStep = -1;
    this.raceTime = 0;
    this.results = null;
    $('menu').classList.add('hidden');
    $('results').style.display = 'none';
    for (const el of ['timeBox', 'posBox', 'speedBox', 'mapBox']) $(el).classList.remove('hidden');
    $('mapTitle').textContent = this.trackDef.name.toUpperCase();
    this.showBanner('', true);
    this.audio.unlock();
  }

  showBanner(text, showLights) {
    const b = $('banner');
    if (!text && !showLights) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden');
    $('bannerText').textContent = text;
    $('lights').classList.toggle('hidden', !showLights);
    $('bannerSub').textContent = '';
  }

  flashBanner(text, sub, seconds) {
    this.showBanner(text, false);
    $('bannerSub').textContent = sub || '';
    this.bannerUntil = this.time + seconds;
  }

  // Place a car at a lap fraction (used by the screenshot staging in main.js).
  placeCarAt(car, lap, fraction) {
    const idx = Math.floor(fraction * this.track.count) % this.track.count;
    const s = this.track.samples[idx];
    const nx = -Math.sin(s.angle), ny = Math.cos(s.angle);
    car.sampleIndex = idx;
    car._prevIndex = idx;
    car.x = s.x + nx * 20;
    car.y = s.y + ny * 20;
    car.angle = s.angle;
    car.vx = Math.cos(s.angle) * 320;
    car.vy = Math.sin(s.angle) * 320;
    car.speed = 320;
    car.lap = lap;
    car.gate = Math.floor(fraction * 4) % 4;
    car.progress = (lap - 1) * this.track.total + fraction * this.track.total;
    car.lapStart = 0;
  }

  // ---- per-frame update ------------------------------------------------------

  update(dt, input) {
    this.time += dt;
    if (this.bannerUntil && this.time > this.bannerUntil) {
      this.showBanner('', false);
      this.bannerUntil = 0;
    }
    if (this.state === 'menu' || this.paused) return;

    if (this.state === 'countdown') {
      this.countdown -= dt;
      const step = this.countdown > 2.6 ? 0 : this.countdown > 1.6 ? 1 : this.countdown > 0.6 ? 2 : 3;
      if (step !== this.countStep) {
        this.countStep = step;
        for (let i = 0; i < 3; i++) {
          const el = $('light' + i);
          el.classList.toggle('on', i < step);
          el.classList.toggle('go', false);
        }
        if (step < 3) {
          $('bannerText').textContent = String(3 - step);
          this.audio.countBeep(false);
        } else {
          for (let i = 0; i < 3; i++) $('light' + i).classList.add('go');
          $('bannerText').textContent = 'GO!';
          this.audio.countBeep(true);
          this.bannerUntil = this.time + 0.9;
        }
      }
      // Revving on the grid: engine note, no movement.
      this.audio.setEngine(0.12 + (input.up ? 0.25 : 0), input.up ? 1 : 0, false, false);
      if (this.countdown <= 0) {
        this.state = 'racing';
        for (const c of this.cars) c.lapStart = 0;
      }
      return;
    }

    if (this.state !== 'racing') return;
    this.raceTime += dt;

    // Drive every car.
    for (const car of this.cars) {
      if (car.finished) continue;
      const isPlayer = car === this.player;
      let drive;
      if (isPlayer && !this.autodrive) {
        drive = {
          throttle: input.up ? 1 : 0,
          brake: input.down ? 1 : 0,
          steer: (input.left ? -1 : 0) + (input.right ? 1 : 0),
          drift: !!input.drift,
        };
      } else {
        drive = aiDrive(car, this.track, dt, this.player.progress);
      }
      const before = { x: car.x, y: car.y };
      const events = stepCar(car, drive, dt, this.track, isPlayer);
      if (isPlayer) {
        if (events.boosted) this.audio.boostWhoosh();
        if (events.scraped) this.audio.beep(140, 0.12, 0.12, 'sawtooth');
      }
      this.dropMarks(car, before, drive, dt);
      this.checkGate(car);
    }

    this.updatePlaces();
    this.checkWrongWay(dt);
    this.checkFinish(dt);
    this.updateParticles(dt);
    this.updateHud();
    const p = this.player;
    this.audio.setEngine(
      Math.min(1, p.speed / p.model.topSpeed),
      input.up ? 1 : 0, p.drifting, p.offroad,
    );
  }

  dropMarks(car, before, drive, dt) {
    const sliding = car.drifting || (Math.abs(drive.steer) > 0.7 && car.speed > 320);
    const rearX = car.x - Math.cos(car.angle) * 14;
    const rearY = car.y - Math.sin(car.angle) * 14;
    if (sliding && car.speed > 120) {
      const nx = -Math.sin(car.angle), ny = Math.cos(car.angle);
      for (const side of [-9, 9]) {
        this.marks.push({
          x1: rearX + nx * side, y1: rearY + ny * side,
          x2: rearX + nx * side - car.vx * dt, y2: rearY + ny * side - car.vy * dt,
          a: 0.5,
        });
      }
      if (Math.random() < 0.5) this.addSmoke(rearX, rearY, 0.5);
    }
    if (car.offroad && car.speed > 150 && Math.random() < 0.4) {
      this.addSmoke(rearX, rearY, 0.35);
    }
    if (this.marks.length > 600) this.marks.splice(0, this.marks.length - 600);
    for (const m of this.marks) m.a -= dt * 0.09;
    this.marks = this.marks.filter((m) => m.a > 0.02);
  }

  addSmoke(x, y, strength) {
    this.particles.push({
      x, y,
      vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40 - 12,
      life: 0.7, max: 0.7, size: 7 + Math.random() * 8,
      color: '200,190,175', alpha: 0.4 * strength,
    });
    if (this.particles.length > 240) this.particles.splice(0, this.particles.length - 240);
  }

  addSparks(x, y) {
    for (let i = 0; i < 6; i++) {
      this.particles.push({
        x, y,
        vx: (Math.random() - 0.5) * 260, vy: (Math.random() - 0.5) * 260,
        life: 0.3, max: 0.3, size: 2.5, color: '255,220,120', alpha: 0.95,
      });
    }
  }

  updateParticles(dt) {
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      p.size += dt * 14;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
  }

  checkGate(car) {
    const gateIdx = Math.floor(GATE_FRACTIONS[car.gate] * this.track.count) % this.track.count;
    const g = this.track.samples[gateIdx];
    const dx = car.x - g.x, dy = car.y - g.y;
    const nearIdx = Math.abs(car.sampleIndex - gateIdx) < 60 ||
      Math.abs(car.sampleIndex - gateIdx) > this.track.count - 60;
    if (nearIdx && dx * dx + dy * dy < GATE_RADIUS * GATE_RADIUS) {
      if (car.gate === 0) {
        // Crossed the start line: a lap is done (except the very first crossing).
        if (car.progress > this.track.total * 0.5) {
          car.lap += 1;
          const lapTime = this.raceTime - car.lapStart;
          car.lapStart = this.raceTime;
          car.lastLap = lapTime;
          car.lapTimes.push(lapTime);
          if (!car.bestLap || lapTime < car.bestLap) car.bestLap = lapTime;
          if (car === this.player) {
            if (car.lap > TOTAL_LAPS) this.audio.finishFanfare();
            else {
              this.audio.lapChime();
              this.flashBanner(car.lap === TOTAL_LAPS ? 'FINAL LAP' : `LAP ${car.lap}`, '', 1.4);
            }
          }
        }
      }
      car.gate = (car.gate + 1) % 4;
    }
  }

  updatePlaces() {
    const order = [...this.cars].sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.lap !== b.lap) return b.lap - a.lap;
      if (a.gate !== b.gate) return b.gate - a.gate;
      return b.progress - a.progress;
    });
    order.forEach((c, i) => { c.place = i + 1; });
  }

  checkWrongWay(dt) {
    const p = this.player;
    if (p.finished) return;
    const moved = p.progress - this.lastProgress;
    this.lastProgress = p.progress;
    if (moved < -2 && p.speed > 60) {
      this.wrongWay += dt;
      if (this.wrongWay > 1.2) this.flashBanner('WRONG WAY!', 'Turn around', 0.1);
    } else {
      this.wrongWay = 0;
    }
  }

  checkFinish(dt) {
    const p = this.player;
    for (const car of this.cars) {
      if (!car.finished && car.lap > TOTAL_LAPS) {
        car.finished = true;
        car.finishTime = this.raceTime;
        if (car !== p) this.flashBanner(`${car.name} FINISHED P${car.place}`, '', 1.2);
      }
    }
    if (p.finished && this.state === 'racing') {
      this.state = 'finished';
      this.buildResults();
    }
  }

  buildResults() {
    const order = [...this.cars].sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      return b.progress - a.progress;
    });
    const p = this.player;
    const leader = order[0];
    this.results = order.map((c) => ({
      name: c.name,
      time: c.finished ? c.finishTime : null,
      gap: c.finished ? c.finishTime - leader.finishTime : null,
      me: c === p,
      best: c.bestLap,
    }));
    $('resultsTitle').textContent =
      p.place === 1 ? 'YOU WIN!' : p.place <= 3 ? `P${p.place} — PODIUM!` : `P${p.place} — RACE OVER`;
    $('resultsSub').textContent =
      `${this.trackDef.name} · ${fmtTime(p.finishTime)} total · best lap ${fmtTime(p.bestLap)}`;
    $('standings').innerHTML = this.results.map((r, i) => {
      const gap = r.time === null ? 'DNF' : i === 0 ? fmtTime(r.time) : `+${r.gap.toFixed(2)}s`;
      return `<div class="row${r.me ? ' me' : ''}"><span>${i + 1}. ${r.name}</span>` +
        `<span class="gap">${gap} · best ${fmtTime(r.best)}</span></div>`;
    }).join('');
    $('results').style.display = 'flex';
    this.audio.setEngine(0, 0, false, false);
  }

  // ---- HUD -------------------------------------------------------------------

  updateHud() {
    const p = this.player;
    const key = `${p.place}|${this.playerLap}|${Math.round(p.speed)}|${this.raceTime.toFixed(1)}`;
    $('posBig').innerHTML = `${p.place}<small>${ordinal(p.place).slice(1)}</small>`;
    const lapEl = $('lapLine');
    lapEl.innerHTML = this.playerLap >= TOTAL_LAPS
      ? `LAP ${this.playerLap}/3 <span class="final">· FINAL LAP</span>`
      : `LAP ${this.playerLap}/3`;
    $('speedNum').textContent = String(Math.round(p.speed * 0.55));
    $('driftScore').textContent = String(Math.floor(p.driftScore));
    $('raceTime').textContent = fmtTime(this.raceTime);
    $('lastLap').textContent = fmtTime(p.lastLap);
    $('bestLap').textContent = fmtTime(p.bestLap);
    if (key !== this._lastHud) {
      this._lastHud = key;
      this.drawMinimap();
    }
  }

  drawMinimap() {
    const cv = $('minimap');
    const g = cv.getContext('2d');
    const { w, h } = this.trackDef.world;
    const scale = Math.min(cv.width / w, cv.height / h) * 0.94;
    const ox = (cv.width - w * scale) / 2;
    const oy = (cv.height - h * scale) / 2;
    g.clearRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#160f0b';
    g.fillRect(0, 0, cv.width, cv.height);
    g.beginPath();
    this.track.samples.forEach((s, i) => {
      const x = ox + s.x * scale, y = oy + s.y * scale;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    });
    g.closePath();
    g.strokeStyle = '#8a7a68';
    g.lineWidth = 7;
    g.stroke();
    g.strokeStyle = '#e8e2d4';
    g.lineWidth = 2;
    g.stroke();
    for (const car of this.cars) {
      g.fillStyle = car.color;
      g.beginPath();
      g.arc(ox + car.x * scale, oy + car.y * scale, car === this.player ? 5 : 3.5, 0, Math.PI * 2);
      g.fill();
      if (car === this.player) {
        g.strokeStyle = '#fff';
        g.lineWidth = 1.5;
        g.stroke();
      }
    }
  }

  // ---- world drawing -----------------------------------------------------------

  drawWorld(g) {
    g.drawImage(this.ground, 0, 0);
    drawTrack(g, this.track);
    // Tyre marks.
    g.lineCap = 'round';
    for (const m of this.marks) {
      g.strokeStyle = `rgba(12,10,8,${m.a.toFixed(2)})`;
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(m.x1, m.y1);
      g.lineTo(m.x2, m.y2);
      g.stroke();
    }
    // Particles.
    for (const p of this.particles) {
      const a = (p.life / p.max) * p.alpha;
      g.fillStyle = `rgba(${p.color},${a.toFixed(2)})`;
      g.beginPath();
      g.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      g.fill();
    }
    // Cars, back to front by place so the leader draws last.
    const order = [...this.cars].sort((a, b) => b.place - a.place);
    for (const car of order) drawCar(g, car, this.time);
    // Checkpoint gate markers, subtle, only before the race starts.
    if (this.state === 'countdown') {
      g.save();
      g.globalAlpha = 0.5;
      g.strokeStyle = '#ffb340';
      g.lineWidth = 3;
      g.setLineDash([10, 10]);
      for (const gate of this.track.gates) {
        g.beginPath();
        g.arc(gate.x, gate.y, ROAD_HALF, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
    }
  }
}
