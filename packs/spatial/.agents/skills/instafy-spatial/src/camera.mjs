// Plan a first view from the bounded position sample used by inspectRoom.
// Work in scan units with the up rotation applied. Floor and scale remain
// separate user choices. The estimate never affects the measured bounds.
function axis(points, index) {
  const values = points.map(p => p[index]).sort((a, b) => a - b);
  return q => values[Math.floor(q * (values.length - 1))];
}

function orient([x, y, z], up) {
  if (up === '-y') return [x, -y, -z];
  if (up === 'z') return [x, z, -y];
  if (up === '-z') return [x, -z, y];
  return [x, y, z];
}

function guessUp(points, format) {
  // Converted SPZs can retain the Y-down convention of their source.
  // Prefer the end with more detail only for a strongly skewed room.
  const y = axis(points, 1);
  const lo = y(.02), hi = y(.98);
  const height = hi - lo;
  let lower = 0, upper = 0;
  for (const [, value] of points) {
    if (value < lo + height / 3) lower++;
    if (value > hi - height / 3) upper++;
  }
  if (y(.5) > lo + .6 * height && upper > 1.5 * lower) return '-y';
  if (y(.5) < lo + .4 * height && lower > 1.5 * upper) return 'y';
  return format === 'ply' ? '-y' : 'y';
}

// A floor can have isolated splats far beneath it. Look for a distinct,
// broad layer near the bottom, using only the bounded opening-view sample.
export function floorHint(sample, up) {
  if (sample.length < 1024) return;
  const points = sample.map(p => orient(p, up)).sort((a, b) => a[1] - b[1]);
  const n = points.length;
  const height = q => points[Math.floor(q * (n - 1))][1];
  const width = .05 * (height(.95) - height(.05));
  if (!(width > 0)) return;

  let start = 0, end = 0;
  for (let i = 0, j = 0; i <= n * .05; i++) {
    while (j < n && points[j][1] < points[i][1] + width) j++;
    if (j - i > end - start) { start = i; end = j; }
  }
  const count = end - start;
  if (count < .08 * n) return;
  // Reject a continuous slope or wall and small patches such as a seat.
  let next = end;
  while (next < n && points[next][1] < points[start][1] + 2 * width) next++;
  if (2 * (next - end) >= count) return;
  const layer = points.slice(start, end);
  for (const i of [0, 2]) {
    const all = axis(points, i), floor = axis(layer, i);
    if (floor(.9) - floor(.1) <= .25 * (all(.9) - all(.1))) return;
  }
  // Favour the visible upper surface over centers below the boards.
  return layer[Math.floor(.75 * (count - 1))][1];
}

export function openingView(sample, format, requestedUp) {
  if (sample.length < 1024) return;
  const up = requestedUp ?? guessUp(sample, format);
  const points = sample.map(p => orient(p, up));
  const vertical = axis(points, 1);
  const low = vertical(.05);
  const height = vertical(.95) - low;
  // Suppress floor, ceiling and high background detail. Aim at the
  // median of what remains, rather than the centre of an empty box.
  const subject = points.filter(p => p[1] > low + .08 * height && p[1] < low + .55 * height);
  if (subject.length < 128) return;
  const [x, y, z] = [0, 1, 2].map(i => axis(subject, i));
  const target = [x(.5), y(.5), z(.5)];
  const eyeY = Math.max(y(.6), low + .36 * height);
  const spread = Math.hypot(x(.75) - x(.25), z(.75) - z(.25));
  const radius = Math.min(.75 * height, 1.7 * spread);
  if (radius <= 0) return;

  // Rank a small ring of viewpoints by how much detail fills a roughly
  // square frame. Penalize objects between the eye and the subject and
  // positions outside the captured area. No raycasts or GPU work.
  const [xs, zs] = [0, 2].map(i => axis(points, i));
  let best, highest = 0;
  for (let i = 0; i < 16; i++) {
    const angle = 2 * Math.PI * i / 16;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const eye = [target[0] + dx * radius, eyeY, target[2] + dz * radius];
    const outside = Math.hypot(
      Math.max(0, xs(.05) - eye[0], eye[0] - xs(.95)),
      Math.max(0, zs(.05) - eye[2], eye[2] - zs(.95))
    ) / radius;
    const cells = new Set();
    let visible = 0, near = 0, blocked = 0;
    for (const [px, py, pz] of subject) {
      const a = (px - eye[0]) / radius, b = (pz - eye[2]) / radius;
      if (Math.hypot(a, b, (py - eyeY) / radius) < .25) near++;
      const depth = -(dx * a + dz * b);
      if (depth < .05 || depth > 1.8) continue;
      const u = (dz * a - dx * b) / depth;
      const v = ((py - eyeY) / depth + eyeY - target[1]) / radius;
      if (Math.abs(u) > .54 || Math.abs(v) > .54) continue;
      if (depth < .6) blocked++;
      else {
        visible++;
        cells.add(16 * Math.round(12 * u) + Math.round(12 * v));
      }
    }
    // Occupied cells in a 13 × 13 grid reward spread as well as density.
    // Even a small cluster right at the lens can obscure the whole scan.
    const coverage = cells.size / 169 + (visible - 3 * blocked) / subject.length;
    const score = coverage - 4 * Math.sqrt(near / subject.length) - outside;
    if (score > highest) {
      best = { up, eye, target };
      highest = score;
    }
  }
  return best;
}
