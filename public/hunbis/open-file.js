// 대화의 첨부 파일 열기: 화면을 떠나지 않고 파일을 받아 넘깁니다.
// 아이폰 홈 화면 앱은 파일 주소로 그냥 이동하면 앱 화면이 파일 미리보기로 바뀌고 돌아올 길(뒤로 버튼)이 없어서(2026-12-11 사용자 지적),
// 파일을 먼저 받아 아이폰은 공유 창(미리 보기·파일에 저장·다른 앱으로 열기)으로, 그 밖의 기기는 내려받기로 넘깁니다.

export const isApple = (nav = navigator) => /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);

// 받은 파일을 내려받기로 (화면은 그대로)
function save(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// sheet: 공유 창을 바로 못 띄웠을 때(받는 동안 누른 효력이 끝남) 한 번 더 누르게 하는 시트 (#file-sheet)
export function createFileOpener({sheet, toast}) {
  const nameBox = sheet.querySelector('.file-name');
  const button = sheet.querySelector('button');
  let ready = null;

  async function share(file) {
    try {
      await navigator.share({files: [file]});
      return true;
    } catch (error) {
      return error.name === 'AbortError'; // 사용자가 공유 창을 닫음 = 끝난 것
    }
  }

  button.addEventListener('click', async () => {
    const file = ready;
    sheet.close();
    if (file && !(await share(file))) save(file);
  });

  let busy = false;
  return async function open({url, name, mime}) {
    if (busy) return;
    busy = true;
    try {
      toast('파일을 받는 중이에요…');
      const response = await fetch(url, {credentials: 'same-origin'});
      if (!response.ok) throw new Error('파일을 받지 못했어요.');
      const file = new File([await response.blob()], name, {type: mime});
      if (!(isApple() && navigator.canShare?.({files: [file]}))) { save(file); return; }
      if (await share(file)) return;
      // 누른 뒤 시간이 지나 공유 창이 막힘 → 시트에서 한 번 더 누르기
      ready = file;
      nameBox.textContent = name;
      sheet.showModal();
    } catch (error) {
      toast(error.message || '파일을 열지 못했어요.');
    } finally {
      busy = false;
    }
  };
}
