'use strict';

const byId = id => document.getElementById(id);
const grid = byId('grid'), results = byId('results'), notice = byId('notice'), more = byId('more');
const wordInput = byId('word'), suggestions = byId('suggestions');
let search, gallery, siteRequest;
let scrollPosition = 0, opener;
let contextSource = {kind:'tag', endpoint:'artworks', params:{order:'date_d', mode:'all', s_mode:'s_tag', type:'all'}};
const workCache = new Map(), preloadQueue = [];
let preloadActive = 0;
const visibility = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
        visibility.unobserve(entry.target);
        const work = search?.works.find(work => String(work.id) === entry.target.dataset.id);
        if (work && !navigator.connection?.saveData) { preloadQueue.push(work); preloadWorks(); }
    }
}, {root:results, rootMargin:'150px'}) : null;

function cachedArtwork(work) {
    const key = String(work.id);
    if (workCache.has(key)) return workCache.get(key).promise;
    const record = {};
    if (workCache.size >= 24) {
        const [oldKey, old] = workCache.entries().next().value;
        if (!old.preview?.isConnected) old.preview?.removeAttribute('src');
        workCache.delete(oldKey);
    }
    record.promise = json('/ajax/illust/' + key + (Number(work.illustType) === 2 ? '/ugoira_meta' : '/pages'), search.controller.signal)
        .catch(error => { if (workCache.get(key) === record) workCache.delete(key); throw error; });
    workCache.set(key, record);
    return record.promise;
}
function preloadWorks() {
    while (preloadActive < 2 && preloadQueue.length) {
        const work = preloadQueue.shift(), state = search;
        preloadActive++;
        cachedArtwork(work).then(body => {
            if (state !== search || Number(work.illustType) === 2) return;
            const url = body[0]?.urls?.regular;
            if (url) { const img = new Image(); img.fetchPriority = 'low'; img.src = url; workCache.get(String(work.id)).preview = img; }
        }).catch(() => {}).finally(() => { preloadActive--; preloadWorks(); });
    }
}
function clearWorkCache() {
    visibility?.disconnect(); preloadQueue.length = 0;
    for (const entry of workCache.values()) entry.preview?.removeAttribute('src');
    workCache.clear();
}

async function json(path, signal) {
    const response = await fetch(path, {signal});
    if (!response.ok) throw Error('request failed');
    const result = await response.json();
    if (result.error || !result.body) throw Error('work unavailable');
    return result.body;
}

function seenWorks() {
    try { return JSON.parse(localStorage.getItem('pixivGallery.seen') || '[]'); } catch { return []; }
}
function markSeen(id) {
    try { localStorage.setItem('pixivGallery.seen', JSON.stringify([...seenWorks().filter(other => other !== id), id].slice(-500))); } catch {}
    for (const tile of grid.children) if (tile.dataset.id === id) tile.classList.add('seen');
}
function openSite(id, comments = false) {
    location.href = 'pixivgallery://artwork/' + id + (comments ? '?comments=1' : '');
}
function tile(work, position) {
    const button = document.createElement('button');
    button.className = 'tile'; button.dataset.id = String(work.id);
    button.classList.toggle('seen', seenWorks().includes(String(work.id)));
    button.setAttribute('aria-label', work.title + ', ' + work.pageCount + '장');
    const img = new Image();
    img.loading = 'lazy'; img.alt = work.title; img.src = work.url;
    const label = document.createElement('strong');
    label.className = 'tile-title'; label.textContent = work.title;
    button.append(img, label);
    if (work.pageCount > 1) {
        const total = document.createElement('span'); total.textContent = work.pageCount + '장'; button.append(total);
    }
    button.onclick = () => {
        opener = button; scrollPosition = results.scrollTop;
        if (window.pixivArticleMode()) openSite(work.id);
        else openWork(position);
    };
    visibility?.observe(button);
    return button;
}

