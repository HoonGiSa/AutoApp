import {ApiError} from '../../core/errors.mjs';

// 훈비스(AI 비서)가 쓰는 날씨 도구. 도구 약속은 modules/transit/tools.mjs 머리말 참고.

const PLACES_KEY = 'haru-weather-places-v1';

// 예보 목록은 길어서 앞부분만 넘깁니다.
function shorten(data) {
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    out[key] = Array.isArray(value) ? value.slice(0, key === 'daily' ? 7 : 12) : value;
  }
  return out;
}

export function weatherTools({findPlace, current}) {
  return [
    {
      name: 'weather',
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
