const assert = require('node:assert/strict');
const {readFileSync, mkdirSync} = require('node:fs');
const {join} = require('node:path');
const {before, after, test} = require('node:test');
const {chromium} = require('playwright');
const {zipSync} = require('../app/src/main/assets/pixiv/vendor/fflate-0.8.3.js');

let browser;
before(async () => { browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'}); });
after(async () => { await browser?.close(); });
const assets = join(__dirname, '../app/src/main/assets');
const origin = 'https://appassets.androidplatform.net';
const image = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#36496b"/><circle cx="400" cy="450" r="180" fill="#a6b5ff"/><text x="400" y="780" text-anchor="middle" font-size="50" fill="white">Viewer test</text></svg>');
const works = [1,2,3].map(id => ({id:String(id), title:'Landscape ' + id,
    pageCount:id === 1 ? 5 : 2, url:'https://i.pximg.net/thumb-' + id + '.png', illustType:0}));

async function app(t, options = {}) {
    const context = await browser.newContext({viewport:{width:390,height:844}, hasTouch:true, isMobile:true});
    t.after(() => context.close());
    const page = await context.newPage(), errors = [], calls = [], requests = [];
    const data = works.map(work => options.animationFirst && work.id === '1' ? {...work,illustType:2,pageCount:1} : work);
    const frame = color => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="' + color + '"/></svg>');
    const animation = zipSync({'0.svg':frame('red'),'1.svg':frame('blue')});
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.text().startsWith('pixiv-animation')) console.warn(message.text()); });
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        requests.push(url.href);
        if (url.hostname === 'i.pximg.net') {
            if (options.originalDelay && /\/\d+-\d+\.png$/.test(url.pathname)) await new Promise(resolve => setTimeout(resolve,options.originalDelay));
            return route.fulfill({contentType:'image/svg+xml', body:image});
        }
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/rpc/cps.php') {
            calls.push(url.searchParams.get('keyword'));
            return route.fulfill({json:{candidates:[{tag_name:'Fate/GrandOrder'}, {tag_name:'ムチムチ', tag_translation:'fat'}]}});
        }
        if (url.pathname.startsWith('/ajax/search/')) {
            const key = url.pathname.includes('/illustrations/') ? 'illust' : 'illustManga';
            return route.fulfill({json:{body:{[key]:{data, lastPage:1}}}});
        }
        if (url.pathname.includes('/profile/all')) return route.fulfill({json:{body:{illusts:{42:null,43:null},manga:{}}}});
        if (url.pathname.includes('/profile/illusts')) return route.fulfill({json:{body:{works:{
            42:{...works[0],id:'42',title:'Artist 42'},43:{...works[1],id:'43',title:'Artist 43'}
        }}}});
        if (url.pathname.endsWith('/ugoira_meta')) return route.fulfill({json:{body:{src:'https://i.pximg.net/img-zip-ugoira/img/clip.zip',originalSrc:'https://i.pximg.net/img-zip-ugoira/img/original.zip',mime_type:'image/svg+xml',frames:[{file:'0.svg',delay:200},{file:'1.svg',delay:200}]}}});
        if (url.pathname === '/ugoira.zip') return route.fulfill({contentType:'application/zip',body:Buffer.from(animation)});
        const match = url.pathname.match(/^\/ajax\/illust\/(\d+)\/pages$/);
        if (match) {
            if (options.delayPages) await new Promise(resolve => setTimeout(resolve,options.delayPages));
            const id = Number(match[1]), length = options.emptySecond && id === 2 ? 0 : id === 1 ? 5 : 2;
            return route.fulfill({json:{body:Array.from({length}, (_,i) => ({urls:{
                original:'https://i.pximg.net/' + id + '-' + i + '.png', regular:'https://i.pximg.net/regular-' + id + '-' + i + '.png'
            }}))}});
        }
        const files = {'/index.html':['pixiv/index.html','text/html'], '/reader.js':['pixiv/reader.js','text/javascript'],
            '/shared-reader.js':['reader.js','text/javascript'], '/style.css':['pixiv/style.css','text/css'],
            '/animation.js':['pixiv/animation.js','text/javascript'], '/vendor/fflate-0.8.3.js':['pixiv/vendor/fflate-0.8.3.js','text/javascript']};
        const file = files[url.pathname];
        if (file) return route.fulfill({contentType:file[1], body:readFileSync(join(assets,file[0]))});
        return route.fulfill({status:404,body:''});
    });
    await page.goto(origin + '/index.html');
    await page.locator('#word').fill('landscape');
    await page.locator('#search > button').click();
    if (!options.skipOpen) {
        await page.locator('#grid .tile').first().click();
        await page.waitForFunction(expected => document.querySelector('body > div')?.shadowRoot?.querySelector('output').textContent === expected, options.animationFirst ? '1 / 1' : '1 / 5');
    }
    t.after(() => assert.deepEqual(errors, [], 'no unhandled browser errors'));
    return {page, calls, requests};
}
const count = page => page.locator('dialog output').textContent();
async function chrome(page) {
    if (await page.locator('dialog').evaluate(dialog => dialog.classList.contains('bare')))
        await page.touchscreen.tap(195, 400);
}
async function menu(page) { await chrome(page); await page.locator('dialog .menu').click(); }
async function dismiss(page) { await page.locator('dialog .scrim').click({position:{x:5,y:5}}); }
async function jump(page, number) {
    await chrome(page); await page.locator('dialog .jump').click();
    await page.locator('dialog .picker input').fill(String(number));
    await page.locator('dialog .picker button[type=submit]').click();
}

