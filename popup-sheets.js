// 팝업 공용 UI 조각: 아이콘 / DOM 헬퍼 / 토스트 / 바텀 시트
// 그리고 시트로 띄우는 흐름들 — 시간표 신고, 그룹 제보, 내 계정.
// popup.js보다 먼저 로드된다. (Firebase 서비스 함수는 firebase-service.js)

// ============================================================
// DOM 헬퍼
// ============================================================

/** 스프라이트 아이콘 SVG 요소 */
function icon(name, extraClass = '') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', `ic ${extraClass}`.trim());
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

/**
 * 간단한 엘리먼트 생성기. 텍스트는 항상 textContent로 넣어 XSS를 피한다.
 * h('button', { class: 'btn', onclick: fn }, '텍스트', childEl)
 */
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** 프로필 이미지 원형 (이미지가 없으면 빈 원) */
function avatarEl(imageUrl, extraClass = '') {
  const img = h('img', { alt: '' });
  if (imageUrl) img.src = imageUrl;
  return h('span', { class: `avatar ${extraClass}`.trim() }, img);
}

// ============================================================
// 토스트
// ============================================================

let toastTimer = null;

function showToast(message, { error = false, duration = 2600 } = {}) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  // 같은 토스트가 연달아 떠도 애니메이션이 다시 재생되도록
  toast.style.animation = 'none';
  void toast.offsetWidth;
  toast.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, duration);
}

// 채널 입력 해석(parseChannelInput / resolveChannel)과 검색은 channel-search.js

// ============================================================
// 바텀 시트
// ============================================================

const Sheet = {
  _onClose: null,

  open(title, body, { onClose } = {}) {
    const sheet = document.getElementById('sheet');
    document.getElementById('sheetTitle').textContent = title;
    const bodyEl = document.getElementById('sheetBody');
    bodyEl.replaceChildren(body);
    this._onClose = onClose || null;
    sheet.hidden = false;
    Platform.overlayOpened('sheet');
    const firstField = bodyEl.querySelector('input:not([type=radio]):not([type=checkbox]), textarea');
    if (firstField) firstField.focus();
  },

  /** fromHistory: 뒤로 가기로 닫는 중 (기록은 이미 돌아갔다) */
  close({ fromHistory = false } = {}) {
    const sheet = document.getElementById('sheet');
    if (sheet.hidden) return;
    sheet.hidden = true;
    document.getElementById('sheetBody').replaceChildren();
    if (!fromHistory) Platform.overlayClosed('sheet');
    const cb = this._onClose;
    this._onClose = null;
    if (cb) cb();
  },

  init() {
    const sheet = document.getElementById('sheet');
    sheet.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) Sheet.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') Sheet.close();
    });
  },
};

/** 라디오 옵션 목록 */
function optionList(name, options, onChange, { grid = false } = {}) {
  return h(
    'div',
    { class: `option-list ${grid ? 'grid-2' : ''}`.trim(), role: 'radiogroup' },
    options.map((opt) =>
      h(
        'label',
        { class: 'option' },
        h('input', {
          type: 'radio',
          name,
          value: opt.value,
          onchange: () => onChange && onChange(opt.value),
        }),
        h('span', { class: 'option-dot' }),
        h(
          'span',
          { class: 'option-text' },
          h('b', {}, opt.label),
          opt.desc ? h('span', {}, opt.desc) : null
        )
      )
    )
  );
}

