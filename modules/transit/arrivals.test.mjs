import test from 'node:test';
import assert from 'node:assert/strict';
import {arrivalTargets,parseSubway,parseSeoulBus,parseGyeonggiBus,parseIncheonBus,createArrivalService} from './arrivals.mjs';
const target={provider:'subway',station:'가산디지털단지',lineId:'1001',nextStation:'구로'};
test('City Hall southbound matches Seoul alias without admitting northbound or other lines',()=>{
 const t={provider:'subway',station:'시청',lineId:'1001',nextStation:'서울역'};
 const row={subwayId:'1001',statnNm:'시청',trainLineNm:'서동탄행 - 서울방면',arvlCd:'3',arvlMsg2:'전역 출발'};
 const rows=[row,{...row,trainLineNm:'구로행-서울역방면 (급행)'},{...row,trainLineNm:'청량리행 - 종각방면'},{...row,subwayId:'1002'},{...row,arvlCd:'2'}];
 assert.deepEqual(parseSubway({realtimeArrivalList:rows},t).map(r=>r.message),['전역 출발','전역 출발']);
 assert.equal(parseSubway({realtimeArrivalList:[{...row,statnNm:'서울',trainLineNm:'서동탄행 - 남영방면'}]},{...t,station:'서울역',nextStation:'남영'}).length,1);
 assert.equal(parseSubway({realtimeArrivalList:[{...row,trainLineNm:'서동탄행 - 역삼방면'}]},{...t,nextStation:'삼'}).length,0);
});
test('subway rejects opposite direction, other lines, departed trains; zero is unknown',()=>{
 const row={subwayId:'1001',statnNm:'가산디지털단지',trainLineNm:'소요산행 - 구로방면',barvlDt:'120',arvlMsg2:'2분 후',arvlCd:'99'};
 const result=parseSubway({realtimeArrivalList:[row,{...row,subwayId:'1007'},{...row,trainLineNm:'신창행 - 독산방면'},{...row,arvlCd:'2'},{...row,barvlDt:'0',arvlMsg2:'진입'}]},target);
 assert.equal(result.length,2);assert.equal(result[0].seconds,120);assert.equal(result[1].seconds,null);
 assert.throws(()=>parseSubway({errorMessage:{code:'INFO-100'}},target));
});
test('bus matching uses local IDs and rejects ambiguous direction',()=>{
 const t={routeId:'100900007',arsId:'02507'};const r={busRouteId:t.routeId,arsId:t.arsId,arrmsg1:'5분 후',arrmsg2:'운행종료'};
 assert.equal(parseSeoulBus({msgHeader:{headerCd:'0'},msgBody:{itemList:[r,{...r,busRouteId:'other'}]}},t).length,2);
 assert.throws(()=>parseSeoulBus({msgHeader:{headerCd:0},msgBody:{itemList:[r,r]}},t));
 const g={routeId:'213000002',stationId:'213000167'};const item={...g,flag:'RUN',predictTimeSec1:90,predictTime1:2,predictTime2:-1,locationNo1:3};
 const response={response:{msgHeader:{resultCode:0},msgBody:{busArrivalList:[item]}}};
 assert.equal(parseGyeonggiBus(response,g)[0].seconds,90);assert.equal(parseGyeonggiBus(response,g).length,1);
 assert.deepEqual(parseGyeonggiBus({response:{msgHeader:{resultCode:4}}},g),[]);
 response.response.msgBody.busArrivalList.push({...item,staOrder:40});assert.throws(()=>parseGyeonggiBus(response,g));
});
test('missing keys do not call APIs; repeated requests are coalesced and expire',async()=>{
 let calls=0,clock=Date.now();const fetchJson=async()=>{calls++;return {realtimeArrivalList:[]};};
 const disabled=createArrivalService({env:{},fetchJson});assert.equal((await disabled.get(target)).status,'needs_setup');assert.equal(calls,0);
 const service=createArrivalService({env:{SEOUL_SUBWAY_API_KEY:'test-only'},fetchJson,now:()=>clock});
 await Promise.all([service.get(target),service.get(target)]);assert.equal(calls,1);clock+=30001;await service.get(target);assert.equal(calls,2);
});
test('provider selection follows bus data provider, not station city; API errors are sanitized',async()=>{
 const [t]=arrivalTargets({trafficType:2,startStationCityCode:1000,startLocalStationID:'117000315',lane:[{busNo:'21',busProviderCode:2,busLocalBlID:'213000002'}]});
 assert.equal(t.provider,'gyeonggiBus');assert.equal(t.stationId,'117000315');
 // ODsay BIS 코드: 4 서울, 10 서울마을, 2 경기, 9 경기마을, 6 인천, 그 밖(3 대전 등)은 아직 연결 안 함
 const provider=code=>arrivalTargets({trafficType:2,startLocalStationID:'1',startArsID:'38-112',lane:[{busNo:'1',busProviderCode:code,busLocalBlID:'1'}]})[0].provider;
 assert.deepEqual([4,10,2,9,6,3].map(provider),['seoulBus','seoulBus','gyeonggiBus','gyeonggiBus','incheonBus','unsupported']);
 const service=createArrivalService({env:{GYEONGGI_BUS_API_KEY:'secret'},fetchJson:async()=>{throw new Error('secret-bearing URL');}});
 const result=await service.get(t);assert.equal(result.status,'error');assert.ok(!JSON.stringify(result).includes('secret'));
});
test('Incheon bus: XML items for the same route and stop, nearest two, last bus; gateway errors are errors',async()=>{
 const t={provider:'incheonBus',routeId:'365000180',stationId:'366000197',label:'111-2'};
 const item=(route,sec,stops,last='0')=>`<itemList><BSTOPID>366000197</BSTOPID><ROUTEID>${route}</ROUTEID><ARRIVALESTIMATETIME>${sec}</ARRIVALESTIMATETIME><REST_STOP_COUNT>${stops}</REST_STOP_COUNT><LASTBUSYN>${last}</LASTBUSYN></itemList>`;
 const xml=`<?xml version="1.0"?><ServiceResult><msgHeader><resultCode>0</resultCode></msgHeader><msgBody>${item('365000180',900,6,'1')}${item('365000180',40,1)}${item('365000180',491,3)}${item('365000041',10,1)}</msgBody></ServiceResult>`;
 const result=parseIncheonBus(xml,t);
 assert.deepEqual(result.map(r=>r.message),['곧 도착 · 1정류장 전','약 9분 후 · 3정류장 전']);
 assert.equal(parseIncheonBus(xml.replace('491','2000'),t)[1].message,'약 15분 후 · 6정류장 전 · 막차');
 assert.deepEqual(parseIncheonBus('<ServiceResult><msgHeader><resultCode>4</resultCode></msgHeader></ServiceResult>',t),[]);
 // 활용가이드 1.1 예시 응답(comMsgHeader 빈 태그, resultCode 0)·오는 버스 없음·에러 코드(1 APPLICATION_ERROR, 99)
 const guide='<ServiceResult><comMsgHeader/><msgHeader><numOfRows>2</numOfRows><pageNo>1</pageNo><resultCode>0</resultCode><resultMsg>정상적으로 처리되었습니다.</resultMsg><totalCount>2</totalCount></msgHeader><msgBody>'+item('365000180',491,5)+'</msgBody></ServiceResult>';
 assert.equal(parseIncheonBus(guide,t)[0].message,'약 9분 후 · 5정류장 전');
 assert.deepEqual(parseIncheonBus('<ServiceResult><comMsgHeader/><msgHeader><resultCode>0</resultCode><totalCount>0</totalCount></msgHeader><msgBody/></ServiceResult>',t),[]);
 for(const code of ['1','99'])assert.throws(()=>parseIncheonBus(`<ServiceResult><msgHeader><resultCode>${code}</resultCode></msgHeader></ServiceResult>`,t));
 assert.throws(()=>parseIncheonBus('<OpenAPI_ServiceResponse><cmmMsgHeader><returnReasonCode>04</returnReasonCode></cmmMsgHeader></OpenAPI_ServiceResponse>',t));
 let asked;const service=createArrivalService({env:{INCHEON_BUS_API_KEY:'secret'},fetchJson:async()=>{throw new Error('json');},fetchText:async url=>{asked=url;return xml;}});
 const ok=await service.get(t);assert.equal(ok.status,'ok');assert.equal(asked.pathname,'/6280000/busArrivalService/getBusArrivalList');
 assert.equal(asked.searchParams.get('bstopId'),'366000197');assert.equal(asked.searchParams.get('routeId'),'365000180');
 assert.equal((await createArrivalService({env:{},fetchJson:async()=>({})}).get(t)).status,'needs_setup');
});