test('screen thirds turn pages, hide bars, toggle the mini counter and return to the list', async t => {
    const {page} = await app(t);
    await page.touchscreen.tap(350,400);
    assert.equal(await count(page), '2 / 5');
    assert.equal(await page.locator('dialog').evaluate(el => el.classList.contains('bare')), true);
    assert.equal(await page.locator('dialog .mini').textContent(), '2 / 5');
    await page.touchscreen.tap(30,400);
    assert.equal(await count(page), '1 / 5');
    await chrome(page);
    await page.locator('dialog .back').click();
    assert.equal(await page.locator('dialog').count(), 0);
    assert.equal(await page.locator('#grid .tile.seen').count(), 1);
});

test('page slider, jump picker, three-column overview and sheet expansion select pages', async t => {
    const {page} = await app(t);
    await jump(page, 3); assert.equal(await count(page), '3 / 5');
    await page.locator('dialog .slider').fill('2'); assert.equal(await count(page), '2 / 5');
    await page.locator('dialog .grid-button').click();
    assert.equal(await page.locator('dialog .thumbs button').count(), 5);
    await page.locator('dialog .expand').click();
    assert.equal(await page.locator('dialog .overview').evaluate(el => el.classList.contains('full')), true);
    await page.locator('dialog .thumbs button').nth(4).click();
    assert.equal(await count(page), '5 / 5');
});

test('header opens the next artwork from a middle page', async t => {
    const {page} = await app(t);
    await jump(page, 3);
    await chrome(page);
    await page.getByRole('button', {name:'다음글로', exact:true}).click();
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('.title').textContent === 'Landscape 2');
    assert.equal(await count(page), '1 / 2');
});

test('last page offers list, next artwork, restart and comments instead of silently advancing', async t => {
    const {page} = await app(t);
    await jump(page, 5); await page.locator('dialog .next').click();
    assert.equal(await page.locator('dialog .end').isVisible(), true);
    assert.equal(await page.locator('dialog .title').textContent(), 'Landscape 1');
    await page.locator('dialog .end-first').click(); assert.equal(await count(page), '1 / 5');
    await jump(page, 5); await page.locator('dialog .next').click();
    await page.locator('dialog .end-next').click();
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('.title').textContent === 'Landscape 2');
    assert.equal(await count(page), '1 / 2');
});

test('horizontal, vertical and reverse reading use matching touch areas', async t => {
    const {page} = await app(t);
    await menu(page); await page.locator('dialog .seg[data-for=axis] button[value=y]').click(); await dismiss(page);
    await page.touchscreen.tap(195,650); assert.equal(await count(page), '2 / 5');
    await chrome(page); await menu(page); await page.locator('dialog .reverse').check(); await dismiss(page);
    await page.touchscreen.tap(195,180); assert.equal(await count(page), '3 / 5');
    await chrome(page); await menu(page); await page.locator('dialog .seg[data-for=axis] button[value=x]').click(); await dismiss(page);
    await page.touchscreen.tap(30,400); assert.equal(await count(page), '4 / 5');
});

