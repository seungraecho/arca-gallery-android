'use strict';

const byId = id => document.getElementById(id);
const grid = byId('grid'), results = byId('results'), notice = byId('notice'), more = byId('more');
const wordInput = byId('word'), suggestions = byId('suggestions');
let search, gallery, siteRequest;
let scrollPosition = 0, opener;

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
    return button;
}

async function appendResults(state) {
    const number = state.page + 1;
    const params = new URLSearchParams({word:state.word, order:'date_d', mode:'all',
        p:String(number), s_mode:'s_tag', type:'all', lang:'ko'});
    const body = await json('/ajax/search/artworks/' + encodeURIComponent(state.word) + '?' + params, state.controller.signal);
    const group = body.illustManga;
    if (!Array.isArray(group?.data)) throw Error('invalid search response');
    if (state !== search) return;
    const fragment = document.createDocumentFragment();
    for (const work of group.data) {
        const id = String(work.id);
        if (!/^\d+$/.test(id) || state.ids.has(id) || work.isMasked || Number(work.illustType) === 2 || !work.url) continue;
        state.ids.add(id); fragment.append(tile(work, state.works.length)); state.works.push(work);
    }
    grid.append(fragment); state.page = number;
    state.ended = !group.data.length || number >= Number(group.lastPage);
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
    const word = wordInput.value.trim() || search?.word;
    if (!word) return;
    wordInput.value = word; wordInput.blur(); search?.controller.abort();
    search = {word, controller:new AbortController(), works:[], ids:new Set(), page:0, ended:false};
    grid.replaceChildren(); results.scrollTop = 0; loadMore(search).catch(() => {});
}
byId('search').onsubmit = e => { e.preventDefault(); refreshSearch(); };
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
        leave: () => closeViewer(true),
        hasNext: () => position + 1 < state.works.length || !state.ended,
        next: signal => nextWork(state, position + 1, signal),
        openArticle: comments => { closeViewer(true); openSite(work.id, comments); },
        settingsChanged: settings => document.body.classList.toggle('no-previews', !settings.strip)
    });
    markSeen(String(work.id));
    json('/ajax/illust/' + work.id + '/pages', current.signal).then(body => {
        if (gallery !== current || current.signal.aborted) return;
        if (!Array.isArray(body)) throw Error('invalid artwork');
        const items = body.map(page => ({kind:'img',
            urls:[...new Set([page.urls?.original, page.urls?.regular].filter(Boolean))],
            download:page.urls?.original || page.urls?.regular, alt:work.title
        })).filter(item => item.urls.length);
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
        if (body.isMasked || Number(body.illustType) === 2) {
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

let suggestionTimer, suggestionBlurTimer, suggestionRequest, suggestionIndex = -1, composing = false;
function dismissSuggestions() {
    clearTimeout(suggestionTimer); suggestionRequest?.abort(); suggestionRequest = null;
    suggestions.hidden = true; suggestionIndex = -1;
    wordInput.setAttribute('aria-expanded', 'false'); wordInput.removeAttribute('aria-activedescendant');
}
function chooseSuggestion(tag) { wordInput.value = tag; refreshSearch(); }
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