/** 제출 버튼 진행 상태 */
async function withBusy(button, busyText, task) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = busyText;
  try {
    return await task();
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

// ============================================================
// 시간표 신고
// ============================================================

const TIMETABLE_REPORT_REASONS = [
  { value: '잘못된 시간표', label: '잘못된 시간표', desc: '다른 채널이거나 다른 주의 시간표예요' },
  { value: '부적절한 이미지', label: '부적절한 이미지', desc: '시간표와 관계없는 이미지예요' },
  { value: '광고/스팸', label: '광고 · 스팸' },
  { value: '기타', label: '기타', desc: '아래에 사유를 적어 주세요' },
];

function openTimetableReportSheet(timetable) {
  let reason = null;
  const note = h('textarea', { class: 'input', maxlength: '200', placeholder: '추가로 알려줄 내용 (선택)' });
  const submit = h('button', { class: 'btn btn-accent btn-block', disabled: true }, '신고하기');

  const body = h(
    'div',
    { class: 'sheet-stack' },
    h(
      'div',
      { class: 'sheet-context' },
      h('span', { class: 'ctx-thumb' }, guardTimetableImage(h('img', { src: timetable.imageUrl, alt: '' }), { mode: 'icon' })),
      h('span', {}, '이 시간표에 문제가 있나요? 관리자가 확인한 뒤 숨기거나 삭제해요.')
    ),
    optionList('reportReason', TIMETABLE_REPORT_REASONS, (value) => {
      reason = value;
      submit.disabled = false;
    }),
    note,
    submit
  );
  body.style.display = 'contents';

  submit.addEventListener('click', async () => {
    const extra = note.value.trim();
    if (reason === '기타' && !extra) {
      showToast('기타 사유를 적어 주세요.', { error: true });
      note.focus();
      return;
    }
    const finalReason = extra ? `${reason}: ${extra}` : reason;
    try {
      await withBusy(submit, '접수 중…', () => reportTimetable(timetable.id, finalReason));
      Sheet.close();
      showToast('신고가 접수됐어요. 확인 후 조치할게요.');
    } catch (error) {
      console.error('신고 오류:', error);
      showToast(getFriendlyErrorMessage(error), { error: true });
    }
  });

  Sheet.open('시간표 신고', body);
}

// ============================================================
// 그룹 제보
// ============================================================

const GROUP_REPORT_TYPES = {
  add: { label: '멤버 추가', desc: '빠진 멤버가 있어요' },
  remove: { label: '멤버 제외', desc: '멤버가 아닌 채널이 있어요' },
  rename: { label: '이름 수정', desc: '이름이 틀렸거나 바뀌었어요' },
  gone: { label: '사라진 그룹', desc: '해체 · 활동 종료' },
  other: { label: '기타', desc: '나뉘거나 합쳐지는 등 다른 상황' },
};

const OTHER_REPORT_MIN_LENGTH = 5;

/**
 * '기타' 제보 입력 — 정해진 유형으로 담을 수 없는 상황(그룹이 나뉨, 다른 그룹과 합쳐짐 등)을
 * 글로 설명하고, 관련 채널을 (이름 검색으로) 함께 알려 준다.
 * @returns {{el: HTMLElement, isValid: () => boolean, values: () => {note: string, channelIds: string[]}}}
 */
function otherReportForm({ groupId = null, initial = [], onValidChange }) {
  const desc = h('textarea', {
    class: 'input',
    maxlength: '300',
    rows: '4',
    placeholder: '어떤 상황인지 알려 주세요.\n예) 그룹이 둘로 나뉘었어요 / ○○ 그룹과 합쳐졌어요',
  });
  const chips = channelChipInput({ initial, groupId });
  const isValid = () => desc.value.trim().length >= OTHER_REPORT_MIN_LENGTH;
  desc.addEventListener('input', () => onValidChange && onValidChange(isValid()));

  const el = h(
    'div',
    { class: 'sheet-stack' },
    h('div', {}, h('label', { class: 'field-label' }, '상황 설명'), desc),
    h(
      'div',
      {},
      h('label', { class: 'field-label' }, '관련 채널 ', h('span', { class: 'field-optional' }, '(선택)')),
      chips.el
    )
  );
  el.style.display = 'contents';
  return { el, isValid, values: () => ({ note: desc.value.trim(), channelIds: chips.ids() }) };
}

/**
 * 채널 칩 입력기 — 채널 이름으로 검색해 고르거나, URL/ID를 넣어 칩으로 추가한다.
 * @param {object} opts
 * @param {Array<{id,name,imageUrl}>} opts.initial 처음부터 들어 있는 채널
 * @param {Set<string>} opts.exclude 추가할 수 없는 채널 (이미 그룹 멤버 등)
 * @param {Function} opts.onChange 목록이 바뀔 때 호출 (ids 배열)
 */
function channelChipInput({ initial = [], exclude = new Set(), onChange, chipClass = '', groupId = null }) {
  const items = new Map(initial.map((c) => [c.id, c]));
  const list = h('div', { class: 'chip-list' });
  const input = h('input', { class: 'input', type: 'text', placeholder: '채널 이름 검색 또는 URL·ID' });
  const addBtn = h('button', { class: 'btn btn-ghost btn-sm', type: 'button' }, '추가');
  const error = h('p', { class: 'field-error', hidden: true });
  const row = h('div', { class: 'input-row' }, input, addBtn);
  const el = h('div', { class: 'chip-input' }, list, row, error);
  let search = null;

  const render = () => {
    list.replaceChildren(
      ...[...items.values()].map((c) =>
        h(
          'span',
          { class: `chip ${chipClass}`.trim() },
          avatarEl(c.imageUrl),
          h('span', { class: 'chip-name' }, c.name),
          h(
            'button',
            {
              class: 'chip-remove',
              type: 'button',
              title: '빼기',
              onclick: () => {
                items.delete(c.id);
                render();
              },
            },
            icon('x')
          )
        )
      )
    );
    list.hidden = items.size === 0;
    if (search) search.refresh(); // '추가됨' 표시 갱신
    if (onChange) onChange([...items.keys()]);
  };

  const blockedReason = (id) => (exclude.has(id) ? '이미 멤버' : items.has(id) ? '추가됨' : null);

  // URL / 채널 ID 직접 입력
  const addById = async () => {
    error.hidden = true;
    const id = parseChannelInput(input.value);
    if (!id) {
      error.textContent = '채널 이름을 검색하거나 치지직 URL·채널 ID를 넣어 주세요.';
      error.hidden = false;
      return;
    }
    if (blockedReason(id)) {
      error.textContent = exclude.has(id) ? '이미 이 그룹의 멤버예요.' : '이미 넣은 채널이에요.';
      error.hidden = false;
      return;
    }
    const channel = await withBusy(addBtn, '확인 중', () => resolveChannel(id));
    if (!channel) {
      error.textContent = '채널을 찾을 수 없어요. 주소를 다시 확인해 주세요.';
      error.hidden = false;
      return;
    }
    items.set(id, channel);
    input.value = '';
    render();
    input.focus();
  };

  // 채널 이름 검색 (결과 목록은 입력 줄 아래에 붙는다)
  search = attachChannelSearch(input, {
    anchor: row,
    disabledReason: (c) => blockedReason(c.id),
    // 그룹 작업을 위한 검색이라 이미 속한 다른 그룹을 표시한다
    annotate: async (channels) => {
      const groups = await getGroups();
      const map = new Map();
      for (const c of channels) {
        const tags = groups
          .filter((g) => g.id !== groupId && (g.channelIds || []).includes(c.id))
          .map((g) => ({ text: g.name || '이름 없는 그룹', kind: 'group', title: '이미 속한 그룹' }));
        if (tags.length) map.set(c.id, tags);
      }
      return map;
    },
    onPick: (c) => {
      error.hidden = true;
      items.set(c.id, { id: c.id, name: c.name, imageUrl: c.imageUrl });
      render();
      input.focus();
    },
  });

  addBtn.addEventListener('click', () => {
    if (search.isSearching()) {
      if (!search.pickBest()) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    } else {
      addById();
    }
  });
  input.addEventListener('input', () => (error.hidden = true));
  input.addEventListener('keydown', (e) => {
    // 검색어일 때의 Enter는 검색 쪽(캡처 단계)이 먼저 처리한다
    if (e.key === 'Enter') {
      e.preventDefault();
      addById();
    }
  });

  render();
  return { el, ids: () => [...items.keys()] };
}

/** 채널 ID 목록 → 이름/이미지 (getChannelBasicInfo는 팝업 세션 동안 캐시됨) */
function loadChannels(ids) {
  return Promise.all(ids.map((id) => getChannelBasicInfo(id)));
}

/**
 * 그룹 제보 시트.
 * @param {object|null} group 대상 그룹 (null이면 새 그룹 제보)
 * @param {string|null} contextChannelId 새 그룹 제보 시 미리 넣어 둘 채널
 */
async function openGroupReportSheet(group, contextChannelId = null) {
  if (!group) {
    await openNewGroupSheet(contextChannelId);
    return;
  }

  const memberIds = group.channelIds || [];
  const members = await loadChannels(memberIds);

  const formSlot = h('div', { class: 'sheet-stack' });
  formSlot.style.display = 'contents';
  const note = h('textarea', { class: 'input', maxlength: '300', placeholder: '근거나 참고 링크 (선택)' });
  const submit = h('button', { class: 'btn btn-accent btn-block', disabled: true }, '제보하기');

  let type = null;
  let collect = () => null; // 현재 유형의 입력값을 모아 검증하는 함수

  const buildForm = (nextType) => {
    type = nextType;
    submit.disabled = true;

    if (type === 'add') {
      const chips = channelChipInput({
        exclude: new Set(memberIds),
        groupId: group.id,
        chipClass: 'is-new',
        onChange: (ids) => (submit.disabled = ids.length === 0),
      });
      formSlot.replaceChildren(h('label', { class: 'field-label' }, '추가할 멤버'), chips.el);
      collect = () => ({ channelIds: chips.ids() });
    } else if (type === 'remove') {
      const checks = members.map((m) =>
        h(
          'label',
          { class: 'member-check' },
          h('input', { type: 'checkbox', value: m.id }),
          avatarEl(m.imageUrl),
          h('span', {}, m.name)
        )
      );
      const grid = h('div', { class: 'member-check-list' }, checks);
      grid.addEventListener('change', () => {
        submit.disabled = !grid.querySelector('input:checked');
      });
      formSlot.replaceChildren(h('label', { class: 'field-label' }, '빠져야 할 멤버'), grid);
      collect = () => ({
        channelIds: [...grid.querySelectorAll('input:checked')].map((i) => i.value),
      });
    } else if (type === 'rename') {
      const nameInput = h('input', {
        class: 'input',
        type: 'text',
        maxlength: '40',
        placeholder: '바른 그룹 이름',
        value: group.name || '',
      });
      nameInput.addEventListener('input', () => {
        const v = nameInput.value.trim();
        submit.disabled = !v || v === group.name;
      });
      formSlot.replaceChildren(h('label', { class: 'field-label' }, '새 그룹 이름'), nameInput);
      collect = () => ({ name: nameInput.value.trim() });
    } else if (type === 'other') {
      const form = otherReportForm({
        groupId: group.id,
        onValidChange: (ok) => (submit.disabled = !ok),
      });
      formSlot.replaceChildren(form.el);
      collect = () => (form.isValid() ? form.values() : null);
    } else if (type === 'gone') {
      formSlot.replaceChildren(
        h(
          'p',
          { class: 'notice' },
          `「${group.name}」 그룹이 해체됐거나 더 이상 함께 방송하지 않는다고 알려 주세요. ` +
            '확인되면 그룹 묶음만 정리되고, 각 채널의 시간표는 그대로 남아요.'
        )
      );
      submit.disabled = false;
      collect = () => ({});
    }
    note.placeholder =
      type === 'gone' ? '해체 공지 링크 등 근거 (선택)' : '근거나 참고 링크 (선택)';
    // 기타는 상황 설명이 곧 메모라 별도 메모란을 숨긴다
    note.hidden = type === 'other';
  };

  const typeOptions = optionList(
    'groupReportType',
    Object.entries(GROUP_REPORT_TYPES).map(([value, t]) => ({ value, ...t })),
    buildForm,
    { grid: true }
  );

  const body = h(
    'div',
    {},
    h(
      'div',
      { class: 'sheet-context' },
      h('span', { class: 'avatar-stack' }, members.slice(0, 4).map((m) => avatarEl(m.imageUrl))),
      h('span', {}, h('b', {}, group.name || '이름 없는 그룹'), ` · 멤버 ${memberIds.length}명`)
    ),
    typeOptions,
    formSlot,
    note,
    submit
  );
  body.style.display = 'contents';

  submit.addEventListener('click', async () => {
    const values = collect();
    if (!values) return;
    try {
      await withBusy(submit, '보내는 중…', () =>
        submitGroupReport({
          type,
          groupId: group.id,
          groupName: group.name || '',
          note: note.value.trim(),
          ...values,
        })
      );
      Sheet.close();
      showToast('제보가 접수됐어요. 확인 후 반영할게요.');
    } catch (error) {
      console.error('그룹 제보 오류:', error);
      showToast(error.userMessage || getFriendlyErrorMessage(error), { error: true });
    }
  });

  Sheet.open('그룹 제보', body);
}

/** 새 그룹 제보 시트 */
async function openNewGroupSheet(contextChannelId) {
  const initial = contextChannelId ? await loadChannels([contextChannelId]) : [];
  const nameInput = h('input', { class: 'input', type: 'text', maxlength: '40', placeholder: '그룹 이름 (모르면 비워 두세요)' });
  const note = h('textarea', { class: 'input', maxlength: '300', placeholder: '근거나 참고 링크 (선택)' });
  const submit = h('button', { class: 'btn btn-accent btn-block', disabled: true }, '제보하기');
  const chips = channelChipInput({
    initial,
    onChange: (ids) => (submit.disabled = ids.length < 2),
  });

  const body = h(
    'div',
    {},
    h('p', { class: 'notice' }, '함께 방송하는 멤버를 알려 주시면, 확인 후 팝업에서 멤버끼리 바로 오갈 수 있게 묶어 드려요.'),
    h('div', {}, h('label', { class: 'field-label' }, '멤버 (2명 이상)'), chips.el),
    h('div', {}, h('label', { class: 'field-label' }, '그룹 이름'), nameInput),
    note,
    submit,
    h(
      'button',
      { class: 'link-inline sheet-alt', type: 'button', onclick: () => openOtherGroupSheet(null, contextChannelId) },
      h('span', {}, '그룹이 나뉘거나 합쳐지는 등 다른 상황인가요? ', h('b', {}, '기타 제보'))
    )
  );
  body.style.display = 'contents';

  submit.addEventListener('click', async () => {
    try {
      await withBusy(submit, '보내는 중…', () =>
        submitGroupReport({
          type: 'new',
          channelIds: chips.ids(),
          name: nameInput.value.trim(),
          note: note.value.trim(),
        })
      );
      Sheet.close();
      showToast('제보가 접수됐어요. 확인 후 반영할게요.');
    } catch (error) {
      console.error('그룹 제보 오류:', error);
      showToast(error.userMessage || getFriendlyErrorMessage(error), { error: true });
    }
  });

  Sheet.open('새 그룹 제보', body);
}

/**
 * 기타 그룹 제보 시트 — 특정 그룹에 묶이지 않은 상황용
 * @param {object|null} group 관련 그룹 (없으면 null)
 * @param {string|null} contextChannelId 미리 넣어 둘 채널
 */
async function openOtherGroupSheet(group = null, contextChannelId = null) {
  const initial = contextChannelId ? await loadChannels([contextChannelId]) : [];
  const submit = h('button', { class: 'btn btn-accent btn-block', disabled: true }, '제보하기');
  const form = otherReportForm({
    groupId: group?.id || null,
    initial,
    onValidChange: (ok) => (submit.disabled = !ok),
  });

  const body = h(
    'div',
    {},
    h(
      'p',
      { class: 'notice' },
      '그룹이 둘로 나뉘었거나 다른 그룹과 합쳐지는 등, 정해진 항목으로 알려 주기 어려운 상황을 적어 주세요. 관리자가 확인해 정리해요.'
    ),
    form.el,
    submit
  );
  body.style.display = 'contents';

  submit.addEventListener('click', async () => {
    if (!form.isValid()) return;
    try {
      await withBusy(submit, '보내는 중…', () =>
        submitGroupReport({
          type: 'other',
          groupId: group?.id || null,
          groupName: group?.name || '',
          ...form.values(),
        })
      );
      Sheet.close();
      showToast('제보가 접수됐어요. 확인 후 정리할게요.');
    } catch (error) {
      console.error('그룹 제보 오류:', error);
      showToast(error.userMessage || getFriendlyErrorMessage(error), { error: true });
    }
  });

  Sheet.open('기타 그룹 제보', body);
}

// ============================================================
// 내 계정
// ============================================================

function openAccountSheet() {
  const userId = getCurrentUserId();
  if (!userId) {
    showToast('계정 정보를 가져올 수 없어요.', { error: true });
    return;
  }

  const copyBtn = h('button', { class: 'btn btn-ghost btn-sm' }, icon('clip'), '복사');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(userId);
      showToast('계정 ID를 복사했어요.');
    } catch (error) {
      showToast('클립보드 복사에 실패했어요.', { error: true });
    }
  });

  const newAccountBtn = h('button', { class: 'btn btn-danger-ghost btn-block' }, '새 계정 만들기');
  newAccountBtn.addEventListener('click', createNewAccount);

  const body = h(
    'div',
    {},
    h('div', {}, h('label', { class: 'field-label' }, '계정 ID'), h('div', { class: 'account-id' }, h('code', {}, userId), copyBtn)),
    h(
      'ul',
      { class: 'notes' },
      h('li', {}, '업로드한 시간표에 표시되는 식별자예요. 이 ID만으로는 계정을 복원할 수 없어 노출돼도 안전해요.'),
      h('li', {}, '기기마다 별도의 계정이 자동으로 만들어져요.'),
      h('li', {}, '브라우저 데이터를 삭제하면 계정이 초기화되고 복구할 수 없어요.')
    ),
    newAccountBtn,
    h('p', { class: 'hint error' }, '새 계정을 만들면 지금 계정으로 돌아올 수 없고, 지금 계정으로 올린 시간표도 지울 수 없게 돼요.')
  );
  body.style.display = 'contents';
  Sheet.open('내 계정', body);
}

