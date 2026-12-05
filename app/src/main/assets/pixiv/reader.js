'use strict';

const byId = id => document.getElementById(id);
const grid = byId('grid'), results = byId('results'), notice = byId('notice'), more = byId('more');
const viewer = byId('viewer'), stage = byId('stage'), info = byId('info');
let search, index = 0, page = 0, pages = [], artworkRequest, waiting = false;
let scrollPosition = 0, opener, retryAction;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

async function json(path, signal) {
    const response = await fetch(path, {signal});
    if (!response.ok) throw Error('request failed');
    const result = await response.json();
    if (result.error || !result.body) throw Error('work unavailable');
    return result.body;
}

function tile(work, position) {
    const button = document.createElement('button');
    button.className = 'tile';
    button.setAttribute('aria-label', work.title + ', ' + work.pageCount + '장');
    const img = new Image();
    img.loading = 'lazy';
    img.alt = work.title;
    img.src = work.url;
    button.append(img);
    if (work.pageCount > 1) {
        const total = document.createElement('span');
        total.textContent = work.pageCount + '장';
        button.append(total);
    }
    button.onclick = () => {
        opener = button;
        scrollPosition = results.scrollTop;
        viewer.showModal();
        console.info('viewer:open');
        openWork(position);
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
        state.ids.add(id);
        fragment.append(tile(work, state.works.length));
        state.works.push(work);
    }
    grid.append(fragment);
    state.page = number;
    state.ended = !group.data.length || number >= Number(group.lastPage);
}

// The list and the viewer share the same request when both reach a search-page boundary.
function loadMore(state) {
    if (state.pending) return state.pending;
    more.disabled = true;
    more.hidden = true;
    notice.textContent = '검색 결과를 불러오는 중…';
    notice.hidden = false;
    state.pending = appendResults(state).then(() => {
        if (state !== search) return;
        notice.textContent = state.ended ? '검색 결과가 없어요.' : '이 페이지에 표시할 그림이 없어요.';
        notice.hidden = state.works.length > 0;
        more.textContent = '더 보기';
    }).catch(error => {
        if (state === search) {
            notice.textContent = '검색 결과를 불러오지 못했어요.';
            more.textContent = '다시 시도';
        }
        throw error;
    }).finally(() => {
        state.pending = null;
        if (state === search) { more.disabled = false; more.hidden = state.ended; }
    });
    return state.pending;
}

function refreshSearch() {
    closeViewer();
    const word = byId('word').value.trim() || search?.word;
    if (!word) return;
    byId('word').value = word;
    byId('word').blur();
    search?.controller.abort();
    search = {word, controller:new AbortController(), works:[], ids:new Set(), page:0, ended:false};
    grid.replaceChildren();
    results.scrollTop = 0;
    loadMore(search).catch(() => {});
}
byId('search').onsubmit = e => {
    e.preventDefault();
    refreshSearch();
};
more.onclick = () => loadMore(search).catch(() => {});

function status(message = '', retry) {
    info.hidden = !message;
    info.querySelector('span').textContent = message;
    byId('retry').hidden = !retry;
    retryAction = retry;
}
byId('retry').onclick = () => retryAction?.();

async function openWork(position, atLast = false) {
    artworkRequest?.abort();
    const request = artworkRequest = new AbortController();
    index = position;
    pages = [];
    page = 0;
    resetTransform();
    stage.replaceChildren();
    const work = search.works[index];
    byId('title').textContent = work.title;
    byId('count').textContent = '…';
    status('작품을 여는 중…');
    try {
        const body = await json('/ajax/illust/' + work.id + '/pages', request.signal);
        if (request !== artworkRequest) return;
        if (!Array.isArray(body) || !body.length) throw Error('empty artwork');
        pages = body;
        render(atLast ? pages.length - 1 : 0);
    } catch {
        if (request === artworkRequest) status('작품을 열 수 없어요.', () => openWork(position, atLast));
    }
}

function render(n) {
    page = n;
    resetTransform();
    const img = new Image();
    img.alt = search.works[index].title;
    img.draggable = false;
    const urls = [...new Set([pages[n].urls?.original, pages[n].urls?.regular].filter(Boolean))];
    const attempt = () => {
        if (stage.firstChild !== img) return;
        const url = urls.shift();
        if (url) img.src = url;
        else status('이미지를 불러오지 못했어요.', () => render(n));
    };
    status('이미지를 불러오는 중…');
    img.onload = () => { if (stage.firstChild === img) status(); };
    img.onerror = attempt;
    stage.replaceChildren(img);
    byId('count').textContent = (page + 1) + ' / ' + pages.length;
    attempt();
}

