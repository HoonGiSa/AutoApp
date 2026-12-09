// 음성 대화 답 소리 크기 (대화방 설정, 계정에 저장 — prefs.js가 쓰고 여기서는 읽기만). 하루 목소리(미니서버가 만든 WAV)를 틀기 전에 키웁니다.
// 서버가 이미 가장 큰 소리에 맞춰 보내므로(speech.mjs louder), 더 키우려면 작은 소리를 끌어올려야 함
// → 부드럽게 누르기(tanh): 큰 소리는 덜, 작은 소리는 더 커져 전체가 크게 들림(많이 키우면 소리가 조금 거칠어짐).
// 아이폰은 audio.volume을 못 바꾸고 마이크를 쓰는 동안 소리가 작게 나서 소리 파일 자체를 키움.
// 안드로이드의 폰 목소리(speechSynthesis)는 이미 최대라 폰 음량으로 조절.
export const PREFS_KEY = 'haru-hunbis-prefs-v1'; // 대화방 설정 값(객체) 안의 volume
export const VOLUME_GAINS = [1, 1.7, 2.6, 4];
export const VOLUME_NAMES = ['보통', '크게', '더 크게', '아주 크게'];

export function readVolumeLevel(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(PREFS_KEY) || 'null')?.volume;
    const level = Number(raw);
    return typeof raw === 'number' && Number.isInteger(level) && level >= 0 && level < VOLUME_GAINS.length ? level : 0;
  } catch {
    return 0;
  }
}

// 풀어 낸 소리(-1~1 값들)를 16비트 모노 WAV ArrayBuffer로. 하루 목소리가 MP3로 올 때 브라우저가 풀어 준 소리를
// WAV로 바꿔 아래 boostWav(소리 크기 설정)를 그대로 쓰려고. 가장 큰 소리가 최대치 가까이 되도록 맞춤(서버 louder와 같은 기준, 최대 4배).
const WAV_PEAK = 30000 / 32768;
const WAV_MAX_GAIN = 4;
// 앞뒤 무음 잘라 내기: 인준 목소리는 끝에 1초 넘는 무음이 붙어 와서, 그대로 틀면 다 읽고 다시 듣기까지 그만큼 늦어짐 (앞 0.05초·뒤 0.2초는 남김)
const SILENCE = 0.01;
export function trimSilence(samples, sampleRate) {
  let start = 0;
  let end = samples.length;
  while (start < end && Math.abs(samples[start]) < SILENCE) start += 1;
  while (end > start && Math.abs(samples[end - 1]) < SILENCE) end -= 1;
  if (start === end) return samples;
  return samples.subarray(Math.max(0, start - Math.round(sampleRate * 0.05)), Math.min(samples.length, end + Math.round(sampleRate * 0.2)));
}

export function pcmToWav(samples, sampleRate) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = peak ? Math.min(WAV_MAX_GAIN, WAV_PEAK / peak) : 1;
  const out = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(out);
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * gain * 32767))), true);
  return out;
}

// 16비트 WAV의 소리를 gain만큼 키운 새 ArrayBuffer (다른 형식이거나 gain ≤ 1이면 그대로)
export function boostWav(buffer, gain) {
  if (!(gain > 1) || buffer.byteLength < 44) return buffer;
  const view = new DataView(buffer);
  const tag = at => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return buffer;
  let at = 12;
  let bits = 0;
  while (at + 8 <= buffer.byteLength) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ' && body + 16 <= buffer.byteLength) bits = view.getUint16(body + 14, true);
    if (id === 'data') {
      if (bits !== 16) return buffer;
      const out = buffer.slice(0);
      const write = new DataView(out);
      const end = Math.min(body + size, buffer.byteLength);
      const top = Math.tanh(gain);
      for (let i = body; i + 1 < end; i += 2) {
        const sample = view.getInt16(i, true) / 32768;
        write.setInt16(i, Math.round(Math.tanh(sample * gain) / top * 32767), true);
      }
      return out;
    }
    at = body + size + (size % 2);
  }
  return buffer;
}
