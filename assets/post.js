// The posting page. It saves each post to the website's GitHub repository as one commit:
// a small text file in _photos/ plus the pictures in assets/photos/<post id>/.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const REPO = app.dataset.repo, BRANCH = app.dataset.branch;
  const API = 'https://api.github.com/repos/' + REPO + '/';
  const RAW = 'https://raw.githubusercontent.com/' + REPO + '/' + BRANCH;
  const KEY = 'github-key', DRAFT = 'draft';
  const SHAPES = { squircle: 'Square', circle: 'Circle', arch: 'Arch', melt: 'Melting scoop', bite: 'Bitten cookie', flower: 'Flower', burst: 'Burst', scallop: 'Scallop', leaf: 'Leaf', bowl: 'Bowl' };
  const BIG = 1600, SMALL = 720;

  const query = new URLSearchParams(location.search);
  const wanted = query.get('edit') || query.get('delete') || '';
  const id = /^[a-z0-9-]{3,64}$/.test(wanted) ? wanted : '';
  const mode = id ? (query.has('edit') ? 'edit' : 'delete') : 'new';

  let post = null;    // the saved post being edited or deleted
  let photos = [];    // { src, path } when already saved, { src, big, small } when new
  let shape = 'squircle';
  let working = false;

  class Problem extends Error { constructor(kind, message) { super(message); this.kind = kind; } }

  const getKey = () => localStorage.getItem(KEY) || '';
  const two = (n) => String(n).padStart(2, '0');
  const today = () => { const n = new Date(); return n.getFullYear() + '-' + two(n.getMonth() + 1) + '-' + two(n.getDate()); };
  const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => (b % 36).toString(36)).join('');
  const show = (name) => ['setup', 'form', 'remove', 'done'].forEach((s) => { $(s).hidden = s !== name; });
  const say = (text) => {
    $('status').replaceChildren();
    if (text) { const p = document.createElement('p'); p.className = 'note good'; p.textContent = text; p.style.marginBottom = '20px'; $('status').append(p); }
  };
  const fail = (el, text) => { el.textContent = text || ''; el.hidden = !text; if (text) el.scrollIntoView({ block: 'nearest' }); };

  // ---------- GitHub ----------
  async function github(path, body, method, key) {
    let r;
    try {
      r = await fetch(API + path, {
        method: method || (body ? 'POST' : 'GET'), cache: 'no-store',
        headers: Object.assign({ Authorization: 'Bearer ' + (key || getKey()), Accept: 'application/vnd.github+json' }, body ? { 'Content-Type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (e) { throw new Problem('offline', 'Could not reach GitHub. Check your connection and try again. Your post is still here.'); }
    if (r.ok) return r.json();
    if (r.status === 401) throw new Problem('key', 'GitHub did not accept the key. It may have run out or been deleted. Make a new one with the steps here.');
    if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) throw new Problem('busy', 'GitHub is asking us to slow down. Wait a few minutes and try again.');
    if (r.status === 403 || (r.status === 404 && body)) throw new Problem('key', 'This key is not allowed to change your website. Make a new one, pick cykreng.github.io, and set Contents to Read and write.');
    if (r.status === 404) throw new Problem('missing', 'That post is not there any more.');
    if (r.status === 409 || r.status === 422) throw new Problem('conflict', 'GitHub could not save this. Try again.');
    throw new Problem('other', 'GitHub had a problem (' + r.status + '). Try again in a minute. Your post is still here.');
  }

  // Save one post as a single commit. text === null deletes the post.
  async function save(postId, text, list, message, progress) {
    const folder = 'assets/photos/' + postId + '/', file = '_photos/' + postId + '.md';
    const fresh = list.filter((p) => !p.path);
    for (let i = 0; i < fresh.length; i++) {
      const p = fresh[i];
      progress('Uploading photo ' + (i + 1) + ' of ' + fresh.length + '…');
      // Kept on the photo, so trying again does not upload it twice.
      if (!p.bigSha) p.bigSha = (await github('git/blobs', { content: p.big, encoding: 'base64' })).sha;
      if (!p.smallSha) p.smallSha = (await github('git/blobs', { content: p.small, encoding: 'base64' })).sha;
    }
    progress(text === null ? 'Deleting…' : 'Saving…');
    const keep = new Set();
    list.forEach((p) => { const path = (p.path || p.newPath).slice(1); keep.add(path); keep.add(path.replace(/\.jpg$/, '-s.jpg')); });
    for (let attempt = 0; ; attempt++) {
      const head = (await github('git/ref/heads/' + BRANCH)).object.sha;
      const base = (await github('git/commits/' + head)).tree.sha;
      const all = (await github('git/trees/' + base + '?recursive=1')).tree;
      const gone = all.filter((f) => f.type === 'blob' && ((f.path.startsWith(folder) && !keep.has(f.path)) || (text === null && f.path === file)));
      const tree = gone.map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: null }));
      if (text !== null) {
        tree.push({ path: file, mode: '100644', type: 'blob', content: text });
        fresh.forEach((p) => {
          const path = p.newPath.slice(1);
          tree.push({ path: path, mode: '100644', type: 'blob', sha: p.bigSha }, { path: path.replace(/\.jpg$/, '-s.jpg'), mode: '100644', type: 'blob', sha: p.smallSha });
        });
      }
      if (!tree.length) return;
      const made = await github('git/trees', { base_tree: base, tree: tree });
      const commit = await github('git/commits', { message: message, tree: made.sha, parents: [head] });
      try { await github('git/refs/heads/' + BRANCH, { sha: commit.sha, force: false }, 'PATCH'); return; }
      catch (e) { if (e.kind !== 'conflict' || attempt === 2) throw e; } // something else changed the site: redo on top of it
    }
  }

  // ---------- The post file ----------
  // Every value is written as a quoted string, so nothing typed here can break the site's build.
  const quote = (v) => JSON.stringify(v).replace(/[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  const tidy = (s) => new TextDecoder().decode(new TextEncoder().encode(s.replace(/\r\n?/g, '\n'))).trim();
  function write(p) {
    return ['---', 'title: ' + quote(p.title), 'date: ' + p.date, 'order: ' + quote(p.order), 'rev: ' + quote(p.rev),
      'permalink: ' + quote('/photos/' + p.id + '/'), 'city: ' + quote(p.city), 'place: ' + quote(p.place), 'text: ' + quote(p.text),
      'alt: ' + quote(p.alt), 'shape: ' + quote(p.shape), 'focus: ' + p.focus, 'photos: ' + JSON.stringify(p.photos), '---', ''].join('\n');
  }
  function read(text) {
    const p = {};
    text.split('\n').forEach((line) => {
      const m = /^([a-z]+): (.*)$/.exec(line);
      if (m) { try { p[m[1]] = JSON.parse(m[2]); } catch (e) { p[m[1]] = m[2]; } }
    });
    return p;
  }
  async function load() {
    const f = await github('contents/_photos/' + id + '.md?ref=' + encodeURIComponent(BRANCH));
    return read(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g, '')), (c) => c.charCodeAt(0))));
  }

  // ---------- Photos ----------
  // Redrawing a photo makes it smaller and drops hidden data such as where it was taken.
  function draw(img, size, quality) {
    const k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', quality);
    c.width = c.height = 0; // iPhones are short on canvas memory
    if (!url.startsWith('data:image/jpeg')) throw new Error('unreadable');
    return url;
  }
  const shrink = (file) => new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      try { const big = draw(img, BIG, 0.82), small = draw(img, SMALL, 0.78); ok({ src: small, big: big.split(',')[1], small: small.split(',')[1] }); }
      catch (e) { no(e); }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('unreadable')); };
    img.src = url;
  });

  function paint() {
    const has = photos.length > 0;
    $('with-photos').hidden = !has;
    $('pick').classList.toggle('slim', has);
    $('pick-label').textContent = has ? 'Add more photos' : 'Add photos';
    $('files').setAttribute('aria-label', has ? 'Add more photos' : 'Add photos');
    $('pick-hint').hidden = has;
    if (!has) return;
    const f = $('focus').value + '%';
    if ($('preview').getAttribute('src') !== photos[0].src) $('preview').src = photos[0].src;
    $('preview').className = 's-' + shape;
    $('preview').style.objectPosition = f + ' ' + f;
    [...$('shapes').children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.shape === shape)));
    $('thumbs-label').textContent = photos.length > 1 ? 'Tap a photo to make it the cover' : '1 photo';
    $('thumbs').replaceChildren(...photos.map((p, i) => {
      const box = document.createElement('div'), cover = document.createElement('button'), img = document.createElement('img'), del = document.createElement('button');
      cover.type = del.type = 'button'; cover.className = 'cover'; img.src = p.src; img.alt = '';
      cover.setAttribute('aria-pressed', String(i === 0));
      cover.setAttribute('aria-label', i === 0 ? 'Cover photo' : 'Make photo ' + (i + 1) + ' the cover');
      cover.onclick = () => { photos = [p, ...photos.filter((x) => x !== p)]; paint(); };
      del.textContent = 'Remove'; del.setAttribute('aria-label', 'Remove photo ' + (i + 1));
      del.onclick = () => { photos = photos.filter((x) => x !== p); paint(); };
      cover.append(img); box.append(cover, del); return box;
    }));
  }

  // ---------- Screens ----------
  const onPhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function askForKey(why) {
    show('setup'); say('');
    if (why) $('setup-why').textContent = why;
    const install = onPhone && !navigator.standalone && !why;
    $('install').hidden = !install; $('key-steps').hidden = install;
    $('heading').textContent = why ? 'New key.' : 'Set up.';
  }
  // A key problem keeps the draft on the page; saving a new key brings it back.
  function trouble(e, el) {
    if (e.kind === 'key') { askForKey(e.message); return; }
    fail(el, e instanceof Problem ? e.message : 'Something went wrong. Try again. Your post is still here.');
    if (!(e instanceof Problem)) console.error(e);
  }

  async function start() {
    if (!getKey()) return askForKey();
    document.documentElement.classList.add('owner');
    $('heading').textContent = { new: 'New post.', edit: 'Edit post.', delete: 'Delete post.' }[mode];
    if (mode === 'new' || post) { show(mode === 'delete' ? 'remove' : 'form'); return; }
    show(''); say('Opening your post…');
    try { post = await load(); } catch (e) {
      say('');
      if (e.kind === 'key') return askForKey(e.message);
      return say(e.message);
    }
    say('');
    if (mode === 'delete') {
      $('remove-text').textContent = 'Delete “' + post.title + '” from ' + new Date(post.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '? This takes the post and its photos off your site.';
      $('remove-no').href = '/photos/' + id + '/';
      return show('remove');
    }
    ['text', 'place', 'city', 'date'].forEach((k) => { $(k).value = post[k] || ''; });
    // A title that came from the place or city stays blank here, so it follows if they change.
    $('title').value = post.title === (post.place || post.city) ? '' : post.title;
    $('focus').value = post.focus; shape = SHAPES[post.shape] ? post.shape : 'squircle';
    photos = post.photos.map((path) => ({ path: path, src: RAW + path.replace(/\.jpg$/, '-s.jpg') }));
    $('submit').textContent = 'Save changes'; $('cancel').href = '/photos/' + id + '/';
    paint(); show('form');
  }

  // Watch the homepage until GitHub has rebuilt it, then say so.
  async function watch(check, text, link) {
    show('done'); $('done-text').textContent = text + ' Your site updates in a minute or two. You can close this page.';
    $('heading').textContent = 'Done.'; window.scrollTo(0, 0);
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 8000));
      try {
        const r = await fetch('/', { cache: 'reload' });
        if (r.ok && check(new DOMParser().parseFromString(await r.text(), 'text/html'))) {
          if (link) await fetch(link, { cache: 'reload' });
          $('done-text').textContent = text + ' It’s live now.';
          $('done-see').hidden = false; $('done-see').href = link || '/';
          return;
        }
      } catch (e) { /* offline for a moment: keep waiting */ }
    }
    $('done-text').textContent = text + ' The site is taking longer than usual to update. Check it again in a little while.';
  }

  async function run(button, errorBox, job) {
    if (working) return;
    working = true; fail(errorBox, ''); button.disabled = true;
    const label = button.textContent;
    try { await job((t) => { button.textContent = t; }); } catch (e) { trouble(e, errorBox); }
    button.textContent = label; button.disabled = false; working = false;
  }

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = { title: tidy($('title').value), text: tidy($('text').value), place: tidy($('place').value), city: tidy($('city').value), date: $('date').value };
    if (!photos.length) return fail($('error'), 'Add at least one photo first.');
    if (!v.city && !v.place) return fail($('error'), 'Add a city or a place name.');
    if (!/^\d{4}-\d\d-\d\d$/.test(v.date)) return fail($('error'), 'Pick a date.');
    run($('submit'), $('error'), async (progress) => {
      const stamp = String(Math.floor(Date.now() / 1000)).padStart(10, '0');
      const name = (v.title || v.place || v.city).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36).replace(/^-+|-+$/g, '') || 'photo';
      // Kept on the form, so trying again after a hiccup cannot make a second post.
      const postId = id || (app.dataset.newId = app.dataset.newId || v.date + '-' + name + '-' + random(4));
      photos.forEach((p) => { if (!p.path && !p.newPath) p.newPath = '/assets/photos/' + postId + '/' + random(8) + '.jpg'; });
      const p = {
        id: postId, title: v.title || v.place || v.city, city: v.city || v.place, place: v.city ? v.place : '', text: v.text, date: v.date, rev: stamp, shape: shape, focus: Number($('focus').value),
        order: v.date + '-' + (post && post.order ? post.order.split('-').pop() : stamp),
        alt: post && post.text === v.text ? post.alt : v.text || 'Photo from ' + (v.place || v.city),
        photos: photos.map((x) => x.path || x.newPath)
      };
      await save(postId, write(p), photos, (post ? 'Edit' : 'Add') + ' photo post: ' + p.title, progress);
      localStorage.removeItem(DRAFT);
      watch((d) => d.querySelector('[data-id="' + postId + '"][data-rev="' + stamp + '"]'), post ? 'Your changes are saved.' : 'Posted.', '/photos/' + postId + '/');
    });
  });

  $('remove-yes').addEventListener('click', () => run($('remove-yes'), $('remove-error'), async (progress) => {
    await save(id, null, [], 'Delete photo post: ' + post.title, progress);
    watch((d) => d.getElementById('photos') && !d.querySelector('[data-id="' + id + '"]'), 'The post is deleted.', '');
  }));

  $('files').addEventListener('change', async (e) => {
    const input = e.target, files = [...input.files]; let bad = 0;
    fail($('error'), ''); $('pick-label').textContent = 'Getting your photos ready…'; $('submit').disabled = true;
    for (const f of files) { try { photos.push(await shrink(f)); } catch (x) { bad++; } }
    input.value = ''; $('submit').disabled = false; paint();
    if (bad) fail($('error'), bad === 1 ? 'One file could not be opened as a photo. Try a different one.' : bad + ' files could not be opened as photos. Try different ones.');
  });

  $('locate').addEventListener('click', () => {
    const note = $('locate-note');
    if (!navigator.geolocation) { note.textContent = 'This device cannot share its location. Type the city instead.'; return; }
    note.textContent = 'Finding where you are…'; $('locate').disabled = true;
    const end = (t) => { note.textContent = t; $('locate').disabled = false; };
    navigator.geolocation.getCurrentPosition(async (pos) => {
      try {
        const r = await fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en&lat=' + pos.coords.latitude.toFixed(5) + '&lon=' + pos.coords.longitude.toFixed(5));
        if (!r.ok) throw new Error(r.status);
        const j = await r.json(), a = j.address || {}, city = a.city || a.town || a.village || a.municipality || a.county || a.state || '';
        if (!city) throw new Error('no city');
        $('city').value = city;
        const real = ['amenity', 'tourism', 'shop', 'leisure', 'historic', 'craft'].includes(j.category) && j.name;
        if (real && !$('place').value.trim()) $('place').value = j.name;
        keepDraft();
        end(real ? 'Found by OpenStreetMap. Change the place if it picked the one next door.' : 'City found by OpenStreetMap. Add the place name if you like.');
      } catch (x) { end('The lookup did not work. Type the city instead.'); }
    }, (x) => end(x.code === 1 ? 'Location is turned off for this page. Type the city instead.' : 'Could not find where you are. Type the city instead.'), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });

  // Words survive if the phone closes the page. Photos have to be picked again.
  function keepDraft() { if (mode === 'new') localStorage.setItem(DRAFT, JSON.stringify({ title: $('title').value, text: $('text').value, place: $('place').value, city: $('city').value })); }
  ['title', 'text', 'place', 'city'].forEach((k) => $(k).addEventListener('input', keepDraft));
  $('cancel').addEventListener('click', () => localStorage.removeItem(DRAFT));
  $('focus').addEventListener('input', paint);

  $('key-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = $('key').value.replace(/\s/g, '');
    if (!key) return fail($('key-error'), 'Paste your key first.');
    if (/^gh[a-z]_/.test(key)) return fail($('key-error'), 'That kind of key can open all of your repositories. Use the button above to make one that only works for this site.');
    run($('key-save'), $('key-error'), async (progress) => {
      progress('Checking…');
      // Storing a tiny unused file proves the key can write, and changes nothing on the site.
      try { await github('git/blobs', { content: 'key check', encoding: 'utf-8' }, 'POST', key); } catch (x) {
        return fail($('key-error'), x.kind === 'key' ? 'That key did not work. Check that you copied all of it, picked cykreng.github.io, and set Contents to Read and write.' : x.message);
      }
      localStorage.setItem(KEY, key); $('key').value = '';
      await start();
    });
  });
  $('skip-install').addEventListener('click', () => { $('install').hidden = true; $('key-steps').hidden = false; });
  $('forget').addEventListener('click', () => {
    localStorage.removeItem(KEY); document.documentElement.classList.remove('owner');
    askForKey('Your key is gone from this device. To switch it off everywhere, delete it on GitHub too.');
  });

  Object.keys(SHAPES).forEach((k) => {
    const b = document.createElement('button'), s = document.createElement('span');
    b.type = 'button'; b.dataset.shape = k; b.setAttribute('aria-label', SHAPES[k]); s.className = 's-' + k;
    b.onclick = () => { shape = k; paint(); }; b.append(s); $('shapes').append(b);
  });
  if (mode === 'new') {
    $('date').value = today();
    shape = Object.keys(SHAPES)[Math.floor(Math.random() * 10)];
    try { const d = JSON.parse(localStorage.getItem(DRAFT) || '{}'); ['title', 'text', 'place', 'city'].forEach((k) => { $(k).value = d[k] || ''; }); } catch (e) { /* no draft */ }
  }
  start();
})();
