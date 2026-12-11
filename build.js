#!/usr/bin/env node
// stay-hub 정적 빌드: entries/*.json + media/ → dist/
// 의존성 없음. 같은 입력이면 같은 출력(시각·난수 없음).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const DISCLOSURE = '쿠팡 파트너스 활동의 일환으로 일정 수수료를 제공받습니다';

// 렌더하는 필드는 이 다섯 개뿐이다. name 등 다른 필드는 읽지도 출력하지도 않는다.
const ALLOWED_DEEPLINK_HOSTS = ['link.coupang.com', 'www.coupang.com', 'coupang.com'];
// 제휴 종류(affiliate 칸, 없으면 coupang): 고지 문구와 허용 도메인이 다르다. none = 제휴 없는 링크(숙소 홈페이지·네이버 검색) - 광고 표시 없음.
// 도메인 목록은 viral-factory src/services/stayKr/linkProvider.js AFFILIATE_HOSTS와 같아야 한다.
const AFFILIATES = {
  coupang: { hosts: ALLOWED_DEEPLINK_HOSTS, disclosure: DISCLOSURE, rel: 'sponsored nofollow noopener' },
  agoda_cj: { hosts: ['www.anrdoezrs.net', 'www.jdoqocy.com', 'www.kqzyfj.com', 'www.dpbolvw.net', 'www.tkqlhce.com'], disclosure: '광고 · 제휴 링크로 예약하면 수수료를 받습니다', rel: 'sponsored nofollow noopener' },
  none: { hosts: null, disclosure: null, rel: 'nofollow noopener' },
};
const AFFILIATE_HOST_RE = /(^|\.)(coupang\.com|anrdoezrs\.net|jdoqocy\.com|kqzyfj\.com|dpbolvw\.net|tkqlhce\.com)$/;
const IMAGE_RE = /^[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i;
const NO_RE = /^\d{3,}$/;
// 지역은 광역·권역만. 시·군·구·읍·면·동으로 끝나면 세부 지역으로 보고 거절한다(광역시·특별시·도는 허용).
const REGION_DETAIL_RE = /(?<!광역|특별|특별자치)(시|군|구|읍|면|동|리)$/;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function loadConfig(root) {
  const f = path.join(root, 'config.json');
  const c = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  const ga = typeof c.ga4MeasurementId === 'string' ? c.ga4MeasurementId.trim() : '';
  if (ga && !/^G-[A-Z0-9]{4,}$/.test(ga)) throw new Error(`config.json ga4MeasurementId 형식 오류: ${ga}`);
  const mail = typeof c.contactEmail === 'string' ? c.contactEmail.trim() : '';
  if (mail && !/^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i.test(mail)) throw new Error(`config.json contactEmail 형식 오류: ${mail}`);
  return { ga4MeasurementId: ga, contactEmail: mail };
}

// 엔트리 하나를 검사한다. 렌더할 수 없으면 { skip: 이유 }.
function normalizeEntry(raw, file, mediaDir) {
  if (!raw || typeof raw !== 'object') return { skip: 'JSON 객체가 아님' };
  const no = String(raw.no ?? '').trim();
  const alias = String(raw.alias ?? '').trim();
  const region = String(raw.region ?? '').trim();
  const deeplink = String(raw.deeplink ?? '').trim();
  const image = String(raw.image ?? '').trim();
  if (!NO_RE.test(no)) return { skip: `no 형식 오류(${no})` };
  if (!deeplink || /^todo$/i.test(deeplink)) return { skip: 'deeplink 비어 있음/TODO' };
  let u;
  try { u = new URL(deeplink); } catch { return { skip: 'deeplink URL 아님' }; }
  const affiliate = String(raw.affiliate ?? 'coupang').trim(); const aff = Object.hasOwn(AFFILIATES, affiliate) ? AFFILIATES[affiliate] : null;
  if (!aff) return { skip: `affiliate 모르는 값(${affiliate})` };
  if (aff.hosts ? u.protocol !== 'https:' || !aff.hosts.includes(u.hostname) : !['https:', 'http:'].includes(u.protocol)) return { skip: `deeplink 허용 도메인 아님(${u.hostname})` };
  if (!aff.hosts && AFFILIATE_HOST_RE.test(u.hostname)) return { skip: `제휴 링크인데 affiliate가 none(${u.hostname}) - 광고 표시가 빠진다` };
  if (!alias) return { skip: 'alias 비어 있음' };
  if (!region) return { skip: 'region 비어 있음' };
  if (REGION_DETAIL_RE.test(region)) return { skip: `region이 시·군·구 단위로 보임(${region})` };
  let img = null;
  if (image) {
    if (!IMAGE_RE.test(image)) return { skip: `image 파일명 오류(${image})` };
    if (fs.existsSync(path.join(mediaDir, image))) img = image;
    else console.warn(`  경고 ${file}: media/${image} 없음 - 이미지 없이 렌더`);
  }
  return { entry: { no, alias, region, deeplink: u.href, image: img, affiliate, ...(raw.photo_source === 'tourapi' ? { photoSource: '사진 출처: 한국관광공사' } : {}) } };
}

function loadEntries(root) {
  const dir = path.join(root, 'entries');
  const mediaDir = path.join(root, 'media');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  const entries = []; const skipped = []; const seen = new Set();
  for (const f of files) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { skipped.push({ file: f, reason: `JSON 파싱 실패: ${e.message}` }); continue; }
    const r = normalizeEntry(raw, f, mediaDir);
    if (r.skip) { skipped.push({ file: f, reason: r.skip }); continue; }
    if (seen.has(r.entry.no)) { skipped.push({ file: f, reason: `no 중복(${r.entry.no})` }); continue; }
    seen.add(r.entry.no); entries.push(r.entry);
  }
  // 최신 번호가 위
  entries.sort((a, b) => (b.no.length - a.no.length) || (b.no < a.no ? -1 : b.no > a.no ? 1 : 0));
  return { entries, skipped };
}

