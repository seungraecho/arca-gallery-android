'use strict';

function createAnimationItem(work, getMetadata, onReady) {
    const item = {kind:'animation', urls:[work.url], poster:work.url, alt:work.title, download:null};
    item.createMedia = parentSignal => {
        const root = document.createElement('div'); root.className = 'animation';
        const poster = new Image(); poster.src = work.url; poster.alt = work.title;
        const canvas = document.createElement('canvas'); canvas.hidden = true;
        canvas.setAttribute('aria-label', work.title + ' · 움직이는 이미지');
        const button = document.createElement('button'); button.textContent = '불러오는 중…'; button.disabled = true;
        const message = document.createElement('p'); message.hidden = true;
        root.append(poster, canvas, button, message);
        const request = new AbortController(), urls = [], decoded = new Map();
        let frames = [], timer, position = 0, paused = false, failed = false;
        function dispose() {
            request.abort(); clearTimeout(timer);
            for (const image of decoded.values()) image.src = '';
            decoded.clear(); urls.forEach(url => URL.revokeObjectURL(url)); urls.length = 0;
            parentSignal.removeEventListener('abort', dispose);
        }
        parentSignal.addEventListener('abort', dispose, {once:true});
        root.disposeGalleryMedia = dispose;
        async function imageAt(n) {
            if (decoded.has(n)) return decoded.get(n);
            const image = new Image(); image.src = urls[n];
            await image.decode();
            if (request.signal.aborted) throw Error('closed');
            decoded.set(n, image);
            // Keep compressed frames for looping but only a few decoded full-size images.
            while (decoded.size > 3) decoded.delete(decoded.keys().next().value);
            return image;
        }
        async function draw() {
            if (paused || request.signal.aborted) return;
            try {
                const started = performance.now(), image = await imageAt(position);
                if (paused || request.signal.aborted) return;
                if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
                    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
                }
                canvas.getContext('2d').drawImage(image,0,0);
                canvas.hidden = false; poster.hidden = true;
                const delay = Math.max(10, Number(frames[position].delay) || 100);
                position = (position + 1) % frames.length;
                timer = setTimeout(draw, Math.max(0, delay - (performance.now()-started)));
                imageAt(position).catch(() => {});
            } catch (error) { if (!request.signal.aborted) { console.warn('pixiv-animation', error.message); showError(); } }
        }
        function showError() {
            failed = true; clearTimeout(timer);
            message.textContent = '움직이는 이미지를 불러오지 못했어요.'; message.hidden = false;
            button.disabled = false; button.textContent = '다시 시도';
        }
        async function start() {
            failed = false; message.hidden = true; button.disabled = true; button.textContent = '불러오는 중…';
            try {
                const meta = await getMetadata();
                if (request.signal.aborted) return;
                frames = meta.frames;
                if (!Array.isArray(frames) || !frames.length) throw Error('empty animation');
                item.download = meta.originalSrc || meta.src; onReady();
                // Pixiv's smaller playback ZIP loads sooner; downloads keep the original ZIP.
                const response = await fetch('/ugoira.zip?' + new URLSearchParams({url:meta.src || meta.originalSrc}), {signal:request.signal});
                if (!response.ok) throw Error('archive unavailable');
                const archive = new Uint8Array(await response.arrayBuffer());
                if (request.signal.aborted) return;
                const expected = new Set(frames.map(frame => frame.file));
                let expanded = 0;
                const files = fflate.unzipSync(archive, {filter:file => {
                    if (!expected.has(file.name)) return false;
                    expanded += file.originalSize;
                    if (expanded > 128*1024*1024) throw Error('animation too large');
                    return true;
                }});
                urls.forEach(url => URL.revokeObjectURL(url)); urls.length = 0; decoded.clear();
                for (const frame of frames) {
                    if (!files[frame.file]) throw Error('missing frame');
                    urls.push(URL.createObjectURL(new Blob([files[frame.file]], {type:meta.mime_type || 'image/jpeg'})));
                }
                position = 0; paused = false; button.disabled = false; button.textContent = '일시정지'; draw();
            } catch (error) { if (!request.signal.aborted) { console.warn('pixiv-animation', error.message); showError(); } }
        }
        button.onclick = event => {
            event.stopPropagation();
            if (failed) { start(); return; }
            paused = !paused; button.textContent = paused ? '재생' : '일시정지';
            clearTimeout(timer); if (!paused) draw();
        };
        start(); return root;
    };
    return item;
}
