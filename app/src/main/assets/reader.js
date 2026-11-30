// ==UserScript==
// @name         아카라이브 만화 뷰어
// @namespace    arca-gallery.local
// @version      2.0.0
// @description  게시글을 선택하면 본문 사진과 영상을 한 장씩 가로로 넘겨 봅니다.
// @match        https://arca.live/*
// @match        https://www.arca.live/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  if (window.top !== window.self || !['https://arca.live', 'https://www.arca.live'].includes(location.origin)) return;
  if (window.__arcaGalleryAndroidLoaded) return;
  window.__arcaGalleryAndroidLoaded = true;

  const postPath = /^\/b\/[^/]+\/\d+\/?$/;
  const stateKey = '__arcaMediaReader';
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
    img.src = smallUrl(item.urls[0]);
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
      font:15px/1.4 system-ui,sans-serif; overscroll-behavior:contain }
    dialog[open] { display:flex; flex-direction:column }
    dialog::backdrop { background:#090a0b }
    main { flex:1; min-height:0; position:relative; display:grid; place-items:center }
    .pages { position:absolute; inset:0; display:flex; overflow-x:auto; overflow-y:hidden;
      scroll-snap-type:x mandatory; overscroll-behavior:contain; scrollbar-width:none; direction:ltr }
    .pages::-webkit-scrollbar { display:none }
    section { flex:0 0 100%; min-width:0; height:100%; display:grid; place-items:center;
      scroll-snap-align:center; scroll-snap-stop:always }
    img,video { display:block; width:100%; height:100%; min-height:0; min-width:0; object-fit:contain }
    iframe { border:0; width:100%; height:100%; max-height:56.25vw }
    footer { display:grid; grid-template-columns:1fr auto 1fr; align-items:center;
      padding:4px max(12px,env(safe-area-inset-right)) max(4px,env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));
      background:#101113; color:#d7d9dc }
    nav { display:flex; align-items:center; gap:6px }
    output { min-width:54px; text-align:center; font-size:13px; font-variant-numeric:tabular-nums }
    button { font:inherit; color:inherit; background:transparent; border:0; padding:0 12px;
      min-width:44px; min-height:44px; cursor:pointer; border-radius:8px }
    button:disabled { opacity:.25; cursor:default }
    button:focus-visible { outline:2px solid #ddd; outline-offset:-3px }
    .back { justify-self:end } .menu { justify-self:start } nav button { font-size:24px }
    .jump { font-size:14px; padding:0 4px }
    .panel { position:absolute; bottom:calc(54px + env(safe-area-inset-bottom)); left:10px;
      z-index:3; padding:8px; background:#24262b; border-radius:10px; box-shadow:0 4px 18px #0008 }
    .panel button,.panel label {display:block;text-align:left;width:100%;box-sizing:border-box}
    .panel label {padding:12px 8px}
    form.panel {left:50%;top:18%;bottom:auto;transform:translateX(-50%);white-space:nowrap}
    form input {font:inherit;width:5em;padding:8px} form.panel button {display:inline;width:auto}
    section {overflow:hidden; touch-action:pan-x}
    section.zoomed {touch-action:none}
    footer {z-index:2} .panel input {font-size:16px}
    .status { z-index:1; margin:16px; text-align:center; color:#d7d9dc }
    .status a { display:block; margin:12px; color:#fff }

    .tools, .page-tools {display:flex;align-items:center}
    .tools button {padding:0 5px}
    .page-tools {flex-direction:column;min-width:0}
    .slider {width:100%;height:22px;margin:0;accent-color:#a6b5ff}
    .options {bottom:72px;max-height:calc(100% - 88px);overflow:auto;min-width:min(265px,85vw)}
    details summary {cursor:pointer;padding:12px 8px;font-weight:600;list-style:none}
    details summary::after {content:'⌄';float:right}
    details[open] summary::after {content:'⌃'}
    .options details label {display:flex;align-items:center;justify-content:space-between;gap:12px}
    .options input {accent-color:#a6b5ff}
    .layout-preview {display:block;text-align:center;font-size:24px;color:#b9c4ff}
    .overview {position:absolute;inset:auto 0 0;z-index:5;background:#202126;border-radius:16px 16px 0 0;height:55%;display:flex;flex-direction:column;padding:0 8px 8px;box-sizing:border-box}
    .overview.full {height:100%}
    .overview header {display:flex;align-items:center;justify-content:space-between;touch-action:none}
    .thumbs {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-content:start;overflow:auto;gap:6px;overscroll-behavior:contain}
    .thumbs button {position:relative;aspect-ratio:3/4;background:#32343a;overflow:hidden;padding:0}
    .thumbs [aria-current=true] {outline:3px solid #a6b5ff;outline-offset:-3px}
    .thumbs img,.thumbs video {object-fit:cover;pointer-events:none}
    .thumbs b {position:absolute;right:5px;bottom:5px;background:#181923dd;color:white;border-radius:7px;padding:2px 6px}
    .pages.vertical {flex-direction:column;overflow:hidden auto;scroll-snap-type:y mandatory}
    .pages.vertical section {width:100%;min-height:0;touch-action:pan-y}
    .pages.free {scroll-snap-type:none}
    .pages section.zoomed {touch-action:none}
    .pages.unfit section {display:flex;overflow:auto;touch-action:pan-x pan-y}
    .pages.unfit section img,.pages.unfit section video {width:auto;height:auto;min-width:auto;min-height:auto;margin:auto;flex:none}
    @media(max-width:360px){footer {padding-inline:3px} nav {gap:0} .tools button,.back {padding-inline:3px}}
    [hidden] { display:none!important }
  `;

  function openReader(url, pushed) {
    const host = document.createElement('div');
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>${css}</style><dialog aria-label="게시글 갤러리">
      <main><div class="pages"></div><div class="status" role="status"></div></main>
      <div class="panel options" hidden><button class="save">현재 미디어 저장</button><button class="save-all">전체 미디어 저장</button>
      <button class="article">게시글 보기</button><button class="comments">댓글 보기</button>
      <details><summary>고급</summary><span class="layout-preview" aria-hidden="true"></span>
      <label>방향 <select class="axis"><option value="x">가로</option><option value="y">세로</option></select></label>
      <label>레이아웃 <select class="layout"><option value="1">한 장</option><option value="2">두 장</option><option value="auto">자동</option></select></label>
      <label>표지는 한 장으로 <input class="cover" type="checkbox"></label>
      <label>역방향 <input class="reverse" type="checkbox"></label>
      <label>페이지 단위로 넘기기 <input class="snap" type="checkbox" checked></label>
      <label>페이지 즉시 넘기기 <input class="instant" type="checkbox" checked></label>
      <label>페이지를 화면에 맞추기 <input class="fit" type="checkbox" checked></label>
      <label>확대 화면 유지 <input type="checkbox" class="keep"></label>
      <label>목록에 사진 미리보기 <input class="strip" type="checkbox" checked></label></details></div>
      <aside class="overview" hidden aria-label="미디어 한눈에 보기"><header><button class="expand">전체 화면 ⌃</button><button class="dismiss">닫기</button></header><div class="thumbs"></div></aside>
      <form class="panel picker" hidden><label>페이지 <input type="number" inputmode="numeric" min="1" required></label>
      <button type="submit">이동</button><button type="button" class="cancel">취소</button></form>
      <footer><div class="tools"><button class="menu" aria-expanded="false">☰ 메뉴</button><button class="grid-button" aria-label="미디어 한눈에 보기">⊞</button></div><div class="page-tools"><input class="slider" type="range" min="1" step="1" aria-label="페이지 조절">
      <nav aria-label="미디어 이동"><button class="prev" aria-label="이전 항목">‹</button>
      <button class="jump" aria-label="페이지 지정"><output aria-live="polite"></output></button><button class="next" aria-label="다음 항목">›</button></nav></div>
      <button class="back" aria-label="목록으로 돌아가기">‹ 목록</button></footer></dialog>`;
    document.body.append(host);
    const get = selector => root.querySelector(selector);
    const dialog = get('dialog'), pages = get('.pages'), status = get('.status');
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
    for (const key of ['axis','layout','cover','reverse','snap','instant','fit','strip']) {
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
    let groups = [], groupOf = [], position = [], groupIndex = 0;
    const vertical = () => settings.axis === 'y';
    const extent = () => vertical() ? pages.clientHeight : pages.clientWidth;
    function arrange() {
      const dual = settings.layout === '2' || (settings.layout === 'auto' && pages.clientWidth > pages.clientHeight);
      pages.classList.toggle('vertical', vertical());
      pages.classList.toggle('free', !settings.snap);
      pages.classList.toggle('unfit', !settings.fit);
      get('.layout-preview').textContent = (vertical() ? (settings.reverse ? '↑' : '↓') : (settings.reverse ? '←' : '→')) + (dual ? ' ▯▯' : ' ▯');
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
      get('.expand').textContent = full ? '줄이기 ⌄' : '전체 화면 ⌃';
    }
    get('.expand').onclick = () => expand(!overview.classList.contains('full'));
    get('.dismiss').onclick = closePanels;
    const handle = get('.overview header');
    let handleY;
    handle.onpointerdown = e => { handleY = e.clientY; };
    handle.onpointerup = e => {
      if (Math.abs(e.clientY-handleY)>35) expand(e.clientY < handleY);
    };
    get('.grid-button').onclick = () => {
      closePanels(); expand(false); overview.hidden = false;
      const fragment = document.createDocumentFragment();
      items.forEach((item,i) => {
        const button = document.createElement('button');
        button.setAttribute('aria-label',(i+1)+'페이지');
        button.setAttribute('aria-current', String(i===current));
        if (item.kind === 'img' || item.poster || item.urls[0].includes('youtube')) {
          const img = new Image(); img.loading = 'lazy'; img.alt = '';
          img.src = item.poster || (item.kind === 'img' ? item.urls[0] : 'https://i.ytimg.com/vi/'+new URL(item.urls[0]).pathname.split('/').pop()+'/hqdefault.jpg');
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
    function closePanels() {
      get('.options').hidden = get('.picker').hidden = overview.hidden = true;
      thumbObserver?.disconnect();
      thumbs.replaceChildren();
      get('.menu').setAttribute('aria-expanded','false');
    }
    get('.menu').onclick = () => {
      const open = get('.options').hidden;
      closePanels();
      get('.options').hidden = !open;
      get('.menu').setAttribute('aria-expanded', String(open));
    };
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
      const dest = new URL(url);
      dest.searchParams.set('arca_view', 'article');
      dest.hash = comments ? 'comment' : '';
      location.replace(dest.href);
    }
    get('.article').onclick = () => openArticle(false);
    get('.comments').onclick = () => openArticle(true);
    function save(all) {
      const files = items.map((item,i) => ({url:item.download, page:i+1})).filter(f => f.url && (all || f.page === current+1));
      closePanels();
      if (!files.length) return;
      window.__arcaGalleryDownloads = {files, skipped:all ? items.length-files.length : 0};
      location.href = 'arcagallery://save';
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

    function message(text, original = false) {
      status.textContent = text;
      status.hidden = !text;
      if (original) {
        const link = document.createElement('a');
        link.href = url.href;
        link.textContent = '원문 열기';
        link.addEventListener('click', e => { e.preventDefault(); location.reload(); });
        status.append(link);
      }
    }

    function leave() {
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
      if (item.kind === 'video' && media.autoplay) media.play().catch(() => {});
    }

    function update() {
      get('.save').disabled = !items[current]?.download;
      get('.save-all').disabled = !items.some(item => item.download);
      slider.max = Math.max(1,items.length); slider.value = current+1;
      slider.hidden = !items.length; slider.disabled = items.length < 2;
      get('.grid-button').disabled = !items.length;
      prev.disabled = groupIndex === 0;
      next.disabled = groupIndex >= groups.length - 1;
      count.textContent = items.length ? `${current + 1} / ${items.length}` : '';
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
      const group = groups[groupIndex + delta];
      if (group) jump(group[0]);
    }
    pages.addEventListener('click', event => {
      if (!overview.hidden || !get('.options').hidden || !get('.picker').hidden) { closePanels(); return; }
      if (performance.now() < suppressTap) return;
      const slot = event.target.closest('section');
      if (!slot || event.target.localName !== 'img' || event.button !== 0) return;
      const bounds = pages.getBoundingClientRect();
      const before = vertical() ? event.clientY < bounds.top+bounds.height/2 : event.clientX < bounds.left+bounds.width/2;
      step(before !== settings.reverse ? -1 : 1);
    });
    pages.addEventListener('scroll', () => {
      if (!extent() || !groups.length) return;
      const index = Math.max(0,Math.min(groups.length-1,Math.round((vertical()?pages.scrollTop:pages.scrollLeft)/extent())));
      const logical = settings.reverse ? groups.length-1-index : index;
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
    get('.back').onclick = leave;
    dialog.addEventListener('cancel', e => { e.preventDefault(); if (!overview.hidden || !get('.options').hidden || !get('.picker').hidden) closePanels(); else leave(); });
    dialog.addEventListener('keydown', e => {
      if (['video','input','select'].includes(e.composedPath()[0]?.localName)) return;
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        step((e.key === 'ArrowLeft' ? -1 : 1)*(settings.reverse?-1:1));
      }
    });
    window.__arcaCloseGalleryPanel = () => {
      if (overview.hidden && get('.options').hidden && get('.picker').hidden) return false;
      closePanels(); return true;
    };
    message('불러오는 중…');
    update();
    dialog.showModal();
    return {
      signal:controller.signal,
      show(mediaItems, start = 0) {
        items = mediaItems;
        const fragment = document.createDocumentFragment();
        for (const _ of items) fragment.append(document.createElement('section'));
        pages.replaceChildren(fragment);
        // A list thumbnail opens its own page; preparing continues from there.
        current = Math.max(0, Math.min(items.length - 1, start));
        arrange();
        message(items.length ? '' : '이 글에는 이미지나 영상이 없어요.');
        update();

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
      close() {
        delete window.__arcaCloseGalleryPanel; resize.disconnect(); closePanels();
        window.removeEventListener('online',reconnect);
        controller.abort();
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
        host.remove();
      }
    };
  }

  async function readPost(url, signal, publicPost = false) {
    const response = await fetch(url, {credentials:publicPost ? 'omit' : 'same-origin', signal});
    if (!response.ok || new URL(response.url).origin !== location.origin) throw Error();
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const article = bodyOf(template.content);
    if (!article) throw Error();
    return collect(article, url.href, publicPost);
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
    .arca-strip button { flex:0 1 72px; aspect-ratio:1; min-width:0; padding:0; border:0; border-radius:6px;
      overflow:hidden; background:#8882; cursor:pointer }
    .arca-strip button:focus-visible { outline:2px solid currentColor; outline-offset:1px }
    .arca-strip img { display:block; width:100%; height:100%; object-fit:cover }
    .arca-strip span { flex:none; margin-left:4px; font-size:12px; opacity:.7; font-variant-numeric:tabular-nums }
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
      img.loading = 'lazy';
      img.decoding = 'async';
      img.draggable = false;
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
    const total = document.createElement('span');
    total.textContent = `${items.length}장`;
    strip.append(total);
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
    timer = setTimeout(warm, 300);
  }
  async function warm() {
    if (busy >= 2 || reader || document.hidden || navigator.connection?.saveData) return;
    runTransforms();
    const now = Date.now();
    for (const [key, entry] of cache) if (now - entry.time > 120000) discard(key);
    const link = [...visible].filter(a => a.isConnected && !cache.has(a.href))
      .sort((a,b) => a.getBoundingClientRect().top-b.getBoundingClientRect().top)[0];
    if (!link) return;

    const key = link.href;
    // Only keep the nearest candidates. Avoid repeatedly evicting visible links.
    if (cache.size >= 16) {
      const active = new Set([...visible].map(a => a.href));
      const oldest = [...cache.keys()].find(k => !active.has(k));
      if (!oldest) return;
      discard(oldest);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const promise = readPost(new URL(key), controller.signal, true);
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
      const firstImages = items.filter(i => i.kind === 'img').slice(0, 4);
      for (const item of firstImages.filter(i => i.proxyEligible)) transforms.push({item, link, entry:cache.get(key)});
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
    } catch { /* A foreground tap retries failed background requests. */ }
    finally { clearTimeout(timeout); busy--; schedule(); }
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
      if (url?.origin === location.origin && postPath.test(url.pathname) && !url.hash) observer.observe(link);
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

  async function fromList(url, start = 0) {
    reader?.close();
    const view = reader = openReader(url, true);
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
    const thumb = event.target.closest?.('.arca-strip [data-arca-page]');
    const link = event.target.closest?.('a[href]');
    if (!thumb && (!link || link.hasAttribute('download'))) return;
    const url = urlOf(thumb ? thumb.closest('.arca-strip').dataset.href : link.href, location.href);
    if (!url || url.origin !== location.origin || !postPath.test(url.pathname) || url.hash) return;
    const start = thumb ? Number(thumb.dataset.arcaPage) || 0 : 0;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (performance.now() < blockListUntil) return;
    history.pushState({[stateKey]:true, start}, '', url.href);
    fromList(url, start);
  }, true);

  window.addEventListener('popstate', () => {
    reader?.close();
    reader = null;
    if (history.state?.[stateKey]) fromList(new URL(location.href), history.state.start || 0);
    else { applyStripSetting(); schedule(); }
  });

  function start() {
    if (!postPath.test(location.pathname)) { watchList(); return; }
    if (reader) return;
    if (new URL(location.href).searchParams.get('arca_view') === 'article') {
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
    article.querySelectorAll('video').forEach(video => video.pause());
    reader = openReader(new URL(location.href), false);
    reader.show(collect(article, location.href));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