const CSS = `*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;font-family:system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;background:#f4f4f5;color:#18181b}
.top{position:sticky;top:0;z-index:10;background:#fff;border-bottom:1px solid #e4e4e7}
.disc{margin:0;padding:6px 12px;font-size:12px;line-height:1.4;background:#18181b;color:#fff;text-align:center}
.brand{margin:0;padding:10px 12px 0;text-align:center}.brand h1{margin:0;font-size:20px;line-height:1.3}.brand p{margin:2px 0 0;font-size:13px;color:#52525b}
.sw{padding:8px 12px}.sw input{width:100%;font-size:16px;padding:10px 12px;border:1px solid #d4d4d8;border-radius:10px;background:#fafafa;outline:none}.sw input:focus{border-color:#2563eb;background:#fff}
main{max-width:520px;margin:0 auto;padding:12px}.card{background:#fff;border-radius:14px;overflow:hidden;margin:0 0 14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.ph{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#e4e4e7}.body{padding:12px 14px 14px}
h2{margin:0;font-size:17px;line-height:1.35}.rg{margin:4px 0 12px;font-size:13px;color:#71717a}
.btn{display:block;text-align:center;padding:13px;border-radius:10px;background:#2563eb;color:#fff;font-weight:700;text-decoration:none;font-size:15px}
.empty{text-align:center;color:#71717a;padding:40px 0;font-size:14px}[hidden]{display:none!important}
.foot{text-align:center;font-size:12px;color:#71717a;padding:8px 0 24px}.foot a{color:#52525b}
.doc{background:#fff;border-radius:14px;padding:18px 18px 8px;box-shadow:0 1px 3px rgba(0,0,0,.08);font-size:14px;line-height:1.65}.doc h1{margin:0 0 4px;font-size:20px}.doc h2{margin:20px 0 6px;font-size:16px}.doc p,.doc li{margin:0 0 8px}.doc ul{padding-left:20px;margin:0 0 8px}.doc .rg{margin:0 0 12px}`;

function gaSnippet(id) {
  if (!id) return '';
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(id)}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${esc(id)}');</script>`;
}

