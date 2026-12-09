import test from 'node:test';
import assert from 'node:assert/strict';
import {boostWav, pcmToWav, PREFS_KEY, readVolumeLevel, trimSilence, VOLUME_GAINS, VOLUME_NAMES} from '../public/hunbis/voice-volume.js';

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
  const store = value => ({getItem: key => (key === PREFS_KEY ? value : null)});
  assert.equal(readVolumeLevel(store(null)), 0);
  assert.equal(readVolumeLevel(store('{"volume":2}')), 2);
  assert.equal(readVolumeLevel(store('{"volume":9}')), 0);
  assert.equal(readVolumeLevel(store('{"volume":"x"}')), 0);
  assert.equal(readVolumeLevel({getItem() { throw new Error('막힘'); }}), 0);
});

test('decoded sound becomes a 16-bit WAV the volume setting can boost', () => {
  const out = pcmToWav(new Float32Array([0, 0.2, -0.2, 0.4]), 24000);
  const view = new DataView(out);
  assert.equal(String.fromCharCode(...new Uint8Array(out, 0, 4)), 'RIFF');
  assert.equal(view.getUint32(24, true), 24000);
  assert.equal(view.getUint16(34, true), 16);
  const got = samplesOf(out);
  assert.equal(got[0], 0);
  assert.ok(got[3] > 29000 && got[3] <= 30000, `가장 큰 소리를 최대치 가까이 (${got[3]})`);
  assert.equal(got[2], -got[1]);
  assert.ok(samplesOf(boostWav(out, 2.6))[1] > got[1], '바꾼 WAV는 소리 크기 설정으로 더 키울 수 있음');
  assert.deepEqual(samplesOf(pcmToWav(new Float32Array([0, 0]), 24000)), [0, 0], '무음은 그대로');
  assert.ok(samplesOf(pcmToWav(new Float32Array([0.001, 1]), 24000)).every(s => s <= 32767), '이미 큰 소리는 넘치지 않음');
});

test('silence around the reply is cut so listening starts again sooner', () => {
  const rate = 1000;
  const sound = new Float32Array(3000); // 0.5초 무음 + 1초 소리 + 1.5초 무음
  for (let i = 500; i < 1500; i++) sound[i] = 0.5;
  const cut = trimSilence(sound, rate);
  assert.equal(cut.length, 50 + 1000 + 200, '앞 0.05초·뒤 0.2초만 남김');
  assert.equal(cut[50], 0.5);
  assert.equal(trimSilence(new Float32Array(100), rate).length, 100, '전부 무음이면 그대로');
  assert.equal(trimSilence(new Float32Array([0.5, 0.5]), rate).length, 2);
});
