// 치지직 채널 검색 — 팝업(제보 시트 / 채널 선택 화면)과 관리자 화면이 함께 쓴다.
//
// 치지직 웹 검색이 쓰는 비공식 API(/service/v1/search/channels)를 그대로 쓴다.
// 로그인 쿠키 없이 동작하고, 확장 페이지는 host_permissions 덕분에 CORS 제약이 없다.
// 비공식 API라 바뀔 수 있으므로 실패하면 URL/ID 직접 입력으로 안내한다.
//
// 의존: utils.js의 extractChannelId

const CHANNEL_SEARCH_ENDPOINT = 'https://api.chzzk.naver.com/service/v1/search/channels';
const CHANNEL_SEARCH_DEBOUNCE_MS = 300;
const channelSearchCache = new Map(); // `${keyword}::${size}` → Promise<Channel[]>

// ============================================================
// 입력 해석 / 채널 확인
// ============================================================

/** 치지직 URL 또는 채널 ID 문자열 → 채널 ID (형식만 검사) */
function parseChannelInput(raw) {
  const value = (raw || '').trim();
  if (!value) return null;
  if (value.includes('chzzk.naver.com')) return extractChannelId(value);
  return /^[a-zA-Z0-9]{8,}$/.test(value) ? value : null;
}

/**
 * 검색어가 아니라 URL/채널 ID로 봐야 하는 입력인가.
 * 채널 ID는 32자 16진수라 이름과 헷갈릴 일이 거의 없다.
 */
function looksLikeChannelRef(raw) {
  const value = (raw || '').trim();
  return value.includes('chzzk.naver.com') || /^[0-9a-f]{32}$/i.test(value);
}

/**
 * 채널이 실제로 존재하는지 API로 확인한다.
 * 잘못된 ID는 content.channelId가 null로 내려온다.
 * @returns {Promise<{id, name, imageUrl} | null>}
 */
async function resolveChannel(channelId) {
  try {
    const res = await fetch(`https://api.chzzk.naver.com/service/v1/channels/${channelId}`);
    if (!res.ok) return null;
    const data = await res.json();
    const c = data.content || {};
    const resolvedId = c.channelId || c.channel?.channelId;
    if (!resolvedId) return null;
    return {
      id: channelId,
      name: c.channelName || c.channel?.channelName || channelId,
      imageUrl: c.channelImageUrl || c.channel?.channelImageUrl || null,
    };
  } catch (error) {
    console.warn('채널 확인 실패:', channelId, error);
    return null;
  }
}

// ============================================================
// 검색
// ============================================================

/**
 * @typedef {{id: string, name: string, imageUrl: string|null, verified: boolean, followers: number, live: boolean}} SearchedChannel
 * @returns {Promise<SearchedChannel[]>}
 */
function searchChzzkChannels(keyword, { size = 6 } = {}) {
  const q = (keyword || '').trim();
  if (!q) return Promise.resolve([]);
  const key = `${q}::${size}`;
  if (channelSearchCache.has(key)) return channelSearchCache.get(key);

  const url = `${CHANNEL_SEARCH_ENDPOINT}?keyword=${encodeURIComponent(q)}&offset=0&size=${size}&withFirstChannelContent=false`;
  const promise = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`검색 실패 (${res.status})`);
      return res.json();
    })
    .then((json) =>
      (json.content?.data || [])
        .map((d) => d.channel)
        .filter((c) => c && c.channelId)
        .map((c) => ({
          id: c.channelId,
          name: c.channelName || c.channelId,
          imageUrl: c.channelImageUrl || null,
          verified: !!c.verifiedMark,
          followers: c.followerCount || 0,
          live: !!c.openLive,
        }))
    );

  channelSearchCache.set(key, promise);
  promise.catch(() => channelSearchCache.delete(key)); // 실패는 캐시하지 않는다
  return promise;
}

/** 12345 → "1.2만", 3400 → "3,400" */
function formatFollowerCount(n) {
  if (n >= 10000) {
    const man = n / 10000;
    return `${man >= 100 ? Math.round(man) : man.toFixed(1).replace(/\.0$/, '')}만`;
  }
  return n.toLocaleString('ko-KR');
}

// ============================================================
// 검색 결과 UI
// ============================================================

