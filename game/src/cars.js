// cars.js — the six racers: their looks, their handling, and how they move.
//
// Physics is a simple arcade model: a velocity vector, engine force along the
// heading, strong lateral grip that relaxes while drifting, drag, and a hard
// clamp when a car leaves the road or hits the barrier. AI cars steer toward
// a point ahead on the centerline and brake for corners.

import { ROAD_HALF, lateralOffset, nearestSample } from './track.js';

export const CAR_MODELS = [
  {
    id: 'falcon', name: 'Falcon GT', color: '#ff5a3c', dark: '#a32c16',
    blurb: 'Balanced. Quick everywhere, loose nowhere.',
    topSpeed: 540, accel: 430, grip: 5.2, steer: 2.9, nose: 1.0, spoiler: 1.0,
  },
  {
    id: 'viper', name: 'Viper S', color: '#2ee6ff', dark: '#0f7d99',
    blurb: 'Top speed. Fastest on the straights, slides in the corners.',
    topSpeed: 600, accel: 380, grip: 4.1, steer: 2.6, nose: 1.18, spoiler: 0.8,
  },
  {
    id: 'boulder', name: 'Boulder X', color: '#ffb340', dark: '#a36a12',
    blurb: 'Grip. Plants itself in hairpins, slower up top.',
    topSpeed: 500, accel: 470, grip: 6.4, steer: 3.2, nose: 0.88, spoiler: 1.25,
  },
];

export const RACERS = [
  { name: 'YOU', color: '#ff5a3c', model: 0 },
  { name: 'ASH', color: '#7ec8ff', model: 1 },
  { name: 'BLAZE', color: '#ffe14d', model: 0 },
  { name: 'CINDER', color: '#c98aff', model: 2 },
  { name: 'FLINT', color: '#7dff8a', model: 1 },
  { name: 'MAGMA', color: '#ff8ad8', model: 2 },
];

const CAR_LEN = 46;
const CAR_WID = 24;

