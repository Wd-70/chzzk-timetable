// 관리자 — 그룹 제보 탭
// 사용자가 팝업에서 보낸 그룹 제보(groupReports)를 검토하고 streamerGroups에 반영한다.
// 제보 내용(그룹 이름, 메모)은 사용자 입력이므로 innerHTML을 쓰지 않고 DOM으로만 만든다.

let currentGroupReportStatus = 'p';

const GROUP_REPORT_LABELS = {
  new: { text: '새 그룹', cls: 'gr-type-new' },
  add: { text: '멤버 추가', cls: 'gr-type-add' },
  remove: { text: '멤버 제외', cls: 'gr-type-remove' },
  rename: { text: '이름 수정', cls: 'gr-type-rename' },
  gone: { text: '사라진 그룹', cls: 'gr-type-gone' },
};

const GROUP_REPORT_STATUS = {
  p: { text: '대기 중', cls: 'status-pending' },
  a: { text: '반영됨', cls: 'status-approved' },
  r: { text: '거절됨', cls: 'status-rejected' },
};

/** 간단한 엘리먼트 생성기 (텍스트는 textContent) */
function grEl(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** 채널 칩 — 이름/이미지는 비동기로 채운다 */
function grChannelChip(channelId, variant = '') {
  const img = grEl('img', { class: 'gr-chip-avatar', alt: '' });
  const name = grEl('span', { class: 'gr-chip-name' }, '불러오는 중…');
  const chip = grEl(
    'a',
    {
      class: `gr-chip ${variant}`.trim(),
      href: `https://chzzk.naver.com/${channelId}`,
      target: '_blank',
      rel: 'noopener',
      title: channelId,
    },
    img,
    name
  );
  getChannelBasicInfo(channelId).then((info) => {
    if (info.imageUrl) img.src = info.imageUrl;
    name.textContent = info.name || channelId;
  });
  return chip;
}

function grRow(label, ...content) {
  return grEl('div', { class: 'gr-row' }, grEl('span', { class: 'gr-row-label' }, label), grEl('div', { class: 'gr-row-body' }, content));
}

/** 대기 중 제보 수를 탭 배지에 표시 */
async function refreshGroupReportBadge() {
  const badge = document.getElementById('groupReportBadge');
  if (!badge) return;
  try {
    const count = await countPendingGroupReports();
    badge.textContent = String(count);
    badge.hidden = count === 0;
  } catch (error) {
    console.warn('그룹 제보 수 조회 실패:', error);
    badge.hidden = true;
  }
}

async function loadGroupReports(status = currentGroupReportStatus) {
  currentGroupReportStatus = status;
  const container = document.getElementById('groupReportsList');
  container.replaceChildren(grEl('div', { class: 'loading' }, '그룹 제보를 불러오는 중...'));

  try {
    const [reports, groups] = await Promise.all([getGroupReportsAdmin(status), getStreamerGroups()]);
    const groupById = new Map(groups.map((g) => [g.id, g]));
    // 채널 → 속한 그룹들 (다른 그룹과 겹치는지 경고용)
    const groupsByChannel = new Map();
    for (const g of groups) {
      for (const ch of g.channelIds || []) {
        if (!groupsByChannel.has(ch)) groupsByChannel.set(ch, []);
        groupsByChannel.get(ch).push(g);
      }
    }

    if (reports.length === 0) {
      container.replaceChildren(
        grEl('div', { class: 'empty-state' }, grEl('div', { class: 'empty-state-icon' }, '📮'), grEl('p', {}, '제보가 없습니다.'))
      );
      return;
    }

    container.replaceChildren(...reports.map((r) => renderGroupReport(r, groupById, groupsByChannel)));
  } catch (error) {
    console.error('그룹 제보 로드 오류:', error);
    container.replaceChildren(
      grEl(
        'div',
        { class: 'empty-state' },
        grEl('div', { class: 'empty-state-icon' }, '❌'),
        grEl('p', {}, '그룹 제보를 불러오지 못했습니다.'),
        grEl('p', { class: 'gr-hint' }, error.message)
      )
    );
  }
}

function renderGroupReport(r, groupById, groupsByChannel) {
  const type = GROUP_REPORT_LABELS[r.t] || { text: r.t, cls: '' };
  const status = GROUP_REPORT_STATUS[r.st] || GROUP_REPORT_STATUS.p;
  const pending = r.st === 'p';
  const group = r.gid ? groupById.get(r.gid) : null;
  const members = group?.channelIds || [];
  const warnings = [];
  let nameInput = null;

  const title =
    r.t === 'new'
      ? r.nm || '(이름 없음)'
      : group?.name || r.gnm || '(알 수 없는 그룹)';

  // ---- 변경 내용 ----
  const body = grEl('div', { class: 'gr-body' });

  if (r.t !== 'new' && !group && pending) {
    warnings.push('대상 그룹이 이미 삭제됐습니다. 반영할 수 없으니 거절로 처리하세요.');
  }

  if (r.t === 'new') {
    body.append(grRow('멤버', grEl('div', { class: 'gr-chips' }, (r.ch || []).map((id) => grChannelChip(id, 'gr-chip-new')))));
    if (pending) {
      nameInput = grEl('input', { class: 'input-field gr-name-input', type: 'text', maxlength: '40', placeholder: '그룹 이름 (필수)', value: r.nm || '' });
      body.append(grRow('그룹 이름', nameInput));
    }
  } else if (r.t === 'add') {
    const already = (r.ch || []).filter((id) => members.includes(id));
    body.append(
      grRow('추가', grEl('div', { class: 'gr-chips' }, (r.ch || []).map((id) => grChannelChip(id, already.includes(id) ? 'gr-chip-dim' : 'gr-chip-new')))),
      grRow('현재 멤버', grEl('div', { class: 'gr-chips' }, members.map((id) => grChannelChip(id))))
    );
    if (already.length && group) warnings.push(`이미 멤버인 채널 ${already.length}개는 무시됩니다.`);
  } else if (r.t === 'remove') {
    const drop = new Set(r.ch || []);
    const missing = (r.ch || []).filter((id) => !members.includes(id));
    body.append(
      grRow('현재 멤버', grEl('div', { class: 'gr-chips' }, members.map((id) => grChannelChip(id, drop.has(id) ? 'gr-chip-removed' : ''))))
    );
    if (missing.length && group) {
      body.append(grRow('이미 없음', grEl('div', { class: 'gr-chips' }, missing.map((id) => grChannelChip(id, 'gr-chip-dim')))));
    }
    if (group && members.filter((id) => !drop.has(id)).length === 0) {
      warnings.push('모든 멤버가 빠지므로 그룹이 삭제됩니다.');
    } else if (group && members.filter((id) => !drop.has(id)).length === 1) {
      warnings.push('반영하면 멤버가 1명만 남습니다.');
    }
  } else if (r.t === 'rename') {
    body.append(grRow('지금 이름', grEl('span', {}, group?.name || r.gnm || '-')));
    if (pending) {
      nameInput = grEl('input', { class: 'input-field gr-name-input', type: 'text', maxlength: '40', value: r.nm || '' });
      body.append(grRow('새 이름', nameInput));
    } else {
      body.append(grRow('새 이름', grEl('span', {}, r.nm || '-')));
    }
  } else if (r.t === 'gone') {
    body.append(
      grRow('처리', grEl('span', { class: 'gr-danger' }, '그룹 삭제 (각 채널의 시간표는 그대로)')),
      ...(group ? [grRow('현재 멤버', grEl('div', { class: 'gr-chips' }, members.map((id) => grChannelChip(id))))] : [])
    );
  }

  // 새 그룹/추가 멤버가 다른 그룹에 이미 속해 있으면 알린다 (팝업은 먼저 찾은 그룹만 보여준다)
  if (pending && (r.t === 'new' || r.t === 'add')) {
    const overlaps = (r.ch || [])
      .map((id) => (groupsByChannel.get(id) || []).filter((g) => g.id !== r.gid))
      .flat();
    const names = [...new Set(overlaps.map((g) => g.name || '이름 없는 그룹'))];
    if (names.length) {
      warnings.push(`다른 그룹(${names.join(', ')})에도 속한 채널이 있습니다. 팝업에는 먼저 찾은 그룹 하나만 보입니다.`);
    }
  }

  if (r.note) body.append(grEl('div', { class: 'item-reason' }, grEl('strong', {}, '메모: '), r.note));
  if (warnings.length) body.append(grEl('ul', { class: 'gr-warnings' }, warnings.map((w) => grEl('li', {}, w))));

  // ---- 동작 ----
  const actions = grEl('div', { class: 'item-actions' });
  if (pending) {
    const approveBtn = grEl('button', { class: 'btn btn-approve', disabled: r.t !== 'new' && !group }, '✅ 반영');
    const rejectBtn = grEl('button', { class: 'btn btn-reject' }, '❌ 거절');
    approveBtn.addEventListener('click', () => onApproveGroupReport(r, nameInput, approveBtn));
    rejectBtn.addEventListener('click', () => onRejectGroupReport(r, rejectBtn));
    actions.append(approveBtn, rejectBtn);
  }

  const when = r.ht ? `처리 ${getRelativeTime(r.ht)}` : null;
  return grEl(
    'div',
    { class: 'data-item gr-item', 'data-id': r.id },
    grEl(
      'div',
      { class: 'item-header' },
      grEl(
        'div',
        { class: 'item-info' },
        grEl('div', { class: 'item-title gr-title' }, grEl('span', { class: `gr-type ${type.cls}` }, type.text), grEl('span', {}, title)),
        grEl(
          'div',
          { class: 'item-meta' },
          grEl('span', {}, `📮 ${getRelativeTime(r.at)}`),
          grEl('span', { title: r.uid }, `👤 ${(r.uid || '').slice(0, 8)}…`),
          when ? grEl('span', {}, when) : null,
          grEl('span', { class: `status-badge ${status.cls}` }, status.text)
        )
      ),
      actions
    ),
    body
  );
}

async function onApproveGroupReport(report, nameInput, button) {
  const name = nameInput ? nameInput.value.trim() : undefined;
  if (nameInput && !name) {
    alert('그룹 이름을 입력해 주세요.');
    nameInput.focus();
    return;
  }
  const label = GROUP_REPORT_LABELS[report.t]?.text || report.t;
  if (!confirm(`이 제보(${label})를 그룹 목록에 반영할까요?`)) return;

  button.disabled = true;
  try {
    const result = await applyGroupReportAdmin(report.id, { name });
    console.log('그룹 제보 반영:', result);
    await Promise.all([loadGroupReports(), refreshGroupReportBadge()]);
  } catch (error) {
    console.error('그룹 제보 반영 실패:', error);
    alert('반영하지 못했습니다: ' + error.message);
    button.disabled = false;
  }
}

async function onRejectGroupReport(report, button) {
  if (!confirm('이 제보를 거절할까요?')) return;
  button.disabled = true;
  try {
    await rejectGroupReportAdmin(report.id);
    await Promise.all([loadGroupReports(), refreshGroupReportBadge()]);
  } catch (error) {
    console.error('그룹 제보 거절 실패:', error);
    alert('거절하지 못했습니다: ' + error.message);
    button.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('input[name="groupReportStatus"]').forEach((radio) => {
    radio.addEventListener('change', (e) => loadGroupReports(e.target.value));
  });
});