function csEl(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * 입력란에 채널 검색을 붙인다. 결과 목록은 anchor 바로 뒤에 블록으로 끼워 넣는다.
 *
 * - URL/채널 ID처럼 보이는 입력은 검색하지 않는다 (기존 직접 입력 흐름에 맡김)
 * - ↑↓로 고르고 Enter로 선택, 고른 게 없으면 첫 결과를 선택
 * - Esc는 결과 목록만 닫는다 (시트까지 닫히지 않게)
 *
 * @param {HTMLInputElement} input
 * @param {object} opts
 * @param {HTMLElement} [opts.anchor] 결과 목록을 넣을 기준 요소 (기본: input)
 * @param {(c: SearchedChannel) => void} opts.onPick
 * @param {(c: SearchedChannel) => string|null} [opts.disabledReason] 고를 수 없는 채널의 표시 문구
 * @param {string} [opts.title] 결과 목록 머리말
 * @param {number} [opts.size]
 * @param {(state: {query: string, count: number}) => void} [opts.onStateChange]
 */
function attachChannelSearch(input, opts) {
  const { onPick, disabledReason = () => null, title = '', size = 6, onStateChange } = opts;
  const anchor = opts.anchor || input;

  const panel = csEl('div', 'cs-panel');
  panel.hidden = true;
  const head = title ? csEl('div', 'cs-head', title) : null;
  const list = csEl('div', 'cs-list');
  list.setAttribute('role', 'listbox');
  const status = csEl('div', 'cs-status');
  status.hidden = true;
  if (head) panel.appendChild(head);
  panel.append(list, status);
  anchor.insertAdjacentElement('afterend', panel);

  let timer = null;
  let seq = 0;
  let results = [];
  let active = -1;
  let pickWhenReady = false;
  let lastQuery = '';

  const notify = () => onStateChange && onStateChange({ query: lastQuery, count: results.length });

  const close = () => {
    panel.hidden = true;
    results = [];
    active = -1;
    lastQuery = '';
    notify();
  };

  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.className = `cs-status ${kind}`.trim();
    status.hidden = !text;
  };

  const highlight = (index) => {
    active = index;
    [...list.children].forEach((row, i) => {
      row.classList.toggle('active', i === index);
      if (i === index) row.scrollIntoView({ block: 'nearest' });
    });
  };

  const pick = (index) => {
    const c = results[index];
    if (!c || disabledReason(c)) return false;
    onPick(c);
    input.value = '';
    close();
    return true;
  };

  /** 고른 항목 → 없으면 고를 수 있는 첫 결과 */
  const pickBest = () => {
    if (active >= 0 && pick(active)) return true;
    const first = results.findIndex((c) => !disabledReason(c));
    return first >= 0 ? pick(first) : false;
  };

  const render = () => {
    list.replaceChildren(
      ...results.map((c, i) => {
        const reason = disabledReason(c);
        const row = csEl('div', `cs-item ${reason ? 'disabled' : ''}`.trim());
        row.setAttribute('role', 'option');

        const avatar = csEl('span', `cs-avatar ${c.live ? 'is-live' : ''}`.trim());
        const img = csEl('img');
        img.alt = '';
        if (c.imageUrl) img.src = c.imageUrl;
        avatar.appendChild(img);

        const text = csEl('span', 'cs-text');
        const nameRow = csEl('span', 'cs-name-row');
        nameRow.appendChild(csEl('span', 'cs-name', c.name));
        if (c.verified) {
          const badge = csEl('span', 'cs-verified', '✓');
          badge.title = '파트너 스트리머';
          nameRow.appendChild(badge);
        }
        const meta = [`팔로워 ${formatFollowerCount(c.followers)}`];
        if (c.live) meta.push('방송 중');
        text.append(nameRow, csEl('span', 'cs-meta', meta.join(' · ')));

        row.append(avatar, text);
        if (reason) row.appendChild(csEl('span', 'cs-reason', reason));

        // mousedown에서 막아야 input blur보다 먼저 처리된다
        row.addEventListener('mousedown', (e) => {
          e.preventDefault();
          pick(i);
        });
        row.addEventListener('mousemove', () => {
          if (active !== i) highlight(i);
        });
        return row;
      })
    );
    active = -1;
  };

  const run = async (query) => {
    const mySeq = ++seq;
    lastQuery = query;
    panel.hidden = false;
    if (!results.length) setStatus('검색 중…');
    try {
      const found = await searchChzzkChannels(query, { size });
      if (mySeq !== seq) return;
      results = found;
      render();
      setStatus(found.length ? '' : `'${query}' 채널을 찾지 못했어요.`);
      notify();
      if (pickWhenReady) {
        pickWhenReady = false;
        pickBest();
      }
    } catch (error) {
      if (mySeq !== seq) return;
      console.warn('채널 검색 실패:', error);
      results = [];
      render();
      setStatus('지금은 검색할 수 없어요. 치지직 URL이나 채널 ID를 넣어 주세요.', 'error');
      pickWhenReady = false;
      notify();
    }
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    pickWhenReady = false;
    const q = input.value.trim();
    if (!q || looksLikeChannelRef(q)) {
      seq++;
      close();
      return;
    }
    timer = setTimeout(() => run(q), CHANNEL_SEARCH_DEBOUNCE_MS);
  });

  // 캡처 단계에서 먼저 받아, 검색 중일 때는 기존 Enter 처리(직접 입력 확인)를 막는다
  input.addEventListener(
    'keydown',
    (e) => {
      const q = input.value.trim();
      const searching = q && !looksLikeChannelRef(q);
      if (e.key === 'ArrowDown' && results.length) {
        e.preventDefault();
        highlight(Math.min(active + 1, results.length - 1));
      } else if (e.key === 'ArrowUp' && results.length) {
        e.preventDefault();
        highlight(Math.max(active - 1, 0));
      } else if (e.key === 'Enter' && searching) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (results.length && lastQuery === q) {
          pickBest();
        } else {
          // 아직 결과가 오지 않았으면 오는 대로 고른다
          pickWhenReady = true;
          clearTimeout(timer);
          run(q);
        }
      } else if (e.key === 'Escape' && !panel.hidden) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    },
    true
  );

  return {
    /** 지금 입력이 검색어인가 (URL/ID가 아닌가) */
    isSearching: () => {
      const q = input.value.trim();
      return !!q && !looksLikeChannelRef(q);
    },
    pickBest,
    close,
    /** 외부에서 disabled 판단이 바뀌었을 때 다시 그린다 */
    refresh: () => {
      if (results.length) render();
    },
  };
}