function renderIndex(entries, cfg) {
  const cards = entries.map((e, i) => {
    const title = `[${e.no}] ${e.alias}`;
    const img = e.image
      ? `<img class="ph" src="media/${esc(e.image)}" alt="${esc(title)}" width="520" height="390" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`
      : '<div class="ph" role="img" aria-label="이미지 준비 중"></div>';
    return `<article class="card" data-no="${esc(e.no)}" data-k="${esc((e.no + ' ' + e.alias).toLowerCase().replace(/\s+/g, ''))}">${img}<div class="body"><h2>${esc(title)}</h2><p class="rg">${esc(e.region)}</p><a class="btn" href="${esc(e.deeplink)}" target="_blank" rel="${AFFILIATES[e.affiliate].rel}" data-no="${esc(e.no)}">${e.affiliate === 'none' ? '숙소 정보 보기' : '예약 확인하기'}</a>${e.photoSource ? `<p class="rg" style="margin:8px 0 0">${esc(e.photoSource)}</p>` : ''}${e.affiliate === 'agoda_cj' ? `<p class="rg" style="margin:8px 0 0">${esc(AFFILIATES.agoda_cj.disclosure)}</p>` : ''}</div></article>`;
  }).join('\n');
  const js = `(function(){var q=document.getElementById('q'),cs=[].slice.call(document.querySelectorAll('.card')),em=document.getElementById('empty');
function f(){var v=q.value.toLowerCase().replace(/\\s+/g,''),n=0;var d=/^\\d+$/.test(v)?String(parseInt(v,10)):null;
cs.forEach(function(c){var ok=!v||c.getAttribute('data-k').indexOf(v)>-1||(d!==null&&String(parseInt(c.getAttribute('data-no'),10))===d);c.hidden=!ok;if(ok)n++});em.hidden=n>0}
q.addEventListener('input',f);q.addEventListener('compositionend',f);
var h=location.hash.slice(1);if(h){q.value=decodeURIComponent(h);f()}
${cfg.ga4MeasurementId ? "document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a.btn');if(a&&window.gtag)gtag('event','deeplink_click',{entry_no:a.getAttribute('data-no'),transport_type:'beacon'})});" : ''}})();`;
  // 위 고지: 목록에 있는 제휴 종류만. 제휴 링크가 하나도 없으면 고지도 없다.
  const kinds = Object.keys(AFFILIATES).filter((k) => AFFILIATES[k].disclosure && entries.some((e) => e.affiliate === k));
  const disc = (kinds.length ? kinds : entries.length ? [] : ['coupang']).map((k) => `<p class="disc">${AFFILIATES[k].disclosure}</p>`).join('');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>오늘은 여기서</title><meta name="description" content="오늘은 여기서 - 영상에 나온 숙소 예약 링크 모음"><style>${CSS}</style>${gaSnippet(cfg.ga4MeasurementId)}</head>
<body><header class="top">${disc}<div class="brand"><h1>오늘은 여기서</h1><p>영상 속 번호(예: 001)를 검색하세요</p></div><div class="sw"><input id="q" type="search" inputmode="search" placeholder="번호(001) 또는 이름으로 찾기" aria-label="숙소 검색" autocomplete="off"></div></header>
<main>${cards}
<p id="empty" class="empty"${entries.length ? ' hidden' : ''}>찾는 숙소가 없습니다. 번호를 다시 확인해 주세요.</p>${cfg.contactEmail ? '\n<p class="foot"><a href="privacy/">개인정보처리방침</a> · <a href="data-deletion/">데이터 삭제 안내</a></p>' : ''}</main>
<script>${js}</script></body></html>
`;
}

// ---- 개인정보처리방침·데이터 삭제 안내(Meta 앱 라이브 전환용) ----
// 적는 내용은 실제 처리와 같아야 한다(viral-factory scripts/stay/ig/igRunner.js privateReplies: 댓글은 판정에만 읽고, 발송 기록만 남긴다).
// 처리가 바뀌면 이 글도 같이 고친다. contactEmail이 없으면 두 페이지를 만들지 않는다(빈 문의처를 공개하지 않는다).
const OPERATOR = '오늘은 여기서';
const IG_HANDLE = 'oneul.yeogiseo';
const LEGAL_EFFECTIVE = '2026년 11월 15일';
function legalPage(title, bodyHtml) {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - ${esc(OPERATOR)}</title><style>${CSS}</style></head>
<body><main><article class="doc"><h1>${esc(title)}</h1><p class="rg">운영자: ${esc(OPERATOR)} · 시행일: ${esc(LEGAL_EFFECTIVE)}</p>
${bodyHtml}
</article><p class="foot"><a href="../">숙소 목록</a> · <a href="../privacy/">개인정보처리방침</a> · <a href="../data-deletion/">데이터 삭제 안내</a></p></main></body></html>
`;
}
function renderPrivacy(cfg) {
  const mail = esc(cfg.contactEmail);
  const site = cfg.ga4MeasurementId
    ? '<li>이 웹사이트는 방문 통계를 위해 Google 애널리틱스를 씁니다(방문 페이지, 예약 버튼 클릭 등). 이름·연락처는 수집하지 않습니다.</li>'
    : '<li>이 웹사이트는 쿠키나 방문 분석 도구를 쓰지 않습니다.</li>';
  return legalPage('개인정보처리방침', `<p>${esc(OPERATOR)}(인스타그램 @${IG_HANDLE})는 인스타그램 게시물에 남긴 댓글에 숙소 링크를 DM으로 보내 드리는 기능과 이 웹사이트를 운영합니다. 이 방침은 그 과정에서 처리하는 정보를 설명합니다.</p>
<h2>1. 처리하는 정보와 목적</h2>
<ul>
<li><b>댓글 정보</b>(인스타그램이 제공): 댓글 ID, 댓글 내용, 작성 시각, 작성자 계정 ID와 사용자 이름. 댓글에 영상 번호(예: 001)가 있는지, 욕설·스팸인지, 같은 분께 이미 보냈는지 판단하는 데만 씁니다. <b>댓글 내용과 사용자 이름은 저장하지 않습니다.</b></li>
<li><b>DM 발송 기록</b>: 댓글 ID, 작성자 계정 ID를 되돌릴 수 없게 바꾼 값(해시), 발송 시각, 발송 결과(성공·실패와 실패 사유), 인스타그램이 돌려준 메시지 ID. 같은 댓글이나 같은 분께 두 번 보내지 않으려고 남깁니다.</li>
<li><b>보내는 DM</b>: 숙소 링크와, 제휴 링크일 때의 광고 표시 문구뿐입니다. 받은 DM 답장은 읽거나 저장하지 않습니다.</li>
${site}
</ul>
<p>이름, 전화번호, 이메일, 위치, 결제 정보는 수집하지 않습니다. 숙소 링크를 눌러 이동한 사이트(쿠팡, 숙소 홈페이지 등)에서의 정보 처리는 그 사이트의 방침을 따릅니다.</p>
<h2>2. 보관 장소와 기간</h2>
<p>DM 발송 기록은 Google Cloud 저장소에 보관합니다. 중복 발송을 막기 위해 이 기능을 운영하는 동안 보관하며, 기능을 끝내거나 삭제 요청을 받으면 지웁니다.</p>
<h2>3. 다른 곳에 제공하는지</h2>
<p>정보를 팔거나 다른 사람에게 제공하지 않습니다. 처리에는 다음 서비스를 씁니다: Meta(인스타그램 API - 댓글 읽기와 DM 발송), Google Cloud(기록 보관), GitHub Pages(이 웹사이트 호스팅).</p>
<h2>4. 삭제 요청</h2>
<p>기록 삭제를 원하시면 <a href="../data-deletion/">데이터 삭제 안내</a>를 봐 주세요.</p>
<h2>5. 문의</h2>
<p>이메일: <a href="mailto:${mail}">${mail}</a></p>
<p>이 방침이 바뀌면 이 페이지에 시행일과 함께 올립니다.</p>`);
}
function renderDataDeletion(cfg) {
  const mail = esc(cfg.contactEmail);
  return legalPage('데이터 삭제 안내', `<p>${esc(OPERATOR)}(인스타그램 @${IG_HANDLE})가 보관하는 정보는 댓글에 숙소 링크 DM을 보낸 <b>발송 기록</b>뿐입니다(댓글 ID, 계정 ID를 바꾼 해시값, 발송 시각·결과, 메시지 ID). 댓글 내용과 사용자 이름은 저장하지 않습니다. 자세한 내용은 <a href="../privacy/">개인정보처리방침</a>에 있습니다.</p>
<h2>삭제 요청 방법</h2>
<ul>
<li><a href="mailto:${mail}?subject=%EB%8D%B0%EC%9D%B4%ED%84%B0%20%EC%82%AD%EC%A0%9C%20%EC%9A%94%EC%B2%AD">${mail}</a>로 제목을 "데이터 삭제 요청"으로 메일을 보내 주세요.</li>
<li>본문에 <b>인스타그램 사용자 이름</b>과 <b>댓글을 남긴 게시물</b>(영상 번호 또는 게시물 링크)을 적어 주세요. 그 정보로 기록을 찾습니다.</li>
<li>받은 날부터 7일 안에 기록을 지우고, 지운 결과를 메일로 알려 드립니다.</li>
</ul>
<h2>앞으로 DM을 받지 않으려면</h2>
<p>인스타그램에서 남긴 댓글을 지우면 그 댓글로는 DM이 가지 않습니다. 이미 남은 발송 기록까지 지우려면 위 방법으로 요청해 주세요.</p>`);
}

