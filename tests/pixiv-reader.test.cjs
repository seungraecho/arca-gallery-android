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
    }
    append(...items) {
        for (const item of items) this.children.push(...(item.fragment ? item.children : [item]));
    }
    replaceChildren(...items) { this.children = []; this.append(...items); }
    setAttribute() {}
    blur() {}
    focus() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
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
            getElementById: get,
            createElement: () => new Element(),
            createDocumentFragment: () => Object.assign(new Element(), {fragment: true})
        },
        window: {addEventListener() {}},
        Image: Element, AbortController, URLSearchParams, fetch,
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
    assert.equal(app.get('grid').children.length, 2);
    assert.equal(app.run('search.works.map(work => work.id).join(",")'), '1,3');
    assert.equal(app.run('search.ended'), true);
});

test('returning from the site closes the viewer and refreshes the same query', async () => {
    let calls = 0;
    const app = reader(async () => response(++calls === 1 ? [work('1')] : [work('1', {isMasked: true}), work('2')]));
    await app.search('blue sky');
    app.run('opener = grid.children[0]; viewer.showModal(); scrollPosition = 120');
    const previousSearch = app.run('search.controller');
    app.run('refreshSearch()');
    await app.run('search.pending');
    assert.equal(previousSearch.signal.aborted, true);
    assert.equal(app.get('viewer').open, false);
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