// 1호선 실제 응답에서 본 문제(2026-12-11): 기관이 준 순서가 가까운 순서가 아니고, 한참 지난 기록이 맨 앞에 남음
test('subway arrivals are ordered nearest first and long-stale records are dropped', async () => {
  const row = {subwayId: '1001', statnNm: '가산디지털단지', trainLineNm: '청량리행 - 구로방면', barvlDt: '0', arvlCd: '99'};
  const list = [
    {...row, ordkey: '01000구로0', arvlCd: '1', arvlMsg2: '가산디지털단지 도착', btrainSttus: '일반'},
    {...row, ordkey: '01011청량리1', arvlMsg2: '[11]번째 전역 (성균관대)', btrainSttus: '급행'},
    {...row, ordkey: '02004청량리0', arvlMsg2: '[4]번째 전역 (관악)', btrainSttus: '일반'},
    {...row, ordkey: '02027청량리1', arvlMsg2: '[27]번째 전역 (천안)', btrainSttus: '급행'},
    {...row, arvlMsg2: '순서 정보 없음'},
  ];
  const parsed = parseSubway({realtimeArrivalList: list}, target);
  assert.deepEqual(parsed.map(a => a.away), [0, 4, 11, 27, null], '가까운 열차부터, 모르는 것은 뒤에');
  assert.equal(parsed[1].message, '[4]번째 전역 (관악)');

  const clock = Date.parse('2026-12-11T09:10:00+09:00');
  const at = time => ({...row, ordkey: '01001구로0', arvlMsg2: time, recptnDt: `2026-12-11 ${time}`});
  const service = createArrivalService({env: {SEOUL_SUBWAY_API_KEY: 'test-only'}, now: () => clock,
    fetchJson: async () => ({realtimeArrivalList: [at('08:50:51'), at('09:07:00'), at('09:09:40')]})});
  const result = await service.get(target);
  assert.deepEqual(result.arrivals.map(a => [a.message, a.stale]), [['09:07:00', true], ['09:09:40', false]], '5분 넘게 지난 기록은 빼고, 2분 넘은 것은 표시만');
  assert.ok(result.arrivals.every(a => !('ghost' in a)));
});

