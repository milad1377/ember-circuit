// track.js — the three circuits of Ember Circuit: their shape, geometry and paint.
//
// A track is a closed Catmull-Rom spline through control points, sampled into a
// dense centerline. Every sample knows its position, tangent, cumulative distance
// and curvature, which the cars, the lap logic and the renderer all share.

export const ROAD_HALF = 58; // half the asphalt width, in world pixels

// Deterministic tiny PRNG so the scenery looks the same every run.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const TRACKS = [
  {
    id: 'ember',
    name: 'Ember Circuit',
    blurb: 'Balanced. A fast sweep, a hairpin, and an S through the ash fields.',
    points: [
      [420, 520], [760, 330], [1240, 300], [1680, 360], [2050, 560],
      [2240, 900], [2120, 1250], [1760, 1460], [1320, 1420], [1080, 1560],
      [760, 1480], [480, 1240], [330, 900],
    ],
    boostAt: [0.16, 0.58],
    world: { w: 2600, h: 1750 },
    seed: 11,
  },
  {
    id: 'cinder',
    name: 'Cinder Loop',
    blurb: 'Twisty. Tight corners reward braking early and drifting late.',
    points: [
      [320, 560], [680, 320], [1180, 290], [1620, 430], [1920, 700],
      [1760, 980], [1980, 1240], [1520, 1450], [1120, 1240], [920, 1460],
      [520, 1360], [360, 1020], [620, 780],
    ],
    boostAt: [0.12, 0.47, 0.78],
    world: { w: 2400, h: 1700 },
    seed: 29,
  },
  {
    id: 'ash',
    name: 'Ash Speedway',
    blurb: 'Flat out. Long straights and one nasty kink — top speed wins.',
    points: [
      [420, 620], [900, 360], [1580, 330], [2080, 520], [2240, 860],
      [2000, 1220], [1480, 1400], [880, 1400], [440, 1160], [300, 860],
    ],
    boostAt: [0.3, 0.7],
    world: { w: 2550, h: 1700 },
    seed: 47,
  },
];

// Catmull-Rom sample of one segment (p0..p3 are control points, t in [0,1]).
function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (
    (2 * p1) + (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// Build the sampled centerline for a track definition.
export function buildTrack(def) {
  const pts = def.points;
  const n = pts.length;
  const per = 26; // samples per segment
  const samples = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      samples.push({
        x: catmull(p0[0], p1[0], p2[0], p3[0], t),
        y: catmull(p0[1], p1[1], p2[1], p3[1], t),
        dist: 0, angle: 0, curve: 0,
      });
    }
  }
  const count = samples.length;
  let total = 0;
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % count];
    const dx = b.x - a.x, dy = b.y - a.y;
    const seg = Math.hypot(dx, dy);
    a.dist = total;
    a.angle = Math.atan2(dy, dx);
    total += seg;
  }
  // Curvature: how sharply the tangent turns over the next stretch.
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    const ahead = samples[(i + 14) % count];
    let d = ahead.angle - a.angle;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    a.curve = d;
  }
  // Checkpoint gates at each quarter of the lap, plus the start gate.
  const gates = [0, 0.25, 0.5, 0.75].map((f) => {
    const idx = Math.floor(f * count) % count;
    return { x: samples[idx].x, y: samples[idx].y, f };
  });
  const boosts = def.boostAt.map((f) => {
    const idx = Math.floor(f * count) % count;
    return { x: samples[idx].x, y: samples[idx].y, angle: samples[idx].angle, f };
  });
  return { def, samples, count, total, gates, boosts };
}