async function createNewAccount() {
  const confirmed = confirm(
    '정말 새 계정을 만들까요?\n\n' +
      '지금 계정으로 올린 시간표는 더 이상 삭제할 수 없고,\n' +
      '지금 계정으로 돌아올 방법도 없어요.'
  );
  if (!confirmed) return;

  try {
    await auth.signOut();
    await auth.signInAnonymously();
    Sheet.close();
    showToast('새 계정을 만들었어요. 다시 불러올게요.');
    setTimeout(() => location.reload(), 800);
  } catch (error) {
    console.error('❌ 계정 생성 실패:', error);
    showToast('계정 생성에 실패했어요: ' + error.message, { error: true });
  }
}

// ============================================================
// 휴대폰에서 보기 (웹 버전 주소 QR) — 확장 전용
// ============================================================

const WEB_APP_ORIGIN = 'https://chzzk-timetable.pages.dev';
let qrLibPromise = null;

/** QR 라이브러리(qrcode-generator.js)는 이 시트를 처음 열 때만 불러온다 */
function loadQrLib() {
  if (typeof qrcode === 'function') return Promise.resolve();
  if (!qrLibPromise) {
    qrLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'qrcode-generator.js';
      script.onload = resolve;
      script.onerror = () => {
        qrLibPromise = null;
        reject(new Error('QR 코드를 만들지 못했어요.'));
      };
      document.head.appendChild(script);
    });
  }
  return qrLibPromise;
}

