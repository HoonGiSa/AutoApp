import {ApiError} from '../../core/errors.mjs';
import {kstDate, PAST_DAYS_MAX} from './past.mjs';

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
const NOT_PLACE = new Set(['오늘', '내일', '모레', '글피', '어제', '그제', '그저께', '엊그제', '지난주','지금', '현재', '요즘', '이번', '이번주', '다음주', '주말', '이번 주말', '아침', '점심', '저녁', '밤', '새벽', '오전', '오후', '낮',
  '하루', '하루야', '혹시', '그럼', '그러면', '근데', '우리', '여기', '거기', '이곳', '동네', '우리동네', '집', '밖', '바깥', '실시간', '주간', '시간별', '전국', '한국', '오늘의', '내일의', '좀', '요새', '당장']);
const PARTICLE = /(?:은|는|이|가|의|에|에서|쪽|지역|까지|부터)$/; // '도'는 빼지 않음 (제주도·경기도)
// 지역이 아닌 말 끝 (움직임·부탁하는 말: '가는데', '비교해줘', '알려줘') → 거기서 지역 찾기를 멈춤
const VERB_END = /(?:는데|인데|려고|하면|가면|가서|갈|가는|하는|할|해서|있는|없는|해줘|줘|해요|할래|줄래|봐|볼래|어때|래)$/;
// 잇는 말: '오늘 하고 내일', '서울하고 부산' → 지역이 아니고, 두 곳을 이을 때는 경계
const JOIN_WORD = new Set(['하고', '그리고', '랑', '이랑', '및', '또는', '아니면', '와', '과', '비교', '대비']);
const JOIN_END = /(?:하고|이랑|랑)$/;
const DAY_WORD = /^(?:[월화수목금토일]요일|평일|주말|어린이날|공휴일)날?$/;

// 지난 날을 묻는 말 (관측 자료 weather_past). 오늘·앞날도 같이 물으면 예보도 같이 챙김.
const PAST_DAY = [[/그저께|엊그제|그제/, -2], [/어제/, -1]];
const NOT_PAST_ONLY = /오늘|지금|현재|내일|모레|글피|이번|주말|요일|다음/;
const pastOffset = text => PAST_DAY.find(([pattern]) => pattern.test(text))?.[1] ?? null;

export function weatherPrefetch({text, userData}) {
  if (!WEATHER_WORDS.test(text)) return null;
  if (pastOffset(text) !== null && !NOT_PAST_ONLY.test(text)) return null; // 지난 날만 물음 → weather_past만
  return placeArgs({text, userData});
}

// 미리 챙기기(weather_past): '어제·그저께 날씨'면 그날 관측값. 지역은 예보와 같은 규칙.
export function pastPrefetch({text, userData, now = Date.now()}) {
  if (!WEATHER_WORDS.test(text) && !/비\s?(?:왔|얼마)|눈\s?(?:왔|얼마)/.test(text)) return null;
  const offset = pastOffset(text);
  if (offset === null) return null;
  return {...placeArgs({text, userData}), from: kstDate(now, offset)};
}

function placeArgs({text, userData}) {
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

const DATE = /^\d{4}-\d{2}-\d{2}$/;

// past({lat, lon, from, to}) → {station, days} : 관측 자료 (modules/weather/past.mjs, 날씨 화면은 안 씀)
export function weatherTools({findPlace, current, past, now = () => Date.now()}) {
  // 지역 이름 → 위치, 비우면 날씨에 저장한 첫 지역
  async function spotOf(place, userData) {
    if (place) {
      const found = await findPlace(String(place).trim());
      if (!found) throw new ApiError(404, `"${place}" 지역을 찾지 못했어요.`);
      return {name: found.name, lat: Number(found.y), lon: Number(found.x)};
    }
    const saved = userData(PLACES_KEY);
    return Array.isArray(saved) && saved[0] ? saved[0] : {name: '서울 중구', lat: 37.5636, lon: 126.9976};
  }

  return [
    {
      name: 'weather',
      readOnly: true,
      prefetch: weatherPrefetch,
      warm: () => ({}), // 깨울 때 저장한 첫 지역 날씨를 받아 둠 (날씨 모듈이 10분 캐시)
      description: '한국 지역의 현재 날씨, 시간별·주간 예보, 미세먼지, 자외선, 일출·일몰을 기상청 자료로 알려줍니다. '
        + 'place를 비우면 사용자가 하루 날씨에 저장한 첫 지역을 씁니다. 어제 등 지난 날씨는 weather_past를 쓰세요.',
      input: {
        type: 'object',
        properties: {place: {type: 'string', description: '지역 이름이나 주소 (예: 광명, 서울 중구 을지로)'}},
        additionalProperties: false,
      },
      run: async ({args, userData}) => {
        const spot = await spotOf(args.place, userData);
        const url = new URL('http://haru/');
        url.search = new URLSearchParams({lat: spot.lat, lon: spot.lon}).toString();
        return {...shorten(await current({url})), place: spot.name};
      },
    },
    {
      name: 'past',
      readOnly: true,
      prefetch: ({text, userData}) => pastPrefetch({text, userData, now: now()}),
      warm: () => ({from: kstDate(now(), -1)}), // 깨울 때 저장한 첫 지역의 어제 관측값 (3시간 캐시)
      description: '지난 날씨(어제까지)를 기상청 지상관측(ASOS)으로 실제 잰 값으로 알려줍니다: 최저·최고·평균기온(시각), 강수량·강수 시간, 눈, 습도, 바람, 구름, 일조, 일기 현상. '
        + `from~to(YYYY-MM-DD, 최대 ${PAST_DAYS_MAX}일, to를 비우면 from 하루). 위치는 가장 가까운 관측소(station, km). 오늘 실제 값은 weather의 now를 쓰세요.`,
      input: {
        type: 'object',
        properties: {
          place: {type: 'string', description: '지역 이름이나 주소. 비우면 저장한 첫 지역'},
          from: {type: 'string', description: '시작 날짜 YYYY-MM-DD (어제까지)'},
          to: {type: 'string', description: '끝 날짜 YYYY-MM-DD (비우면 from과 같음)'},
        },
        required: ['from'],
        additionalProperties: false,
      },
      run: async ({args, userData}) => {
        const from = String(args.from || '');
        const to = String(args.to || from);
        const yesterday = kstDate(now(), -1);
        if (!DATE.test(from) || !DATE.test(to)) throw new ApiError(400, '날짜는 YYYY-MM-DD로 주세요.');
        if (from > to) throw new ApiError(400, 'from이 to보다 늦어요.');
        if (to > yesterday) throw new ApiError(400, `관측 자료는 어제(${yesterday})까지만 있어요. 오늘 값은 weather를 쓰세요.`);
        if ((Date.parse(to) - Date.parse(from)) / 86400e3 >= PAST_DAYS_MAX) throw new ApiError(400, `한 번에 ${PAST_DAYS_MAX}일까지예요.`);
        const spot = await spotOf(args.place, userData);
        return {place: spot.name, source: '기상청 지상관측(ASOS)', ...await past({lat: Number(spot.lat), lon: Number(spot.lon), from, to})};
      },
    },
  ];
}