async function appendResults(state) {
    const number = state.page + 1;
    const source = state.source || contextSource;
    let data, ended;
    if (source.kind === 'author') {
        const offset = state.page * 48;
        if (source.bookmarks || state.word) {
            const params = new URLSearchParams({tag:state.word, offset:String(offset), limit:'48', rest:source.rest || 'show', lang:'ko'});
            const endpoint = source.bookmarks ? 'illusts/bookmarks' : 'illusts/tag';
            const body = await json('/ajax/user/' + source.id + '/' + endpoint + '?' + params, state.controller.signal);
            data = body.works; ended = offset + 48 >= Number(body.total) || !data?.length;
        } else {
            if (!state.authorIds) {
                const profile = await json('/ajax/user/' + source.id + '/profile/all?lang=ko', state.controller.signal);
                state.authorIds = [...new Set([
                    ...Object.keys(source.category === 'manga' ? {} : profile.illusts || {}),
                    ...Object.keys(source.category === 'illustrations' ? {} : profile.manga || {})
                ])].filter(id => /^\d+$/.test(id)).sort((a,b) => source.order === 'date' ? Number(a)-Number(b) : Number(b)-Number(a));
            }
            const ids = state.authorIds.slice(offset, offset+48), params = new URLSearchParams({work_category:'illustManga',is_first_page:number === 1 ? '1' : '0',lang:'ko'});
            for (const id of ids) params.append('ids[]', id);
            const body = ids.length ? await json('/ajax/user/' + source.id + '/profile/illusts?' + params, state.controller.signal) : {works:{}};
            data = ids.map(id => body.works?.[id]).filter(Boolean); ended = offset+48 >= state.authorIds.length;
        }
    } else {
        const params = new URLSearchParams({...source.params, word:state.word, p:String(number), lang:'ko'});
        const body = await json('/ajax/search/' + source.endpoint + '/' + encodeURIComponent(state.word) + '?' + params, state.controller.signal);
        const group = body.illustManga || body.illust || body.manga;
        data = group?.data; ended = !data?.length || number >= Number(group?.lastPage);
    }
    if (!Array.isArray(data)) throw Error('invalid search response');
    if (state !== search) return;
    const fragment = document.createDocumentFragment();
    for (const work of data) {
        const id = String(work.id);
        if (!/^\d+$/.test(id) || state.ids.has(id) || work.isMasked || !work.url) continue;
        if (source.kind === 'author' && ((source.category === 'manga' && Number(work.illustType) !== 1)
            || (source.category === 'illustrations' && Number(work.illustType) === 1)
            || (source.type === 'ugoira' && Number(work.illustType) !== 2))) continue;
        state.ids.add(id); fragment.append(tile(work, state.works.length)); state.works.push(work);
    }
    grid.append(fragment); state.page = number;
    state.ended = ended;
}

// The list and the viewer share requests at a search-page boundary.
function loadMore(state) {
    if (state.pending) return state.pending;
    more.disabled = true; more.hidden = true;
    notice.textContent = '검색 결과를 불러오는 중…'; notice.hidden = false;
    state.pending = appendResults(state).then(() => {
        if (state !== search) return;
        notice.textContent = state.ended ? '검색 결과가 없어요.' : '이 페이지에 표시할 그림이 없어요.';
        notice.hidden = state.works.length > 0; more.textContent = '더 보기';
    }).catch(error => {
        if (state === search) { notice.textContent = '검색 결과를 불러오지 못했어요.'; more.textContent = '다시 시도'; }
        throw error;
    }).finally(() => {
        state.pending = null;
        if (state === search) { more.disabled = false; more.hidden = state.ended; }
    });
    return state.pending;
}

