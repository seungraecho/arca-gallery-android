// ==UserScript==
// @name         아카라이브 만화 뷰어
// @namespace    arca-gallery.local
// @version      1.5.0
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

  function prepareSmall(item) {
    const url = new URL('https://wsrv.nl/');
    url.search = new URLSearchParams({url:item.urls[0], w:'480', output:'webp', q:'75'});
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.fetchPriority = 'low';
    item.small = img;
    img.src = url.href;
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
      items.push({kind, urls, proxyEligible: publicPost && kind === 'img' && originalOnly(urls, el),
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
    .back { justify-self:start; font-size:14px } nav button { font-size:24px }
    .status { z-index:1; margin:16px; text-align:center; color:#d7d9dc }
    .status a { display:block; margin:12px; color:#fff }
    [hidden] { display:none!important }
  `;

  function openReader(url, pushed) {
    const host = document.createElement('div');
    const root = host.attachShadow({mode:'open'});
    root.innerHTML = `<style>${css}</style><dialog aria-label="게시글 갤러리">
      <main><div class="pages"></div><div class="status" role="status"></div></main>
      <footer><button class="back" aria-label="목록으로 돌아가기">‹ 목록</button>
      <nav aria-label="미디어 이동"><button class="prev" aria-label="이전 항목">‹</button>
      <output aria-live="polite"></output><button class="next" aria-label="다음 항목">›</button></nav></footer></dialog>`;
    document.body.append(host);
    const get = selector => root.querySelector(selector);
    const dialog = get('dialog'), pages = get('.pages'), status = get('.status');
    const prev = get('.prev'), next = get('.next'), count = get('output');
    const controller = new AbortController();
    let items = [], current = 0;
    const mounted = new Map();
    let nextPhoto = 0;

    async function preloadPhotos() {
      while (!controller.signal.aborted && nextPhoto < items.length) {
        const index = nextPhoto++;
        const item = items[index];
        if (item.kind !== 'img' || mounted.has(index) || item.preview || item.small) continue;
        const loaders = item.proxyEligible ? [prepareSmall, prepare] : [prepare];
        for (const load of loaders) {
          if (controller.signal.aborted || mounted.has(index)) break;
          const img = load(item);
          let timeout;
          try {
            await Promise.race([img.decode(), new Promise((_, reject) => {
              timeout = setTimeout(() => reject(Error('Image load timeout')), 45000);
            })]);
            break;
          } catch {
            if (img.isConnected) break;
            img.removeAttribute('src');
            if (item.small === img) item.small = null;
            if (item.preview === img) item.preview = null;
          } finally { clearTimeout(timeout); }
        }
      }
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

    function mount(index) {
      const item = items[index], slot = pages.children[index];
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
        media.autoplay = true;
        media.muted = true;
        media.preload = 'auto';
        if (item.poster) media.poster = item.poster;
      } else {
        media.title = '삽입 영상';
        media.allowFullscreen = true;
      }
      const small = item.small;
      let source = small ? -1 : 0;
      let fallbackTimer;
      media.onerror = () => {
        clearTimeout(fallbackTimer);
        if (!slot.contains(media)) return;
        if (source === -1) item.small = null;
        if (++source < item.urls.length) media.src = item.urls[source];
        else slot.textContent = '이 항목을 불러오지 못했어요.';
      };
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
      if (item.kind === 'video') media.play().catch(() => {});
    }

    function update() {
      prev.disabled = current === 0;
      next.disabled = current >= items.length - 1;
      count.textContent = items.length ? `${current + 1} / ${items.length}` : '';
      get('nav').hidden = !items.length;
      // Keep neighbors ready without starting other video players.
      const wanted = i => i === current || (Math.abs(i - current) === 1 && items[i].kind === 'img');
      for (const [i, media] of mounted) {
        if (wanted(i)) continue;
        if (media.localName === 'video') {
          media.pause();
          media.removeAttribute('src');
          media.load();
        }
        pages.children[i].replaceChildren();
        mounted.delete(i);
      }
      for (let i = Math.max(0, current - 1); i <= Math.min(items.length - 1, current + 1); i++) {
        if (wanted(i) && !mounted.has(i)) mount(i);
      }
      if (navigator.connection?.saveData) return;
      prepareVideo(items.slice(current + 1, current + 7).find(item => item.kind === 'video'));
    }

    function step(delta) {
      const target = Math.max(0, Math.min(items.length - 1, current + delta));
      pages.scrollTo({left:target * pages.clientWidth, behavior:'auto'});
    }
    pages.addEventListener('click', event => {
      const slot = event.target.closest('section');
      if (items[current]?.kind !== 'img' || slot !== pages.children[current] || event.button !== 0) return;
      const bounds = pages.getBoundingClientRect();
      step(event.clientX < bounds.left + bounds.width / 2 ? -1 : 1);
    });
    pages.addEventListener('scroll', () => {
      if (!pages.clientWidth || !items.length) return;
      const i = Math.max(0, Math.min(items.length - 1, Math.round(pages.scrollLeft / pages.clientWidth)));
      if (i !== current) { current = i; update(); }
    }, {passive:true});
    prev.onclick = () => step(-1);
    next.onclick = () => step(1);
    // Embedded players own touches inside their frames; the bottom bar is also swipeable.
    const bar = get('footer');
    let touchStart;
    bar.addEventListener('touchstart', e => {
      touchStart = e.touches.length === 1 ? e.touches[0] : null;
    }, {passive:true});
    bar.addEventListener('touchcancel', () => { touchStart = null; });
    bar.addEventListener('touchend', e => {
      if (!touchStart) return;
      const dx = e.changedTouches[0].clientX - touchStart.clientX;
      const dy = e.changedTouches[0].clientY - touchStart.clientY;
      touchStart = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
        e.preventDefault();
        step(dx < 0 ? 1 : -1);
      }
    }, {passive:false});
    get('.back').onclick = leave;
    dialog.addEventListener('cancel', e => { e.preventDefault(); leave(); });
    dialog.addEventListener('keydown', e => {
      if (e.composedPath()[0]?.localName === 'video') return;
      if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
      }
    });
    message('불러오는 중…');
    update();
    dialog.showModal();
    return {
      signal:controller.signal,
      show(mediaItems) {
        items = mediaItems;
        const fragment = document.createDocumentFragment();
        for (const _ of items) fragment.append(document.createElement('section'));
        pages.replaceChildren(fragment);
        message(items.length ? '' : '이 글에는 이미지나 영상이 없어요.');
        update();
        if (!navigator.connection?.saveData) {
          preloadPhotos();
          setTimeout(preloadPhotos, 0);
        }
      },
      fail() { message('게시글을 불러오지 못했어요.', true); },
      close() {
        controller.abort();
        for (const item of items) {
          dropPreview(item);
          for (const img of [item.preview, item.small]) {
            if (img && !img.isConnected && !img.complete) img.removeAttribute('src');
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
      img.decode().catch(() => { if (!img.isConnected) item.small = null; }).finally(() => {
        clearTimeout(timeout);
        transforming--;
        runTransforms();
      });
    }
  }
  let timer, busy = false;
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
    if (busy || reader || document.hidden || navigator.connection?.saveData) return;
    runTransforms();
    const now = Date.now();
    for (const [key, entry] of cache) if (now - entry.time > 120000) discard(key);
    const link = [...visible].find(a => a.isConnected && !cache.has(a.href));
    if (!link) return;
    busy = true;
    const key = link.href;
    // Only keep the nearest candidates. Avoid repeatedly evicting visible links.
    if (cache.size >= 16) {
      const active = new Set([...visible].map(a => a.href));
      const oldest = [...cache.keys()].find(k => !active.has(k));
      if (!oldest) { busy = false; return; }
      discard(oldest);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    const promise = readPost(new URL(key), controller.signal, true);
    cache.set(key, {time:now, promise});
    try {
      const items = await promise;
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
    finally { clearTimeout(timeout); busy = false; schedule(); }
  }
  function watchList() {
    if (postPath.test(location.pathname) || navigator.connection?.saveData) return;
    const observer = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      schedule();
    });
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

  async function fromList(url) {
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
      if (!view.signal.aborted) view.show(items);
    } catch {
      if (!view.signal.aborted) view.fail();
    }
  }

  window.addEventListener('click', event => {
    if (reader || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const link = event.target.closest?.('a[href]');
    if (!link || link.hasAttribute('download')) return;
    const url = urlOf(link.href, location.href);
    if (!url || url.origin !== location.origin || !postPath.test(url.pathname) || url.hash) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    history.pushState({[stateKey]:true}, '', url.href);
    fromList(url);
  }, true);

  window.addEventListener('popstate', () => {
    reader?.close();
    reader = null;
    if (history.state?.[stateKey]) fromList(new URL(location.href));
    else schedule();
  });

  function start() {
    if (!postPath.test(location.pathname)) { watchList(); return; }
    if (reader) return;
    const article = bodyOf(document);
    if (!article) return; // Keep login, permission and error pages usable.
    article.querySelectorAll('video').forEach(video => video.pause());
    reader = openReader(new URL(location.href), false);
    reader.show(collect(article, location.href));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true});
  else start();
})();
