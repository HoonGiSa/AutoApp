import test from 'node:test';
import assert from 'node:assert/strict';
import {boostWav, readVolumeLevel, VOLUME_GAINS, VOLUME_KEY, VOLUME_NAMES} from '../public/hunbis/voice-volume.js';

function wav(samples, bits = 16) {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 22050, true); view.setUint32(28, 44100, true); view.setUint16(32, 2, true); view.setUint16(34, bits, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  return view.buffer;
}
const samplesOf = buffer => { const v = new DataView(buffer); return Array.from({length: (buffer.byteLength - 44) / 2}, (_, i) => v.getInt16(44 + i * 2, true)); };

test('the reply voice gets louder: quiet parts rise most, nothing overflows', () => {
  const input = wav([0, 1000, -1000, 16000, -32768, 32767]);
  const out = samplesOf(boostWav(input, 2.6));
  assert.equal(out[0], 0);
  assert.ok(out[1] > 2400 && out[1] < 2700, `작은 소리는 거의 gain배 (${out[1]})`);
  assert.equal(out[2], -out[1]);
  assert.ok(out[3] > 16000 && out[3] < 32767);
  assert.ok(out.every(s => s >= -32768 && s <= 32767));
  assert.equal(out[5], 32767);
  assert.deepEqual(samplesOf(input), [0, 1000, -1000, 16000, -32768, 32767], '원본은 그대로');
});

test('normal volume and unknown sound formats pass through untouched', () => {
  const input = wav([100, 200]);
  assert.equal(boostWav(input, 1), input);
  const eightBit = wav([100, 200], 8);
  assert.equal(boostWav(eightBit, 3), eightBit);
  const junk = new ArrayBuffer(60);
  assert.equal(boostWav(junk, 3), junk);
});

test('the volume level is kept per device and falls back to normal', () => {
  assert.equal(VOLUME_GAINS.length, VOLUME_NAMES.length);
  assert.equal(VOLUME_GAINS[0], 1);
  const store = value => ({getItem: key => (key === VOLUME_KEY ? value : null)});
  assert.equal(readVolumeLevel(store(null)), 0);
  assert.equal(readVolumeLevel(store('2')), 2);
  assert.equal(readVolumeLevel(store('9')), 0);
  assert.equal(readVolumeLevel(store('x')), 0);
  assert.equal(readVolumeLevel({getItem() { throw new Error('막힘'); }}), 0);
});
