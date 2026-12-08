// 음성 대화 답 소리 크기 (대화방 설정, 이 기기에만). 하루 목소리(미니서버가 만든 WAV)를 틀기 전에 키웁니다.
// 서버가 이미 가장 큰 소리에 맞춰 보내므로(speech.mjs louder), 더 키우려면 작은 소리를 끌어올려야 함
// → 부드럽게 누르기(tanh): 큰 소리는 덜, 작은 소리는 더 커져 전체가 크게 들림(많이 키우면 소리가 조금 거칠어짐).
// 아이폰은 audio.volume을 못 바꾸고 마이크를 쓰는 동안 소리가 작게 나서 소리 파일 자체를 키움.
// 안드로이드의 폰 목소리(speechSynthesis)는 이미 최대라 폰 음량으로 조절.
export const VOLUME_KEY = 'haru-voice-volume-v1';
export const VOLUME_GAINS = [1, 1.7, 2.6, 4];
export const VOLUME_NAMES = ['보통', '크게', '더 크게', '아주 크게'];

export function readVolumeLevel(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(VOLUME_KEY);
    const level = Number(raw);
    return raw !== null && raw !== undefined && Number.isInteger(level) && level >= 0 && level < VOLUME_GAINS.length ? level : 0;
  } catch {
    return 0;
  }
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
