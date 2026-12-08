// 하루 캘린더 위젯 (아이폰 Scriptable 앱용). 하루 › 설정 › 홈 화면 위젯에서 복사해 Scriptable에 붙여 넣습니다.
// 그리는 코드는 하루 서버에서 받아 실행해요(받아 둔 것을 보관) — 모양이 바뀌어도 다시 붙여 넣을 필요가 없어요.
const HARU_URL = '__HARU_URL__';
const TOKEN = '__HARU_TOKEN__';

const files = FileManager.local();
const codePath = files.joinPath(files.documentsDirectory(), 'haru-calendar-draw.js');
let code = '';
try {
  const request = new Request(`${HARU_URL}/settings/widget/haru-calendar-draw.js`);
  request.timeoutInterval = 10;
  const text = await request.loadString();
  if (request.response.statusCode === 200 && text.includes('Script.setWidget')) {
    code = text;
    files.writeString(codePath, text);
  }
} catch (error) { /* 서버에 못 닿음: 받아 둔 코드로 */ }
if (!code && files.fileExists(codePath)) code = files.readString(codePath);

if (code) {
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  await new AsyncFunction('HARU_URL', 'TOKEN', code)(HARU_URL, TOKEN);
} else {
  const widget = new ListWidget();
  widget.addText('하루 서버에 닿지 못했어요. 테일스케일을 켜 주세요.').font = Font.systemFont(12);
  if (config.runsInWidget) Script.setWidget(widget); else await widget.presentMedium();
  Script.complete();
}
