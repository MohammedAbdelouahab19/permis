/* Languages — الدارجة (source), العربية (MSA), ⵜⴰⵎⴰⵣⵉⵖⵜ (Standard Moroccan Amazigh, Tifinagh).
 * The code and the data files are written in Darija. _t('… {0} …', a) looks the Darija text up in the
 * dictionary of the chosen language (data/i18n/<lang>.js, built by tools/i18n/build.py) and puts the args back;
 * with no translation it returns the Darija text, so nothing ever shows empty.
 * Loaded after the data files and before app.js. Changing the language reloads the page.
 * Flutter later: same keys in ARB files (one per locale) + the same fallback to Darija.
 */
(function () {
  'use strict';
  var LANGS = {
    dar: { name: 'الدارجة', dir: 'rtl', html: 'ar-MA', locale: 'ar-MA' },
    ar: { name: 'العربية', dir: 'rtl', html: 'ar', locale: 'ar-MA' },
    zgh: { name: 'ⵜⴰⵎⴰⵣⵉⵖⵜ', dir: 'ltr', html: 'zgh', locale: 'fr-MA' },
  };
  var lang = 'dar';
  try { lang = JSON.parse(localStorage.getItem('permis.lang') || '"dar"'); } catch (e) { /* storage blocked */ }
  if (!LANGS[lang]) lang = 'dar';

  var dict = null;
  var missing = new Set();
  var AR = /[\u0621-\u064A]/;
  function fmt(s, args) {
    return args.length ? s.replace(/\{(\d+)\}/g, function (m, i) { return i < args.length ? args[i] : m; }) : s;
  }
  window._t = function (s) {
    var args = Array.prototype.slice.call(arguments, 1);
    var d = dict && dict[s];
    if (d == null && dict && AR.test(s)) missing.add(s);
    return fmt(d != null ? d : s, args);
  };

  // translate every string of the data files in place (videos keep their YouTube titles)
  function deep(v, skip) {
    if (typeof v === 'string') { var d = dict[v]; if (d == null && AR.test(v)) missing.add(v); return d != null ? d : v; }
    if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) v[i] = deep(v[i]); return v; }
    if (v && typeof v === 'object') for (var k in v) if (!(skip && skip[k])) v[k] = deep(v[k]);
    return v;
  }
  function apply() {
    if (!dict) return;
    ['PERMIS_DATA', 'PERMIS_SIGNS', 'PERMIS_LESSONS', 'PERMIS_RULES', 'PERMIS_INFRACTIONS', 'PERMIS_LIGHTS', 'PERMIS_SIGN_GUIDE'].forEach(function (k) {
      if (window[k]) deep(window[k], k === 'PERMIS_DATA' ? { videos: 1 } : k === 'PERMIS_RULES' ? { id: 1, color: 1, icon: 1, topics: 1 } : null);
    });
    var els = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < els.length; i++) els[i].textContent = window._t(els[i].textContent);
  }

  window.PERMIS_I18N = {
    lang: lang, langs: LANGS, missing: missing,
    info: LANGS[lang],
    // called by data/i18n/<lang>.js
    setDict: function (d) { dict = d; apply(); },
    set: function (l) {
      if (!LANGS[l] || l === lang) return;
      try { localStorage.setItem('permis.lang', JSON.stringify(l)); } catch (e) { /* ignore */ }
      location.reload();
    },
  };

  if (lang !== 'dar') {
    var v = (document.currentScript && document.currentScript.src.split('?v=')[1]) || '';
    // parser-blocking on purpose: the dictionary must be there before app.js renders
    document.write('<script src="data/i18n/' + lang + '.js?v=' + v + '"><\/script>');
  }
})();