function refreshSearch() {
    siteRequest?.abort();
    closeViewer(true); dismissSuggestions();
    const word = wordInput.value.trim() || (contextSource.kind === 'tag' ? search?.word : '') || '';
    if (!word && contextSource.kind === 'tag') return;
    wordInput.value = word; wordInput.blur(); search?.controller.abort();
    clearWorkCache();
    search = {word, source:contextSource, controller:new AbortController(), works:[], ids:new Set(), page:contextSource.startPage || 0, ended:false};
    grid.replaceChildren(); results.scrollTop = 0; loadMore(search).catch(() => {});
}
byId('search').onsubmit = e => { e.preventDefault(); contextSource = {...contextSource, startPage:0}; refreshSearch(); };
more.onclick = () => loadMore(search).catch(() => {});

async function nextWork(state, position, signal) {
    while (position >= state.works.length && !state.ended) {
        await loadMore(state);
        if (signal.aborted || state !== search) return false;
    }
    if (signal.aborted || state !== search || position >= state.works.length) return false;
    openWork(position); return true;
}

function openWork(position) {
    gallery?.close();
    const state = search, work = state.works[position];
    const current = gallery = window.createPixivGallery('https://www.pixiv.net/artworks/' + work.id, {
        preview:work.url,
        leave: () => closeViewer(true),
        hasNext: () => position + 1 < state.works.length || !state.ended,
        next: signal => nextWork(state, position + 1, signal),
        openArticle: comments => { closeViewer(true); openSite(work.id, comments); },
        settingsChanged: settings => document.body.classList.toggle('no-previews', !settings.strip)
    });
    markSeen(String(work.id));
    if (Number(work.illustType) === 2) {
        const items = [createAnimationItem(work, () => cachedArtwork(work), () => { if (gallery === current) current.refresh(); })];
        items.title = work.title; current.show(items); return;
    }
    cachedArtwork(work).then(body => {
        if (gallery !== current || current.signal.aborted) return;
        if (!Array.isArray(body)) throw Error('invalid artwork');
        const items = body.map(page => ({kind:'img',
            urls:[...new Set([page.urls?.original, page.urls?.regular].filter(Boolean))],
            previewUrl:page.urls?.regular, proxyEligible:!!page.urls?.regular,
            download:page.urls?.original || page.urls?.regular, alt:work.title
        })).filter(item => item.urls.length);
        const warmed = workCache.get(String(work.id))?.preview;
        if (items[0] && warmed?.getAttribute('src')) { items[0].small = warmed; items[0].smallOk = warmed.complete && !!warmed.naturalWidth; }
        if (navigator.connection?.saveData) for (const item of items) {
            if (item.previewUrl) item.urls = [item.previewUrl, ...item.urls.filter(url => url !== item.previewUrl)];
        }
        items.title = work.title; current.show(items);
    }).catch(() => {
        if (gallery === current && !current.signal.aborted)
            current.error('작품을 열 수 없어요.', () => openWork(position));
    });
}

function closeViewer(force = false) {
    if (!gallery) return false;
    if (!force && window.__arcaCloseGalleryPanel?.()) return true;
    const old = gallery; gallery = null; old.close();
    opener?.focus({preventScroll:true}); results.scrollTop = scrollPosition; return true;
}

async function returnToGallery(id) {
    if (!/^\d+$/.test(id)) return;
    try { localStorage.setItem('arcaGallery.articleMode', 'false'); } catch {}
    const known = search?.works.some(work => String(work.id) === id);
    if (known) {
        refreshSearch();
        const state = search;
        try {
            await state.pending;
            if (state !== search) return;
            const position = state.works.findIndex(work => String(work.id) === id);
            if (position >= 0) { opener = grid.children[position]; openWork(position); }
        } catch {}
        return;
    }
    closeViewer(true); siteRequest?.abort(); dismissSuggestions();
    const request = siteRequest = new AbortController();
    notice.textContent = '작품을 여는 중…'; notice.hidden = false;
    try {
        const body = await json('/ajax/illust/' + id, request.signal);
        if (request.signal.aborted || request !== siteRequest) return;
        if (body.isMasked) {
            notice.textContent = '이 작품은 Pixiv 사이트에서 확인해 주세요.'; return;
        }
        const work = {id, title:body.title, pageCount:body.pageCount,
            url:body.urls?.small || body.urls?.regular, illustType:body.illustType};
        search?.controller.abort();
        search = {word:wordInput.value.trim(), controller:request, works:[work], ids:new Set([id]), page:0, ended:true};
        grid.replaceChildren(tile(work, 0)); more.hidden = notice.hidden = true;
        opener = grid.children[0]; scrollPosition = results.scrollTop;
        openWork(0);
    } catch { if (!request.signal.aborted) notice.textContent = '작품을 열지 못했어요. 태그로 다시 검색해 주세요.'; }
}

