// Positions use the outer ring as one unit. Negative Y is in front of the listener.
function arrangement(instruments, percussion) {
  const [vocals, drums, bass, guitar, piano, other] = instruments;
  const [kick, snare, toms, cymbals] = percussion;
  return {vocals, drums, bass, guitar, piano, other, kick, snare, toms, cymbals};
}

export const presets = {
  studio: {
    name: '录音室平衡',
    points: arrangement(
      [[0,-.67], [0,.64], [-.71,.25], [-.62,-.36], [.76,-.27], [.72,.27]],
      [[-.12,.30], [.25,.51], [-.36,.67], [.44,.82]],
    ),
  },
  stage: {
    name: '宽阔舞台',
    points: arrangement(
      [[0,-.75], [.05,.70], [-.42,.32], [-.88,-.36], [.88,-.36], [.74,.50]],
      [[-.10,.10], [.28,.42], [-.57,.71], [.34,.85]],
    ),
  },
  vocal: {
    name: '人声近场',
    points: arrangement(
      [[0,-.16], [.10,.72], [-.46,.26], [-.68,-.34], [.70,-.33], [.73,.46]],
      [[-.06,.37], [.31,.30], [-.48,.72], [.33,.78]],
    ),
  },
  acoustic: {
    name: '原声小厅',
    points: arrangement(
      [[-.02,-.43], [.06,.48], [-.53,.07], [-.62,-.41], [.58,-.40], [.56,.11]],
      [[-.10,.26], [.30,.38], [-.42,.59], [.45,.66]],
    ),
  },
  live: {
    name: '现场乐队',
    points: arrangement(
      [[0,-.69], [.04,.82], [-.67,.31], [-.66,-.20], [.80,-.29], [.68,.33]],
      [[-.04,.52], [.31,.55], [-.40,.77], [.50,.77]],
    ),
  },
  rhythm: {
    name: '节奏聚焦',
    points: arrangement(
      [[0,-.72], [.03,-.08], [-.55,.03], [-.76,.37], [.74,.37], [.06,.79]],
      [[-.14,-.29], [.28,-.35], [-.20,.36], [.42,.17]],
    ),
  },
  cinema: {
    name: '影院景深',
    points: arrangement(
      [[0,-.85], [.07,.70], [-.43,.20], [-.81,.47], [.86,.39], [.34,.85]],
      [[-.10,.46], [.35,.46], [-.37,.76], [.15,-.42]],
    ),
  },
  ambient: {
    name: '轻柔环绕',
    points: arrangement(
      [[0,-.49], [.11,.48], [-.44,.12], [-.49,-.28], [.53,-.19], [.39,.42]],
      [[-.06,.28], [.58,.06], [-.55,.53], [.02,.80]],
    ),
    orbit: ['guitar', 'piano', 'other'],
  },
  rotation: {
    name: '全场漫游',
    points: arrangement(
      [[0,-.26], [.13,.52], [-.30,.07], [-.50,-.19], [.73,.07], [.44,.51]],
      [[-.07,.49], [.36,-.34], [-.60,.52], [.14,.90]],
    ),
    orbit: ['drums', 'bass', 'guitar', 'piano', 'other', 'kick', 'snare', 'toms', 'cymbals'],
  },
};

const order = new Map(['vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'kick', 'snare', 'toms', 'cymbals']
  .map((key, index) => [key, index]));

export function stageTrackOrder(tracks) {
  return tracks.toSorted((first, second) =>
    (order.get(first.key) ?? order.size) - (order.get(second.key) ?? order.size));
}

export function presetPosition(preset, key, index) {
  if (Object.hasOwn(preset.points, key)) return preset.points[key];
  const angle = index * Math.PI * (3 - Math.sqrt(5));
  const radius = index === 0 ? .25 : .35 + index % 4 * .11;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
}

const faderFloor = -54;

export function faderPosition(gain) {
  return Math.max(0, Math.min(1, 1 - (20 * Math.log10(gain)) / faderFloor));
}

export function linearGain(position) {
  return position > 0 ? 10 ** ((faderFloor * (1 - position)) / 20) : 0;
}