// Nearest centerline sample to (x, y), searching a window around a hint index.
export function nearestSample(track, x, y, hint) {
  const { samples, count } = track;
  const span = 48;
  let best = hint, bestD = Infinity;
  for (let k = -span; k <= span; k++) {
    const i = (((hint + k) % count) + count) % count;
    const s = samples[i];
    const dx = s.x - x, dy = s.y - y;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = i; }
  }
  // If the window search looks lost (car teleported / staged), scan everything.
  if (bestD > 260 * 260) {
    for (let i = 0; i < count; i++) {
      const s = samples[i];
      const dx = s.x - x, dy = s.y - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  return { index: best, dist: Math.sqrt(bestD), sample: samples[best] };
}

// Signed lateral offset from the centerline (positive = left of travel).
export function lateralOffset(track, sample, x, y) {
  const nx = -Math.sin(sample.angle), ny = Math.cos(sample.angle);
  return (x - sample.x) * nx + (y - sample.y) * ny;
}

// ---- Painting ----------------------------------------------------------------

// Pre-render the ground (ash, lava cracks, rocks, ember bushes) once per track.
export function paintGround(track) {
  const { w, h } = track.def.world;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const rnd = mulberry32(track.def.seed);

  // Ashen ground.
  const grad = g.createRadialGradient(w / 2, h / 2, 100, w / 2, h / 2, Math.max(w, h) * 0.62);
  grad.addColorStop(0, '#3a2a20');
  grad.addColorStop(0.6, '#2c1f18');
  grad.addColorStop(1, '#1d130e');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  // Speckles of ash and cinder.
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * w, y = rnd() * h, r = rnd() * 2.2 + 0.4;
    g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.16)' : 'rgba(214,178,132,0.10)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }

  // Glowing lava cracks, kept clear of the road.
  for (let i = 0; i < 9; i++) {
    let x = rnd() * w, y = rnd() * h;
    const near = nearestSample(track, x, y, 0);
    if (near.dist < 260) continue;
    g.strokeStyle = 'rgba(255,110,20,0.55)';
    g.lineWidth = 2.5;
    g.shadowColor = '#ff6a00'; g.shadowBlur = 14;
    g.beginPath(); g.moveTo(x, y);
    for (let s = 0; s < 6; s++) {
      x += (rnd() - 0.5) * 190; y += (rnd() - 0.5) * 190;
      g.lineTo(x, y);
    }
    g.stroke();
    g.shadowBlur = 0;
  }

  // Obsidian rocks and ember bushes, kept clear of the road.
  for (let i = 0; i < 130; i++) {
    const x = rnd() * w, y = rnd() * h;
    const near = nearestSample(track, x, y, 0);
    if (near.dist < 150) continue;
    if (rnd() < 0.55) {
      // Rock.
      const r = 8 + rnd() * 22;
      g.fillStyle = '#241a14';
      g.strokeStyle = '#4a382c'; g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x - r, y + r * 0.4);
      g.lineTo(x - r * 0.4, y - r);
      g.lineTo(x + r * 0.7, y - r * 0.5);
      g.lineTo(x + r, y + r * 0.6);
      g.closePath(); g.fill(); g.stroke();
      g.fillStyle = 'rgba(255,120,30,0.25)';
      g.beginPath(); g.arc(x, y + r * 0.2, r * 0.25, 0, Math.PI * 2); g.fill();
    } else {
      // Ember bush.
      const r = 10 + rnd() * 16;
      g.fillStyle = '#4d1f0d';
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,150,40,0.7)';
      for (let b = 0; b < 5; b++) {
        g.beginPath();
        g.arc(x + (rnd() - 0.5) * r * 1.4, y + (rnd() - 0.5) * r * 1.4, 1.8 + rnd() * 2, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  // Grandstand block beside the start straight.
  const s0 = track.samples[0];
  const nx = -Math.sin(s0.angle), ny = Math.cos(s0.angle);
  const gx = s0.x + nx * 190, gy = s0.y + ny * 190;
  g.save();
  g.translate(gx, gy);
  g.rotate(s0.angle);
  g.fillStyle = '#1c1410';
  g.fillRect(-150, -46, 300, 92);
  g.fillStyle = '#3a2a1c';
  for (let r = 0; r < 4; r++) g.fillRect(-140, -40 + r * 22, 280, 14);
  // Crowd dots.
  const crnd = mulberry32(99);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = ['#ff5a3c', '#ffb340', '#7ec8ff', '#b6ff9e', '#ff8ad8'][Math.floor(crnd() * 5)];
    g.fillRect(-138 + crnd() * 276, -38 + Math.floor(crnd() * 4) * 22 + crnd() * 8, 4, 5);
  }
  g.restore();
  return c;
}

