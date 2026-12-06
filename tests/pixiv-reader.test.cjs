const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../app/src/main/assets/pixiv/reader.js'), 'utf8');

// A small DOM substitute exercises the real search and viewer code without a browser.
class Element {
    constructor() {
        this.children = [];
        this.value = '';
        this.style = {};
        this.scrollTop = 0;
        this.open = false;
        this.dataset = {};
        this.attributes = new Map();
        this.classList = {toggle() {}, add() {}};
    }
    append(...items) {
        for (const item of items) this.children.push(...(item.fragment ? item.children : [item]));
    }
    replaceChildren(...items) { this.children = []; this.append(...items); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    getAttribute(name) { return this.attributes.get(name); }
    blur() {}
    focus() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    click() { this.onclick?.(); }
    scrollIntoView() {}
    querySelector(name) { return this[name] ||= new Element(); }
    get firstChild() { return this.children[0]; }
    get firstElementChild() { return this.firstChild; }
}

function reader(fetch) {
    const elements = new Map();
    const get = id => {
        if (!elements.has(id)) elements.set(id, new Element());
        return elements.get(id);
    };
    const context = vm.createContext({
        document: {
            body: new Element(),
            getElementById: get,
            createElement: () => new Element(),
            createDocumentFragment: () => Object.assign(new Element(), {fragment: true})
        },
        window: {
            pixivArticleMode: () => false,
            createPixivGallery() {
                const controller = new AbortController();
                return {signal:controller.signal, close() { controller.abort(); }, show() {}, error() {}};
            }
        },
        localStorage: {getItem() { return null; }, setItem() {}},
        location: {href:''}, setTimeout, clearTimeout,
        Image: Element, AbortController, URLSearchParams, URL, fetch, navigator:{},
        console: {info() {}}
    });
    vm.runInContext(source, context);
    return {
        get,
        run: code => vm.runInContext(code, context),
        async search(word = 'landscape') {
            get('word').value = word;
            get('search').onsubmit({preventDefault() {}});
            await vm.runInContext('search.pending', context);
        }
    };
}

const work = (id, extra = {}) => ({id, title: 'Work ' + id, pageCount: 1,
    url: 'https://i.pximg.net/' + id + '.jpg', illustType: 0, ...extra});
const response = (data, lastPage = 1) => ({ok: true,
    json: async () => ({body: {illustManga: {data, lastPage}}})});

test('masked works never get a thumbnail or enter the viewer sequence', async () => {
    const app = reader(async () => response([
        work('1'), work('2', {isMasked: true}), work('3'),
        work('3'), work('4', {illustType: 2})
    ]));
    await app.search();
    assert.equal(app.get('grid').children.length, 3);
    assert.equal(app.run('search.works.map(work => work.id).join(",")'), '1,3,4');
    assert.equal(app.run('search.ended'), true);
});

test('returning from the site closes the viewer and refreshes the same query', async () => {
    let calls = 0;
    const app = reader(async () => response(++calls === 1 ? [work('1')] : [work('1', {isMasked: true}), work('2')]));
    await app.search('blue sky');
    app.run('opener = grid.children[0]; gallery = window.createPixivGallery(); scrollPosition = 120');
    const oldViewer = app.run('gallery');
    const previousSearch = app.run('search.controller');
    app.run('refreshSearch()');
    await app.run('search.pending');
    assert.equal(previousSearch.signal.aborted, true);
    assert.equal(oldViewer.signal.aborted, true);
    assert.equal(app.run('gallery'), null);
    assert.equal(app.run('search.word'), 'blue sky');
    assert.equal(app.run('search.works.map(work => work.id).join(",")'), '2');
    assert.equal(app.get('grid').children.length, 1);
    assert.equal(calls, 2);
});

test('a stale response cannot restore works hidden by the refreshed search', async () => {
    let resolveOld;
    let calls = 0;
    const app = reader(() => ++calls === 1
        ? new Promise(resolve => { resolveOld = resolve; })
        : Promise.resolve(response([work('2')])));
    app.get('word').value = 'sky';
    app.get('search').onsubmit({preventDefault() {}});
    const oldRequest = app.run('search.pending');
    app.run('refreshSearch()');
    await app.run('search.pending');
    resolveOld(response([work('1')]));
    await oldRequest;
    assert.equal(app.run('search.works.map(work => work.id).join(",")'), '2');
    assert.equal(app.get('grid').children.length, 1);
});

test('an all-masked page still allows loading the next page', async () => {
    let calls = 0;
    const app = reader(async () => response(++calls === 1 ? [work('1', {isMasked: true})] : [work('2')], 2));
    await app.search();
    assert.equal(app.get('grid').children.length, 0);
    assert.equal(app.get('more').hidden, false);
    await app.run('loadMore(search)');
    assert.equal(app.run('search.works[0].id'), '2');
    assert.equal(app.run('search.ended'), true);
});

test('opening the gallery without a query makes no search request', () => {
    const app = reader(() => { throw Error('unexpected request'); });
    app.run('refreshSearch()');
    assert.equal(app.get('grid').children.length, 0);
});

test('clearing the input cannot leave the previous account results on return', async () => {
    let calls = 0;
    const app = reader(async () => response(++calls === 1 ? [work('1')] : []));
    await app.search('sky');
    app.get('word').value = '';
    app.run('refreshSearch()');
    await app.run('search.pending');
    assert.equal(app.get('word').value, 'sky');
    assert.equal(app.get('grid').children.length, 0);
    assert.equal(calls, 2);
});

test('autocomplete preserves Pixiv tags and Japanese translation matches', async () => {
    const app = reader(async () => ({ok:true, json:async () => ({candidates:[
        {tag_name:'Fate/GrandOrder'}, {tag_name:'ムチムチ', tag_translation:'fat'},
        {tag_name:'Fate/GrandOrder'}
    ]})}));
    app.get('word').value = 'fat';
    await app.run('completeTags()');
    assert.equal(app.get('suggestions').children.length, 2);
    assert.equal(app.get('suggestions').children[1].children[0].textContent, 'ムチムチ');
    assert.equal(app.get('suggestions').children[1].children[1].textContent, 'fat');
    assert.equal(app.get('word').getAttribute('aria-expanded'), 'true');
});

test('late autocomplete responses cannot replace the current keyword suggestions', async () => {
    let resolveOld;
    let calls = 0;
    const app = reader(() => ++calls === 1 ? new Promise(resolve => { resolveOld = resolve; })
        : Promise.resolve({ok:true, json:async () => ({candidates:[{tag_name:'sky'}]})}));
    app.get('word').value = 'fat';
    const old = app.run('completeTags()');
    app.run('dismissSuggestions()');
    app.get('word').value = 'sky';
    await app.run('completeTags()');
    resolveOld({ok:true, json:async () => ({candidates:[{tag_name:'Fate'}]})});
    await old;
    assert.equal(app.get('suggestions').children[0].children[0].textContent, 'sky');
});

test('keyboard selection searches the original Japanese tag', async () => {
    const app = reader(async url => url.startsWith('/rpc/')
        ? {ok:true, json:async () => ({candidates:[{tag_name:'Fate'}, {tag_name:'ムチムチ', tag_translation:'fat'}]})}
        : response([]));
    app.get('word').value = 'fat';
    await app.run('completeTags()');
    app.get('word').onkeydown({key:'ArrowUp', preventDefault() {}});
    app.get('word').onkeydown({key:'Enter', preventDefault() {}});
    await app.run('search.pending');
    assert.equal(app.run('search.word'), 'ムチムチ');
    assert.equal(app.get('suggestions').hidden, true);
});

test('Japanese input composition does not request incomplete suggestions', async () => {
    let calls = 0;
    const app = reader(async () => { calls++; return {ok:true, json:async () => ({candidates:[]})}; });
    app.get('word').value = 'ふ';
    app.get('word').oncompositionstart();
    await app.run('completeTags()');
    assert.equal(calls, 0);
    app.get('word').oncompositionend();
    app.run('dismissSuggestions()');
    await app.run('completeTags()');
    assert.equal(calls, 1);
});

test('site tag context preserves encoded tags, animation filters and current page', () => {
    const app = reader(async () => response([]));
    const source = app.run("parseGallerySource('https://www.pixiv.net/en/tags/Fate%2FGrandOrder/illustrations?type=ugoira&mode=safe&order=date&p=3')");
    assert.equal(source.word,'Fate/GrandOrder'); assert.equal(source.endpoint,'illustrations');
    assert.equal(source.params.type,'ugoira'); assert.equal(source.params.mode,'safe'); assert.equal(source.startPage,2);
    assert.equal(app.run("parseGallerySource('https://pixiv.net.evil.example/users/12')"),null);
});

test('author context loads actual author IDs, preserves ordering and filters masked works', async () => {
    const calls = [];
    const app = reader(async url => {
        calls.push(url);
        if (url.includes('/profile/all')) return {ok:true,json:async () => ({body:{illusts:{10:null,12:null},manga:{11:null}}})};
        if (url.includes('/profile/illusts')) return {ok:true,json:async () => ({body:{works:{
            10:work('10'),11:work('11',{isMasked:true}),12:work('12',{illustType:2})
        }}})};
        throw Error('unexpected endpoint');
    });
    app.run("loadGalleryContext('https://www.pixiv.net/users/55/artworks')");
    await app.run('search.pending');
    assert.equal(app.run('search.works.map(work => work.id).join(",")'),'12,10');
    assert.equal(app.run('search.ended'),true);
    assert.equal(calls.length,2);
    assert.match(calls[1],/ids%5B%5D=12/);
    assert.match(calls[1],/is_first_page=1(?:&|$)/);
});

test('switching from the site to a tag result starts the matching endpoint automatically', async () => {
    let requested;
    const app = reader(async url => {requested=url;return {ok:true,json:async () => ({body:{illust:{data:[],lastPage:1}}})};});
    app.run("loadGalleryContext('https://www.pixiv.net/tags/%E9%A2%A8%E6%99%AF/illustrations?type=ugoira&mode=safe')");
    await app.run('search.pending');
    assert.equal(app.get('word').value,'風景'); assert.match(requested,/\/ajax\/search\/illustrations\//);
    assert.match(requested,/type=ugoira/);
});

test('mobile search carries the site request filters and endpoint into gallery pagination', async () => {
    const calls = [];
    const app = reader(async url => { calls.push(new URL(url, 'https://www.pixiv.net')); return response([work('1')], 5); });
    app.run("loadGalleryContext('https://www.pixiv.net/search?q=blue+sky', 'https://www.pixiv.net/ajax/search/manga/blue%20sky?s_mode=s_tag_full&mode=safe&ai_type=1&csw=1&order=popular_d&p=2')");
    await app.run('search.pending');
    await app.run('loadMore(search)');
    assert.equal(app.get('word').value, 'blue sky');
    assert.deepEqual(calls.map(url => url.searchParams.get('p')), ['2','3']);
    for (const url of calls) {
        assert.equal(url.pathname, '/ajax/search/manga/blue%20sky');
        for (const [key, value] of Object.entries({s_mode:'s_tag_full',mode:'safe',ai_type:'1',csw:'1',order:'popular_d'}))
            assert.equal(url.searchParams.get(key), value);
    }
});
