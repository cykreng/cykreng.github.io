// Runs on every page: shows the owner's buttons on her own device, and runs the hearts.
(function () {
  'use strict';
  var store = {
    get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private browsing */ } }
  };
  // Showing the buttons is only a convenience. GitHub checks the key itself on every change.
  if (store.get('github-key')) document.documentElement.classList.add('owner');

  // Free public counter. It can only count up, so a love cannot be taken back.
  var COUNTER = 'https://abacus.jasoncameron.dev/';
  var SPACE = 'cykreng-com';
  var queue = [], busy = false, stopped = false;

  function show(btn, n) {
    if (n > 0) {
      btn.dataset.count = n;
      btn.lastElementChild.textContent = n.toLocaleString('en');
    }
  }
  function press(btn) {
    btn.setAttribute('aria-pressed', 'true');
    btn.setAttribute('aria-label', 'You love ' + btn.dataset.name);
    if (!btn.dataset.count) btn.lastElementChild.textContent = 'Loved';
  }
  // Ask for one count at a time, slowly enough for the counter's limit of 30 per 10 seconds.
  function next() {
    if (busy || stopped || !queue.length) return;
    busy = true;
    var btn = queue.shift();
    fetch(COUNTER + 'get/' + SPACE + '/' + encodeURIComponent(btn.dataset.love)).then(function (r) {
      if (r.status === 429) { stopped = true; return null; }
      return r.ok ? r.json() : null; // 404 means no loves yet
    }).then(function (j) {
      if (j && j.value > Number(btn.dataset.count || 0)) show(btn, j.value);
    }).catch(function () { stopped = true; }).then(function () {
      setTimeout(function () { busy = false; next(); }, 350);
    });
  }
  function love(btn) {
    btn.classList.remove('pop');
    void btn.offsetWidth; // restart the animation
    btn.classList.add('pop');
    if (btn.getAttribute('aria-pressed') === 'true') return;
    press(btn);
    store.set('loved:' + btn.dataset.love, '1');
    show(btn, Number(btn.dataset.count || 0) + 1);
    fetch(COUNTER + 'hit/' + SPACE + '/' + encodeURIComponent(btn.dataset.love)).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (j) { if (j) show(btn, j.value); }).catch(function () { /* the heart stays filled */ });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var hearts = document.querySelectorAll('[data-love]');
    if (!hearts.length) return;
    var seen = 'IntersectionObserver' in window ? new IntersectionObserver(function (list) {
      list.forEach(function (e) {
        if (!e.isIntersecting) return;
        seen.unobserve(e.target);
        queue.push(e.target);
      });
      next();
    }) : null;
    hearts.forEach(function (btn) {
      if (store.get('loved:' + btn.dataset.love)) press(btn);
      btn.addEventListener('click', function () { love(btn); });
      if (seen) seen.observe(btn);
    });
  });
})();
