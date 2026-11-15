'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('../build.js');

function fixture(entries, media = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stayhub-'));
  fs.mkdirSync(path.join(root, 'entries')); fs.mkdirSync(path.join(root, 'media'));
  for (const [f, e] of Object.entries(entries)) fs.writeFileSync(path.join(root, 'entries', f), typeof e === 'string' ? e : JSON.stringify(e));
  for (const m of media) fs.writeFileSync(path.join(root, 'media', m), 'x');
  return root;
}
const L = 'https://link.coupang.com/a/abc';

test('TODO·빈 deeplink는 목록과 /go/에 없다', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A숙소', region: '남해안', deeplink: L, image: '001.jpg' }, '002.json': { no: '002', alias: 'B숙소', region: '제주', deeplink: 'TODO' }, '003.json': { no: '003', alias: 'C숙소', region: '제주', deeplink: '' } }, ['001.jpg']);
  const r = build(root);
  assert.deepStrictEqual(r.entries.map((e) => e.no), ['001']);
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  assert.ok(html.includes('[001] A숙소')); assert.ok(!html.includes('B숙소')); assert.ok(!html.includes('C숙소'));
  assert.ok(fs.existsSync(path.join(root, 'dist/go/001/index.html')));
  assert.ok(!fs.existsSync(path.join(root, 'dist/go/002')));
});

test('name 등 허용 외 필드는 출력하지 않는다', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A숙소', region: '남해안', deeplink: L, name: '비밀호텔이름', city: '통영시' } });
  build(root);
  for (const f of ['dist/index.html', 'dist/go/001/index.html']) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(!html.includes('비밀호텔이름')); assert.ok(!html.includes('통영시'));
  }
});

test('시·군·구 단위 region과 허용 외 도메인은 제외', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A', region: '통영시', deeplink: L }, '002.json': { no: '002', alias: 'B', region: '부산광역시', deeplink: L }, '003.json': { no: '003', alias: 'C', region: '제주', deeplink: 'https://evil.example/x' }, '004.json': { no: '004', alias: 'D', region: '제주', deeplink: 'javascript:alert(1)' } });
  const r = build(root);
  assert.deepStrictEqual(r.entries.map((e) => e.no), ['002']);
});

test('최신 번호가 위, 버튼 속성, 상대 경로, 외부 폰트 없음', () => {
  const root = fixture({ 'a.json': { no: '009', alias: 'A', region: '강원', deeplink: L }, 'b.json': { no: '010', alias: 'B', region: '강원', deeplink: L }, 'c.json': { no: '1000', alias: 'C', region: '강원', deeplink: L } });
  build(root);
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  assert.ok(html.indexOf('[1000]') < html.indexOf('[010]') && html.indexOf('[010]') < html.indexOf('[009]'));
  assert.ok(html.includes('target="_blank" rel="sponsored nofollow noopener"'));
  assert.ok(html.includes('쿠팡 파트너스 활동의 일환으로 일정 수수료를 제공받습니다'));
  assert.ok(!/fonts\.googleapis|@font-face/.test(html));
  assert.ok(!/(src|href)="\//.test(html), '루트 절대 경로 금지');
  assert.ok(!html.includes('googletagmanager'), 'GA4 기본 꺼짐');
  const go = fs.readFileSync(path.join(root, 'dist/go/010/index.html'), 'utf8');
  assert.ok(go.includes('http-equiv="refresh"') && go.includes('href="../../"'));
  // 이동 스크립트는 안내·수동 링크가 그려진 뒤(본문 끝)에 있어야 느린 인앱 브라우저에서 흰 화면이 아니다
  assert.ok(go.indexOf('location.replace') > go.indexOf('class="btn"'));
});

test('같은 입력이면 같은 출력', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A', region: '강원', deeplink: L } });
  build(root); const a = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  build(root); const b = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  assert.strictEqual(a, b);
});

test('GA4 ID를 넣으면 켜진다', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A', region: '강원', deeplink: L } });
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ga4MeasurementId: 'G-TEST1234' }));
  build(root);
  assert.ok(fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8').includes('gtag/js?id=G-TEST1234'));
});

test('상단 제목은 채널 이름 "오늘은 여기서", 안내는 영상 CTA(프로필 링크에서 번호 검색)와 맞춘다', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A숙소', region: '남해안', deeplink: L } });
  build(root);
  const html = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  assert.ok(html.includes('<title>오늘은 여기서</title>'));
  assert.ok(html.includes('<h1>오늘은 여기서</h1>'));
  assert.ok(html.includes('번호(예: 001)를 검색하세요'));
  assert.ok(html.indexOf('class="disc"') < html.indexOf('<h1>'), '광고 고지가 제목보다 먼저');
});

test('contactEmail이 있으면 /privacy/·/data-deletion/을 만들고, 목록 아래에 링크를 단다', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A', region: '강원', deeplink: L } });
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ga4MeasurementId: '', contactEmail: 'hello@example.com' }));
  build(root);
  const pv = fs.readFileSync(path.join(root, 'dist/privacy/index.html'), 'utf8');
  const dd = fs.readFileSync(path.join(root, 'dist/data-deletion/index.html'), 'utf8');
  for (const h of [pv, dd]) {
    assert.ok(h.includes('운영자: 오늘은 여기서')); assert.ok(h.includes('mailto:hello@example.com'));
    assert.ok(!/캐치|화이블|whible|catch/i.test(h), '다른 사업 이름 없음');
    assert.ok(!/(src|href)="\//.test(h), '루트 절대 경로 금지');
  }
  for (const k of ['댓글 ID', '댓글 내용', '작성자 계정 ID', 'DM 발송 기록', '보관', '삭제 요청']) assert.ok(pv.includes(k), k);
  assert.ok(pv.includes('댓글 내용과 사용자 이름은 저장하지 않습니다'));
  assert.ok(pv.includes('쿠키나 방문 분석 도구를 쓰지 않습니다'), 'GA4 꺼짐이면 그렇게 적는다');
  assert.ok(dd.includes('데이터 삭제 요청') && dd.includes('인스타그램 사용자 이름'));
  const idx = fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  assert.ok(idx.includes('href="privacy/"') && idx.includes('href="data-deletion/"'));
});

test('GA4를 켜면 개인정보처리방침도 분석 도구를 쓴다고 적는다', () => {
  const root = fixture({});
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ga4MeasurementId: 'G-TEST1234', contactEmail: 'hello@example.com' }));
  build(root);
  const pv = fs.readFileSync(path.join(root, 'dist/privacy/index.html'), 'utf8');
  assert.ok(pv.includes('Google 애널리틱스') && !pv.includes('쓰지 않습니다.</li>'));
});

test('contactEmail이 없으면 두 페이지와 링크를 만들지 않고, 형식이 틀리면 빌드 실패', () => {
  const root = fixture({ '001.json': { no: '001', alias: 'A', region: '강원', deeplink: L } });
  build(root);
  assert.ok(!fs.existsSync(path.join(root, 'dist/privacy')) && !fs.existsSync(path.join(root, 'dist/data-deletion')));
  assert.ok(!fs.readFileSync(path.join(root, 'dist/index.html'), 'utf8').includes('privacy/'));
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ contactEmail: '<전용 메일 주소>' }));
  assert.throws(() => build(root), /contactEmail 형식 오류/);
});

test('저장소 설정: 문의 메일이 들어 있어 실제 배포에 두 페이지가 생긴다', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config.json'), 'utf8'));
  assert.match(cfg.contactEmail, /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i);
});
