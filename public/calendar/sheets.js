// 캘린더 화면의 시트들: 일정 넣기·고치기(반복이면 '이 일정만·이후·모두'), 캘린더 설정(이름·내 색·알림·함께 보는 사람·초대),
// 새 캘린더, 달 고르기, 확인. 시트 모양·끌어 닫기는 공통(style.css · shell.js).
import {getJson, postJson} from '/api.js';
import {toast} from '/shell.js';
import {ALLDAY_REMINDERS, dateOfDay, dayOf, dayOfDate, hhmm, localText, reminderText, TIMED_REMINDERS, todayNum, weekdayOf, WEEKDAYS} from '/calendar/dates.js';

const $ = id => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const ROLE_NAMES = {owner: '관리자', editor: '편집', viewer: '보기만'};

export function createSheets({state, refresh, renderPanel, calendarOf}) {
  const editable = () => state.calendars.filter(c => c.role !== 'viewer');
  const colorName = color => state.colorNames[state.colors.indexOf(color)] || color;

  // 색 고르기 (auto: '자동' 칸을 앞에)
  function palette(box, {value, auto = false, onPick}) {
    const swatches = [...(auto ? [null] : []), ...state.colors].map(color => {
      const swatch = el('button', color ? 'swatch' : 'swatch auto');
      swatch.type = 'button';
      swatch.setAttribute('role', 'radio');
      swatch.setAttribute('aria-label', color ? colorName(color) : '자동 (캘린더 색)');
      if (color) swatch.style.setProperty('--c', `var(--cal-${color})`);
      else swatch.textContent = '자동';
      swatch.addEventListener('click', () => {
        for (const node of swatches) node.setAttribute('aria-checked', String(node === swatch));
        onPick(color);
      });
      swatch.setAttribute('aria-checked', String(color === value));
      return swatch;
    });
    box.replaceChildren(...swatches);
  }

  // ── 확인 ──
  function ask({title, text = '', ok = '확인', danger = false}) {
    const sheet = $('confirm-sheet');
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    $('confirm-yes').textContent = ok;
    $('confirm-yes').classList.toggle('danger', danger);
    return new Promise(resolve => {
      let answer = false;
      const yes = () => { answer = true; sheet.close(); };
      const no = () => sheet.close();
      $('confirm-yes').onclick = yes;
      $('confirm-no').onclick = no;
      sheet.addEventListener('close', () => resolve(answer), {once: true});
      sheet.showModal();
    });
  }

  // 반복 일정: 어느 회차에 → 'one' | 'after' | 'all' | ''(취소)
  function chooseScope(action) {
    const sheet = $('scope-sheet');
    $('scope-title').textContent = `반복 일정 ${action}`;
    return new Promise(resolve => {
      let scope = '';
      for (const button of sheet.querySelectorAll('[data-scope]')) {
        button.onclick = () => { scope = button.dataset.scope; sheet.close(); };
      }
      sheet.addEventListener('close', () => resolve(scope), {once: true});
      sheet.showModal();
    });
  }

  // ── 일정 시트 ──
  const form = {
    sheet: $('event-sheet'), title: $('ev-title'), calendar: $('ev-calendar'), allDay: $('ev-allday'),
    startDate: $('ev-start-date'), startTime: $('ev-start-time'), endDate: $('ev-end-date'), endTime: $('ev-end-time'),
    repeat: $('ev-repeat'), until: $('ev-until'), place: $('ev-place'), memo: $('ev-memo'), error: $('ev-error'),
  };
  let current = null; // {event(고칠 때 회차), canEdit, reminders, color, days, interval, length}

  const startMs = () => Date.parse(`${form.startDate.value}T${form.allDay.checked ? '00:00' : form.startTime.value || '00:00'}:00+09:00`);
  const endMs = () => Date.parse(`${form.endDate.value}T${form.allDay.checked ? '00:00' : form.endTime.value || '00:00'}:00+09:00`);

  function setWhen(start, end, allDay) {
    form.allDay.checked = allDay;
    form.startDate.value = dateOfDay(dayOf(start));
    form.startTime.value = hhmm(start);
    form.endDate.value = dateOfDay(allDay ? dayOf(end) - 1 : dayOf(end));
    form.endTime.value = hhmm(end);
    showTimes();
  }
  function showTimes() {
    const allDay = form.allDay.checked;
    form.startTime.hidden = allDay;
    form.endTime.hidden = allDay;
  }

  function renderCalendarDot() {
    const calendar = calendarOf(form.calendar.value);
    $('ev-cal-dot').style.setProperty('--c', `var(--cal-${calendar?.color || 'gray'})`);
    $('ev-color-note').textContent = calendar?.shared ? '공유 캘린더에선 모두에게 같은 색으로 보여요' : '자동은 캘린더 색';
  }

  function renderRepeat() {
    const freq = form.repeat.value;
    $('ev-days-row').hidden = freq !== 'weekly';
    $('ev-until-row').hidden = freq === 'none';
    const note = $('ev-repeat-note');
    note.hidden = freq !== 'lunar' && !(current.interval > 1 && freq === current.event?.repeat?.freq);
    if (freq === 'lunar') {
      const lunar = state.days[form.startDate.value]?.lunar;
      note.textContent = `${lunar ? `음력 ${lunar.replace('.', '월 ')}일` : '음력 날짜'}마다 (해마다 양력 날짜가 바뀌어요)`;
    } else if (!note.hidden) {
      note.textContent = `${current.interval}${{daily: '일', weekly: '주', monthly: '개월', yearly: '년'}[freq]}마다 반복해요`;
    }
    if (freq === 'weekly') {
      if (!current.days.length) current.days = [weekdayOf(dayOfDate(form.startDate.value))];
      const box = $('ev-days');
      box.replaceChildren(...[...WEEKDAYS].map((name, wd) => {
        const toggle = el('button', 'day-toggle', name);
        toggle.type = 'button';
        toggle.setAttribute('aria-pressed', String(current.days.includes(wd)));
        toggle.disabled = !current.canEdit;
        toggle.addEventListener('click', () => {
          current.days = current.days.includes(wd) ? current.days.filter(d => d !== wd) : [...current.days, wd].sort();
          if (!current.days.length) current.days = [wd];
          renderRepeat();
        });
        return toggle;
      }));
    }
  }

  function renderReminders() {
    const allDay = form.allDay.checked;
    const box = $('ev-reminders');
    const chips = current.reminders.map(minutes => {
      const chip = el('button', 'chip', reminderText(minutes, allDay));
      chip.type = 'button';
      chip.disabled = !current.canEdit;
      chip.setAttribute('aria-label', `${reminderText(minutes, allDay)} 알림 빼기`);
      chip.addEventListener('click', () => {
        current.reminders = current.reminders.filter(m => m !== minutes);
        renderReminders();
      });
      return chip;
    });
    if (!current.canEdit && !chips.length) chips.push(el('span', 'ev-none', '없음'));
    if (current.canEdit && current.reminders.length < 5) {
      const add = el('select', 'chip add');
      add.setAttribute('aria-label', '알림 더하기');
      add.append(new Option(current.reminders.length ? '＋' : '＋ 알림', ''));
      for (const [minutes, label] of allDay ? ALLDAY_REMINDERS : TIMED_REMINDERS) {
        if (!current.reminders.includes(minutes)) add.append(new Option(label, String(minutes)));
      }
      add.addEventListener('change', () => {
        if (add.value === '') return;
        current.reminders = [...current.reminders, Number(add.value)].sort((a, b) => a - b);
        renderReminders();
      });
      chips.push(add);
    }
    box.replaceChildren(...chips);
  }

  function renderColors() {
    palette($('ev-colors'), {value: current.color, auto: true, onPick: color => { current.color = color; }});
    for (const swatch of $('ev-colors').children) swatch.disabled = !current.canEdit;
  }

  // {day}: 그날 새 일정, {event}: 그 회차 보기·고치기
  function openEvent({day, event}) {
    const canEdit = event ? event.canEdit : editable().length > 0;
    if (!event && !canEdit) return toast('일정을 넣을 수 있는 캘린더가 없어요.');
    current = {
      event: event || null, canEdit,
      reminders: event ? [...event.reminders] : [], // 새 일정은 알림 없음이 기본 (2026-12-08 사용자 요청, 전엔 30분 전) color: event ? event.color : null,
      days: event?.repeat?.days ? [...event.repeat.days] : [], interval: event?.repeat?.interval || 1,
    };
    $('event-sheet-title').textContent = event ? (canEdit ? '일정 고치기' : '일정') : '새 일정';
    form.title.value = event?.title || '';
    // 캘린더: 넣을 수 있는 것만 (보기만이면 그 캘린더 하나)
    const choices = canEdit ? editable() : [calendarOf(event.calendarId)].filter(Boolean);
    form.calendar.replaceChildren(...choices.map(c => new Option(c.name, c.id)));
    form.calendar.value = event?.calendarId || (editable().find(c => c.isDefault) || editable()[0]).id;
    if (event) {
      setWhen(event.start, event.end, event.allDay);
    } else {
      // 오늘이면 다음 정각, 다른 날이면 오전 9시
      const now = Date.now();
      const base = day === todayNum() ? Math.ceil((now + 1) / 3600e3) * 3600e3 : Date.parse(`${dateOfDay(day)}T09:00:00+09:00`);
      const start = dayOf(base) === day ? base : Date.parse(`${dateOfDay(day)}T09:00:00+09:00`);
      setWhen(start, start + 3600e3, false);
    }
    current.length = endMs() - startMs();
    form.repeat.value = event?.repeat?.freq || 'none';
    form.until.value = event?.repeat?.until || '';
    form.place.value = event?.place || '';
    form.memo.value = event?.memo || '';
    const by = $('ev-by');
    by.hidden = !event?.by && !event?.repeatText;
    by.textContent = [event?.repeatText, event?.by ? `${event.by}님이 넣은 일정` : ''].filter(Boolean).join(' · ');
    for (const input of form.sheet.querySelectorAll('input, select, textarea')) input.disabled = !canEdit;
    form.calendar.disabled = !canEdit || (event && choices.length < 2);
    $('ev-save').hidden = !canEdit;
    $('ev-cancel').textContent = canEdit ? '취소' : '닫기';
    $('ev-actions').classList.toggle('single', !canEdit);
    $('ev-delete').hidden = !event || !canEdit;
    form.error.hidden = true;
    renderCalendarDot();
    renderRepeat();
    renderReminders();
    renderColors();
    form.sheet.showModal();
    if (!event && !matchMedia('(pointer: coarse)').matches) form.title.focus();
  }

  form.calendar.addEventListener('change', renderCalendarDot);
  form.allDay.addEventListener('change', () => {
    showTimes();
    current.reminders = [];
    renderReminders();
  });
  // 시작을 바꾸면 끝도 같은 길이만큼 따라감
  for (const input of [form.startDate, form.startTime]) {
    input.addEventListener('change', () => {
      const start = startMs();
      if (!Number.isFinite(start)) return;
      const end = start + Math.max(0, current.length || 0);
      form.endDate.value = form.allDay.checked ? dateOfDay(dayOf(end)) : localText(end).slice(0, 10);
      form.endTime.value = hhmm(end);
      if (form.repeat.value === 'weekly' && current.days.length === 1) current.days = [weekdayOf(dayOfDate(form.startDate.value))];
      renderRepeat();
    });
  }
  for (const input of [form.endDate, form.endTime]) input.addEventListener('change', () => { current.length = endMs() - startMs(); });
  form.repeat.addEventListener('change', renderRepeat);
  $('ev-until-clear').addEventListener('click', () => { form.until.value = ''; });
  $('ev-cancel').addEventListener('click', () => form.sheet.close());

  function eventInput() {
    const allDay = form.allDay.checked;
    const freq = form.repeat.value;
    return {
      calendarId: form.calendar.value,
      title: form.title.value.trim(),
      allDay,
      start: allDay ? form.startDate.value : `${form.startDate.value}T${form.startTime.value}`,
      end: allDay ? form.endDate.value : `${form.endDate.value}T${form.endTime.value}`,
      repeat: freq === 'none' ? null : {
        freq, interval: freq === current.event?.repeat?.freq ? current.interval : 1,
        ...(freq === 'weekly' ? {days: current.days} : {}), ...(form.until.value ? {until: form.until.value} : {}),
      },
      color: current.color,
      place: form.place.value.trim(),
      memo: form.memo.value.trim(),
      reminders: current.reminders,
    };
  }

  function showError(message) {
    form.error.textContent = message;
    form.error.hidden = false;
  }

  $('event-form').addEventListener('submit', async submit => {
    submit.preventDefault();
    if (!current.canEdit) return form.sheet.close();
    const input = eventInput();
    if (!input.title) return showError('제목을 적어 주세요.');
    const event = current.event;
    if (event) {
      input.id = event.id;
      input.occurrence = event.at;
      if (event.repeat) {
        input.scope = await chooseScope('고치기');
        if (!input.scope) return;
      }
    }
    try {
      $('ev-save').disabled = true;
      await postJson('/api/calendar/events/save', input);
      form.sheet.close();
      toast(event ? '고쳤어요' : '일정을 넣었어요');
      await refresh();
    } catch (error) {
      showError(error.message);
    } finally {
      $('ev-save').disabled = false;
    }
  });

  $('ev-delete').addEventListener('click', async () => {
    const event = current.event;
    let scope = 'all';
    if (event.repeat) {
      scope = await chooseScope('지우기');
      if (!scope) return;
    } else if (!await ask({title: '일정을 지울까요?', text: `'${event.title}'`, ok: '지우기', danger: true})) {
      return;
    }
    try {
      await postJson('/api/calendar/events/delete', {id: event.id, occurrence: event.at, scope});
      form.sheet.close();
      toast('지웠어요');
      await refresh();
    } catch (error) {
      showError(error.message);
    }
  });

  // ── 캘린더 설정 ──
  let editingCalendar = null;
  async function reloadCalendar() {
    await refresh({calendars: true});
    renderPanel();
    const fresh = state.calendars.find(c => c.id === editingCalendar?.id);
    if (fresh && $('calendar-sheet').open) openCalendar(fresh);
    else $('calendar-sheet').close();
  }
  const run = async (path, body, message) => {
    try {
      await postJson(path, body);
      if (message) toast(message);
      await reloadCalendar();
      return true;
    } catch (error) {
      toast(error.message);
      return false;
    }
  };

  function switchRow(label, checked, onChange) {
    const row = el('label', 'row');
    row.append(el('span', 'row-text', label));
    const input = el('input', 'switch');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(input);
    return row;
  }

  function openCalendar(calendar) {
    editingCalendar = calendar;
    $('cal-sheet-title').textContent = calendar.name;
    const body = [];
    const owner = calendar.role === 'owner';
    const settings = el('div', 'card group');
    if (owner) {
      const row = el('label', 'row');
      row.append(el('span', 'row-label', '이름'));
      const name = el('input', 'row-input');
      name.value = calendar.name;
      name.maxLength = 20;
      name.addEventListener('change', () => {
        if (name.value.trim() && name.value.trim() !== calendar.name) run('/api/calendar/calendars/update', {id: calendar.id, name: name.value.trim()}, '이름을 바꿨어요');
      });
      row.append(name);
      settings.append(row);
    }
    if (calendar.role !== 'viewer') {
      settings.append(switchRow('기본 캘린더 (새 일정·하루가 넣는 곳)', calendar.isDefault, on => {
        if (on) run('/api/calendar/calendars/update', {id: calendar.id, isDefault: true});
        else { toast('다른 캘린더를 기본으로 정하면 바뀌어요.'); openCalendar(calendar); }
      }));
    }
    if (calendar.shared) {
      settings.append(switchRow('다른 사람이 일정을 바꾸면 알림', calendar.notify, on => run('/api/calendar/calendars/update', {id: calendar.id, notify: on})));
    }
    if (settings.children.length) body.push(settings);

    body.push(el('div', 'group-label', '내 색 (나에게만)'));
    const colors = el('div', 'palette');
    palette(colors, {value: calendar.color, onPick: color => run('/api/calendar/calendars/update', {id: calendar.id, color})});
    body.push(colors);

    body.push(el('div', 'group-label', `함께 보는 사람 ${calendar.members.length}`));
    const members = el('div', 'card group');
    for (const member of calendar.members) {
      const row = el('div', 'row member');
      row.append(el('span', 'face', member.name.slice(0, 1)));
      const who = el('span', 'row-text');
      who.append(el('strong', '', member.me ? `${member.name} (나)` : member.name));
      if (member.status === 'invited') who.append(el('small', '', '초대 보냄 · 수락 전'));
      row.append(who);
      if (owner && !member.me) {
        const role = el('select', 'role-select');
        role.setAttribute('aria-label', `${member.name} 권한`);
        for (const [value, label] of Object.entries(ROLE_NAMES)) role.append(new Option(label, value));
        role.append(new Option(member.status === 'invited' ? '초대 취소' : '내보내기', 'remove'));
        role.value = member.role;
        role.addEventListener('change', async () => {
          if (role.value === 'remove') {
            const ok = await ask({title: `${member.name}님을 뺄까요?`, text: '이 캘린더가 그 사람 화면에서 사라져요. 일정은 남아요.', ok: '빼기', danger: true});
            if (ok) run('/api/calendar/calendars/member', {id: calendar.id, userId: member.userId, remove: true}, '뺐어요');
            else role.value = member.role;
            return;
          }
          run('/api/calendar/calendars/member', {id: calendar.id, userId: member.userId, role: role.value}, '권한을 바꿨어요');
        });
        row.append(role);
      } else {
        row.append(el('span', 'role-tag', ROLE_NAMES[member.role]));
      }
      members.append(row);
    }
    if (owner) {
      const invite = el('button', 'row-button', '＋ 하루 계정 초대하기');
      invite.type = 'button';
      invite.addEventListener('click', () => openPeople(calendar));
      members.append(invite);
    }
    body.push(members);
    if (!owner) body.push(el('p', 'sheet-hint', '이름 바꾸기·초대·권한·삭제는 캘린더 관리자만 할 수 있어요.'));

    const danger = el('div', 'cal-danger');
    if (calendar.shared || !owner) {
      const leave = el('button', 'text-button danger-text', '이 캘린더에서 나가기');
      leave.type = 'button';
      leave.addEventListener('click', async () => {
        if (await ask({title: `'${calendar.name}'에서 나갈까요?`, text: '내 화면에서만 사라지고 일정은 남아요.', ok: '나가기', danger: true})) {
          if (await run('/api/calendar/calendars/leave', {id: calendar.id}, '나갔어요')) $('calendar-sheet').close();
        }
      });
      danger.append(leave);
    }
    if (owner) {
      const remove = el('button', 'text-button danger-text', '캘린더 삭제');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        const text = calendar.shared ? '함께 보는 모든 사람에게서 캘린더와 일정이 모두 지워져요.' : '이 캘린더의 일정이 모두 지워져요.';
        if (await ask({title: `'${calendar.name}' 캘린더를 지울까요?`, text, ok: '삭제', danger: true})) {
          if (await run('/api/calendar/calendars/delete', {id: calendar.id}, '지웠어요')) $('calendar-sheet').close();
        }
      });
      danger.append(remove);
    }
    body.push(danger);
    $('cal-sheet-body').replaceChildren(...body);
    if (!$('calendar-sheet').open) $('calendar-sheet').showModal();
  }
  $('cal-sheet-close').addEventListener('click', () => $('calendar-sheet').close());

  // ── 초대 ──
  async function openPeople(calendar) {
    const sheet = $('people-sheet');
    const list = $('people-list');
    list.replaceChildren(el('p', 'row', '불러오는 중…'));
    sheet.showModal();
    try {
      const {people} = await getJson('/api/calendar/people');
      const inside = new Set(calendar.members.map(m => m.userId));
      const candidates = people.filter(p => !inside.has(p.id));
      if (!candidates.length) return list.replaceChildren(el('p', 'row', '초대할 수 있는 하루 계정이 없어요.'));
      list.replaceChildren(...candidates.map(person => {
        const row = el('button', 'row row-plain');
        row.type = 'button';
        row.append(el('span', 'face', person.name.slice(0, 1)));
        const who = el('span', 'row-text');
        who.append(el('strong', '', person.name), el('small', '', person.hint));
        row.append(who, el('span', 'row-value', '초대'));
        row.addEventListener('click', async () => {
          const role = document.querySelector('input[name="invite-role"]:checked').value;
          if (await run('/api/calendar/calendars/invite', {id: calendar.id, userId: person.id, role}, `${person.name}님을 초대했어요`)) sheet.close();
        });
        return row;
      }));
    } catch (error) {
      list.replaceChildren(el('p', 'row', error.message));
    }
  }
  $('people-close').addEventListener('click', () => $('people-sheet').close());

  // ── 새 캘린더 ──
  let newColor = null;
  function openNewCalendar() {
    const used = new Set(state.calendars.map(c => c.color));
    newColor = state.colors.find(c => !used.has(c)) || state.colors[0];
    $('new-cal-name').value = '';
    $('new-cal-error').hidden = true;
    palette($('new-cal-colors'), {value: newColor, onPick: color => { newColor = color; }});
    $('new-calendar-sheet').showModal();
  }
  $('new-cal-cancel').addEventListener('click', () => $('new-calendar-sheet').close());
  $('new-calendar-form').addEventListener('submit', async submit => {
    submit.preventDefault();
    const name = $('new-cal-name').value.trim();
    const error = $('new-cal-error');
    if (!name) {
      error.textContent = '이름을 적어 주세요.';
      error.hidden = false;
      return;
    }
    try {
      await postJson('/api/calendar/calendars/create', {name, color: newColor});
      $('new-calendar-sheet').close();
      toast(`'${name}' 캘린더를 만들었어요`);
      await refresh({calendars: true});
      renderPanel();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    }
  });

  // ── 달 고르기 ──
  function openMonthPicker(month, onPick) {
    let year = month.y;
    const draw = () => {
      $('pick-year').textContent = `${year}년`;
      $('month-buttons').replaceChildren(...Array.from({length: 12}, (_, i) => {
        const button = el('button', 'month-button', `${i + 1}월`);
        button.type = 'button';
        button.classList.toggle('current', year === month.y && i + 1 === month.m);
        button.addEventListener('click', () => {
          $('month-sheet').close();
          onPick({y: year, m: i + 1});
        });
        return button;
      }));
    };
    $('year-prev').onclick = () => { year -= 1; draw(); };
    $('year-next').onclick = () => { year += 1; draw(); };
    draw();
    $('month-sheet').showModal();
  }

  return {openEvent, openCalendar, openNewCalendar, openMonthPicker};
}