// 2026-12-11 25분 측정: 지하철 자료는 40초~1분 전 것이라 그대로 보여 주면 열차가 1분 반 일찍 옴, 서울 버스 '곧 도착'은 3분 남아도 나옴
test('remaining time is corrected for data age and rebuilt from seconds', async () => {
  const clock = Date.parse('2026-12-11T09:10:00+09:00');
  const row = {subwayId: '1001', statnNm: '가산디지털단지', trainLineNm: '청량리행 - 구로방면', arvlCd: '99', btrainSttus: '일반'};
  const list = [
    {...row, ordkey: '01002구로0', barvlDt: '240', arvlMsg2: '4분 후 (금천구청)', recptnDt: '2026-12-11 09:09:10'},
    {...row, ordkey: '01001구로0', barvlDt: '90', arvlMsg2: '1분 30초 후 (독산)', recptnDt: '2026-12-11 09:09:10'},
    {...row, ordkey: '01001구로0', barvlDt: '120', arvlCd: '5', arvlMsg2: '전역 도착', recptnDt: '2026-12-11 09:09:10'},
    {...row, ordkey: '02004청량리0', barvlDt: '0', arvlMsg2: '[4]번째 전역 (관악)', recptnDt: '2026-12-11 09:08:30'},
    {...row, ordkey: '02005청량리1', barvlDt: '0', arvlMsg2: '[5]번째 전역 (안양)', btrainSttus: '급행', recptnDt: '2026-12-11 09:08:30'},
  ];
  const service = createArrivalService({env: {SEOUL_SUBWAY_API_KEY: 'test-only'}, now: () => clock, fetchJson: async () => ({realtimeArrivalList: list})});
  const result = (await service.get(target)).arrivals;
  assert.deepEqual(result.map(a => [a.message, a.seconds]), [
    ['곧 도착 (독산)', 40],
    ['전역 도착', 70],
    ['약 3분 후 (금천구청)', 190],
    ['약 8분 후 · 4정거장 전 (관악)', 480],
    ['약 8분 후 · 5정거장 전 (안양)', 480],
  ]);
  assert.ok(result.every(a => !('remake' in a)));
  assert.match(result[3].note, /어림/);

  const t = {routeId: '100900007', arsId: '02507'};
  const bus = {busRouteId: t.routeId, arsId: t.arsId, arrmsg1: '곧 도착', traTime1: '157', arrmsg2: '16분후[5번째 전]', traTime2: '951'};
  const parsed = parseSeoulBus({msgHeader: {headerCd: '0'}, msgBody: {itemList: [bus]}}, t);
  assert.deepEqual(parsed.map(a => [a.message, a.seconds]), [['약 2분 후', 157], ['약 15분 후 · 5정류장 전', 951]]);
  const idle = parseSeoulBus({msgHeader: {headerCd: '0'}, msgBody: {itemList: [{...bus, arrmsg1: '출발대기', traTime1: '0', arrmsg2: '곧 도착', traTime2: '30'}]}}, t);
  assert.deepEqual(idle.map(a => [a.message, a.seconds]), [['출발대기', null], ['곧 도착', 30]]);
});