test('two-page layout, single cover and saved reading settings work after reopening', async t => {
    const {page} = await app(t);
    await menu(page); await page.locator('dialog .seg[data-for=layout] button[value="2"]').click(); await dismiss(page);
    await page.locator('dialog .next').click(); assert.equal(await count(page), '3 / 5');
    await jump(page,1); await menu(page); await page.locator('dialog .cover').check();
    await page.locator('dialog .snap').uncheck(); await page.locator('dialog .instant').uncheck();
    await page.locator('dialog .fit').uncheck(); await dismiss(page);
    await page.locator('dialog .next').click(); assert.equal(await count(page), '2 / 5');
    await page.locator('dialog .back').click(); await page.locator('#grid .tile').first().click();
    await menu(page);
    assert.equal(await page.locator('dialog .cover').isChecked(), true);
    assert.equal(await page.locator('dialog .snap').isChecked(), false);
    assert.equal(await page.locator('dialog .fit').isChecked(), false);
});

test('pinch zoom can be retained across page turns and menu back closes only the panel', async t => {
    const {page} = await app(t);
    await menu(page); await page.locator('dialog .keep').check(); await dismiss(page);
    await page.locator('dialog .pages').evaluate(pages => {
        const touch = (id,x) => new Touch({identifier:id,target:pages,clientX:x,clientY:400});
        const fire = (type,touches) => pages.dispatchEvent(new TouchEvent(type,{touches,changedTouches:touches,bubbles:true,cancelable:true}));
        fire('touchstart',[touch(1,150),touch(2,250)]);
        fire('touchmove',[touch(1,100),touch(2,300)]);
        fire('touchend',[]);
    });
    assert.match(await page.locator('dialog .pages section').first().locator('img').getAttribute('style'), /scale\(2\)/);
    await page.locator('dialog .next').click();
    assert.match(await page.locator('dialog .pages section').nth(1).locator('img').getAttribute('style'), /scale\(2\)/);
    await menu(page); await page.evaluate(() => closeViewer());
    assert.equal(await page.locator('dialog').count(), 1);
    assert.equal(await page.locator('dialog .options').isVisible(), false);
    await page.evaluate(() => closeViewer()); assert.equal(await page.locator('dialog').count(), 0);
});

test('save this page and save all build the same ordered download requests as Arca', async t => {
    const {page} = await app(t);
    await jump(page,3); await menu(page); await page.locator('dialog .save').click();
    let batches = await page.evaluate(() => [...window.__arcaGalleryDownloads.values()]);
    assert.equal(batches[0].files.length,1); assert.equal(batches[0].files[0].page,3);
    await menu(page); await page.locator('dialog .save-all').click();
    batches = await page.evaluate(() => [...window.__arcaGalleryDownloads.values()]);
    assert.deepEqual(batches[1].files.map(file => file.page),[1,2,3,4,5]);
    assert.equal(batches[1].files[0].url,'https://i.pximg.net/1-0.png');
});

test('auto-next and skip-empty advance to the next artwork with images', async t => {
    const {page} = await app(t,{emptySecond:true});
    await menu(page); await page.locator('dialog .autoNext').check(); await page.locator('dialog .skipEmpty').check(); await dismiss(page);
    await jump(page,5); await page.locator('dialog .next').click();
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('.title').textContent === 'Landscape 3');
    assert.equal(await count(page),'1 / 2');
});

test('autocomplete shows translations, selects Japanese tags, and preserves manual search', async t => {
    const {page,calls} = await app(t);
    await page.locator('dialog .back').click();
    await page.locator('#word').fill('fat');
    await page.locator('#suggestions button').nth(1).waitFor();
    assert.equal(await page.locator('#suggestions button').first().textContent(), 'Fate/GrandOrder');
    assert.match(await page.locator('#suggestions button').nth(1).textContent(), /ムチムチfat/);
    await page.locator('#suggestions button').nth(1).click();
    assert.equal(await page.locator('#word').inputValue(),'ムチムチ');
    assert.equal(await page.locator('#suggestions').isVisible(),false);
    assert.equal(calls.includes('fat'),true);
    mkdirSync(join(__dirname,'../build'),{recursive:true});
    await page.locator('#word').fill('fat'); await page.locator('#suggestions button').first().waitFor();
    await page.screenshot({path:join(__dirname,'../build/pixiv-autocomplete.png')});
});

