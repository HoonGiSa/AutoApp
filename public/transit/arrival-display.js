// 도착정보 한 줄 문구: "3분 후 · 일반 · 인천 방면"
export function arrivalMessage(arrival) {
  return arrival.message
    + (arrival.kind ? ' · ' + arrival.kind : '')
    + (arrival.destination ? ' · ' + arrival.destination + ' 방면' : '');
}