function renderGo(e) {
  const href = esc(e.deeplink);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer-when-downgrade"><title>[${esc(e.no)}] ${esc(e.alias)}</title><meta http-equiv="refresh" content="0;url=${href}"><style>${CSS}</style></head>
<body>${AFFILIATES[e.affiliate].disclosure ? `<header class="top"><p class="disc">${AFFILIATES[e.affiliate].disclosure}</p></header>` : ''}<main><div class="card"><div class="body"><h2>[${esc(e.no)}] ${esc(e.alias)}</h2><p class="rg">${e.affiliate === 'none' ? '숙소 정보' : '예약'} 페이지로 이동하고 있습니다.</p><a class="btn" href="${href}" rel="${AFFILIATES[e.affiliate].rel}">이동하지 않으면 여기를 누르세요</a><p class="rg" style="margin-top:12px;text-align:center"><a href="../../">숙소 목록 보기</a></p></div></div></main><script>location.replace(${JSON.stringify(e.deeplink).replace(/</g, '\\u003c')})</script></body></html>
`;
}

function build(root = ROOT, out = path.join(root, 'dist')) {
  const cfg = loadConfig(root);
  const { entries, skipped } = loadEntries(root);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'media'), { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), renderIndex(entries, cfg));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  if (cfg.contactEmail) {
    for (const [dir, html] of [['privacy', renderPrivacy(cfg)], ['data-deletion', renderDataDeletion(cfg)]]) {
      fs.mkdirSync(path.join(out, dir), { recursive: true });
      fs.writeFileSync(path.join(out, dir, 'index.html'), html);
    }
  } else console.warn('  경고 config.json contactEmail 없음 - 개인정보처리방침·데이터 삭제 페이지를 만들지 않음');
  for (const e of entries) {
    if (e.image) fs.copyFileSync(path.join(root, 'media', e.image), path.join(out, 'media', e.image));
    fs.mkdirSync(path.join(out, 'go', e.no), { recursive: true });
    fs.writeFileSync(path.join(out, 'go', e.no, 'index.html'), renderGo(e));
  }
  return { entries, skipped };
}

if (require.main === module) {
  const { entries, skipped } = build();
  console.log(`렌더 ${entries.length}건: ${entries.map((e) => e.no).join(', ') || '-'}`);
  for (const s of skipped) console.log(`  제외 ${s.file}: ${s.reason}`);
}

module.exports = { build, normalizeEntry, loadEntries, renderIndex, renderGo, renderPrivacy, renderDataDeletion, DISCLOSURE };