async function step(direction) {
    if (waiting || !viewer.open) return;
    const n = page + direction;
    if (n >= 0 && n < pages.length) { render(n); return; }
    if (!pages.length && info.querySelector('button').hidden) return;
    const target = index + direction;
    if (target < 0) { status('첫 작품이에요.'); return; }
    if (target >= search.works.length) {
        const request = artworkRequest;
        waiting = true;
        try {
            while (target >= search.works.length && !search.ended) {
                status('다음 작품을 찾는 중…');
                await loadMore(search);
                if (artworkRequest !== request) return;
            }
        } catch {
            if (artworkRequest === request) status('다음 검색 결과를 불러오지 못했어요.', () => step(direction));
            return;
        } finally { if (artworkRequest === request) waiting = false; }
        if (target >= search.works.length) { status('검색 결과의 마지막 작품이에요.'); return; }
    }
    openWork(target, direction < 0);
}

function closeViewer() {
    if (!viewer.open) return false;
    artworkRequest?.abort();
    artworkRequest = null;
    waiting = false;
    stage.replaceChildren();
    resetTransform();
    viewer.close();
    console.info('viewer:close');
    opener.focus({preventScroll:true});
    results.scrollTop = scrollPosition;
    return true;
}
byId('back').onclick = closeViewer;
byId('prev').onclick = () => step(-1);
byId('next').onclick = () => step(1);
viewer.oncancel = e => { e.preventDefault(); closeViewer(); };
viewer.onkeydown = e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        step(e.key === 'ArrowRight' ? 1 : -1);
    }
};

let scale = 1, x = 0, y = 0, drag, pinch;
const fingers = new Map();
function resetTransform() {
    scale = 1; x = y = 0;
    drag = pinch = null;
    fingers.clear();
}
function draw() {
    const img = stage.firstElementChild;
    if (!img?.naturalWidth) return;
    const fit = Math.min(stage.clientWidth / img.naturalWidth, stage.clientHeight / img.naturalHeight);
    const maxX = Math.max(0, (img.naturalWidth * fit * scale - stage.clientWidth) / 2);
    const maxY = Math.max(0, (img.naturalHeight * fit * scale - stage.clientHeight) / 2);
    x = clamp(x, -maxX, maxX); y = clamp(y, -maxY, maxY);
    img.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
}
function pair() {
    const [a,b] = fingers.values();
    return {distance:Math.max(1,Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)),
        cx:(a.clientX+b.clientX-stage.clientWidth)/2, cy:(a.clientY+b.clientY-stage.clientHeight)/2};
}
function startDrag(e, canSwipe) {
    drag = {cx:e.clientX, cy:e.clientY, x, y, canSwipe};
}
stage.onpointerdown = e => {
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,e);
    if (fingers.size === 1) startDrag(e, scale === 1);
    else if (fingers.size === 2) { pinch = {...pair(), scale, x, y}; drag = null; }
};
stage.onpointermove = e => {
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId,e);
    if (pinch && fingers.size === 2) {
        const p = pair();
        scale = clamp(pinch.scale * p.distance / pinch.distance,1,5);
        x = p.cx - (pinch.cx - pinch.x) * scale / pinch.scale;
        y = p.cy - (pinch.cy - pinch.y) * scale / pinch.scale;
        draw();
    } else if (drag && scale > 1) {
        x = drag.x + e.clientX - drag.cx; y = drag.y + e.clientY - drag.cy;
        draw();
    }
};
function lift(e) {
    if (!fingers.delete(e.pointerId)) return;
    const swipe = drag?.canSwipe && !fingers.size && e.type === 'pointerup';
    const dx = drag ? e.clientX-drag.cx : 0, dy = drag ? e.clientY-drag.cy : 0;
    pinch = drag = null;
    if (fingers.size === 1) startDrag(fingers.values().next().value, false);
    else if (fingers.size === 2) pinch = {...pair(), scale, x, y};
    if (swipe && Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy)*1.2) step(dx < 0 ? 1 : -1);
}
stage.onpointerup = stage.onpointercancel = lift;
window.addEventListener('resize', draw);