function parseGallerySource(value, siteRequestUrl) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !(url.hostname === 'pixiv.net' || url.hostname.endsWith('.pixiv.net'))) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (/^[a-z]{2}$/.test(parts[0] || '')) parts.shift();
    const startPage = Math.max(0, Math.min(999, (Number(url.searchParams.get('p')) || 1) - 1));
    if (parts[0] === 'artworks' && /^\d+$/.test(parts[1])) return {kind:'artwork', id:parts[1]};
    const mobileSearch = parts[0] === 'search';
    const word = mobileSearch ? url.searchParams.get('q') : parts[0] === 'tags' && parts[1] && decodeURIComponent(parts[1]);
    if (word) {
        let endpoint = ['illustrations','manga'].includes(parts[2]) ? parts[2] : 'artworks';
        let options = url.searchParams;
        if (siteRequestUrl) {
            const request = new URL(siteRequestUrl);
            const match = request.pathname.match(/^\/ajax\/search\/(artworks|illustrations|manga)\/([^/]+)$/);
            if (request.origin === 'https://www.pixiv.net' && match && decodeURIComponent(match[2]) === word) {
                endpoint = match[1]; options = request.searchParams;
            }
        }
        const params = {order:'date_d', mode:'all', s_mode:'s_tag', type:'all'};
        for (const [key, value] of options) {
            if (!['q','word','p','lang','__proto__','constructor','prototype'].includes(key)) params[key] = value;
        }
        const page = Math.max(0, (Number(options.get('p')) || 1) - 1);
        return {kind:'tag', word, endpoint, params, startPage:page};
    }
    if (parts[0] === 'users' && /^\d+$/.test(parts[1])) return {
        kind:'author', id:parts[1], category:parts[2], bookmarks:parts[2] === 'bookmarks',
        tag:url.searchParams.get('tag') || (parts[3] && parts[2] !== 'bookmarks' ? decodeURIComponent(parts[3]) : ''),
        rest:url.searchParams.get('rest') || 'show', type:url.searchParams.get('type'), order:url.searchParams.get('order'), startPage
    };
    return null;
}
function loadGalleryContext(url, siteRequestUrl) {
    let source;
    try { source = parseGallerySource(url, siteRequestUrl); } catch {}
    if (!source) { refreshSearch(); return; }
    if (source.kind === 'artwork') { returnToGallery(source.id); return; }
    contextSource = source;
    wordInput.value = source.kind === 'tag' ? source.word : source.tag;
    wordInput.required = source.kind === 'tag';
    wordInput.placeholder = source.kind === 'author' ? '이 작가의 태그 검색' : '작품 태그 검색';
    byId('context').hidden = false;
    byId('context-label').textContent = source.kind === 'author'
        ? '작가 ' + source.id + (source.bookmarks ? ' · 북마크' : ' · 작품') : source.word + ' · 사이트 검색 조건 적용';
    refreshSearch();
}
byId('all-search').onclick = () => {
    contextSource = {kind:'tag', endpoint:'artworks', params:{order:'date_d', mode:'all', s_mode:'s_tag', type:'all'}};
    byId('context').hidden = true; wordInput.required = true; wordInput.placeholder = '작품 태그 검색';
    if (wordInput.value.trim()) refreshSearch();
    else {
        closeViewer(true); search?.controller.abort(); search = undefined; clearWorkCache(); grid.replaceChildren();
        more.hidden = true; notice.hidden = false; notice.textContent = '태그를 검색하고 보고 싶은 작품을 눌러 주세요.'; wordInput.focus();
    }
};

