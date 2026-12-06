// ==UserScript==
// @name         아카라이브 만화 뷰어
// @namespace    arca-gallery.local
// @version      2.4.0
// @description  게시글을 선택하면 본문 사진과 영상을 한 장씩 가로로 넘겨 봅니다.
// @match        https://arca.live/*
// @match        https://www.arca.live/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  const pixiv = location.origin === 'https://appassets.androidplatform.net';
  if (window.top !== window.self || (!pixiv && !['https://arca.live', 'https://www.arca.live'].includes(location.origin))) return;
  if (window.__arcaGalleryAndroidLoaded) return;
  window.__arcaGalleryAndroidLoaded = true;

  const postPath = /^\/b\/[^/]+\/\d+\/?$/;
  const stateKey = '__arcaMediaReader';
  // Saved choice from the gallery menu: open posts as regular arca.live articles instead of the gallery.
  const articleModeKey = 'arcaGallery.articleMode';
  function articleMode() {
    try { return localStorage.getItem(articleModeKey) === 'true'; } catch { return false; }
  }
  function setArticleMode(on) {
    try { localStorage.setItem(articleModeKey, String(on)); } catch {}
  }
  const bodyOf = doc => doc.querySelector('.article-content') ||
    doc.querySelector('.article-body .fr-view, .article-body');
  let reader;
  const videoPreviews = new Map();

  function dropPreview(item) {
    const video = videoPreviews.get(item);
    if (!video) return;
    videoPreviews.delete(item);
    video.removeAttribute('src');
    video.load();
  }

  function prepareVideo(item) {
    if (!item || videoPreviews.has(item)) return;
    if (videoPreviews.size >= 2) dropPreview(videoPreviews.keys().next().value);
    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = true;
    video.preload = 'metadata';
    videoPreviews.set(item, video);
    video.src = item.urls[0];
  }

  function prepare(item) {
    const img = new Image();
    img.fetchPriority = 'low';
    item.preview = img;
    img.src = item.urls[0];
    return img;
  }

  function smallUrl(source) {
    const url = new URL('https://wsrv.nl/');
    url.search = new URLSearchParams({url:source, w:'480', output:'webp', q:'75'});
    return url.href;
  }

  function prepareSmall(item) {
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.fetchPriority = 'low';
    item.small = img;
    img.src = item.previewUrl || smallUrl(item.urls[0]);
    return img;
  }

  function urlOf(value, base) {
    if (!value?.trim()) return null;
    try {
      const url = new URL(value, base);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch { return null; }
  }

  function originalOnly(urls, el) {
    const first = new URL(urls[0]);
    if (first.protocol !== 'https:' || !/^(?:ac(?:-o)?\.arca\.live|media\.arca\.live|ac(?:-o)?\.namu\.la)$/.test(first.hostname)) return false;
    if (!/\.(?:jpe?g|png|webp|avif)$/i.test(first.pathname) || el.closest('picture') || el.hasAttribute('srcset') || el.hasAttribute('data-srcset')) return false;
    if (['gif','apng'].includes(el.dataset.orig?.toLowerCase())) return false;
    const declared = urlOf(el.dataset.originalurl || el.dataset.original, first)?.href;
    return first.hostname.startsWith('ac-o.') || first.searchParams.get('type') === 'orig' ||
      declared === first.href || (first.hostname === 'media.arca.live' && urls.length === 1 && !first.search);
  }

  function collect(article, base, publicPost = false) {
    const items = [];
    for (const el of article.querySelectorAll('img, video, iframe')) {
      if (el.closest('.arca-emoticon, .emoticon, .comment-list, .article-footer, [hidden]')) continue;
      const kind = el.localName;
      const sources = ['data-src', 'data-lazy-src', 'src'].map(key => el.getAttribute(key));
      if (kind === 'video') {
        for (const child of el.querySelectorAll('source')) {
          sources.push(child.getAttribute('data-src'), child.getAttribute('src'));
        }
      }
      if (kind === 'img') {
        const picture = [...(el.closest('picture')?.querySelectorAll('source[srcset]') || [])]
          .find(source => !source.media || matchMedia(source.media).matches);
        const srcset = el.getAttribute('data-srcset') || el.getAttribute('srcset') ||
          picture?.getAttribute('srcset');
        const density = window.devicePixelRatio || 1;
        const candidates = (srcset || '').split(',').map(s => s.trim().match(/^(\S+)\s+([\d.]+)(w|x)$/))
          .filter(Boolean).map(([,url,n,unit]) => ({url, pixels: Number(n) * (unit === 'x' ? innerWidth : 1)}))
          .sort((a,b) => a.pixels - b.pixels);
        const fit = candidates.find(c => c.pixels >= innerWidth * density);
        if (fit) sources.unshift(fit.url);
        sources.push(el.currentSrc, el.getAttribute('data-originalurl'), el.getAttribute('data-original'));
        if (candidates.length) sources.push(candidates[candidates.length - 1].url);
      }
      const urls = [...new Set(sources.map(s => urlOf(s, base)?.href).filter(Boolean))];
      if (!urls.length) continue;
      if (kind === 'iframe') {
        const url = new URL(urls[0]);
        const youtube = /^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(url.hostname) && url.pathname.startsWith('/embed/');
        const vimeo = url.hostname === 'player.vimeo.com' && url.pathname.startsWith('/video/');
        if (!youtube && !vimeo) continue;
      }
      const original = el.getAttribute('data-originalurl') || el.getAttribute('data-original');
      const download = kind === 'iframe' ? null : (kind === 'img' && urlOf(original, base)?.href) || urls[0];
      items.push({kind, urls, animated:/^(gif|apng)$/i.test(el.dataset.orig || ""), download, proxyEligible: publicPost && kind === 'img' && originalOnly(urls, el),
        alt: el.getAttribute('alt') || '', loop: el.hasAttribute('loop') || el.dataset.orig === 'gif',
        muted: el.hasAttribute('muted') || el.dataset.orig === 'gif', poster: urlOf(el.getAttribute('poster'), base)?.href});
    }
    return items;
  }

  const css = `
    :host { all:initial; color-scheme:dark }
    dialog { position:fixed; inset:0; width:100%; height:100%; max-width:none; max-height:none;
      box-sizing:border-box; margin:0; padding:0; border:0; background:#090a0b; color:#fafafa;
      font:15px/1.4 system-ui,sans-serif; overscroll-behavior:contain; overflow:hidden }
    dialog[open] { display:block }
    dialog::backdrop { background:#090a0b }
    main { position:absolute; inset:0; display:grid; place-items:center }
    .pages { position:absolute; inset:0; display:flex; overflow-x:auto; overflow-y:hidden;
      scroll-snap-type:x mandatory; overscroll-behavior:contain; scrollbar-width:none; direction:ltr }
    .pages::-webkit-scrollbar { display:none }
    section { position:relative; flex:0 0 100%; min-width:0; height:100%; display:grid; place-items:center;
      scroll-snap-align:center; scroll-snap-stop:always; overflow:hidden; touch-action:pan-x }
    section > button { margin-top:12px }
    section.loading::after { content:''; position:absolute; left:50%; top:50%; width:34px; height:34px; margin:-17px;
      border:3px solid #ffffff26; border-top-color:#c9d1ff; border-radius:50%; animation:spin .8s linear infinite; pointer-events:none }
    @keyframes spin { to { transform:rotate(360deg) } }
    img,video,canvas { display:block; width:100%; height:100%; min-height:0; min-width:0; object-fit:contain }
    .pending-preview { position:absolute; inset:0 }
    .animation { position:relative; width:100%; height:100%; min-width:0; min-height:0 }
    .animation img,.animation canvas { position:absolute; inset:0 }
    .animation button { position:absolute; bottom:90px; left:12px; background:#181923dd; z-index:2 }
    .animation p { position:absolute; top:55%; left:5%; right:5%; text-align:center; background:#181923dd }
    iframe { border:0; width:100%; height:100%; max-height:56.25vw }
    button { font:inherit; color:inherit; background:transparent; border:0; padding:0 12px;
      min-width:44px; min-height:44px; cursor:pointer; border-radius:10px; -webkit-tap-highlight-color:transparent }
    button:disabled { opacity:.3; cursor:default }
    button:focus-visible { outline:2px solid #ddd; outline-offset:-3px }
    button:active:not(:disabled) { background:#ffffff1a }

    /* Bars float over the page so hiding them never resizes the reading area. */
    .top, footer { position:absolute; left:0; right:0; z-index:4; transition:transform .2s ease, opacity .2s ease }
    .top { top:0; display:flex; align-items:center; gap:4px; min-height:52px; box-sizing:border-box;
      padding:max(4px,env(safe-area-inset-top)) max(8px,env(safe-area-inset-right)) 12px max(4px,env(safe-area-inset-left));
      background:linear-gradient(#000000d9 55%,#0000) }
    .top button { flex:none; font-size:15px; padding:0 10px; white-space:nowrap }
    .top h1 { flex:1; min-width:0; margin:0; font-size:15px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
    footer { bottom:0; display:flex; flex-direction:column; gap:2px; box-sizing:border-box;
      padding:14px max(12px,env(safe-area-inset-right)) max(6px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));
      background:linear-gradient(#0000,#000000e0 40%); color:#e3e5e8 }
    .bar { display:grid; grid-template-columns:1fr auto 1fr; align-items:center }
    .bar .menu { justify-self:start; font-size:20px } .bar .grid-button { justify-self:end; font-size:20px }
    nav { display:flex; align-items:center; gap:4px } nav button { font-size:26px }
    output { display:inline-block; min-width:64px; text-align:center; font-size:14px; font-variant-numeric:tabular-nums }
    .jump { padding:0 4px; border-radius:16px; background:#ffffff14 }
    .slider { width:100%; height:28px; margin:0; accent-color:#a6b5ff }
    dialog.bare .top { transform:translateY(-100%); opacity:0 }
    dialog.bare footer { transform:translateY(100%); opacity:0 }
    .mini { position:absolute; z-index:3; right:max(10px,env(safe-area-inset-right)); bottom:max(10px,env(safe-area-inset-bottom));
      padding:2px 8px; border-radius:10px; background:#000a; color:#d7d9dc; font-size:12px; font-variant-numeric:tabular-nums;
      opacity:0; transition:opacity .2s; pointer-events:none }
    dialog.bare .mini:not(:empty) { opacity:1 }

    .status { z-index:1; margin:16px; display:flex; flex-direction:column; align-items:center; gap:12px; text-align:center; color:#d7d9dc }
    .status.busy::before { content:''; width:34px; height:34px; border:3px solid #ffffff26; border-top-color:#c9d1ff;
      border-radius:50%; animation:spin .8s linear infinite }
    .status a { display:block; margin:4px; color:#fff }
    .status button { background:#ffffff1a }

    .scrim { position:absolute; inset:0; z-index:5; background:#0008 }
    .sheet { position:absolute; left:0; right:0; bottom:0; z-index:6; box-sizing:border-box; max-height:85%;
      display:flex; flex-direction:column; background:#1d1f24; border-radius:18px 18px 0 0; box-shadow:0 -6px 24px #0009;
      padding:0 max(12px,env(safe-area-inset-right)) max(12px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));
      animation:rise .18s ease-out }
    @keyframes rise { from { transform:translateY(40px); opacity:0 } }
    .grab { flex:none; align-self:stretch; height:22px; display:grid; place-items:center; touch-action:none; cursor:grab }
    .grab::before { content:''; width:40px; height:4px; border-radius:2px; background:#ffffff40 }
    .options { overflow:auto; overscroll-behavior:contain }
    .actions { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; padding:4px 0 10px; border-bottom:1px solid #ffffff14 }
    .actions button { position:relative; display:flex; flex-direction:column; align-items:center; gap:6px; padding:10px 2px; font-size:12px; color:#d7d9dc; background:#ffffff0d }
    .actions button[aria-pressed] { box-shadow:inset 0 0 0 1px #ffffff26 }
    .actions button[aria-pressed=true] { background:#a6b5ff2e; box-shadow:inset 0 0 0 1.5px #a6b5ff; color:#fff }
    .actions button[aria-pressed]::after { content:''; position:absolute; top:6px; right:6px; width:14px; height:14px; box-sizing:border-box;
      border:1.5px solid #ffffff66; border-radius:4px }
    .actions button[aria-pressed=true]::after { content:'✓'; border-color:#a6b5ff; background:#a6b5ff; color:#11131a;
      font-size:11px; line-height:11px; font-weight:700; text-align:center }
    .actions svg { width:24px; height:24px; fill:none; stroke:#c9d1ff; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round }
    .options h2 { margin:14px 4px 4px; font-size:13px; font-weight:600; color:#9aa0aa }
    .field, .switch { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:48px; padding:0 4px }
    .seg { display:flex; padding:3px; border-radius:12px; background:#ffffff12 }
    .seg button { min-height:34px; padding:0 12px; border-radius:9px; font-size:14px; color:#c3c7ce }
    .seg button[aria-pressed=true] { background:#a6b5ff; color:#11131a; font-weight:600 }
    .switch input { appearance:none; -webkit-appearance:none; flex:none; position:relative; width:44px; height:26px; margin:0;
      border-radius:13px; background:#4a4d55; transition:background .15s; cursor:pointer }
    .switch input::before { content:''; position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%;
      background:#fff; transition:transform .15s }
    .switch input:checked { background:#7f8fff } .switch input:checked::before { transform:translateX(18px) }
    .switch input:disabled { opacity:.35 } .switch:has(input:disabled) { color:#ffffff66 }
    .switch input:focus-visible { outline:2px solid #ddd; outline-offset:2px }

    .overview { height:60% } .overview.full { height:100%; max-height:100%; border-radius:0 }
    .overview header { flex:none; display:flex; align-items:center; gap:4px; padding:0 0 8px }
    .overview header b { flex:1; padding-left:4px; font-size:14px; color:#c3c7ce }
    .overview header button { font-size:14px; background:#ffffff12; min-height:36px }
    .thumbs { flex:1; min-height:0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); grid-auto-rows:max-content;
      align-content:start; gap:6px; overflow:auto; overscroll-behavior:contain }
    .thumbs button { position:relative; aspect-ratio:3/4; padding:0; border-radius:8px; background:#32343a; overflow:hidden }
    .thumbs [aria-current=true] { outline:3px solid #a6b5ff; outline-offset:-3px }
    .thumbs img,.thumbs video { object-fit:cover; pointer-events:none }
    .thumbs b { position:absolute; right:5px; bottom:5px; background:#181923dd; color:#fff; border-radius:7px; padding:2px 6px; font-size:12px }

    .panel { position:absolute; z-index:6; padding:8px; background:#24262b; border-radius:12px; box-shadow:0 4px 18px #0008 }
    form.panel { left:50%; top:18%; transform:translateX(-50%); white-space:nowrap }
    form.panel label { padding:12px 8px } form input { font:inherit; font-size:16px; width:5em; padding:8px }

    .end { position:absolute; inset:0; z-index:7; display:grid; place-items:center; background:#000b; padding:24px }
    .end .card { width:min(320px,100%); box-sizing:border-box; padding:22px 18px 16px; border-radius:18px; background:#1d1f24;
      text-align:center; display:flex; flex-direction:column; gap:8px; animation:rise .18s ease-out }
    .end b { font-size:18px } .end p { margin:0 0 8px; color:#9aa0aa; font-size:14px }
    .end button { background:#ffffff12 } .end .end-list { background:#a6b5ff; color:#11131a; font-weight:600 }

    .hint { position:absolute; inset:0; z-index:3; display:flex; pointer-events:none; animation:fade 2.6s ease forwards }
    .hint.vertical { flex-direction:column }
    .hint span { flex:1; display:grid; place-items:center; color:#fff; font-size:14px; background:#3c4aa055; border:1px dashed #ffffff55 }
    .hint span:nth-child(2) { background:#0000 }
    @keyframes fade { 0%,70% { opacity:1 } to { opacity:0 } }

    .pages.vertical { flex-direction:column; overflow:hidden auto; scroll-snap-type:y mandatory }
    .pages.vertical section { width:100%; min-height:0; touch-action:pan-y }
    .pages.free { scroll-snap-type:none }
    section.zoomed, .pages section.zoomed { touch-action:none }
    .pages.unfit section { display:flex; overflow:auto; touch-action:pan-x pan-y }
    .pages.unfit section img,.pages.unfit section video { width:auto; height:auto; min-width:auto; min-height:auto; margin:auto; flex:none }
    @media (prefers-reduced-motion:reduce) { .top,footer,.mini { transition:none } .sheet,.end .card { animation:none } }
    @media(max-width:360px){ nav { gap:0 } .bar button { padding-inline:6px } }
    [hidden] { display:none!important }
  `;

  function openReader(url, pushed, sequence, adapter) {
    const host = document.createElement('div');
    const root = host.attachShadow({mode:'open'});
    const icon = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
    root.innerHTML = `<style>${css}</style><dialog aria-label="게시글 갤러리">
      <main><div class="pages"></div><div class="status busy" role="status"></div></main>
      <div class="hint" hidden aria-hidden="true"><span>이전</span><span>메뉴 보기·숨기기</span><span>다음</span></div>
      <span class="mini" aria-hidden="true"></span>
      <header class="top"><button class="back" aria-label="목록으로 돌아가기">‹ 목록</button><h1 class="title"></h1><button class="top-next" hidden>다음글로</button></header>
      <footer><input class="slider" type="range" min="1" step="1" aria-label="페이지 조절">
      <div class="bar"><button class="menu" aria-expanded="false" aria-label="메뉴">☰</button>
      <nav aria-label="미디어 이동"><button class="prev" aria-label="이전 항목">‹</button>
      <button class="jump" aria-label="페이지 지정"><output aria-live="polite"></output></button><button class="next" aria-label="다음 항목">›</button></nav>
      <button class="grid-button" aria-label="미디어 한눈에 보기">⊞</button></div></footer>
      <div class="scrim" hidden></div>
      <div class="sheet options" hidden role="dialog" aria-label="메뉴"><div class="grab" aria-hidden="true"></div>
      <div class="actions">
      <button class="save">${icon('M12 4v11M7 10l5 5 5-5M5 20h14')}이 장 저장</button>
      <button class="save-all">${icon('M12 3v9M8 8l4 4 4-4M5 15v4h14v-4')}전체 저장</button>
      <button class="article" aria-pressed="false" title="켜면 목록에서 글을 아카라이브 게시글 화면으로 엽니다">${icon('M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5')}게시글로 보기</button>
      <button class="comments">${icon('M5 5h14v10H10l-4 4v-4H5z')}댓글</button></div>
      <h2>보기 설정</h2>
      <div class="field"><span>넘기는 방향</span><div class="seg" data-for="axis" role="group" aria-label="넘기는 방향"><button value="x">가로</button><button value="y">세로</button></div>
      <select class="axis" hidden><option value="x">가로</option><option value="y">세로</option></select></div>
      <div class="field"><span>한 화면에</span><div class="seg" data-for="layout" role="group" aria-label="한 화면에 보이는 장 수"><button value="1">한 장</button><button value="2">두 장</button><button value="auto">자동</button></div>
      <select class="layout" hidden><option value="1">한 장</option><option value="2">두 장</option><option value="auto">자동</option></select></div>
      <label class="switch">표지는 한 장으로 <input class="cover" type="checkbox"></label>
      <label class="switch">역방향으로 읽기 <input class="reverse" type="checkbox"></label>
      <label class="switch">페이지 단위로 넘기기 <input class="snap" type="checkbox" checked></label>
      <label class="switch">페이지 즉시 넘기기 <input class="instant" type="checkbox" checked></label>
      <label class="switch">페이지를 화면에 맞추기 <input class="fit" type="checkbox" checked></label>
      <label class="switch">확대 배율 유지 <input type="checkbox" class="keep"></label>
      <label class="switch">목록에 사진 미리보기 <input class="strip" type="checkbox" checked></label>
      <h2>고급 설정</h2>
      <label class="switch">자동으로 다음 게시글로 <input class="autoNext" type="checkbox"></label>
      <label class="switch">이미지 없는 게시글 자동 건너뛰기 <input class="skipEmpty" type="checkbox"></label>
      <button class="check-update">앱 업데이트 확인</button></div>
      <aside class="sheet overview" hidden aria-label="미디어 한눈에 보기"><div class="grab" aria-hidden="true"></div>
      <header><b class="overview-count"></b><button class="expand">크게</button><button class="dismiss">닫기</button></header><div class="thumbs"></div></aside>
      <form class="panel picker" hidden><label>페이지 <input type="number" inputmode="numeric" min="1" required></label>
      <button type="submit">이동</button><button type="button" class="cancel">취소</button></form>
      <div class="end" hidden role="dialog" aria-label="마지막 장"><div class="card"><b>마지막 장이에요</b><p class="end-count"></p>
      <button class="end-list">목록으로</button><button class="end-next" hidden>다음 게시글로 넘어가기</button><button class="end-first">처음부터 보기</button><button class="end-comments">댓글 보기</button></div></div>
      </dialog>`;
    document.body.append(host);
    const get = selector => root.querySelector(selector);
    const dialog = get('dialog'), pages = get('.pages'), status = get('.status');
    let pendingPreview;
    if (adapter?.preview) {
      pendingPreview = new Image(); pendingPreview.className = 'pending-preview';
      pendingPreview.alt = ''; pendingPreview.src = adapter.preview; get('main').prepend(pendingPreview);
    }
    if (adapter) {
      dialog.setAttribute('aria-label', 'Pixiv 작품 갤러리');
      get('.article').lastChild.textContent = '작품으로 보기';
      get('.article').title = '켜면 검색 목록에서 Pixiv 작품 페이지를 엽니다';
      get('.autoNext').parentNode.firstChild.textContent = '자동으로 다음 작품으로 ';
      get('.skipEmpty').parentNode.firstChild.textContent = '이미지 없는 작품 자동 건너뛰기 ';
      get('.end-next').textContent = '다음 작품으로 넘어가기';
    }
    const prev = get('.prev'), next = get('.next'), count = get('output');
    const controller = new AbortController();
    let items = [], current = 0;
    const mounted = new Map();
    const photoWindow = {ahead:8, behind:3, workers:2};
    const active = new Set(), attempted = new Set(), upgrades = new Map();
    const inRange = i => i >= current-photoWindow.behind && i <= current+photoWindow.ahead;
    function release(item) {
      for (const key of ['preview','small']) {
        const img = item[key];
        if (img && !img.isConnected) { img.removeAttribute('src'); item[key] = null; }
      }
    }
    let zoom = 1, panX = 0, panY = 0, gesture, suppressTap = 0;
    const keep = get('.keep');
    try { keep.checked = localStorage.getItem('arcaGalleryKeepZoom') === '1'; } catch {}
    keep.onchange = () => { try { localStorage.setItem('arcaGalleryKeepZoom', keep.checked ? '1' : '0'); } catch {} };
    const slider = get('.slider'), overview = get('.overview'), thumbs = get('.thumbs');
    const settings = {};
    for (const key of ['axis','layout','cover','reverse','snap','instant','fit','strip','autoNext','skipEmpty']) {
      const control = get('.' + key);
      const checkbox = control.type === 'checkbox';
      try {
        const saved = localStorage.getItem('arcaGallery.' + key);
        if (saved !== null) {
          if (checkbox) control.checked = saved === 'true';
          else if ([...control.options].some(option => option.value === saved)) control.value = saved;
        }
      } catch {}
      function read() { settings[key] = checkbox ? control.checked : control.value; }
      read();
      control.onchange = () => {
        read();
        try { localStorage.setItem('arcaGallery.' + key, String(settings[key])); } catch {}
        arrange();
      };
    }
    // Segmented buttons drive the hidden selects so saved settings keep one code path.
    const segments = [...root.querySelectorAll('.seg')];
    function syncSegments() {
      for (const seg of segments) {
        const value = get('.' + seg.dataset.for).value;
        for (const button of seg.children) button.setAttribute('aria-pressed', String(button.value === value));
      }
    }
    for (const seg of segments) seg.onclick = e => {
      const button = e.target.closest('button'), control = get('.' + seg.dataset.for);
      if (!button || control.value === button.value) return;
      control.value = button.value;
      control.onchange();
    };
    const top = get('.top'), footer = get('footer'), mini = get('.mini');
    function setChrome(show) {
      dialog.classList.toggle('bare', !show);
      top.inert = footer.inert = !show;
    }
    const chromeShown = () => !dialog.classList.contains('bare');
    let groups = [], groupOf = [], position = [], groupIndex = 0;
    let scrollTarget = null, scrollTimer;
    const vertical = () => settings.axis === 'y';
    const extent = () => vertical() ? pages.clientHeight : pages.clientWidth;
    function arrange() {
      const dual = settings.layout === '2' || (settings.layout === 'auto' && pages.clientWidth > pages.clientHeight);
      pages.classList.toggle('vertical', vertical());
      pages.classList.toggle('free', !settings.snap);
      pages.classList.toggle('unfit', !settings.fit);
      syncSegments();
      adapter?.settingsChanged?.(settings);
      get('.cover').disabled = !dual;
      groups = []; groupOf = []; position = [];
      for (let i = 0; i < items.length;) {
        const size = dual && !(i === 0 && settings.cover) ? Math.min(2,items.length-i) : 1;
        groups.push(Array.from({length:size}, (_,j) => i+j));
        i += size;
      }
      groups.forEach((indices,g) => {
        const physical = settings.reverse ? groups.length-1-g : g;
        position[g] = physical;
        indices.forEach((i,j) => {
          groupOf[i] = g;
          const slot = pages.children[i];
          const order = settings.reverse ? indices.length-1-j : j;
          slot.style.order = physical*2+order;
          slot.style.flexBasis = (100/indices.length)+'%';
          slot.style.scrollSnapAlign = order === 0 ? 'start' : 'none';
        });
      });
      groupIndex = groupOf[current] || 0;
      scrollGroup(groupIndex,false);
      update();
    }
    function scrollGroup(g,animate) {
      if (!groups[g]) return;
      const offset = position[g] * extent();
      clearTimeout(scrollTimer);
      scrollTarget = animate && !settings.instant ? g : null;
      if (scrollTarget !== null) scrollTimer = setTimeout(() => { scrollTarget = null; },1000);
      pages.scrollTo({left:vertical()?0:offset,top:vertical()?offset:0,behavior:animate && !settings.instant?'smooth':'instant'});
    }
    function select(i) {
      if (i !== current) {
        const old = mounted.get(current);
        if (old) old.style.transform = '';
        pages.children[current]?.classList.remove('zoomed');
        if (!keep.checked) zoom = 1;
        panX = panY = 0;
      }
      current = i;
      groupIndex = groupOf[i] || 0;
      update();
    }
    function jump(i,animate=true) {
      if (!items[i]) return;
      select(i);
      scrollGroup(groupIndex,animate);
    }
    slider.oninput = () => jump(slider.valueAsNumber-1,false);
    function expand(full) {
      overview.classList.toggle('full',full);
      get('.expand').textContent = full ? '작게' : '크게';
    }
    get('.expand').onclick = () => expand(!overview.classList.contains('full'));
    get('.dismiss').onclick = closePanels;
    const scrim = get('.scrim'), options = get('.options'), end = get('.end');
    scrim.onclick = closePanels;
    // Drag a sheet's handle: up enlarges the overview, down shrinks it or closes the sheet.
    for (const handle of root.querySelectorAll('.grab, .overview header')) {
      let startY = null;
      handle.addEventListener('pointerdown', e => { startY = e.clientY; });
      handle.addEventListener('pointerup', e => {
        if (startY === null) return;
        const dy = e.clientY - startY;
        startY = null;
        if (Math.abs(dy) < 35) return;
        const sheet = handle.closest('.sheet');
        if (sheet === overview && dy < 0) expand(true);
        else if (sheet === overview && overview.classList.contains('full')) expand(false);
        else if (dy > 0) closePanels();
      });
      handle.addEventListener('pointercancel', () => { startY = null; });
    }
    get('.grid-button').onclick = () => {
      closePanels(); expand(false); overview.hidden = scrim.hidden = false;
      get('.overview-count').textContent = `전체 ${items.length}장`;
      const fragment = document.createDocumentFragment();
      items.forEach((item,i) => {
        const button = document.createElement('button');
        button.setAttribute('aria-label',(i+1)+'페이지');
        button.setAttribute('aria-current', String(i===current));
        if (item.kind === 'img' || item.poster || item.urls[0].includes('youtube')) {
          const img = new Image(); img.loading = 'lazy'; img.alt = '';
          img.src = item.poster || (item.kind === 'img' ? item.previewUrl || item.urls[0] : 'https://i.ytimg.com/vi/'+new URL(item.urls[0]).pathname.split('/').pop()+'/hqdefault.jpg');
          button.append(img);
        } else if (item.kind === 'video') {
          const video = document.createElement('video'); video.muted = true; video.playsInline = true;
          video.preload = 'none'; video.dataset.src = item.urls[0]; button.append(video);
        } else button.textContent = '▶ 영상';
        const number = document.createElement('b'); number.textContent = i+1; button.append(number);
        button.onclick = () => { closePanels(); jump(i,false); };
        fragment.append(button);
      });
      thumbs.replaceChildren(fragment);
      thumbObserver = new IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) {
          const video = entry.target; video.preload = 'metadata'; video.src = video.dataset.src;
          thumbObserver?.unobserve(video);
        }
      }, {root:thumbs});
      for (const video of thumbs.querySelectorAll('video')) thumbObserver.observe(video);
      thumbs.children[current]?.scrollIntoView({block:'nearest'});
    };
    let thumbObserver;
    const resize = new ResizeObserver(arrange);
    resize.observe(pages);
    function drawZoom() {
      const media = mounted.get(current);
      if (!media || media.localName === 'iframe') return;
      const clamp = (v, extent) => Math.max(-extent, Math.min(extent, v));
      panX = clamp(panX, pages.clientWidth * (zoom - 1) / 2);
      panY = clamp(panY, pages.clientHeight * (zoom - 1) / 2);
      media.style.transform = zoom === 1 ? '' : `translate(${panX}px,${panY}px) scale(${zoom})`;
      pages.children[current].classList.toggle('zoomed',zoom > 1);
    }
    const panelOpen = () => !overview.hidden || !options.hidden || !get('.picker').hidden || !end.hidden;
    function closePanels() {
      pageRequest?.abort();
      pageRequest = null;
      options.hidden = get('.picker').hidden = overview.hidden = scrim.hidden = end.hidden = true;
      thumbObserver?.disconnect();
      thumbs.replaceChildren();
      get('.menu').setAttribute('aria-expanded','false');
    }
    get('.menu').onclick = () => {
      const open = options.hidden;
      closePanels();
      options.hidden = scrim.hidden = !open;
      get('.menu').setAttribute('aria-expanded', String(open));
    };
    get('.check-update').onclick = () => { location.href = 'arcagallery://update'; };
    const nextPost = get('.end-next');
    const topNext = get('.top-next');
    topNext.hidden = !hasNextPost();
    let pageRequest;
    function hasNextPost() {
      if (adapter) return adapter.hasNext();
      return sequence && (sequence.posts.length || sequence.nextPage);
    }
    async function advancePost() {
      if (!hasNextPost() || pageRequest) return;
      const request = pageRequest = new AbortController();
      topNext.disabled = nextPost.disabled = true;
      try {
        if (adapter) {
          const advanced = await adapter.next(request.signal);
          if (!advanced && !request.signal.aborted) {
            topNext.hidden = nextPost.hidden = true;
            get('.end-count').textContent = '검색 결과의 마지막 작품이에요.';
          }
          return;
        }
        while (!sequence.posts.length && sequence.nextPage) {
          const page = new URL(sequence.nextPage);
          const response = await fetch(page, {signal:request.signal, credentials:'same-origin', redirect:'error'});
          if (!response.ok) throw Error('list unavailable');
          const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
          if (request.signal.aborted) return;
          const table = doc.querySelector('.list-table');
          if (!table) throw Error('list unavailable');
          const more = listSequence(table, page, new Set(sequence.seen));
          Object.assign(sequence, more);
        }
        const href = sequence.posts[0];
        if (!href) {
          topNext.hidden = nextPost.hidden = true;
          get('.end-count').textContent = '이 목록의 마지막 게시글이에요.';
          return;
        }
        const rest = {...sequence, posts:sequence.posts.slice(1)};
        history.replaceState({[stateKey]:true, start:0, sequence:rest}, '', href);
        fromList(new URL(href), 0, rest);
      } catch {
        if (!request.signal.aborted) {
          topNext.textContent = '다음글 재시도';
          get('.end-count').textContent = '다음 글을 불러오지 못했어요. 다시 시도해 주세요.';
        }
      } finally {
        if (pageRequest === request) pageRequest = null;
        topNext.disabled = nextPost.disabled = false;
      }
    }
    topNext.onclick = nextPost.onclick = advancePost;
    function showEnd() {
      if (pageRequest) return;
      closePanels();
      get('.end-count').textContent = `${items.length}장을 모두 봤어요.`;
      end.hidden = false;
      nextPost.hidden = !hasNextPost();
      get('.end-list').focus();
      if (settings.autoNext && !nextPost.hidden) advancePost();
    }
    end.onclick = e => { if (e.target === end) closePanels(); };
    get('.end-first').onclick = () => { closePanels(); jump(0,false); };
    get('.end-comments').onclick = () => openArticle(true);
    get('.jump').onclick = () => {
      closePanels();
      const input = get('.picker input');
      input.max = items.length;
      input.value = current + 1;
      get('.picker').hidden = false;
      input.focus(); input.select();
    };
    get('.cancel').onclick = closePanels;
    get('.picker').onsubmit = e => {
      e.preventDefault();
      const n = get('.picker input').valueAsNumber;
      if (Number.isInteger(n) && n >= 1 && n <= items.length) { closePanels(); jump(n - 1); }
    };
    function openArticle(comments) {
      if (adapter) { adapter.openArticle(comments); return; }
      const dest = new URL(url);
      dest.searchParams.set('arca_view', 'article');
      dest.hash = comments ? 'comment' : '';
      location.replace(dest.href);
    }
    // A saved switch: on, posts open as regular arca.live articles; off, they open in this gallery.
    const articleToggle = get('.article');
    articleToggle.setAttribute('aria-pressed', String(articleMode()));
    articleToggle.onclick = () => {
      const on = !articleMode();
      setArticleMode(on);
      articleToggle.setAttribute('aria-pressed', String(on));
      if (on) openArticle(false);
    };
    get('.comments').onclick = () => openArticle(true);
    function save(all) {
      const files = items.map((item,i) => ({url:item.download, alternatives:item.urls.filter(src => src !== item.download), page:i+1})).filter(f => f.url && (all || f.page === current+1));
      closePanels();
      if (!files.length) return;
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2,'0')).join('');
      const requests = window.__arcaGalleryDownloads || (window.__arcaGalleryDownloads = new Map());
      requests.set(id,{files, skipped:all ? items.length-files.length : 0});
      location.href = 'arcagallery://save/' + id;
    }
    get('.save').onclick = () => save(false);
    get('.save-all').onclick = () => save(true);

    function schedulePhotos() {
      if (controller.signal.aborted || navigator.connection?.saveData) return;
      const candidates = [];
      for (let i=Math.max(0,current-photoWindow.behind); i<=Math.min(items.length-1,current+photoWindow.ahead); i++) {
        const item = items[i];
        if (item.kind === 'img' && !mounted.has(i) && !active.has(i) && !attempted.has(i) && !item.preview && !item.small) candidates.push(i);
      }
      candidates.sort((a,b) => Math.abs(a-current)-Math.abs(b-current));
      for (const i of candidates.slice(0,photoWindow.workers-active.size)) preloadPhoto(i);
    }
    async function preloadPhoto(i) {
      active.add(i); attempted.add(i);
      const item = items[i];
      try {
        for (const load of item.proxyEligible && !item.fullOk ? [prepareSmall,prepare] : [prepare]) {
          if (controller.signal.aborted || !inRange(i) || mounted.has(i)) break;
          const img = load(item);
          let timer;
          try {
            await Promise.race([img.decode(),new Promise((_,reject) => {timer=setTimeout(reject,45000);})]);
            if (load === prepareSmall) item.smallOk = true;
            break;
          } catch {
            if (img.isConnected) break;
            img.removeAttribute('src');
            if (item.small === img) item.small = null;
            if (item.preview === img) item.preview = null;
          } finally {clearTimeout(timer);}
        }
      } finally {active.delete(i); schedulePhotos();}
    }

    function upgrade(i, small) {
      const item = items[i], slot = pages.children[i];
      if (small !== item.small || upgrades.has(i) || navigator.connection?.saveData) return;
      if (item.previewUrl && !small.complete) {
        small.addEventListener('load', () => { if (!controller.signal.aborted) upgrade(i, small); }, {once:true});
        return;
      }
      const full = new Image();
      full.alt = small.alt; full.draggable = false;
      full.fetchPriority = i === current ? 'high' : 'auto';
      upgrades.set(i,full);
      const timer = setTimeout(() => full.removeAttribute('src'),45000);
      full.src = item.urls[0];
      full.decode().then(() => {
        if (controller.signal.aborted || upgrades.get(i) !== full || small !== item.small || small.parentNode !== slot || !full.hasAttribute('src')) return;
        slot.replaceChildren(full); mounted.set(i,full);
        item.fullOk = true; release(item); drawZoom();
      }).catch(() => {}).finally(() => clearTimeout(timer));
    }

    function message(text, original = false, busy = false) {
      status.textContent = text;
      status.hidden = !text;
      status.classList.toggle('busy', busy);
      if (original) {
        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = '원문 열기';
        link.addEventListener('click', e => { e.preventDefault(); location.reload(); });
        status.append(link);
      }
    }

    function leave() {
      if (adapter) { adapter.leave(); return; }
      if (pushed || (history.length > 1 && urlOf(document.referrer, url)?.origin === location.origin)) history.back();
      else location.assign(url.pathname.split('/').slice(0, 3).join('/'));
    }

    const failedPages = new Set(), recovering = new Set();
    function retryPage(index) {
      failedPages.delete(index);
      recovering.add(index);
      mount(index,true);
    }
    function reconnect() {
      for (const index of [...failedPages]) if (inRange(index)) retryPage(index);
    }
    window.addEventListener('online',reconnect);
    function mount(index, retry = false) {
      const item = items[index], slot = pages.children[index];
      if (item.createMedia) {
        const media = item.createMedia(controller.signal);
        slot.replaceChildren(media); mounted.set(index, media); return;
      }
      if (item.previewUrl && !item.fullOk && !item.small && !navigator.connection?.saveData) prepareSmall(item);
      if (!retry && item.smallOk && !item.fullOk && !item.small && !navigator.connection?.saveData) prepareSmall(item);
      if (retry) release(item);
      const media = videoPreviews.get(item) || item.small || item.preview || document.createElement(item.kind);
      videoPreviews.delete(item);
      item.preview = null;
      if (item.kind === 'img') {
        media.fetchPriority = index === current ? 'high' : 'auto';
        media.alt = item.alt;
        media.draggable = false;
      } else if (item.kind === 'video') {
        media.controls = true;
        media.playsInline = true;

        media.loop = item.loop;
        media.autoplay = !retry || groupOf[index] === groupIndex;
        media.muted = true;
        media.preload = 'auto';
        if (item.poster) media.poster = item.poster;
      } else {
        media.title = '삽입 영상';
        media.allowFullscreen = true;
      }
      const small = item.small;
      let source = small ? -1 : 0;
      let fallbackTimer, retried = false, waiting = false;
      const live = () => !controller.signal.aborted && slot.contains(media);
      function failed() {
        recovering.delete(index);
        failedPages.add(index);
        slot.classList.remove('loading');
        const button = document.createElement('button');
        button.textContent = '다시 시도';
        button.style.touchAction = 'none';
        button.onclick = e => { e.stopPropagation(); retryPage(index); };
        slot.replaceChildren('이 항목을 불러오지 못했어요.',button);
      }
      if (item.kind !== 'iframe') media.onerror = () => {
        clearTimeout(fallbackTimer);
        if (!live() || waiting) return;
        if (source < 0) item.small = null;
        else if (!retried) {
          waiting = retried = true;
          setTimeout(() => {
            waiting = false;
            if (live()) media.src = item.urls[source];
          },1500);
          return;
        }
        retried = false;
        if (++source < item.urls.length) media.src = item.urls[source];
        else failed();
      };
      if (retry) {
        const loaded = () => {
          if (!live()) return;
          recovering.delete(index);
          update();
        };
        media.addEventListener(item.kind === 'video' ? 'loadeddata' : 'load',loaded,{once:true});
      }
      slot.replaceChildren(media);
      mounted.set(index, media);
      if (small && small === media) {
        if (small.complete && !small.naturalWidth) media.onerror();
        else if (!small.complete) {
          media.onload = () => clearTimeout(fallbackTimer);
          fallbackTimer = setTimeout(() => { if (source === -1) media.onerror(); }, 2500);
        }
      } else {
        source = 0;
        if (media.src !== item.urls[0] || media.error || (media.complete && !media.naturalWidth)) media.src = item.urls[0];
      }
      // Show a spinner until the page has something to draw.
      const pending = item.kind === 'img' ? !(media.complete && media.naturalWidth) : item.kind === 'video' && media.readyState < 2;
      slot.classList.toggle('loading', pending);
      if (pending) {
        const done = () => slot.classList.remove('loading');
        media.addEventListener(item.kind === 'video' ? 'loadeddata' : 'load', done, {once:true});
        media.addEventListener('error', () => { if (!slot.contains(media)) done(); });
      }
      if (item.kind === 'video' && media.autoplay) media.play().catch(() => {});
    }

    function update() {
      get('.save').disabled = !items[current]?.download;
      get('.save-all').disabled = !items.some(item => item.download);
      slider.max = Math.max(1,items.length); slider.value = current+1;
      slider.hidden = !items.length; slider.disabled = items.length < 2;
      get('.grid-button').disabled = !items.length;
      prev.disabled = groupIndex === 0;
      next.disabled = !items.length; // At the last page it opens the end card.
      count.textContent = mini.textContent = items.length ? `${current + 1} / ${items.length}` : '';
      get('nav').hidden = !items.length;
      // Keep neighbors ready without starting other video players.
      const group = groups[groupIndex] || [current];
      const wanted = i => groupOf[i] === groupIndex || ((i === group[0]-1 || i === group[group.length-1]+1) && items[i].kind === 'img');
      for (const [i, media] of mounted) {
        if (wanted(i) || (recovering.has(i) && inRange(i))) continue;
        if (recovering.delete(i)) failedPages.add(i);
        if (media.localName === 'video') {
          media.pause();
          media.removeAttribute('src');
          media.load();
        }
        pages.children[i].replaceChildren();
        media.disposeGalleryMedia?.();
        mounted.delete(i);
        upgrades.get(i)?.removeAttribute('src'); upgrades.delete(i);
        if (media.localName === 'img' && media !== items[i].small) media.removeAttribute('src');
      }
      for (let i = Math.max(0, current - 2); i <= Math.min(items.length - 1, current + 2); i++) {
        if (wanted(i) && !mounted.has(i)) { failedPages.delete(i); mount(i); }
      }
      items.forEach((item,i) => { if (!inRange(i)) {release(item); attempted.delete(i);} });
      for (const [i,media] of mounted) upgrade(i,media);
      schedulePhotos();
      drawZoom();
      if (navigator.connection?.saveData) return;
      prepareVideo(items.slice(current + 1, current + 7).find(item => item.kind === 'video'));
    }

    function step(delta) {
      if (delta > 0 && items.length && groupIndex >= groups.length - 1) { showEnd(); return; }
      const group = groups[groupIndex + delta];
      if (group) jump(group[0]);
    }
    // Reading taps: the outer thirds turn pages and hide the bars, the middle third shows or hides them.
    pages.addEventListener('click', event => {
      if (panelOpen()) { closePanels(); return; }
      if (performance.now() < suppressTap || event.button !== 0 || !items.length) return;
      if (event.target.closest('button, video, iframe, a')) return;
      const bounds = pages.getBoundingClientRect();
      const ratio = vertical() ? (event.clientY-bounds.top)/bounds.height : (event.clientX-bounds.left)/bounds.width;
      if (ratio > 1/3 && ratio < 2/3) { setChrome(!chromeShown()); return; }
      step((ratio <= 1/3) !== settings.reverse ? -1 : 1);
      setChrome(false);
    });
    // A swipe turns the page natively; hide the bars, and past the last page offer the end card.
    let swipe = null;
    pages.addEventListener('touchstart', e => {
      scrollTarget = null; clearTimeout(scrollTimer);
      swipe = e.touches.length === 1 && zoom === 1 ? {x:e.touches[0].clientX, y:e.touches[0].clientY, group:groupIndex} : null;
    }, {passive:true});
    pages.addEventListener('touchend', e => {
      if (!swipe || e.touches.length || !e.changedTouches.length) { swipe = null; return; }
      const dx = e.changedTouches[0].clientX - swipe.x, dy = e.changedTouches[0].clientY - swipe.y;
      const along = vertical() ? dy : dx, across = vertical() ? dx : dy;
      const atEnd = swipe.group === groupIndex && groupIndex >= groups.length - 1;
      swipe = null;
      if (Math.abs(along) < 50 || Math.abs(along) < Math.abs(across)) return;
      setChrome(false);
      if (atEnd && (along < 0) !== settings.reverse) showEnd();
    }, {passive:true});
    pages.addEventListener('scroll', () => {
      if (!extent() || !groups.length) return;
      const index = Math.max(0,Math.min(groups.length-1,Math.round((vertical()?pages.scrollTop:pages.scrollLeft)/extent())));
      const logical = settings.reverse ? groups.length-1-index : index;
      if (scrollTarget !== null) {
        if (logical !== scrollTarget) return;
        const offset = vertical() ? pages.scrollTop : pages.scrollLeft;
        if (Math.abs(offset-position[scrollTarget]*extent()) > 1) return;
        scrollTarget = null; clearTimeout(scrollTimer);
      }
      if (logical !== groupIndex) select(groups[logical][0]);
    }, {passive:true});
    const distance = t => Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY);
    pages.addEventListener('touchstart', e => {
      if (!items[current] || items[current].kind === 'iframe') return;
      if (e.touches.length === 2) {
        e.preventDefault();
        gesture = {distance:Math.max(1,distance(e.touches)), zoom};
      } else if (e.touches.length === 1 && zoom > 1) {
        gesture = {x:e.touches[0].clientX,y:e.touches[0].clientY,panX,panY};
      }
    }, {passive:false});
    pages.addEventListener('touchmove', e => {
      if (!gesture) return;
      if (gesture.distance && e.touches.length === 2) {
        zoom = Math.max(1,Math.min(6,gesture.zoom * distance(e.touches)/gesture.distance));
      } else if (!gesture.distance && e.touches.length === 1) {
        panX = gesture.panX + e.touches[0].clientX - gesture.x;
        panY = gesture.panY + e.touches[0].clientY - gesture.y;
      } else return;
      if (e.cancelable) e.preventDefault();
      drawZoom();
      suppressTap = performance.now()+450;
    }, {passive:false});
    pages.addEventListener('touchend', e => {
      if (!gesture) return;
      if (!gesture.distance && e.changedTouches.length) {
        const dx=e.changedTouches[0].clientX-gesture.x, dy=e.changedTouches[0].clientY-gesture.y;
        const edge=pages.clientWidth*(zoom-1)/2;
        if (Math.abs(dx)>60 && Math.abs(dx)>Math.abs(dy) &&
            ((dx<0 && gesture.panX<=-edge+2) || (dx>0 && gesture.panX>=edge-2))) step((dx<0?1:-1)*(settings.reverse?-1:1));
      }
      if (!e.touches.length) gesture = null;
    });
    pages.addEventListener('touchcancel', () => { gesture = null; });
    prev.onclick = () => step(-1);
    next.onclick = () => step(1);
    // Embedded players own touches inside their frames; the bottom bar is also swipeable.
    const bar = get('footer');
    let touchStart;
    bar.addEventListener('touchstart', e => {
      touchStart = e.target !== slider && e.touches.length === 1 ? e.touches[0] : null;
    }, {passive:true});
    bar.addEventListener('touchcancel', () => { touchStart = null; });
    bar.addEventListener('touchend', e => {
      if (!touchStart) return;
      const dx = e.changedTouches[0].clientX - touchStart.clientX;
      const dy = e.changedTouches[0].clientY - touchStart.clientY;
      touchStart = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        e.preventDefault();
        step((dx < 0 ? 1 : -1)*(settings.reverse?-1:1));
      }
    }, {passive:false});
    get('.back').onclick = get('.end-list').onclick = leave;
    dialog.addEventListener('cancel', e => { e.preventDefault(); if (panelOpen()) closePanels(); else leave(); });
    dialog.addEventListener('keydown', e => {
      if (['video','input','select'].includes(e.composedPath()[0]?.localName)) return;
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        step((e.key === 'ArrowLeft' ? -1 : 1)*(settings.reverse?-1:1));
      }
    });
    window.__arcaCloseGalleryPanel = () => {
      if (!panelOpen()) return false;
      closePanels(); return true;
    };
    function showHint() {
      try { if (localStorage.getItem('arcaGallery.hintSeen')) return; localStorage.setItem('arcaGallery.hintSeen', '1'); } catch { return; }
      const hint = get('.hint');
      const labels = settings.reverse ? ['다음','메뉴 보기·숨기기','이전'] : ['이전','메뉴 보기·숨기기','다음'];
      [...hint.children].forEach((span,i) => { span.textContent = labels[i]; });
      hint.classList.toggle('vertical', vertical());
      hint.hidden = false;
      hint.addEventListener('animationend', () => { hint.hidden = true; }, {once:true});
    }
    message('불러오는 중…', false, true);
    update();
    dialog.showModal();
    window.__arcaGalleryIsVisible = () => dialog.open && host.isConnected;
    console.info('arca-gallery:visibility');
    return {
      signal:controller.signal,
      show(mediaItems, start = 0) {
        pendingPreview?.remove(); pendingPreview = null;
        items = mediaItems;
        const fragment = document.createDocumentFragment();
        for (const _ of items) fragment.append(document.createElement('section'));
        pages.replaceChildren(fragment);
        // A list thumbnail opens its own page; preparing continues from there.
        current = Math.max(0, Math.min(items.length - 1, start));
        get('.title').textContent = mediaItems.title || '';
        arrange();
        message(items.length ? '' : adapter ? '이 작품에는 이미지가 없어요.' : '이 글에는 이미지나 영상이 없어요.');
        update();
        if (items.length) showHint();
        else if (settings.skipEmpty && (sequence || adapter)) {
          closePanels();
          end.hidden = false;
          nextPost.hidden = !hasNextPost();
          get('.end-count').textContent = adapter
            ? (nextPost.hidden ? '검색 결과의 마지막 작품이에요.' : '이미지 없는 작품을 건너뛰는 중이에요.')
            : (nextPost.hidden ? '이 목록의 마지막 게시글이에요.' : '이미지 없는 게시글을 건너뛰는 중이에요.');
          if (!nextPost.hidden) advancePost();
        }

      },
      fail(start) {
        message('게시글을 불러오지 못했어요.', true);
        const button = document.createElement('button');
        button.textContent = '다시 시도';
        button.onclick = async () => {
          button.disabled = true;
          try {
            const result = await readPost(url,controller.signal);
            if (!controller.signal.aborted) this.show(result,start);
          } catch { button.disabled = false; }
        };
        status.append(button);
      },
      error(text, retry) {
        message(text);
        const button = document.createElement('button');
        button.textContent = '다시 시도';
        button.onclick = retry;
        status.append(button);
      },
      refresh() { update(); },
      close() {
        clearTimeout(scrollTimer);
        delete window.__arcaCloseGalleryPanel; resize.disconnect(); closePanels();
        window.removeEventListener('online',reconnect);
        controller.abort();
        for (const media of mounted.values()) media.disposeGalleryMedia?.();
        for (const full of upgrades.values()) full.removeAttribute('src');
        upgrades.clear(); host.remove();
        for (const item of items) {
          dropPreview(item);
          for (const img of [item.preview, item.small]) {
            release(item);
          }
        }
        for (const video of pages.querySelectorAll('video')) video.pause();
        dialog.close();
        delete window.__arcaGalleryIsVisible;
        console.info('arca-gallery:visibility');
        host.remove();
      }
    };
  }

  // Pixiv supplies artwork data and site actions; both sites use the exact same viewer.
  if (pixiv) {
    window.createPixivGallery = (url, adapter) => openReader(new URL(url), false, null, adapter);
    window.pixivArticleMode = articleMode;
    return;
  }

  async function readPost(url, signal, publicPost = false) {
    // An anonymous probe must not reuse a signed-in response from the HTTP cache.
    const response = await fetch(url, {credentials:publicPost ? 'omit' : 'same-origin', cache:'no-store', signal});
    if (!response.ok || new URL(response.url).origin !== location.origin) throw Error();
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const article = bodyOf(template.content);
    if (!article) throw Error();
    const items = collect(article, url.href, publicPost);
    items.title = titleOf(template.content);
    return items;
  }
  async function readPreviewPost(url, signal) {
    try {
      const items = await readPost(url, signal, true);
      if (items.length) return items;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    // Access gates may return an empty article with HTTP 200.
    // Media discovered with credentials stays on its original host.
    return readPost(url, signal, false);
  }
  function titleOf(doc) {
    const heading = doc.querySelector('.article-head .title')?.cloneNode(true);
    heading?.querySelectorAll('.badge').forEach(badge => badge.remove());
    return heading?.textContent.replace(/\s+/g, ' ').trim() || '';
  }

  // Remember opened posts so the list can dim them.
  const seenKey = 'arcaGallery.seen';
  const postId = href => urlOf(href, location.href)?.pathname.match(/^\/b\/[^/]+\/(\d+)\/?$/)?.[1];
  function seenPosts() {
    try { return new Set(JSON.parse(localStorage.getItem(seenKey) || '[]')); } catch { return new Set(); }
  }
  function markSeen(href) {
    const id = postId(href);
    if (!id) return;
    const seen = [...seenPosts()].filter(other => other !== id);
    seen.push(id);
    try { localStorage.setItem(seenKey, JSON.stringify(seen.slice(-500))); } catch {}
  }
  function applySeen(links = document.querySelectorAll('.list-table a.vrow:not(.notice)')) {
    const seen = seenPosts();
    for (const link of links) link.classList.toggle('arca-seen', seen.has(postId(link.href)));
  }

  const cache = new Map();
  const visible = new Set();
  const transforms = [];
  let transforming = 0;
  function runTransforms() {
    while (!reader && !document.hidden && transforming < 2 && transforms.length) {
      const {item, link, entry} = transforms.shift();
      if (!visible.has(link) || cache.get(link.href) !== entry) continue;
      const img = prepareSmall(item);
      transforming++;
      const timeout = setTimeout(() => { if (!img.isConnected) img.removeAttribute('src'); }, 45000);
      img.decode().then(() => { item.smallOk = true; }).catch(() => { if (!img.isConnected && item.small === img) item.small = null; }).finally(() => {
        clearTimeout(timeout);
        transforming--;
        runTransforms();
      });
    }
  }
  const stripCss = `
    a.vrow.arca-has-strip { height:auto !important }
    a.vrow.arca-has-strip .vrow-inner { flex-wrap:wrap }
    .arca-strip { display:flex; flex:0 0 100%; width:100%; align-items:center; gap:4px; margin:6px 0 2px; overflow:hidden }
    .arca-strip button { position:relative; flex:0 1 72px; aspect-ratio:1; min-width:0; padding:0; border:0; border-radius:6px;
      overflow:hidden; background:#8882; cursor:pointer }
    .arca-strip button.arca-loading { background:linear-gradient(100deg,#8881 30%,#8884 50%,#8881 70%) 0 0/300% 100%;
      animation:arca-shimmer 1.2s linear infinite }
    @keyframes arca-shimmer { to { background-position:-150% 0 } }
    .arca-strip button:focus-visible { outline:2px solid currentColor; outline-offset:1px }
    .arca-strip img { display:block; width:100%; height:100%; object-fit:cover }
    .arca-strip b { position:absolute; right:3px; bottom:3px; padding:1px 5px; border-radius:6px; background:#000b; color:#fff;
      font-size:11px; font-weight:600; line-height:16px; font-variant-numeric:tabular-nums }
    a.vrow.arca-seen .vrow-top, a.vrow.arca-seen .arca-strip { opacity:.5 }
    @media (prefers-reduced-motion:reduce) { .arca-strip button.arca-loading { animation:none } }
    html.arca-no-strip .arca-strip { display:none }`;
  function stripEnabled() {
    try { return localStorage.getItem('arcaGallery.strip') !== 'false'; } catch { return true; }
  }
  function applyStripSetting() {
    document.documentElement.classList.toggle('arca-no-strip', !stripEnabled());
  }
  // Show the first photos warm() already fetched under the post's row in the article list.
  let blockListUntil = 0;
  function listThumbnail(link) {
    const raw = link.querySelector('.vrow-preview > noscript.loading-lazy')?.textContent;
    if (!raw) return null;
    const template = document.createElement('template');
    template.innerHTML = raw;
    const url = urlOf(template.content.querySelector('img')?.getAttribute('src'),link.href);
    return url?.origin === 'https://ac.arca.live' && url.searchParams.get('type') === 'list' ? url : null;
  }
  function photoKey(src) {
    const url = new URL(src);
    url.searchParams.delete('type');
    url.searchParams.sort();
    return url.href;
  }
  function attachStrip(link, items) {
    if (!stripEnabled() || !link.isConnected) return;
    const row = link.matches('.list-table a.vrow:not(.notice)') && link.querySelector('.vrow-inner');
    if (!row || row.querySelector('.arca-strip')) return;
    const thumb = listThumbnail(link);
    const indexed = items.map((item,index) => ({item,index}));
    const shown = indexed.filter(({item}) => item.kind === 'img' && !item.loop && !item.animated &&
      !item.urls.some(src => /\.(gif|apng)$/i.test(new URL(src).pathname))).slice(0,4);
    if (thumb && shown.length && shown[0].item.urls.some(src => photoKey(src) === photoKey(thumb.href))) shown[0].thumbnail = thumb.href;
    if (!shown.length && items.length) {
      if (thumb) {
        const match = indexed.find(({item}) => [...item.urls,item.poster].some(src => src && photoKey(src) === photoKey(thumb.href)));
        shown.push({...match || indexed[0],thumbnail:thumb.href});
      } else {
        const poster = indexed.find(({item}) => item.poster);
        if (poster) shown.push({...poster,thumbnail:poster.item.poster});
      }
    }
    if (!shown.length) return;
    const strip = document.createElement('div');
    strip.className = 'arca-strip';
    strip.dataset.href = link.href;
    for (const {item, index, thumbnail} of shown) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.arcaPage = index;
      button.setAttribute('aria-label', `${index + 1}페이지부터 보기`);
      const img = new Image();
      img.alt = '';
      const bounds = link.getBoundingClientRect();
      const onScreen = bounds.bottom > 0 && bounds.top < innerHeight;
      img.loading = onScreen ? 'eager' : 'lazy';
      img.fetchPriority = onScreen ? 'high' : 'auto';
      img.decoding = 'async';
      img.draggable = false;
      button.classList.add('arca-loading');
      const loaded = () => { button.classList.remove('arca-loading'); schedule(); };
      img.addEventListener('load', loaded);
      img.addEventListener('error', () => { if (!img.onerror) loaded(); });
      const sources = item.kind === 'img' ? item.urls : [item.poster];
      if (thumbnail) img.src = thumbnail;
      else if (item.proxyEligible) {
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => { img.onerror = null; img.referrerPolicy = ''; img.src = sources[0]; };
        img.src = smallUrl(sources[0]);
      } else img.src = sources[0];
      button.append(img);
      strip.append(button);
    }
    const total = document.createElement('b');
    total.textContent = `${items.length}장`;
    strip.lastElementChild.append(total);
    const bounds = link.getBoundingClientRect();
    if (bounds.bottom > 0 && bounds.top < innerHeight) blockListUntil = performance.now()+350;
    row.append(strip);
    link.classList.add('arca-has-strip');
  }
  let timer, busy = 0, stripOrder = Promise.resolve();
  function discard(key) {
    const entry = cache.get(key);
    cache.delete(key);
    entry?.promise.then(items => items.forEach(dropPreview), () => {});
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(warm, 40);
  }
  async function warm() {
    if (busy >= 2 || reader || document.hidden || navigator.connection?.saveData) return;
    const now = Date.now();
    for (const [key, entry] of cache) if (now - entry.time > 120000) discard(key);
    const link = [...visible].filter(a => a.isConnected && !cache.has(a.href))
      .sort((a,b) => a.getBoundingClientRect().top-b.getBoundingClientRect().top)[0];
    if (!link) { void prepareNextListMedia(); return; }

    const key = link.href;
    // Only keep the nearest candidates. Avoid repeatedly evicting visible links.
    if (cache.size >= 16) {
      const active = new Set([...visible].map(a => a.href));
      const oldest = [...cache.keys()].find(k => !active.has(k));
      if (!oldest) { void prepareNextListMedia(); return; }
      discard(oldest);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const postUrl = new URL(key);
    const promise = readPreviewPost(postUrl, controller.signal);
    busy++;
    cache.set(key, {time:now, promise});
    const ordered = stripOrder = Promise.all([stripOrder,promise.catch(() => [])]).then(([,items]) => {
      if (!reader && visible.has(link)) attachStrip(link,items);
    }).catch(() => {});
    void warm();
    try {
      const items = await promise;
      await ordered;
      if (reader) return;
      const entry = cache.get(key);
      if (entry) entry.prepareMedia = () => prepareListMedia(items,link);
    } catch { /* A foreground tap retries failed background requests. */ }
    finally { clearTimeout(timeout); busy--; schedule(); }
  }
  let preparingListMedia = false;
  async function prepareNextListMedia() {
    if (preparingListMedia || busy || reader || document.hidden || navigator.connection?.saveData) return;
    if ([...visible].some(link => link.getBoundingClientRect().bottom > 0 &&
        link.getBoundingClientRect().top < innerHeight &&
        [...link.querySelectorAll('.arca-strip img')].some(img => !img.complete))) return;
    const entry = [...visible].map(link => cache.get(link.href)).find(entry => entry?.prepareMedia);
    if (!entry) return;
    preparingListMedia = true;
    const prepare = entry.prepareMedia;
    delete entry.prepareMedia;
    try { await prepare(); } finally { preparingListMedia = false; schedule(); }
  }
  async function prepareListMedia(items,link) {
      const firstImages = items.filter(i => i.kind === 'img').slice(0, 4);
      for (const item of firstImages.filter(i => i.proxyEligible)) transforms.push({item, link, entry:cache.get(link.href)});
      runTransforms();
      if (!reader && visible.has(link) && videoPreviews.size < 2) {
        prepareVideo(items.slice(0, 4).find(item => item.kind === 'video'));
      }
      for (const item of firstImages.filter(i => !i.proxyEligible)) {
        if (reader || document.hidden || !link.isConnected || !visible.has(link)) break;
        const img = prepare(item);
        const limit = setTimeout(() => { if (item.preview === img) { item.preview = null; img.removeAttribute('src'); } }, 8000);
        try { await img.decode(); } catch {} finally { clearTimeout(limit); }
      }
  }
  function watchList() {
    if (postPath.test(location.pathname) || navigator.connection?.saveData) return;
    const style = document.createElement('style');
    style.textContent = stripCss;
    (document.head || document.documentElement).append(style);
    applyStripSetting();
    const observer = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) {
          visible.add(e.target);
          // Rows re-rendered by the site reuse posts that are still cached.
          cache.get(e.target.href)?.promise.then(items => attachStrip(e.target, items), () => {});
        } else visible.delete(e.target);
      }
      schedule();
    },{rootMargin:'0px 0px 100% 0px'});
    function watch(link) {
      const url = urlOf(link.href, location.href);
      if (url?.origin !== location.origin || !postPath.test(url.pathname) || url.hash) return;
      observer.observe(link);
      if (link.matches('.list-table a.vrow:not(.notice)')) applySeen([link]);
    }
    document.querySelectorAll('a[href]').forEach(watch);
    new MutationObserver(records => {
      for (const r of records) for (const el of r.addedNodes) {
        if (el.nodeType !== 1) continue;
        if (el.matches('a[href]')) watch(el);
        el.querySelectorAll('a[href]').forEach(watch);
      }
    }).observe(document.body, {subtree:true, childList:true});
    document.addEventListener('visibilitychange', schedule);
  }

  function listSequence(table, page, seen, currentRow) {
    const posts = [];
    let afterCurrent = !currentRow;
    for (const row of table.querySelectorAll('a.vrow:not(.notice)')) {
      const post = urlOf(row.getAttribute('href'), page);
      if (!post || post.origin !== page.origin || !postPath.test(post.pathname) || post.hash) continue;
      if (row.hidden || (row.ownerDocument === document && !row.getClientRects().length)) continue;
      if (row === currentRow) afterCurrent = true;
      const key = post.pathname.replace(/\/$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      if (afterCurrent && row !== currentRow) posts.push(post.href);
    }
    let nextPage = null;
    const current = Number(page.searchParams.get('p') || page.searchParams.get('page') || 1);
    for (const a of table.ownerDocument.querySelectorAll('.pagination a[href], a[rel="next"]')) {
      const link = urlOf(a.getAttribute('href'), page);
      if (!link || link.origin !== page.origin || link.pathname !== page.pathname) continue;
      if (Number(link.searchParams.get('p') || link.searchParams.get('page')) !== current + 1) continue;
      // Keep the original tab, search and ranking even if the pager omits a default.
      for (const key of new Set(page.searchParams.keys())) {
        if (key === 'p' || key === 'page') continue;
        link.searchParams.delete(key);
        for (const value of page.searchParams.getAll(key)) link.searchParams.append(key, value);
      }
      nextPage = link.href;
      break;
    }
    return {posts, nextPage, seen:[...seen]};
  }

  async function fromList(url, start = 0, sequence) {
    reader?.close();
    markSeen(url.href);
    const view = reader = openReader(url, true, sequence);
    try {
      const entry = cache.get(url.href);
      cache.delete(url.href);
      let items;
      if (entry && Date.now() - entry.time < 120000) {
        try { items = await entry.promise; if (!items.length) items = null; } catch {}
      }
      if (!view.signal.aborted && !items) items = await readPost(url, view.signal);
      if (!view.signal.aborted) view.show(items, start);
    } catch {
      if (!view.signal.aborted) view.fail(start);
    }
  }

  window.addEventListener('click', event => {
    if (reader || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    if (articleMode()) return; // Let arca.live open the post normally.
    const thumb = event.target.closest?.('.arca-strip [data-arca-page]');
    const link = event.target.closest?.('a[href]');
    if (!thumb && (!link || link.hasAttribute('download'))) return;
    const url = urlOf(thumb ? thumb.closest('.arca-strip').dataset.href : link.href, location.href);
    if (!url || url.origin !== location.origin || !postPath.test(url.pathname) || url.hash) return;
    const start = thumb ? Number(thumb.dataset.arcaPage) || 0 : 0;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (performance.now() < blockListUntil) return;
    const table = link?.matches('a.vrow:not(.notice)') && link.closest('.list-table');
    const sequence = table && !postPath.test(location.pathname) ? listSequence(table, new URL(location.href), new Set(), link) : null;
    history.pushState({[stateKey]:true, start, sequence}, '', url.href);
    fromList(url, start, sequence);
  }, true);

  window.addEventListener('popstate', () => {
    reader?.close();
    reader = null;
    if (history.state?.[stateKey]) fromList(new URL(location.href), history.state.start || 0, history.state.sequence);
    else { applyStripSetting(); applySeen(); schedule(); }
  });

  function openGalleryHere(article) {
    article.querySelectorAll('video').forEach(video => video.pause());
    markSeen(location.href);
    reader = openReader(new URL(location.href), false);
    const items = collect(article, location.href);
    items.title = titleOf(document);
    reader.show(items);
  }
  // Floating button on the regular article view that switches back to gallery mode.
  function showGalleryButton(article) {
    if (document.querySelector('[data-arca-gallery-switch]')) return;
    const host = document.createElement('div');
    host.dataset.arcaGallerySwitch = '';
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>
      button { position:fixed; z-index:2147483000; left:max(14px,env(safe-area-inset-left)); bottom:max(16px,env(safe-area-inset-bottom));
        display:flex; align-items:center; gap:6px; min-height:44px; padding:0 16px 0 12px; border:0; border-radius:22px;
        background:#1d1f24; color:#fff; font:600 14px/1 system-ui,sans-serif; box-shadow:0 4px 14px #0006; cursor:pointer;
        -webkit-tap-highlight-color:transparent }
      button:active { transform:scale(.96) } button:focus-visible { outline:2px solid #a6b5ff; outline-offset:2px }
      svg { width:20px; height:20px; fill:none; stroke:#a6b5ff; stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round }
    </style><button type="button" aria-label="갤러리 뷰어로 전환"><svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01"/></svg>갤러리로 보기</button>`;
    const button = root.querySelector('button');
    // Sit above arca.live's own floating buttons when they would overlap at the bottom.
    function place() {
      if (!host.isConnected) { removeEventListener('resize', place); return; }
      button.style.bottom = '';
      const mine = button.getBoundingClientRect();
      const theirs = [...document.querySelectorAll('.nav-control')].map(el => el.getBoundingClientRect())
        .filter(r => r.width && r.left < mine.right && r.right > mine.left && r.bottom > mine.top && r.top < mine.bottom);
      if (theirs.length) button.style.bottom = (innerHeight - Math.min(...theirs.map(r => r.top)) + 10) + 'px';
    }
    addEventListener('resize', place);
    button.onclick = () => {
      setArticleMode(false);
      removeEventListener('resize', place);
      host.remove();
      const clean = new URL(location.href);
      clean.searchParams.delete('arca_view');
      clean.hash = '';
      history.replaceState(history.state, '', clean.href);
      openGalleryHere(article);
    };
    document.body.append(host);
    place();
    setTimeout(place, 1500); // arca.live may add its buttons after load.
  }

  function start() {
    if (!postPath.test(location.pathname)) { watchList(); return; }
    if (reader) return;
    if (new URL(location.href).searchParams.get('arca_view') === 'article' || articleMode()) {
      const article = bodyOf(document);
      if (article) showGalleryButton(article);
      if (location.hash === '#comment') {
        const jump = () => {
          const target = document.querySelector('#comment, #comments, .comment-list, .comment-wrapper');
          if (target) target.scrollIntoView();
          return !!target;
        };
        if (!jump()) {
          const observer = new MutationObserver(() => { if (jump()) observer.disconnect(); });
          observer.observe(document.body,{subtree:true,childList:true});
          setTimeout(() => observer.disconnect(),15000);
        }
      }
      return;
    }
    const article = bodyOf(document);
    if (!article) return; // Keep login, permission and error pages usable.
    openGalleryHere(article);
  }
  window.addEventListener('pageshow', () => console.info('arca-gallery:visibility'));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
