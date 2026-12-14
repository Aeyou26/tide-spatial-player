function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

export const orbitRingCount = 4;

export function stageRadius({width, height, horizontalScale = .42, verticalScale = .4}) {
  return Math.min(finite(width) * horizontalScale, finite(height) * verticalScale);
}

export function snapOrbit(point, previousBearing = 0) {
  const x = finite(point.x);
  const y = finite(point.y);
  const distance = Math.hypot(x, y);
  return {
    ring: clamp(Math.round(distance * orbitRingCount), 1, orbitRingCount),
    bearing: distance > 0 ? Math.atan2(x, -y) : previousBearing,
  };
}

export function orbitGeometry(track, at = 0) {
  const x = clamp(finite(track.x), -1, 1);
  const y = clamp(finite(track.y), -1, 1);
  const {path, amount, seconds, origin} = track.motion || {};
  if (path !== 'circle' && path !== 'swing') return {x, y};

  const period = Math.max(0.001, finite(seconds, 10));
  const phase = (finite(at) - finite(origin)) % period / period * 2 * Math.PI;
  if (path === 'swing') {
    const range = clamp(finite(amount), 0, 1);
    return {x: clamp(x + Math.sin(phase) * range, -1, 1), y};
  }

  const {ring, bearing} = track.motion.ring ? track.motion : snapOrbit(track);
  const ringRadius = ring / orbitRingCount;
  const angle = bearing + phase;
  return {
    x: Math.sin(angle) * ringRadius,
    y: -Math.cos(angle) * ringRadius,
  };
}
