// 일출·일몰 시각 계산 (미국 해양대기청 NOAA의 근사식, 오차 1~2분). 외부 API 없이 위치와 날짜만으로 계산합니다.
const RAD = Math.PI / 180;
const pad = n => String(n).padStart(2, '0');

// date: 'YYYY-MM-DD' (한국 날짜), 결과는 한국 시각 'HH:MM'
export function sunTimes(lat, lon, date) {
  const [year, month, day] = date.split('-').map(Number);
  const dayOfYear = (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 0)) / 86400e3;
  const gamma = (2 * Math.PI / 365) * (dayOfYear - 1);
  const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
    - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
  // 해가 지평선에 걸리는 각도(대기 굴절 포함 90.833도)
  const cosHour = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(declination)) - Math.tan(lat * RAD) * Math.tan(declination);
  if (cosHour > 1 || cosHour < -1) return {sunrise: null, sunset: null}; // 백야·극야 (한국에서는 없음)
  const hourAngle = Math.acos(cosHour) / RAD;
  const toKst = utcMinutes => {
    const minutes = Math.round(utcMinutes + 9 * 60 + 1440) % 1440;
    return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  };
  return {
    sunrise: toKst(720 - 4 * (lon + hourAngle) - equationOfTime),
    sunset: toKst(720 - 4 * (lon - hourAngle) - equationOfTime),
  };
}
