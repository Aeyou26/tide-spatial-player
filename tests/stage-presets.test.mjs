import assert from 'node:assert/strict';
import test from 'node:test';
import * as soundstage from '../orbit.js';
import * as spatialPresets from '../presets.js';

const {orbitGeometry, orbitRingCount, snapOrbit, stageRadius} = soundstage;
const {presets, presetPosition} = spatialPresets;
const nineStems = ['vocals', 'bass', 'guitar', 'piano', 'other', 'kick', 'snare', 'toms', 'cymbals'];

test('all nine preset buttons address explicit, distinct nine-track arrangements', () => {
  assert.deepEqual(Object.values(presets).map(preset => preset.name), [
    '录音室平衡', '宽阔舞台', '人声近场', '原声小厅', '现场乐队', '节奏聚焦', '影院景深', '轻柔环绕', '全场漫游',
  ]);
  for (const preset of Object.values(presets)) {
    const points = nineStems.map((key, index) => {
      assert.ok(Object.hasOwn(preset.points, key), `${preset.name} / ${key}`);
      const point = presetPosition(preset, key, index);
      assert.ok(Math.hypot(...point) <= 1, `${preset.name} / ${key} must fit on the stage`);
      return point;
    });
    assert.equal(new Set(points.map(point => point.join(','))).size, nineStems.length, preset.name);
  }
});

test('track order follows stem names regardless of split-file order', () => {
  const mixed = [...nineStems].reverse().map(key => ({key}));
  assert.deepEqual(spatialPresets.stageTrackOrder(mixed).map(track => track.key), nineStems);
  assert.deepEqual(spatialPresets.stageTrackOrder([...mixed, {key: 'banjo'}, {key: 'cello'}])
    .slice(-2).map(track => track.key), ['banjo', 'cello']);
});

test('the same normalized drag point snaps to the same orbit in wide and narrow stages', () => {
  const point = {x: .5, y: -.5};
  const wide = {width: 860, height: 355};
  const narrow = {width: 370, height: 550};
  const snap = snapOrbit(point);
  assert.equal(snap.ring, 3);
  assert.equal(snap.bearing, Math.PI / 4);
  const track = {...point, motion: {path: 'circle', seconds: 8, origin: 0, ...snap}};
  for (const at of [0, 1, 3, 5, 7]) {
    const {x, y} = orbitGeometry(track, at);
    for (const stage of [wide, narrow]) {
      const scale = stageRadius(stage);
      const expectedRadius = scale * snap.ring / orbitRingCount;
      assert.ok(Math.abs(Math.hypot(x * scale, y * scale) - expectedRadius) < 1e-10);
      assert.equal(snapOrbit({x: (x * scale) / scale, y: (y * scale) / scale}).ring, snap.ring);
    }
  }
});

test('mixer dB scale and real digital gain use the same position', () => {
  const {faderPosition, linearGain} = spatialPresets;
  assert.equal(linearGain(0), 0);
  assert.equal(linearGain(1), 1);
  for (const db of [0, -6, -12, -24, -48]) {
    const expected = 10 ** (db / 20);
    assert.ok(Math.abs(linearGain(faderPosition(expected)) - expected) < 1e-10);
  }
});
