// 빠른 환승 표 만들기 (한 번만, 자료가 새로 나오면 다시):
//   node scripts/transit-fast-transfer-data.mjs <받은 CSV 파일>
// 자료: 공공데이터포털 '서울교통공사_서울 도시철도 환승정보' (파일데이터, 이용허락범위 제한 없음)
//   https://www.data.go.kr/data/15098252/fileData.do  — CSV는 EUC-KR
// 결과: modules/transit/fast-transfer-data.mjs (한 줄 = 환승 하나)
import {readFileSync, writeFileSync} from 'node:fs';
import {basename} from 'node:path';

const HEADER = ['고유번호', '환승시작역', '환승시작역 코드', '환승시작 호선', '하차 열차 방면', '하차위치(호차)', '하차위치(문)',
  '환승종료역', '환승 열차 방면', '환승 승차위치(호차)', '환승 승차위치(문)', '소요시간'];

const file = process.argv[2];
if (!file) {
  console.error('쓰는 법: node scripts/transit-fast-transfer-data.mjs <CSV 파일>');
  process.exit(1);
}

const cells = line => line.split(',').map(cell => cell.replace(/^"|"$/g, '').trim());
const lines = new TextDecoder('euc-kr').decode(readFileSync(file)).split(/\r?\n/).filter(Boolean);
const header = cells(lines[0]);
if (header.join('|') !== HEADER.join('|')) throw new Error(`열 이름이 달라졌어요: ${header.join(', ')}`);

const toward = value => {
  if (!/ 방면$/.test(value)) throw new Error(`방면 표기가 달라요: ${value}`);
  return value.replace(/ 방면$/, '');
};
const seconds = value => {
  if (!value) return 0; // 시간이 빈 줄이 있음 (0 = 모름)
  const match = /^(\d+):(\d\d)$/.exec(value);
  if (!match) throw new Error(`소요시간 표기가 달라요: ${value}`);
  return Number(match[1]) * 60 + Number(match[2]);
};

const rows = lines.slice(1).map(line => {
  const c = cells(line);
  if (c.length !== HEADER.length) throw new Error(`칸 수가 다른 줄: ${line}`);
  // 역 | 역 코드 | 호선 | 타고 온 열차가 가던 쪽 | 내릴 칸 | 내릴 문 | 갈아탈 쪽 다음 역 코드 | 갈아탈 열차가 가는 쪽 | 탈 칸 | 탈 문 | 걷는 시간(초)
  const row = [c[1], c[2], c[3], toward(c[4]), c[5], c[6], c[7], toward(c[8]), c[9], c[10], seconds(c[11])];
  if (row.some(value => /[|`\\$]/.test(String(value)))) throw new Error(`쓸 수 없는 글자가 있는 줄: ${line}`);
  return row.join('|');
});

const out = `// 빠른 환승 표 — scripts/transit-fast-transfer-data.mjs 가 만든 파일입니다. 손으로 고치지 않습니다.
// 자료: 공공데이터포털 '서울교통공사_서울 도시철도 환승정보' (${basename(file)}), 이용허락범위 제한 없음
// 한 줄: 역|역 코드|호선|타고 온 열차가 가던 쪽|내릴 칸|내릴 문|갈아탈 쪽 다음 역 코드|갈아탈 열차가 가는 쪽|탈 칸|탈 문|걷는 시간(초)
export const FAST_TRANSFER_ROWS = \`
${rows.join('\n')}
\`.trim().split('\\n');
`;
writeFileSync(new URL('../modules/transit/fast-transfer-data.mjs', import.meta.url), out);
console.log(`빠른 환승 ${rows.length}줄을 썼어요.`);