// Draw the road itself: curbs, asphalt, edge lines, centre dashes, start line.
export function drawTrack(g, track) {
  const { samples, count } = track;
  const path = () => {
    g.beginPath();
    g.moveTo(samples[0].x, samples[0].y);
    for (let i = 1; i < count; i++) g.lineTo(samples[i].x, samples[i].y);
    g.closePath();
  };

  // Red/white curbs.
  g.lineJoin = 'round'; g.lineCap = 'round';
  g.setLineDash([46, 46]);
  g.lineDashOffset = 0;
  g.strokeStyle = '#c22a1a';
  g.lineWidth = ROAD_HALF * 2 + 18;
  path(); g.stroke();
  g.lineDashOffset = 46;
  g.strokeStyle = '#e8e2d4';
  g.lineWidth = ROAD_HALF * 2 + 18;
  path(); g.stroke();
  g.setLineDash([]);

  // Asphalt.
  g.strokeStyle = '#33302e';
  g.lineWidth = ROAD_HALF * 2;
  path(); g.stroke();
  // Asphalt shading: darker inner band.
  g.strokeStyle = 'rgba(0,0,0,0.22)';
  g.lineWidth = ROAD_HALF * 2 - 26;
  path(); g.stroke();

  // Edge lines.
  g.strokeStyle = 'rgba(255,255,255,0.75)';
  g.lineWidth = 3;
  for (const off of [-ROAD_HALF + 7, ROAD_HALF - 7]) {
    g.beginPath();
    for (let i = 0; i <= count; i++) {
      const s = samples[i % count];
      const nx = -Math.sin(s.angle), ny = Math.cos(s.angle);
      const x = s.x + nx * off, y = s.y + ny * off;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }

  // Centre dashes.
  g.setLineDash([26, 34]);
  g.strokeStyle = 'rgba(255,200,90,0.85)';
  g.lineWidth = 4;
  path(); g.stroke();
  g.setLineDash([]);

  // Boost pads: cyan chevrons across the road.
  for (const b of track.boosts) {
    const nx = -Math.sin(b.angle), ny = Math.cos(b.angle);
    g.save();
    g.translate(b.x, b.y);
    g.rotate(b.angle);
    g.fillStyle = 'rgba(40,220,255,0.28)';
    g.fillRect(-34, -ROAD_HALF + 6, 68, ROAD_HALF * 2 - 12);
    g.strokeStyle = '#2ee6ff';
    g.lineWidth = 5;
    g.shadowColor = '#2ee6ff'; g.shadowBlur = 12;
    for (const cx of [-18, 2, 22]) {
      g.beginPath();
      g.moveTo(cx - 12, -ROAD_HALF + 16);
      g.lineTo(cx + 6, 0);
      g.lineTo(cx - 12, ROAD_HALF - 16);
      g.stroke();
    }
    g.restore();
  }

  // Start / finish line: checkered band across the road.
  const s0 = samples[0];
  const nx = -Math.sin(s0.angle), ny = Math.cos(s0.angle);
  const fx = Math.cos(s0.angle), fy = Math.sin(s0.angle);
  const cell = 14;
  for (let r = -4; r < 4; r++) {
    for (let cIdx = -1; cIdx < 2; cIdx++) {
      const even = (r + cIdx) % 2 === 0;
      g.fillStyle = even ? '#f5f2ea' : '#141210';
      const cx = s0.x + fx * (cIdx * cell) + nx * (r * cell + cell / 2);
      const cy = s0.y + fy * (cIdx * cell) + ny * (r * cell + cell / 2);
      g.save();
      g.translate(cx, cy);
      g.rotate(s0.angle);
      g.fillRect(-cell / 2, -cell / 2, cell, cell);
      g.restore();
    }
  }
  // "START" painted on the asphalt just past the line.
  g.save();
  g.translate(s0.x + fx * 70, s0.y + fy * 70);
  g.rotate(s0.angle);
  g.fillStyle = 'rgba(255,255,255,0.85)';
  g.font = '900 30px Verdana, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('START', 0, 0);
  g.restore();
}
