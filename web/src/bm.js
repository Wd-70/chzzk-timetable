// 치지직 시간표 북마클릿 본문 — 북마크에는 이 파일을 불러오는 짧은 코드만 넣는다 (휴대폰 크롬 북마크 주소는 2048자까지)
//
// 휴대폰 브라우저에서 보던 글(로그인한 화면 그대로) 위에서 실행돼, 본문 이미지 주소 · 제목 · 치지직 링크를 모아
// 웹앱 /#bm={v,u,t,i,c} 로 넘긴다. # 뒤라 서버로 가지 않는다. (받는 쪽: web/src/platform.js readBookmarkletHash)
// 다른 사이트 위에서 돌므로 전역을 만들지 않는다.

(function () {
  window.__cttBm = 1; // 불러오기 코드에 '본문이 돌기 시작했다'고 알린다 (안 알리면 8초 뒤 /share로)
  var cur = document.currentScript;
  var ORIGIN = cur && cur.src ? new URL(cur.src).origin : 'https://chzzk-timetable.pages.dev';

  var docs = [document];
  document.querySelectorAll('iframe').forEach(function (f) {
    try {
      if (f.contentDocument && f.contentDocument.body) docs.push(f.contentDocument);
    } catch (e) {}
  });
  // 글 본문 영역 (네이버 카페 · 블로그 스마트에디터, X 글). 못 찾으면 페이지 전체
  var SEL = '.se-main-container,.article_viewer,.ArticleContentBox,#postContent,.post_cont,#tbody,article';
  var roots = [];
  docs.forEach(function (d) {
    d.querySelectorAll(SEL).forEach(function (r) {
      if (!roots.some(function (x) { return x.contains(r); })) roots.push(r);
    });
  });
  if (!roots.length) docs.forEach(function (d) { roots.push(d.body); });

  var seen = {};
  var imgs = [];
  roots.forEach(function (r) {
    r.querySelectorAll('img').forEach(function (im) {
      var s = im.getAttribute('data-src') || im.getAttribute('data-lazy-src') || im.currentSrc || im.src || '';
      var u;
      try {
        u = new URL(s, im.baseURI);
      } catch (e) {
        return;
      }
      if (u.protocol !== 'https:') return;
      var h = u.hostname;
      var w = Math.max(im.naturalWidth || 0, im.width || 0);
      var ht = Math.max(im.naturalHeight || 0, im.height || 0);
      var known = /phinf\.pstatic\.net$/.test(h) || h === 'pbs.twimg.com';
      // 스티커 · 링크 미리보기 · 프로필 사진 · 아이콘은 뺀다
      if (/^(storep|dthumb|profile|blogpfthumb)-phinf\./.test(h) || /profile_images|emoji/.test(u.pathname)) return;
      if (h === 'pbs.twimg.com') {
        if (u.pathname.indexOf('/media/') !== 0) return;
        var fm = u.searchParams.get('format');
        u = new URL('https://pbs.twimg.com' + u.pathname + (fm && u.pathname.indexOf('.') < 0 ? '.' + fm : ''));
      }
      if (w && ht && w < 200 && ht < 200) return;
      if (!known && w < 300 && ht < 300) return;
      var key = u.origin + u.pathname;
      if (seen[key]) return;
      seen[key] = 1;
      imgs.push(u.toString());
    });
  });

  var ch = [];
  roots.forEach(function (r) {
    var txt = (r.innerText || '') + ' ' + [].map.call(r.querySelectorAll('a[href]'), function (a) { return a.href; }).join(' ');
    (txt.match(/chzzk\.naver\.com\/(?:live\/)?[0-9a-f]{32}/gi) || []).forEach(function (m) {
      var id = m.slice(-32).toLowerCase();
      if (ch.indexOf(id) < 0) ch.push(id);
    });
  });

  if (!imgs.length) {
    alert('[치지직 시간표] 이 페이지에서 시간표 이미지를 찾지 못했어요. 글이 다 열린 뒤 다시 눌러 주세요.');
    return;
  }
  // 제목: 본문이 있는 문서의 제목 (카페는 '글 제목 : 네이버 카페')
  var t = ((roots[0] && roots[0].ownerDocument.title) || document.title || '').replace(/\s*[:|]\s*네이버\s*카페\s*$/, '').trim().slice(0, 80);
  var data = { v: 1, u: location.href, t: t, i: imgs.slice(0, 20), c: ch.slice(0, 3) };
  location.href = ORIGIN + '/#bm=' + encodeURIComponent(JSON.stringify(data));
})();
