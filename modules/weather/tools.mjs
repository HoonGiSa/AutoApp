import {ApiError} from '../../core/errors.mjs';

// 하루(AI 비서)가 쓰는 날씨 도구. 도구 약속은 modules/transit/tools.mjs 머리말 참고.

const PLACES_KEY = 'haru-weather-places-v1';

// 예보 목록은 길어서 앞부분만 넘깁니다.
function shorten(data) {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = Array.isArray(value) ? value.slice(0, key === 'daily' ? 7 : 12) : value;
  }
  return out;
}

// 미리 챙기기(core/hunbis/prefetch.mjs): 날씨를 묻는 말이면 미리 받음. 지역은 '날씨' 바로 앞 낱말(시간·군말은 건너뜀), 없으면 저장한 첫 지역.
const WEATHER_WORDS = /날씨|기온|온도|예보|강수|미세먼지|초미세|황사|자외선|일출|일몰|해\s?(?:뜨|지)|우산|비\s?(?:와|오|올|내리|소식|예보)|눈\s?(?:와|오|올|내리)|더워|덥|추워|춥|쌀쌀|습해|바람\s?(?:불|세)|태풍|장마/;
const PLACE_BEFORE = /(?:날씨|기온|온도|예보|강수|미세먼지|초미세|황사|자외선|일출|일몰)/;
const NOT_PLACE = new Set(['오늘', '내일', '모레', '글피', '어제', '지금', '현재', '요즘', '이번', '이번주', '다음주', '주말', '이번 주말', '아침', '점심', '저녁', '밤', '새벽', '오전', '오후', '낮',
  '하루', '하루야', '혹시', '그럼', '그러면', '근데', '우리', '여기', '거기', '이곳', '동네', '우리동네', '집', '밖', '바깥', '실시간', '주간', '시간별', '전국', '한국', '오늘의', '내일의', '좀', '요새', '당장']);
const PARTICLE = /(?:은|는|이|가|의|에|에서|쪽|지역|까지|부터)$/; // '도'는 빼지 않음 (제주도·경기도)
const VERB_END = /(?:는데|인데|려고|하면|가면|가서|갈|가는|하는|할|해서|있는|없는)$/;
// 잇는 말: '오늘 하고 내일', '서울하고 부산' → 지역이 아니고, 두 곳을 이을 때는 경계
const JOIN_WORD = new Set(['하고', '그리고', '랑', '이랑', '및', '또는', '아니면', '와', '과', '비교', '대비']);
const JOIN_END = /(?:하고|이랑|랑)$/;
const DAY_WORD = /^(?:[월화수목금토일]요일|평일|주말|어린이날|공휴일)날?$/;

export function weatherPrefetch({text, userData}) {
  if (!WEATHER_WORDS.test(text)) return null;
  const at = text.search(PLACE_BEFORE);
  if (at <= 0) return {};
  const words = text.slice(0, at).trim().split(/\s+/).map(w => w.replace(/[?!.,~]/g, '')).filter(Boolean)
    .map(raw => ({join: JOIN_WORD.has(raw), joinEnd: !JOIN_WORD.has(raw) && JOIN_END.test(raw), word: raw.replace(JOIN_END, '').replace(PARTICLE, '')}));
  const skip = word => !word || NOT_PLACE.has(word) || DAY_WORD.test(word) || /^\d/.test(word) || /^(?:이번|다음|지난)/.test(word);
  const place = [];
  for (let i = words.length - 1; i >= 0 && place.length < 2; i--) {
    const {word, join, joinEnd} = words[i];
    if (join || (joinEnd && place.length)) { if (place.length) break; continue; } // 두 곳을 이으면 날씨에 가까운 쪽만 (나머지는 하루가 직접)
    if (skip(word)) { if (place.length) break; continue; } // 지역 낱말을 찾은 뒤 시간·군말이 나오면 거기까지
    if (word.length < 2 || VERB_END.test(word)) break; // '부산 가는데 날씨' 같은 말은 지역을 못 정함 → 저장한 지역
    place.unshift(word);
  }
  if (!place.length) return {};
  const name = place.join(' ');
  const saved = userData(PLACES_KEY);
  if (Array.isArray(saved) && saved[0]?.name?.includes(name)) return {}; // 저장한 첫 지역이면 저장된 위치 그대로
  return {place: name};
}

export function weatherTools({findPlace, current}) {
  return [
    {
      name: 'weather',
      prefetch: weatherPrefetch,
      warm: () => ({}), // 깨울 때 저장한 첫 지역 날씨를 받아 둠 (날씨 모듈이 10분 캐시)
      description: '한국 지역의 현재 날씨, 시간별·주간 예보, 미세먼지, 자외선, 일출·일몰을 기상청 자료로 알려줍니다. '
        + 'place를 비우면 사용자가 하루 날씨에 저장한 첫 지역을 씁니다.',
      input: {
        type: 'object',
        properties: {place: {type: 'string', description: '지역 이름이나 주소 (예: 광명, 서울 중구 을지로)'}},
        additionalProperties: false,
      },
      run: async ({args, userData}) => {
        let spot;
        if (args.place) {
          const found = await findPlace(String(args.place).trim());
          if (!found) throw new ApiError(404, `"${args.place}" 지역을 찾지 못했어요.`);
          spot = {name: found.name, lat: Number(found.y), lon: Number(found.x)};
        } else {
          const saved = userData(PLACES_KEY);
          spot = Array.isArray(saved) && saved[0] ? saved[0] : {name: '서울 중구', lat: 37.5636, lon: 126.9976};
        }
        const url = new URL('http://haru/');
        url.search = new URLSearchParams({lat: spot.lat, lon: spot.lon}).toString();
        return {...shorten(await current({url})), place: spot.name};
      },
    },
  ];
}