let suggestionTimer, suggestionBlurTimer, suggestionRequest, suggestionIndex = -1, composing = false;
function dismissSuggestions() {
    clearTimeout(suggestionTimer); suggestionRequest?.abort(); suggestionRequest = null;
    suggestions.hidden = true; suggestionIndex = -1;
    wordInput.setAttribute('aria-expanded', 'false'); wordInput.removeAttribute('aria-activedescendant');
}
function chooseSuggestion(tag) { contextSource = {...contextSource, startPage:0}; wordInput.value = tag; refreshSearch(); }
async function completeTags() {
    const keyword = wordInput.value.trim();
    if (!keyword || composing) return;
    const request = suggestionRequest = new AbortController();
    try {
        const response = await fetch('/rpc/cps.php?' + new URLSearchParams({keyword, lang:'ko'}), {signal:request.signal});
        if (!response.ok) throw Error('suggestions unavailable');
        const payload = await response.json();
        if (suggestionRequest !== request || keyword !== wordInput.value.trim() || request.signal.aborted) return;
        const fragment = document.createDocumentFragment(), seen = new Set();
        for (const candidate of Array.isArray(payload.candidates) ? payload.candidates.slice(0, 10) : []) {
            const tag = candidate.tag_name;
            if (typeof tag !== 'string' || !tag || seen.has(tag)) continue;
            seen.add(tag);
            const button = document.createElement('button');
            button.type = 'button'; button.id = 'suggestion-' + seen.size;
            button.setAttribute('role', 'option'); button.setAttribute('aria-selected', 'false');
            const name = document.createElement('span'); name.textContent = tag; button.append(name);
            if (candidate.tag_translation && candidate.tag_translation !== tag) {
                const translation = document.createElement('small'); translation.textContent = candidate.tag_translation; button.append(translation);
            }
            button.onpointerdown = e => e.preventDefault(); button.onclick = () => chooseSuggestion(tag); fragment.append(button);
        }
        suggestions.replaceChildren(fragment); suggestionIndex = -1;
        suggestions.hidden = !suggestions.children.length;
        wordInput.setAttribute('aria-expanded', String(!suggestions.hidden));
    } catch { if (suggestionRequest === request) dismissSuggestions(); }
}
function scheduleSuggestions() {
    dismissSuggestions();
    if (!composing && wordInput.value.trim()) suggestionTimer = setTimeout(completeTags, 200);
}
wordInput.oninput = scheduleSuggestions;
wordInput.onfocus = () => { clearTimeout(suggestionBlurTimer); scheduleSuggestions(); };
wordInput.oncompositionstart = () => { composing = true; dismissSuggestions(); };
wordInput.oncompositionend = () => { composing = false; scheduleSuggestions(); };
wordInput.onblur = () => { clearTimeout(suggestionBlurTimer); suggestionBlurTimer = setTimeout(dismissSuggestions, 150); };
wordInput.onkeydown = e => {
    if (composing || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); dismissSuggestions(); return; }
    if (suggestions.hidden || !suggestions.children.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); const length = suggestions.children.length;
        suggestionIndex = suggestionIndex < 0 ? (e.key === 'ArrowDown' ? 0 : length - 1)
            : (suggestionIndex + (e.key === 'ArrowDown' ? 1 : -1) + length) % length;
        Array.from(suggestions.children).forEach((button, i) => button.setAttribute('aria-selected', String(i === suggestionIndex)));
        const active = suggestions.children[suggestionIndex];
        wordInput.setAttribute('aria-activedescendant', active.id); active.scrollIntoView({block:'nearest'});
    } else if (e.key === 'Enter' && suggestionIndex >= 0) {
        e.preventDefault(); suggestions.children[suggestionIndex].click();
    }
};
try { document.body.classList.toggle('no-previews', localStorage.getItem('arcaGallery.strip') === 'false'); } catch {}