/** 텍스트 → QR 코드 SVG. 다크 모드에서도 잘 찍히도록 항상 흰 바탕에 검은 칸 */
function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4; // 둘레 여백 (QR 규격 4칸)
  const size = count + quiet * 2;
  let d = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', 'qr-code');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', text);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('width', size);
  bg.setAttribute('height', size);
  bg.setAttribute('fill', '#fff');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000');
  svg.append(bg, path);
  return svg;
}

async function openPhoneSheet({ channelId = null, channelName = '' } = {}) {
  const url = channelId ? `${WEB_APP_ORIGIN}/${channelId}` : WEB_APP_ORIGIN;
  let code;
  try {
    await loadQrLib();
    code = qrSvg(url);
  } catch (error) {
    console.error('❌ QR 생성 실패:', error);
    showToast('QR 코드를 만들지 못했어요.', { error: true });
    return;
  }

  const copyBtn = h('button', { class: 'btn btn-ghost btn-sm' }, icon('clip'), '복사');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url);
      showToast('주소를 복사했어요.');
    } catch (error) {
      showToast('클립보드 복사에 실패했어요.', { error: true });
    }
  });

  const caption = channelId
    ? `휴대폰 카메라로 찍으면 ${channelName || '이 채널'} 시간표가 바로 열려요.`
    : '휴대폰 카메라로 찍으면 치지직 시간표 웹 버전이 열려요.';

  const body = h(
    'div',
    {},
    h('div', { class: 'qr-wrap' }, code),
    h('p', { class: 'qr-caption' }, caption),
    h('div', { class: 'account-id' }, h('code', {}, url), copyBtn),
    h(
      'ul',
      { class: 'notes' },
      h('li', {}, '휴대폰 브라우저에서 "홈 화면에 추가"하면 앱처럼 쓸 수 있어요.'),
      h('li', {}, '안드로이드에서는 다른 앱의 공유 메뉴로 시간표를 등록할 수도 있어요.'),
      h('li', {}, '웹 버전은 계정과 최근 본 채널이 이 확장 프로그램과 따로예요.')
    )
  );
  body.style.display = 'contents';
  Sheet.open('휴대폰에서 보기', body);
}