export function makeCar(racer, model, track, slot) {
  const start = track.samples[0];
  const back = track.samples[(track.count - 6 - slot * 5) % track.count];
  const nx = -Math.sin(back.angle), ny = Math.cos(back.angle);
  const side = slot % 2 === 0 ? -1 : 1;
  return {
    name: racer.name,
    color: racer.color,
    model,
    x: back.x + nx * side * 26,
    y: back.y + ny * side * 26,
    angle: back.angle,
    vx: 0, vy: 0,
    speed: 0,
    steerVis: 0,
    drifting: false,
    offroad: false,
    boosting: 0,
    sampleIndex: (track.count - 6 - slot * 5) % track.count,
    lap: 1, gate: 0, // next checkpoint gate to hit
    progress: 0, // unwrapped distance along the track
    raceTime: 0,
    finished: false,
    finishTime: 0,
    lapStart: 0,
    lastLap: 0,
    bestLap: 0,
    lapTimes: [],
    aiOffset: (slot * 37) % 60 - 30,
    aiSkill: 0.9 + ((slot * 13) % 10) / 100,
    aiWobble: 0,
    place: slot + 1,
    driftScore: 0,
    scrape: 0,
  };
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// One physics step for a car. `drive` is {throttle, brake, steer, drift}
// with steer in [-1, 1]. Returns events the race layer may use.
export function stepCar(car, drive, dt, track, isPlayer) {
  const m = car.model;
  const fx = Math.cos(car.angle), fy = Math.sin(car.angle);
  // Split velocity into forward / lateral parts.
  let fwd = car.vx * fx + car.vy * fy;
  let lat = -car.vx * fy + car.vy * fx;

  const onBoost = car.boosting > 0;
  const top = m.topSpeed * (car.offroad ? 0.42 : 1) * (onBoost ? 1.45 : 1);
  const grip = car.drifting ? m.grip * 0.35 : m.grip;

  // Engine / brake.
  if (drive.throttle > 0) fwd += m.accel * drive.throttle * dt * (onBoost ? 1.6 : 1);
  if (drive.brake > 0) {
    if (fwd > 30) fwd -= 620 * drive.brake * dt;
    else fwd -= 260 * drive.brake * dt; // reverse
  }
  // Drag and rolling resistance.
  fwd -= fwd * (car.offroad ? 0.9 : 0.32) * dt;
  fwd -= Math.sign(fwd) * 26 * dt;
  if (Math.abs(fwd) < 4 && drive.throttle <= 0) fwd = 0;
  fwd = clamp(fwd, -170, top);

  // Steering: sharper at low speed, and only when moving.
  const speedFac = clamp(Math.abs(fwd) / 260, 0, 1);
  const steerRate = m.steer * (1.15 - 0.55 * speedFac) * (fwd < 0 ? -1 : 1);
  car.angle += drive.steer * steerRate * dt * clamp(Math.abs(fwd) / 90, 0, 1);
  car.steerVis += (drive.steer - car.steerVis) * Math.min(1, dt * 10);

  // Lateral grip: bleed the slide off, slower while drifting.
  lat -= lat * grip * dt;

  // Drifting: hard steering at speed with the handbrake loosens the rear.
  const wantDrift = drive.drift && Math.abs(fwd) > 200 && Math.abs(drive.steer) > 0.4;
  car.drifting = wantDrift;
  if (wantDrift) {
    lat += drive.steer * 260 * dt;
    car.driftScore += Math.abs(fwd) * dt * 0.02;
  }

  car.vx = fx * fwd + -fy * lat;
  car.vy = fy * fwd + fx * lat;
  car.x += car.vx * dt;
  car.y += car.vy * dt;
  car.speed = Math.hypot(car.vx, car.vy);
  if (car.boosting > 0) car.boosting -= dt;

  // Track contact: nearest sample, off-road check, barrier clamp.
  const near = nearestSample(track, car.x, car.y, car.sampleIndex);
  car.sampleIndex = near.index;
  const s = near.sample;
  const latOff = lateralOffset(track, s, car.x, car.y);
  car.offroad = Math.abs(latOff) > ROAD_HALF - 4;
  const events = { scraped: false, boosted: false };
  if (Math.abs(latOff) > ROAD_HALF + 24) {
    // Barrier: push back onto the verge and kill the outward speed, so the
    // car slides along the wall instead of sticking to it.
    const nx = -Math.sin(s.angle), ny = Math.cos(s.angle);
    const push = Math.abs(latOff) - (ROAD_HALF + 24);
    const sign = latOff > 0 ? 1 : -1;
    car.x -= nx * sign * push;
    car.y -= ny * sign * push;
    const vn = car.vx * nx + car.vy * ny;
    if (vn * sign > 0) {
      car.vx -= nx * vn * 1.4;
      car.vy -= ny * vn * 1.4;
      if (vn * sign > 120) car.speed *= 0.85;
    }
    car.scrape = 1;
    events.scraped = true;
  }
  if (car.scrape > 0) car.scrape -= dt * 2;

  // Boost pads.
  for (const b of track.boosts) {
    const dx = car.x - b.x, dy = car.y - b.y;
    if (dx * dx + dy * dy < 62 * 62 && car.boosting <= 0 && fwd > 60) {
      car.boosting = 0.9;
      events.boosted = true;
    }
  }

  // Unwrapped progress along the track (for laps and positions).
  const idx = car.sampleIndex;
  const prev = car._prevIndex ?? idx;
  let dIdx = idx - prev;
  if (dIdx > track.count / 2) dIdx -= track.count;
  if (dIdx < -track.count / 2) dIdx += track.count;
  car._prevIndex = idx;
  car.progress += (dIdx / track.count) * track.total;

  return events;
}

// AI driver: steer at a point ahead on the line, brake for sharp corners.
export function aiDrive(car, track, dt, playerProgress) {
  const aheadIdx = (car.sampleIndex + Math.floor(10 + car.speed * 0.055)) % track.count;
  const target = track.samples[aheadIdx];
  // Slowly wandering racing line.
  car.aiWobble += dt * 0.6;
  const line = car.aiOffset + Math.sin(car.aiWobble) * 14;
  const nx = -Math.sin(target.angle), ny = Math.cos(target.angle);
  const tx = target.x + nx * line, ty = target.y + ny * line;
  const want = Math.atan2(ty - car.y, tx - car.x);
  let diff = want - car.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  const steer = clamp(diff * 2.4, -1, 1);

  // Brake when the road ahead bends hard and we are going too fast.
  const look = track.samples[(car.sampleIndex + 26) % track.count];
  const cornerSpeed = 560 - Math.min(1, Math.abs(look.curve) * 2.2) * 330;
  const throttle = car.speed < cornerSpeed * car.aiSkill ? 1 : 0;
  const brake = car.speed > cornerSpeed * 1.12 ? 1 : 0;

  // Gentle rubber-banding so the field stays close for a whole race.
  const gap = playerProgress - car.progress;
  const band = gap > 500 ? 1.06 : gap < -500 ? 0.96 : 1;
  car._band = band;
  return {
    throttle: throttle * band,
    brake,
    steer,
    drift: Math.abs(diff) > 0.9 && car.speed > 300,
  };
}

// ---- Drawing -----------------------------------------------------------------

export function drawCar(g, car, time) {
  const m = car.model;
  const len = CAR_LEN * m.nose;
  const wid = CAR_WID;
  g.save();
  g.translate(car.x, car.y);
  // Soft shadow.
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.beginPath();
  g.ellipse(2, 4, len * 0.55, wid * 0.62, car.angle, 0, Math.PI * 2);
  g.fill();
  g.rotate(car.angle);

  // Wheels (front pair turns with the steering).
  g.fillStyle = '#0d0b0a';
  const wheel = (wx, wy, turn) => {
    g.save();
    g.translate(wx, wy);
    g.rotate(turn);
    g.fillRect(-7, -4, 14, 8);
    g.restore();
  };
  wheel(len * 0.32, -wid / 2 - 2, car.steerVis * 0.42);
  wheel(len * 0.32, wid / 2 + 2, car.steerVis * 0.42);
  wheel(-len * 0.32, -wid / 2 - 2, 0);
  wheel(-len * 0.32, wid / 2 + 2, 0);

  // Body: a tapered nose, a wide tail, a spoiler that says which car it is.
  const nose = len / 2, tail = -len / 2;
  g.beginPath();
  g.moveTo(nose, 0);
  g.lineTo(nose * 0.55, -wid / 2);
  g.lineTo(tail * 0.82, -wid / 2);
  g.lineTo(tail, -wid * 0.32);
  g.lineTo(tail, wid * 0.32);
  g.lineTo(tail * 0.82, wid / 2);
  g.lineTo(nose * 0.55, wid / 2);
  g.closePath();
  g.fillStyle = car.color;
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.stroke();

  // Racing stripe.
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.fillRect(-len * 0.28, -3.5, len * 0.72, 7);

  // Windshield and rear window.
  g.fillStyle = 'rgba(16,20,28,0.92)';
  g.beginPath();
  g.moveTo(len * 0.16, -wid * 0.32);
  g.lineTo(len * 0.30, -wid * 0.26);
  g.lineTo(len * 0.30, wid * 0.26);
  g.lineTo(len * 0.16, wid * 0.32);
  g.closePath(); g.fill();
  g.fillRect(-len * 0.30, -wid * 0.30, len * 0.08, wid * 0.60);

  // Spoiler, sized by the car's model.
  const sp = 6 * m.spoiler;
  g.fillStyle = m.dark;
  g.fillRect(tail - 2, -wid / 2 - 2, sp, wid + 4);
  g.fillStyle = 'rgba(255,255,255,0.25)';
  g.fillRect(tail - 2, -wid / 2 - 2, 2, wid + 4);

  // Driver number on the roof.
  g.fillStyle = '#fff';
  g.font = '900 11px Verdana, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(car.name[0], -len * 0.05, 0.5);

  // Boost flame.
  if (car.boosting > 0) {
    const flick = 14 + Math.sin(time * 40) * 6;
    g.fillStyle = 'rgba(46,230,255,0.9)';
    g.beginPath();
    g.moveTo(tail - 2, -7);
    g.lineTo(tail - 12 - flick, 0);
    g.lineTo(tail - 2, 7);
    g.closePath(); g.fill();
  }
  // Scrape sparks.
  if (car.scrape > 0.4) {
    g.fillStyle = 'rgba(255,220,120,0.95)';
    for (let i = 0; i < 4; i++) {
      g.fillRect(tail - 4 - i * 5, (i % 2 === 0 ? -1 : 1) * (wid / 2 + 2), 3, 3);
    }
  }
  g.restore();
}
