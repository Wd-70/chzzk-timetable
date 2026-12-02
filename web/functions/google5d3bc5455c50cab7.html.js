// Google Search Console 소유 확인 파일 (크롬 웹 스토어 '공식 URL'용)
//
// 정적 파일로 두면 Cloudflare Pages가 `.html` 주소를 확장자 없는 주소로 308 리다이렉트해서
// 확인이 실패할 수 있다 → 이 주소 그대로 200으로 돌려준다. 내용은 Search Console이 준 파일 그대로.
export function onRequest() {
  return new Response('google-site-verification: google5d3bc5455c50cab7.html', {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}
