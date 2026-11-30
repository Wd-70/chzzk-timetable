// 시간표 이미지를 불러오지 못했을 때 보여줄 대체 화면 (팝업 / 관리자 화면 공용)
//
// 이미지를 다른 요소로 바꿔 끼우지 않고, 부모에 .img-broken을 붙여 img를 숨기고
// 바로 뒤에 대체 화면을 보여준다. 같은 img의 src를 바꿔 다시 불러오면(팝업의 시간표 전환,
// 관리자 URL 수정) 성공하는 순간 원래대로 돌아온다.
//
// 스타일은 image-fallback.css

const IMAGE_OFF_SVG =
  '<svg class="img-fallback-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M2 2l20 20"/><path d="M10.41 10.41a2 2 0 1 1-2.83-2.83"/><path d="M13.5 13.5 6 21"/><path d="M18 12l3 3"/>' +
  '<path d="M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.05-.22 1.41-.59"/><path d="M21 15V5a2 2 0 0 0-2-2H9"/></svg>';

/** 이미지 주소에서 보여줄 호스트 이름 (잘못된 주소면 빈 문자열) */
function imageHostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * 이미지가 깨지면 대체 화면을 보여준다.
 * @param {HTMLImageElement} img
 * @param {object} [opts]
 * @param {'fill'|'block'|'icon'} [opts.mode]
 *   fill  — 크기가 정해진 부모(position: relative)를 가득 채운다 (썸네일 카드)
 *   block — 16:10 블록으로 자리를 차지한다 (본문 큰 이미지)
 *   icon  — 아이콘만 (아주 작은 썸네일)
 * @param {string} [opts.title] 큰 글씨
 * @param {(url: string) => string} [opts.detail] 작은 글씨 (기본: 이미지 호스트)
 * @returns {HTMLImageElement}
 */
function guardTimetableImage(img, opts = {}) {
  const { mode = 'fill', title = '이미지를 불러올 수 없어요', detail = imageHostOf } = opts;

  const show = () => {
    const parent = img.parentElement;
    if (!parent || !img.getAttribute('src')) return;

    let fallback = img.nextElementSibling;
    if (!fallback || !fallback.classList.contains('img-fallback')) {
      fallback = document.createElement('div');
      fallback.className = `img-fallback img-fallback-${mode}`;
      fallback.setAttribute('role', 'img');
      fallback.innerHTML = IMAGE_OFF_SVG; // 고정 문자열 (사용자 데이터 없음)
      if (mode !== 'icon') {
        const t = document.createElement('span');
        t.className = 'img-fallback-title';
        const d = document.createElement('span');
        d.className = 'img-fallback-detail';
        fallback.append(t, d);
      }
      img.insertAdjacentElement('afterend', fallback);
    }

    const url = img.getAttribute('src');
    fallback.setAttribute('aria-label', title);
    fallback.title = `${title}\n${url}`;
    const t = fallback.querySelector('.img-fallback-title');
    const d = fallback.querySelector('.img-fallback-detail');
    if (t) t.textContent = title;
    if (d) {
      const text = detail ? detail(url) : '';
      d.textContent = text;
      d.hidden = !text;
    }
    parent.classList.add('img-broken');
  };

  img.addEventListener('error', show);
  img.addEventListener('load', () => img.parentElement?.classList.remove('img-broken'));

  // 이미 실패한 상태로 붙은 경우 (캐시된 실패 등)
  if (img.complete && img.getAttribute('src') && img.naturalWidth === 0) {
    queueMicrotask(show);
  }
  return img;
}
