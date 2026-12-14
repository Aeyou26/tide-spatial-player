// Frequency (Hz), maximum cut (dB), and bandwidth (Q) for each stem.
const profiles = {
  vocals: [310, -2.3, 1.15],
  drums: [300, -1.8, 1.2],
  kick: [240, -1.6, 1.2],
  snare: [400, -1.8, 1.25],
  toms: [360, -1.6, 1.2],
  cymbals: [750, -1.5, 1.2],
  bass: [230, -1.6, 1.25],
  guitar: [275, -1.9, 1.15],
  piano: [340, -1.9, 1.15],
  other: [330, -1.7, 1.15],
};

function normalized(value) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function createClarity(context, key, initial = 0) {
  const [frequency, cut, q] = Object.hasOwn(profiles, key) ? profiles[key] : profiles.other;
  const input = context.createGain();
  const output = context.createGain();
  const dry = context.createGain();
  const wet = context.createGain();
  const filter = context.createBiquadFilter();
  filter.type = 'peaking';
  filter.frequency.value = Math.min(frequency, context.sampleRate * .45);
  filter.Q.value = q;
  filter.gain.value = cut;

  const amount = normalized(initial);
  dry.gain.value = 1 - amount;
  wet.gain.value = amount;
  input.connect(dry).connect(output);
  input.connect(filter).connect(wet).connect(output);

  return {
    input,
    output,
    setAmount(value) {
      const strength = normalized(value);
      const now = context.currentTime;
      for (const [param, target] of [[dry.gain, 1 - strength], [wet.gain, strength]]) {
        if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
        else param.cancelScheduledValues(now);
        param.setTargetAtTime(target, now, .012);
        param.setValueAtTime(target, now + .12);
      }
    },
    dispose() {
      input.disconnect();
      dry.disconnect();
      filter.disconnect();
      wet.disconnect();
      output.disconnect();
    },
  };
}
