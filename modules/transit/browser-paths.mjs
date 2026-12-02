// 브라우저가 보낸 ODsay 경로는 믿을 수 없는 데이터입니다.
// 필요한 필드만 골라내고, 개수·길이·형식을 제한한 뒤 서명합니다.

const MAX_PATHS = 40;
const MAX_SEGMENTS = 24;
const MAX_LANES = 6;
const MAX_STATIONS = 300;

const text = v => (typeof v === 'string' ? v.slice(0, 160) : undefined);
const number = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const id = v => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 32) : undefined);

export function validateBrowserPaths(body) {
  if (!body || !Array.isArray(body.paths) || body.paths.length > MAX_PATHS) throw new Error('Invalid paths');
  return body.paths.map(validatePath);
}

function validatePath(path) {
  if (!path || !Array.isArray(path.subPath) || !path.subPath.length || path.subPath.length > MAX_SEGMENTS) {
    throw new Error('Invalid segments');
  }
  return {
    info: {
      totalTime: number(path.info?.totalTime),
      payment: number(path.info?.payment),
      totalWalkTime: number(path.info?.totalWalkTime),
    },
    subPath: path.subPath.map(validateSegment),
  };
}

function validateSegment(s) {
  const lanes = s?.lane ?? [];
  const stations = s?.passStopList?.stations ?? [];
  if (!s || ![1, 2, 3].includes(s.trafficType)
    || !Array.isArray(lanes) || lanes.length > MAX_LANES
    || !Array.isArray(stations) || stations.length > MAX_STATIONS) {
    throw new Error('Invalid segment');
  }
  return {
    trafficType: s.trafficType,
    sectionTime: number(s.sectionTime),
    startName: text(s.startName),
    endName: text(s.endName),
    stationCount: number(s.stationCount),
    wayCode: number(s.wayCode),
    startLocalStationID: id(s.startLocalStationID),
    startArsID: id(s.startArsID),
    lane: lanes.map(lane => {
      if (!lane || typeof lane !== 'object') throw new Error('Invalid lane');
      return {
        name: text(lane.name),
        busNo: text(lane.busNo),
        subwayCode: id(lane.subwayCode),
        subwayCityCode: id(lane.subwayCityCode),
        busProviderCode: id(lane.busProviderCode),
        busLocalBlID: id(lane.busLocalBlID),
      };
    }),
    passStopList: {
      stations: stations.map(station => {
        if (!station || typeof station !== 'object') throw new Error('Invalid station');
        return {stationName: text(station.stationName)};
      }),
    },
  };
}
