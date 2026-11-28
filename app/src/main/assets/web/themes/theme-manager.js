/* ──────────────────────────────────────────────────────────────────────────
   Askly Theme Manager  (v2)
   - Reads /themes/index.json, loads every theme file, picks the active one by
     date (schedule.start → schedule.end, inclusive, device-local time).
   - Everything a theme outputs is "hardened": every declaration gets
     !important and every selector is prefixed with html[data-theme-id], so a
     theme beats the app's own !important rules. (The only thing it can't beat
     is an inline style="... !important" set from JS.)
   - Light / dark: put overrides under "light": {...} and "dark": {...} in the
     theme file. They are merged over the base theme and switch live when the
     app toggles body.light-mode. Supported keys inside light/dark:
     colors, icons, rules, text, effects, css, appIcon.
   - Effects: "topSnow" = falling flakes + twinkling stars at the top of a container
     ("mount" selector, e.g. the feed) so it only shows on that screen.
   - Never themes backgrounds of nav bars / headers via `rules`.
   Public API: AsklyTheme.active, .themes, .t(key, fallback),
               .sendGroupColors(), .allGroupColors(), .refresh(),
               .preview(id), .clearPreview(), .disable(), .enable()
   Preview: ?theme=christmas (ignores dates), ?theme=off to clear.
   ────────────────────────────────────────────────────────────────────────── */