test('Arca itself still opens the same viewer after the shared entry point was added', async t => {
    const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    t.after(() => context.close());
    const page = await context.newPage();
    await page.route('https://i.pximg.net/**',route => route.fulfill({contentType:'image/svg+xml',body:image}));
    await page.route('https://arca.live/**',route => route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}img{max-width:100%}</style><title>Arca fixture</title><div class="article-head"><h1 class="title">Arca post</h1></div><div class="article-content"><img src="https://i.pximg.net/1.png"><img src="https://i.pximg.net/2.png"></div>'}));
    await page.goto('https://arca.live/b/test/123');
    await page.addScriptTag({content:readFileSync(join(assets,'reader.js'),'utf8')});
    await page.locator('dialog output').waitFor();
    assert.equal(await count(page),'1 / 2');
    await page.touchscreen.tap(350,400); assert.equal(await count(page),'2 / 2');
});

test('slow originals do not block preview display and reopening reuses artwork metadata', async t => {
    const {page,requests} = await app(t,{skipOpen:true,delayPages:900,originalDelay:1500});
    const started = Date.now();
    await page.locator('#grid .tile').first().click();
    await page.locator('dialog .pending-preview').waitFor({timeout:600});
    assert.ok(Date.now()-started < 800, 'the existing thumbnail appears before delayed metadata');
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('output').textContent === '1 / 5');
    const currentImage = page.locator('dialog .pages section').first().locator('img');
    await currentImage.waitFor();
    assert.match(await currentImage.getAttribute('src'), /regular-1-0/);
    await page.waitForFunction(() => document.querySelector('body > div').shadowRoot.querySelector('.pages section img').getAttribute('src').endsWith('/1-0.png'), {timeout:5000});
    await page.locator('dialog .back').click();
    await page.locator('#grid .tile').first().click();
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('output').textContent === '1 / 5');
    assert.equal(requests.filter(url => url.includes('/ajax/illust/1/pages')).length,1);
});

test('gallery immediately adopts the site tag result including Japanese tags and filters', async t => {
    const {page,requests} = await app(t);
    await page.locator('dialog .back').click();
    await page.evaluate(() => loadGalleryContext('https://www.pixiv.net/tags/%E9%A2%A8%E6%99%AF/illustrations?type=ugoira&mode=safe'));
    await page.waitForFunction(() => !document.getElementById('notice').textContent.includes('불러오는 중'));
    assert.equal(await page.locator('#word').inputValue(),'風景');
    assert.match(await page.locator('#context-label').textContent(),/風景/);
    assert.ok(requests.some(url => url.includes('/ajax/search/illustrations/') && url.includes('type=ugoira') && url.includes('mode=safe')));
    assert.equal(await page.locator('#grid .tile').count(),3);
});

test('gallery on an artist page shows that artist instead of an unrelated search', async t => {
    const {page,requests} = await app(t);
    await page.locator('dialog .back').click();
    await page.evaluate(() => loadGalleryContext('https://www.pixiv.net/users/55/artworks'));
    await page.locator('#grid .tile[data-id="43"]').waitFor();
    assert.equal(await page.locator('#grid .tile').count(),2);
    assert.match(await page.locator('#context-label').textContent(),/55/);
    assert.ok(requests.some(url => url.includes('/ajax/user/55/profile/illusts')));
    await page.locator('#grid .tile').first().click();
    await page.waitForFunction(() => document.querySelector('body > div')?.shadowRoot?.querySelector('.title').textContent === 'Artist 43');
});

test('ugoira is listed, autoplays, pauses, resumes and can save its original ZIP', async t => {
    const {page} = await app(t,{animationFirst:true});
    const canvas = page.locator('dialog .animation canvas');
    await canvas.waitFor({timeout:5000});
    const pause = page.locator('dialog .animation button');
    await pause.click(); assert.equal(await pause.textContent(),'재생');
    const still = await canvas.evaluate(canvas => canvas.toDataURL());
    await page.waitForTimeout(450);
    assert.equal(await canvas.evaluate(canvas => canvas.toDataURL()),still);
    await pause.click();
    await page.waitForFunction(previous => document.querySelector('body > div').shadowRoot.querySelector('canvas').toDataURL() !== previous,still);
    await menu(page); await page.locator('dialog .save').click();
    const files = await page.evaluate(() => [...window.__arcaGalleryDownloads.values()][0].files);
    assert.equal(files[0].url,'https://i.pximg.net/img-zip-ugoira/img/original.zip');
    await page.locator('dialog .back').click();
    assert.equal(await page.locator('dialog canvas').count(),0);
});
