// 위도·경도를 기상청 동네예보 격자(nx, ny, 약 5km 간격)로 바꿉니다.
// 기상청이 공개한 람베르트 정각원추도법(LCC) 변환식입니다.
// 기상청에는 격자 번호만 보내므로, 정확한 위치는 외부로 나가지 않습니다.

const EARTH_RADIUS_KM = 6371.00877;
const GRID_KM = 5.0;
const STANDARD_LAT_1 = 30.0;
const STANDARD_LAT_2 = 60.0;
const ORIGIN_LON = 126.0;
const ORIGIN_LAT = 38.0;
const ORIGIN_X = 43;
const ORIGIN_Y = 136;

const RAD = Math.PI / 180;
const quarterTan = angle => Math.tan(Math.PI * 0.25 + angle * 0.5);

const re = EARTH_RADIUS_KM / GRID_KM;
const slat1 = STANDARD_LAT_1 * RAD;
const slat2 = STANDARD_LAT_2 * RAD;
const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(quarterTan(slat2) / quarterTan(slat1));
const sf = (quarterTan(slat1) ** sn * Math.cos(slat1)) / sn;
const ro = (re * sf) / quarterTan(ORIGIN_LAT * RAD) ** sn;

export function toGrid(lat, lon) {
  const ra = (re * sf) / quarterTan(lat * RAD) ** sn;
  let theta = lon * RAD - ORIGIN_LON * RAD;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return {
    nx: Math.floor(ra * Math.sin(theta) + ORIGIN_X + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + ORIGIN_Y + 0.5),
  };
}

// 기상청 예보는 한국 주변만 다룹니다.
export const inKorea = (lat, lon) => lat >= 32.5 && lat <= 39 && lon >= 124 && lon <= 132;