(function () {
    'use strict';

    var BASE = '/themes/';
    var LS_CACHE = 'askly-theme-cache';
    var LS_PREVIEW = 'askly-theme-preview';
    var LS_OFF = 'askly-theme-off';
    var STYLE_ID = 'askly-theme-style';
    var SNOW_ID = 'askly-theme-topsnow';
    var PFX = 'html[data-theme-id]';

    var NO_BG = /(chat-header|tab-bar|modal-header|pbssTOP|\bnav\b|\bheader\b|liquid-glass|ios-bar)/i;

    var state = { active: null, themes: [], textObs: null, modeObs: null, snowEl: null, snowTimer: null, timer: null };

    function ls(k, v) {
        try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {}
        return null;
    }
    function isLight() { return !!(document.body && document.body.classList.contains('light-mode')); }
    function modeName() { return isLight() ? 'light' : 'dark'; }

    // ── Dates ───────────────────────────────────────────────────────────────
    function parseDay(s, endOfDay) {
        var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
        if (!m) return null;
        return endOfDay ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999) : new Date(+m[1], +m[2] - 1, +m[3], 0, 0, 0, 0);
    }
    function isActiveNow(theme, now) {
        var sc = theme.schedule || {};
        var s = parseDay(sc.start, false), e = parseDay(sc.end, true);
        if (!s || !e) return false;
        if (sc.repeatYearly) {
            for (var dy = -1; dy <= 0; dy++) {
                var y = now.getFullYear() + dy;
                var s2 = new Date(y, s.getMonth(), s.getDate());
                var e2 = new Date(y, e.getMonth(), e.getDate(), 23, 59, 59, 999);
                if (e2 < s2) e2.setFullYear(y + 1);
                if (now >= s2 && now <= e2) return true;
            }
            return false;
        }
        return now >= s && now <= e;
    }
    function pickActive(themes) {
        var pv = ls(LS_PREVIEW);
        if (pv) { var p = themes.filter(function (t) { return t.id === pv; })[0]; if (p) return p; }
        var now = new Date();
        return themes.filter(function (t) { return isActiveNow(t, now); })
            .sort(function (a, b) { return (b.priority || 0) - (a.priority || 0); })[0] || null;
    }

    // ── Light / dark merge ──────────────────────────────────────────────────
    function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
    function deepMerge(a, b) {
        if (!isObj(a)) a = {};
        if (!isObj(b)) return JSON.parse(JSON.stringify(a));
        var out = JSON.parse(JSON.stringify(a));
        Object.keys(b).forEach(function (k) {
            out[k] = (isObj(out[k]) && isObj(b[k])) ? deepMerge(out[k], b[k]) : JSON.parse(JSON.stringify(b[k]));
        });
        return out;
    }
    function mergeBySel(a, b) {
        var out = (a || []).map(function (x) { return x; });
        (b || []).forEach(function (item) {
            var i = -1;
            out.forEach(function (o, idx) { if (o.selector === item.selector) i = idx; });
            if (i > -1) out[i] = deepMerge(out[i], item); else out.push(item);
        });
        return out;
    }
    function resolve(t, mode) {
        var m = t[mode] || {};
        var r = JSON.parse(JSON.stringify(t));
        r.colors = deepMerge(t.colors, m.colors);
        r.effects = deepMerge(t.effects, m.effects);
        r.icons = mergeBySel(t.icons, m.icons);
        r.rules = mergeBySel(t.rules, m.rules);
        r.text = mergeBySel(t.text, m.text);
        r.css = (t.css || '') + '\n' + (m.css || '');
        if (m.appIcon) r.appIcon = m.appIcon;
        return r;
    }

    // ── CSS generation ──────────────────────────────────────────────────────
    function grad(v) { return Array.isArray(v) ? 'linear-gradient(135deg, ' + v[0] + ' 0%, ' + v[1] + ' 100%)' : v; }

    function buildCss(t) {
        var c = t.colors || {}, o = [];
        function r(sel, decl) { o.push(sel + '{' + decl + '}'); }

        if (c.bubbleOwn) {
            r('.message.own .message-content, body.light-mode .message.own .message-content',
              'background:' + c.bubbleOwn + ';' + (c.bubbleOwnText ? 'color:' + c.bubbleOwnText + ';' : '') + (c.bubbleOwnShadow ? 'box-shadow:0 4px 16px ' + c.bubbleOwnShadow + ';' : ''));
        }
        if (c.bubbleOther) r('body:not(.light-mode):not(.has-wallpaper) .message.other .message-content', 'background:' + c.bubbleOther);
        if (c.bubbleOtherLight) r('body.light-mode:not(.has-wallpaper) .message.other .message-content', 'background:' + c.bubbleOtherLight);

        if (c.voiceNote) {
            r('.message-content.vm-bubble, body.has-wallpaper .message.own .message-content.vm-bubble, body.has-wallpaper .message.other .message-content.vm-bubble, body.light-mode .message.own .message-content.vm-bubble, body.light-mode .message.other .message-content.vm-bubble',
              'background:' + grad(c.voiceNote) + ';' + (c.voiceNoteShadow ? 'box-shadow:0 4px 16px ' + c.voiceNoteShadow + ';' : ''));
            r(':root', '--vm-purple:' + (Array.isArray(c.voiceNote) ? c.voiceNote[0] : c.voiceNote) + ';--vm-purple-deep:' + (c.voiceNotePlay || (Array.isArray(c.voiceNote) ? c.voiceNote[1] : c.voiceNote)));
        }
        if (c.sendButton) r('#sendBtn.is-mic, #sendBtn.is-send', 'background:' + c.sendButton);
        if (c.recordingButton) r('#chatInput.vm-recording-on #sendBtn', 'background:' + c.recordingButton);
        if (c.navActive) r('.tab-item.active', 'color:' + c.navActive);
        if (c.backButton) r('.btn-back, .chat-btn-back', 'color:' + c.backButton);
        if (c.accent) r(':root', '--ios-blue:' + c.accent + ';--c-action:' + c.accent);
        if (c.settingsIcons) {
            Object.keys(c.settingsIcons).forEach(function (k) { r('.ios-settings .ic-' + k, 'background:' + c.settingsIcons[k]); });
        }

        (t.icons || []).forEach(function (ic) {
            if (!ic.selector) return;
            if (ic.color) r(ic.selector + ', ' + ic.selector + ' svg', 'color:' + ic.color + ';stroke:' + ic.color);
            if (ic.fill) r(ic.selector + ', ' + ic.selector + ' svg', 'fill:' + ic.fill);
            var ov = ic.overlay;
            if (ov) {
                var pos = ov.position || 'top-right', ox = ov.offsetX || 0, oy = ov.offsetY || 0, d = '';
                d += pos.indexOf('top') > -1 ? 'top:' + oy + 'px;' : 'bottom:' + (-oy) + 'px;';
                d += pos.indexOf('left') > -1 ? 'left:' + ox + 'px;' : 'right:' + (-ox) + 'px;';
                r(ic.selector, 'position:relative;overflow:visible');
                var sz = ov.size || 14;
                r(ic.selector + '::after',
                  'content:' + (ov.image ? '""' : JSON.stringify(ov.emoji || ov.text || '')) + ';position:absolute;' + d +
                  'font-size:' + sz + 'px;line-height:1;pointer-events:none;z-index:5;' +
                  (ov.rotate ? 'transform:rotate(' + ov.rotate + 'deg);' : '') +
                  (ov.image ? 'width:' + sz + 'px;height:' + sz + 'px;background:url("' + ov.image + '") center/contain no-repeat;' : ''));
            }
        });

        (t.rules || []).forEach(function (rule) {
            if (!rule.selector || !rule.style) return;
            var decl = Object.keys(rule.style).filter(function (k) {
                return !(NO_BG.test(rule.selector) && /^background/i.test(k));
            }).map(function (k) { return k + ':' + rule.style[k]; }).join(';');
            if (decl) r(rule.selector, decl);
        });

        return o.join('\n') + '\n' + (t.css || '');
    }

    // Rewrites CSS so every declaration is !important and every selector is
    // prefixed with html[data-theme-id] (higher specificity + important).
    function harden(text) {
        try {
            var sheet = new CSSStyleSheet();
            sheet.replaceSync(text);
            var walk = function (rules) {
                var out = '';
                for (var i = 0; i < rules.length; i++) {
                    var ru = rules[i];
                    if (ru.type === 1) {
                        var decl = '';
                        for (var j = 0; j < ru.style.length; j++) {
                            var n = ru.style[j];
                            decl += n + ':' + ru.style.getPropertyValue(n) + ' !important;';
                        }
                        var sel = ru.selectorText.split(',').map(function (s) {
                            s = s.trim();
                            if (/^(:root|html)$/i.test(s)) return PFX;
                            return PFX + ' ' + s.replace(/^(:root|html)\s+/i, '');
                        }).join(',');
                        out += sel + '{' + decl + '}\n';
                    } else if (ru.type === 4) {
                        out += '@media ' + ru.conditionText + '{' + walk(ru.cssRules) + '}\n';
                    } else {
                        out += ru.cssText + '\n';   // @keyframes etc. untouched
                    }
                }
                return out;
            };
            return walk(sheet.cssRules);
        } catch (e) {
            console.warn('[theme] harden failed, using raw css', e);
            return text.replace(/;/g, ' !important;');
        }
    }

    // ── DOM helpers ─────────────────────────────────────────────────────────
    function setStyle(css) {
        var el = document.getElementById(STYLE_ID);
        if (!css) { if (el) el.remove(); return; }
        if (!el) { el = document.createElement('style'); el.id = STYLE_ID; (document.head || document.documentElement).appendChild(el); }
        el.textContent = css;
    }
    function applyText(t) {
        (t.text || []).forEach(function (item) {
            document.querySelectorAll(item.selector).forEach(function (el) {
                if (item.placeholder != null) {
                    if (el.dataset.themeOrigPh === undefined) el.dataset.themeOrigPh = el.getAttribute('placeholder') || '';
                    el.setAttribute('placeholder', item.placeholder);
                }
                if (item.text != null) {
                    if (el.dataset.themeOrigTx === undefined) el.dataset.themeOrigTx = el.textContent;
                    el.textContent = item.text;
                }
            });
        });
    }
    function revertText() {
        document.querySelectorAll('[data-theme-orig-ph]').forEach(function (el) { el.setAttribute('placeholder', el.dataset.themeOrigPh); delete el.dataset.themeOrigPh; });
        document.querySelectorAll('[data-theme-orig-tx]').forEach(function (el) { el.textContent = el.dataset.themeOrigTx; delete el.dataset.themeOrigTx; });
    }
    function setAppIcon(src) {
        document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(function (l) {
            if (!l.dataset.themeOrig) l.dataset.themeOrig = l.getAttribute('href');
            l.setAttribute('href', src || l.dataset.themeOrig);
        });
    }

    // ── Top-of-screen snow + stars ──────────────────────────────────────────
    function clearTopSnow() {
        if (state.snowEl) { state.snowEl.remove(); state.snowEl = null; }
        clearInterval(state.snowTimer); state.snowTimer = null;
    }
    function setTopSnow(cfg) {
        clearTopSnow();
        if (!cfg || !cfg.enabled || !document.body) return;
        var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
        var H = cfg.height || 220, n = Math.min(cfg.count || 26, 50), ns = Math.min(cfg.stars == null ? 6 : cfg.stars, 20);
        var flake = cfg.flake || '#ffffff', edge = cfg.flakeEdge || 'rgba(0,0,0,0)', glow = cfg.flakeGlow || 'rgba(255,255,255,.8)', star = cfg.star || '#F5C400';

        var mountSel = cfg.mount || null;
        var target = mountSel ? document.querySelector(mountSel) : document.body;
        if (!target) {   // container not rendered yet: retry briefly
            var tries = 0;
            state.snowTimer = setInterval(function () {
                if (document.querySelector(mountSel) || ++tries > 40) { clearInterval(state.snowTimer); state.snowTimer = null; if (document.querySelector(mountSel)) setTopSnow(cfg); }
            }, 250);
            return;
        }
        var wrap = document.createElement('div');
        wrap.id = SNOW_ID;
        wrap.setAttribute('aria-hidden', 'true');
        // Mounted INSIDE the feed container: it only exists on the feed, pans with it,
        // and is covered by chats/other screens. Falls back to a fixed overlay if no mount is set.
        wrap.style.cssText = 'position:' + (mountSel ? 'absolute' : 'fixed') + ';top:0;left:0;right:0;height:' + H + 'px;pointer-events:none;overflow:hidden;z-index:' + (cfg.zIndex || 1) +
            ';-webkit-mask-image:linear-gradient(to bottom,#000 55%,transparent);mask-image:linear-gradient(to bottom,#000 55%,transparent)';
        if (mountSel && getComputedStyle(target).position === 'static') target.style.position = 'relative';
        var html = '<style>@keyframes askly-fall{0%{transform:translate3d(0,-12px,0);opacity:0}12%{opacity:1}100%{transform:translate3d(var(--dx),' + H + 'px,0);opacity:.1}}' +
            '@keyframes askly-twinkle{0%,100%{opacity:.25;transform:scale(.7)}50%{opacity:1;transform:scale(1.15)}}</style>';
        for (var i = 0; i < n; i++) {
            var s = 3 + Math.random() * 5, dur = 6 + Math.random() * 7;
            html += '<i style="position:absolute;top:0;left:' + (Math.random() * 100).toFixed(1) + '%;width:' + s.toFixed(1) + 'px;height:' + s.toFixed(1) + 'px;border-radius:50%;background:' + flake +
                ';border:1px solid ' + edge + ';box-shadow:0 0 4px ' + glow + ';--dx:' + (Math.random() * 40 - 20).toFixed(0) + 'px;' +
                (still ? 'top:' + (Math.random() * H * .6).toFixed(0) + 'px;opacity:.8' : 'animation:askly-fall ' + dur.toFixed(1) + 's linear ' + (-Math.random() * dur).toFixed(1) + 's infinite') + '"></i>';
        }
        for (var k = 0; k < ns; k++) {
            html += '<b style="position:absolute;top:' + (Math.random() * H * .55).toFixed(0) + 'px;left:' + (Math.random() * 96).toFixed(1) + '%;font-size:' + (9 + Math.random() * 8).toFixed(0) +
                'px;line-height:1;color:' + star + ';text-shadow:0 0 5px ' + star + ';' + (still ? '' : 'animation:askly-twinkle ' + (1.6 + Math.random() * 2).toFixed(1) + 's ease-in-out ' + (-Math.random() * 3).toFixed(1) + 's infinite') + '">★</b>';
        }
        wrap.innerHTML = html;
        target.insertBefore(wrap, target.firstChild);
        state.snowEl = wrap;
    }

    // ── Render / apply ──────────────────────────────────────────────────────
    function render() {
        var t = state.active;
        if (!t) return;
        document.documentElement.setAttribute('data-theme-mode', modeName());
        var res = resolve(t, modeName());
        var css = harden(buildCss(res));
        setStyle(css);
        ls(LS_CACHE, JSON.stringify({ theme: t, css: css }));
        if (!document.body) return;
        applyText(res);
        setAppIcon(res.appIcon || null);
        setTopSnow(res.effects && res.effects.topSnow);
        if (res.themeColorMeta) { var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = res.themeColorMeta; }
    }

    function apply(theme) {
        state.active = theme;
        document.documentElement.setAttribute('data-theme-id', theme ? theme.id : '');
        if (!theme) {
            setStyle(''); revertText(); setAppIcon(null); clearTopSnow();
            document.documentElement.removeAttribute('data-theme-mode');
            if (state.textObs) { state.textObs.disconnect(); state.textObs = null; }
            if (state.modeObs) { state.modeObs.disconnect(); state.modeObs = null; }
            ls(LS_CACHE, null);
            return;
        }
        var run = function () {
            render();
            if (!state.modeObs) {   // live light/dark switching
                state.modeObs = new MutationObserver(function () { render(); });
                state.modeObs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
            }
            if (!state.textObs) {   // re-apply text overrides on new screens
                var pending = false;
                state.textObs = new MutationObserver(function () {
                    if (pending) return; pending = true;
                    requestAnimationFrame(function () { pending = false; if (state.active) applyText(resolve(state.active, modeName())); });
                });
                state.textObs.observe(document.body, { childList: true, subtree: true });
            }
        };
        if (document.body) run(); else document.addEventListener('DOMContentLoaded', run, { once: true });
    }

    // ── Loading ─────────────────────────────────────────────────────────────
    function fetchJson(u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(u); return r.json(); }); }
    function load() {
        return fetchJson(BASE + 'index.json').then(function (idx) {
            return Promise.all((idx.themes || []).map(function (f) {
                return fetchJson(BASE + f).catch(function (e) { console.warn('[theme] failed', f, e); return null; });
            }));
        }).then(function (list) { state.themes = list.filter(Boolean); })
          .catch(function (e) { console.warn('[theme] index failed', e); });
    }
    function scheduleRecheck() {
        clearTimeout(state.timer);
        var n = new Date(), next = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 5);
        state.timer = setTimeout(function () { api.refresh(); }, Math.min(next - n, 2147483000));
    }

    var api = {
        get active() { return state.active; },
        get themes() { return state.themes.slice(); },
        refresh: function () {
            if (ls(LS_OFF) === '1') { apply(null); return Promise.resolve(); }
            return load().then(function () { apply(pickActive(state.themes)); scheduleRecheck(); });
        },
        t: function (key, fallback) {
            var s = state.active && state.active.strings;
            return (s && s[key] != null) ? s[key] : fallback;
        },
        // Palette used when a color is chosen at SEND time for group messages (or null).
        sendGroupColors: function () {
            var c = state.active && state.active.sendGroupColors;
            return (c && c.length) ? c.map(function (x) { return String(x).toUpperCase(); }) : null;
        },
        // Every theme's palette, so already-sent messages keep validating after a theme ends.
        allGroupColors: function () {
            var out = [];
            state.themes.concat(state.active ? [state.active] : []).forEach(function (t) {
                (t.sendGroupColors || []).forEach(function (x) { out.push(String(x).toUpperCase()); });
            });
            return out;
        },
        preview: function (id) { ls(LS_PREVIEW, id); return api.refresh(); },
        clearPreview: function () { ls(LS_PREVIEW, null); return api.refresh(); },
        disable: function () { ls(LS_OFF, '1'); return api.refresh(); },
        enable: function () { ls(LS_OFF, null); return api.refresh(); }
    };
    window.AsklyTheme = api;

    // 1) Instant paint from cache (only if still inside its date window).
    try {
        var q = /[?&]theme=([\w-]+)/.exec(location.search);
        if (q) ls(LS_PREVIEW, q[1] === 'off' ? null : q[1]);
        var cached = JSON.parse(ls(LS_CACHE) || 'null');
        if (cached && ls(LS_OFF) !== '1' && (ls(LS_PREVIEW) === cached.theme.id || isActiveNow(cached.theme, new Date()))) {
            state.active = cached.theme;
            document.documentElement.setAttribute('data-theme-id', cached.theme.id);
            setStyle(cached.css);
        }
    } catch (e) {}

    // 2) Refresh from the (service-worker-cached) theme files.
    api.refresh().then(function () {
        document.addEventListener('visibilitychange', function () { if (!document.hidden) api.refresh(); });
    });
})();
