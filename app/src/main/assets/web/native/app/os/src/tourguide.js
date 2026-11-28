/*
 * TourGuide.js v2.4 — tiny, dependency-free "point at this element" hint library.
 * ─────────────────────────────────────────────────────────────────────────
 * v2 adds optional styling controls (borderRadius, shadow, blur below).
 * v2.1 makes position tracking continuous while a hint is shown (see
 * "Tracks the target continuously" below), so it no longer drifts out
 * of alignment when the page moves for a reason other than scroll/resize.
 * v2.2 fixes two bugs: (1) a hint would stay visible on screen even after
 * the page/tab itself went hidden (switched tabs, minimized, screen
 * locked) — it now retracts itself as soon as that happens, and picks
 * back up normally once the page is visible again. (2) the hint's
 * z-index was only ever set once, at the moment it was shown, so if the
 * target's own z-index changed afterward (e.g. it became focused/active
 * and got bumped above its siblings) the hint could fall behind it —
 * it's now kept in sync continuously, the same way position already was.
 * v2.3 fixes a bug in apps that switch between "screens" by hiding the
 * inactive one with CSS (opacity, visibility, or a transform) instead of
 * removing it from the page: a hint could stay open on a screen the user
 * had already left, because IntersectionObserver only checks whether an
 * element's box geometrically overlaps the viewport — it doesn't know
 * that element is actually invisible or covered by something else. A
 * target is now also required to pass a real visibility check (native
 * checkVisibility() where supported, a manual style/ancestor walk
 * otherwise) before a hint is allowed to show, and this is re-checked
 * continuously while a hint is up, so it also self-closes if its screen
 * is hidden out from under it mid-display.
 * v2.4 fixes hints on folded Duo / iPad side-rail layouts: (1) the hint was
 * rendered underneath the rail (it took the target's own z-index instead of
 * the stacking layer the target actually lives in), (2) it could be clamped
 * into the rail column, and (3) a transformed <body> offset its coordinates.
 * Hints for targets in the rail now open to the SIDE (toward the content).
 * New optional placement values: 'left' | 'right'.
 * Everything from v1/v2/v2.1/v2.2/v2.3 keeps working exactly as before — no
 * changes needed to existing TourGuide.add({ id, target, text }) calls.
 *
 * USAGE (put this in your HTML, after including this file):
 *
 *   <script src="tourguide.js"></script>
 *   <script>
 *     TourGuide.add({
 *       id: 'first-post-hint',   // unique — used as the "already seen" key
 *       target: '#postButton',   // CSS selector of the element to point at
 *       text: 'Tap here to create your first post!'
 *     });
 *   </script>
 *
 * That's the whole API. Add as many of these as you want, anywhere on the
 * page, in any order. Each one:
 *   - Watches its target element and becomes eligible to show the moment
 *     the element scrolls into view.
 *   - Only ONE hint is ever shown on screen at a time. If several targets
 *     are visible at once, the rest wait in a queue and show one after
 *     another as each is dismissed — never all at once.
 *   - Is dismissed by tapping the yellow box, its × button, OR the target
 *     element itself (since tapping the thing you were pointed at means
 *     you found it). Once dismissed it's remembered in localStorage and
 *     never shown again on that browser/device (see TourGuide.reset below).
 *   - Positions itself automatically (below the element normally, flips to
 *     above if there's no room; slides left/right to stay on-screen), and
 *     uses the same z-index as the element it's pointing at.
 *   - Tracks the target continuously while shown — not just on scroll and
 *     window resize, but also size changes (via ResizeObserver) and any
 *     other movement (via a lightweight per-frame check), so it stays
 *     correctly anchored through layout shifts, animations, or content
 *     loading in above it. If the target is removed from the page while
 *     showing, the hint closes itself instead of pointing at nothing.
 *
 * OPTIONAL settings you can pass to TourGuide.add():
 *   placement:   'auto' (default) | 'top' | 'bottom' | 'left' | 'right' —
 *                force a side instead of letting it auto-pick.
 *   once:        true (default) — never show again after being dismissed.
 *                Set to false if you want it to reappear every time the
 *                target scrolls into view (rarely what you want, but here).
 *   accentColor: '#FFD60A' (default) — change the yellow if you want a
 *                different color later without touching the CSS.
 *   borderRadius: 12 (default, px) — number for px, or a CSS string like
 *                '4px 20px' for mixed corners.
 *   shadow:      true (default) — the standard drop shadow. Set to false
 *                for no shadow, or pass a CSS box-shadow string for a
 *                custom one.
 *   blur:        0 (default, px) — background blur behind the callout for
 *                a frosted-glass look. 0 = off. When on, the background
 *                automatically becomes translucent (see blurOpacity) so
 *                the blur is actually visible.
 *   blurOpacity: 0.85 (default, 0–1) — background opacity used only when
 *                blur is greater than 0.
 *
 * DEV HELPERS (open the browser console and run these):
 *   TourGuide.reset('first-post-hint')  → forget just that one hint
 *   TourGuide.resetAll()                → forget every hint (start fresh)
 *
 * MANUAL TRIGGER — show a specific hint from anywhere in your own code,
 * on demand (e.g. a "Show me how" button), regardless of whether its
 * target is on screen or has already been dismissed before:
 *
 *   TourGuide.show('first-post-hint');
 *
 * If something else is currently showing, it's paused and put back at the
 * front of the queue so it isn't lost — it resumes once the manually
 * triggered one is dismissed.
 *
 * TourGuide.hide('first-post-hint');   // close it on demand, whether it's
 *                                       // showing now or just waiting in
 *                                       // the queue. Doesn't mark it as
 *                                       // permanently seen — it can still
 *                                       // show again later.
 */

(function (window, document) {
    'use strict';

    const STORAGE_PREFIX = 'tourguide_seen_';
    const GAP = 12;              // px between the target element and the callout
    const VIEWPORT_MARGIN = 10;  // px minimum distance from the screen edge
    const FALLBACK_Z = '999999'; // used only if the target has no explicit z-index

    let stylesInjected = false;
    // Converts any valid CSS color (name, hex, rgb, hsl, etc.) into an
    // rgba() string with the given alpha, by letting the browser resolve
    // it via a 1x1 canvas. Used so `blur` can make the background
    // translucent regardless of what color format was passed to `add()`.
    let _colorCanvas = null;
    function _colorToRgba(color, alpha) {
        if (!_colorCanvas) _colorCanvas = document.createElement('canvas').getContext('2d');
        _colorCanvas.clearRect(0, 0, 1, 1);
        _colorCanvas.fillStyle = color;
        _colorCanvas.fillRect(0, 0, 1, 1);
        const [r, g, b] = _colorCanvas.getImageData(0, 0, 1, 1).data;
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }

    function injectStyles() {
        if (stylesInjected) return;
        stylesInjected = true;
        const style = document.createElement('style');
        style.textContent = `
            .tourguide-box {
                position: fixed;
                max-width: 260px;
                background: var(--tg-accent, #FFD60A);
                color: #1a1a1a;
                font-family: -apple-system, BlinkMacSystemFont, sans-serif;
                font-size: 14px;
                line-height: 1.4;
                font-weight: 500;
                padding: 12px 30px 12px 14px;
                border-radius: 12px;
                box-shadow: 0 6px 20px rgba(0,0,0,0.35);
                opacity: 0;
                transform: translateY(6px) scale(0.97);
                transition: opacity 0.22s ease, transform 0.22s ease;
                pointer-events: none;
                cursor: pointer;
            }
            .tourguide-box.tourguide-visible {
                opacity: 1;
                transform: translateY(0) scale(1);
                pointer-events: auto;
            }
            .tourguide-box .tourguide-close {
                position: absolute;
                top: 6px;
                right: 8px;
                width: 18px;
                height: 18px;
                display: flex;
                align-items: center;
                justify-content: center;
                border: none;
                background: transparent;
                color: rgba(0,0,0,0.55);
                font-size: 15px;
                line-height: 1;
                cursor: pointer;
                padding: 0;
            }
            .tourguide-box .tourguide-close:hover {
                color: #1a1a1a;
            }
            .tourguide-arrow {
                position: absolute;
                width: 14px;
                height: 14px;
                background: var(--tg-accent, #FFD60A);
                transform: rotate(45deg);
            }
        `;
        document.head.appendChild(style);
    }

    function hasBeenSeen(id) {
        try { return localStorage.getItem(STORAGE_PREFIX + id) === '1'; }
        catch (_) { return false; }
    }

    function markSeen(id) {
        try { localStorage.setItem(STORAGE_PREFIX + id, '1'); }
        catch (_) { /* localStorage unavailable — hint just won't be remembered */ }
    }

    function forget(id) {
        try { localStorage.removeItem(STORAGE_PREFIX + id); }
        catch (_) {}
    }

    function forgetAll() {
        try {
            Object.keys(localStorage)
                .filter(k => k.indexOf(STORAGE_PREFIX) === 0)
                .forEach(k => localStorage.removeItem(k));
        } catch (_) {}
    }

    // Finds the element that acts as the containing block for our
    // position:fixed box. Normally that's the viewport, but if any ancestor
    // has a transform / filter / perspective / contain (as <body> does on a
    // folded Duo or iPad, where the app is shifted left of the side rail),
    // "fixed" silently becomes relative to THAT element instead. Returns
    // its on-screen origin and rect so coordinates can be translated.
    function getContainingBlock(el) {
        let node = el.parentElement;
        while (node && node !== document.documentElement) {
            const cs = window.getComputedStyle(node);
            if ((cs.transform && cs.transform !== 'none') ||
                (cs.perspective && cs.perspective !== 'none') ||
                (cs.filter && cs.filter !== 'none') ||
                (cs.backdropFilter && cs.backdropFilter !== 'none') ||
                (cs.willChange && /transform|perspective|filter/.test(cs.willChange)) ||
                /paint|layout|strict|content/.test(cs.contain || '')) {
                const r = node.getBoundingClientRect();
                return { left: r.left + node.clientLeft, top: r.top + node.clientTop, rect: r };
            }
            node = node.parentElement;
        }
        return { left: 0, top: 0, rect: null };
    }

    // Positions `box` (and its arrow) relative to `target`.
    //   - Normal targets: below/above, auto-flipping, clamped horizontally.
    //   - Targets in a side rail / side panel (outside the app's content
    //     box): the hint opens to the SIDE, toward the content, instead of
    //     above/below, and is never clamped into the rail column.
    //   - Coordinates are translated into the box's real containing block,
    //     so a transformed <body> doesn't shift the hint.
    // Called on show, and again on scroll/resize/movement while visible.
    function positionBox(box, arrow, target, forcedPlacement) {
        const targetRect = target.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const cb = getContainingBlock(box);

        const targetCenterX = targetRect.left + targetRect.width / 2;
        const targetCenterY = targetRect.top + targetRect.height / 2;

        // Horizontal bounds the hint must stay inside (viewport coords).
        // If the app's content area is narrower than the window (the rail
        // column is outside it), targets inside the content stay inside it;
        // targets outside it (the rail itself) may use the whole window.
        let minX = 0, maxX = vw;
        let sideToward = null; // 'left' / 'right' when the target is outside the content box
        if (cb.rect) {
            if (targetCenterX >= cb.rect.left && targetCenterX <= cb.rect.right) {
                minX = Math.max(0, cb.rect.left);
                maxX = Math.min(vw, cb.rect.right);
            } else {
                sideToward = targetCenterX > cb.rect.right ? 'left' : 'right';
            }
        }

        let placement = forcedPlacement;
        if (!placement || placement === 'auto') placement = sideToward || 'auto';

        const MAX_W = 260, MIN_SIDE_W = 120;

        // Side placement: only if there's reasonable room on that side.
        if (placement === 'left' || placement === 'right') {
            const availW = placement === 'left'
                ? targetRect.left - GAP - VIEWPORT_MARGIN
                : vw - targetRect.right - GAP - VIEWPORT_MARGIN;
            if (availW < MIN_SIDE_W) {
                placement = 'auto'; // no room — fall back to above/below
            } else {
                box.style.maxWidth = Math.min(MAX_W, availW) + 'px';
            }
        }
        if (placement !== 'left' && placement !== 'right') {
            box.style.maxWidth = Math.min(MAX_W, maxX - minX - 2 * VIEWPORT_MARGIN) + 'px';
        }

        // offsetWidth/Height ignore the hide/show scale transform, so the
        // measurement is stable whether or not the box is fully visible.
        const boxW = box.offsetWidth;
        const boxH = box.offsetHeight;

        let top, left;
        if (placement === 'left' || placement === 'right') {
            left = placement === 'left'
                ? targetRect.left - boxW - GAP
                : targetRect.right + GAP;
            left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - boxW - VIEWPORT_MARGIN));
            top = targetCenterY - boxH / 2;
            top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - boxH - VIEWPORT_MARGIN));
        } else {
            const spaceBelow = vh - targetRect.bottom;
            const spaceAbove = targetRect.top;
            if (placement === 'auto') {
                const fitsBelow = spaceBelow >= boxH + GAP;
                const fitsAbove = spaceAbove >= boxH + GAP;
                if (fitsBelow) placement = 'bottom';
                else if (fitsAbove) placement = 'top';
                else placement = spaceBelow >= spaceAbove ? 'bottom' : 'top';
            }
            top = placement === 'top' ? targetRect.top - boxH - GAP : targetRect.bottom + GAP;
            top = Math.max(VIEWPORT_MARGIN, Math.min(top, vh - boxH - VIEWPORT_MARGIN));
            left = targetCenterX - boxW / 2;
            left = Math.max(minX + VIEWPORT_MARGIN, Math.min(left, maxX - boxW - VIEWPORT_MARGIN));
        }

        // Translate viewport coords -> containing-block coords.
        box.style.top = (top - cb.top) + 'px';
        box.style.left = (left - cb.left) + 'px';

        // Arrow: always points at the target's center even if the box was clamped.
        arrow.style.top = arrow.style.bottom = arrow.style.left = arrow.style.right = '';
        if (placement === 'left' || placement === 'right') {
            const arrowY = Math.max(14, Math.min(targetCenterY - top - 7, boxH - 14 - 7));
            arrow.style.top = arrowY + 'px';
            if (placement === 'left') arrow.style.right = '-7px';
            else arrow.style.left = '-7px';
        } else {
            arrow.style.left = Math.max(14, Math.min(targetCenterX - left - 7, boxW - 14)) + 'px';
            if (placement === 'top') arrow.style.bottom = '-7px';
            else arrow.style.top = '-7px';
        }
    }

    // Keeps the box's z-index in the same stacking layer as its target.
    // The box lives in <body>, so what matters is the z-index of the
    // OUTERMOST ancestor of the target that takes part in body's stacking
    // order — not the target's own (often 'auto' or tiny) value. This is
    // what lets a hint for a button inside the side rail (z-index
    // 2147483000) show above the rail instead of underneath it.
    function matchZIndex(box, target) {
        let z = null;
        let node = target;
        while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
            const v = window.getComputedStyle(node).zIndex;
            if (v && v !== 'auto' && !isNaN(parseInt(v, 10))) z = parseInt(v, 10);
            node = node.parentElement;
        }
        if (z === null) z = parseInt(FALLBACK_Z, 10);
        box.style.zIndex = String(Math.min(z, 2147483647));
    }

    // IntersectionObserver only tells us whether an element's box GEOMETRICALLY
    // overlaps the viewport — it has no idea whether that element is actually
    // something a person can see or tap. In apps that swap "screens" by leaving
    // every screen in the layout and hiding the inactive ones with opacity,
    // visibility, or an off-screen transform (rather than unmounting them or
    // using display:none), the old screen's target can still report as
    // "intersecting" even though a different screen is now covering it. That's
    // what let a hint stay alive on a screen the user had already left, and
    // then also fire again on the next screen.
    //
    // This checks real visibility, not just geometry:
    //   - Uses the native checkVisibility() where the browser supports it,
    //     which already accounts for display:none, visibility:hidden,
    //     content-visibility, and opacity:0 up the ancestor chain.
    //   - Falls back to a manual walk up the ancestor chain for older
    //     browsers, checking display/visibility/opacity at each level.
    //   - Also rejects a zero-size box, which covers most "moved off-screen
    //     via transform" cases too, since elements are commonly collapsed
    //     or clipped by an ancestor when transformed away.
    function isActuallyVisible(el) {
        if (!el || !el.isConnected) return false;

        if (typeof el.checkVisibility === 'function') {
            if (!el.checkVisibility({
                checkOpacity: true,
                checkVisibilityCSS: true
            })) {
                return false;
            }
        } else {
            // Manual fallback for browsers without checkVisibility().
            let node = el;
            while (node && node.nodeType === 1) {
                const style = window.getComputedStyle(node);
                if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
                    return false;
                }
                node = node.parentElement;
            }
        }

        // Belt-and-suspenders: a collapsed or off-screen-via-transform box
        // still won't have a usable size/position even if the style checks
        // above pass (e.g. some transform-based slide-out patterns).
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;

        return true;
    }

    // Cheap comparison of two DOMRects — used to tell whether the target
    // actually moved before doing a full repositioning pass. Rounded to
    // whole pixels since sub-pixel jitter (font hinting, transitions
    // mid-flight) shouldn't trigger extra work.
    function rectsDiffer(a, b) {
        if (!a || !b) return true;
        return Math.round(a.top) !== Math.round(b.top) ||
               Math.round(a.left) !== Math.round(b.left) ||
               Math.round(a.width) !== Math.round(b.width) ||
               Math.round(a.height) !== Math.round(b.height);
    }

    // ── Show-one-at-a-time queue ────────────────────────────────────────
    // Shared across every TourGuide.add() call. Only `active` is ever
    // visible. Everything else that's currently on-screen and eligible
    // just waits its turn in `queue`.
    let active = null;   // the controller currently being shown
    const queue = [];    // controllers waiting for their turn

    function requestShow(controller) {
        if (controller.shown || queue.includes(controller)) return;
        if (controller.once && hasBeenSeen(controller.id)) return;
        if (!active) {
            showController(controller);
        } else {
            queue.push(controller);
        }
    }

    // Called when a controller no longer wants to be shown — either it was
    // dismissed, or its target scrolled back off screen before its turn
    // came up. Removes it from the queue and, if it was the active one,
    // hands the turn to whoever's next.
    function retract(controller) {
        const qIdx = queue.indexOf(controller);
        if (qIdx !== -1) queue.splice(qIdx, 1);
        if (active === controller) {
            controller.hide();
            active = null;
            advanceQueue();
        }
    }

    function advanceQueue() {
        while (queue.length) {
            const next = queue.shift();
            // Double-check it's still actually on screen before giving it
            // the turn — it may have scrolled away, or its screen may have
            // been hidden (opacity/visibility/transform), while it waited.
            const rect = next.targetEl.getBoundingClientRect();
            const inViewport = rect.bottom > 0 && rect.top < window.innerHeight &&
                                rect.right > 0 && rect.left < window.innerWidth;
            if (inViewport && isActuallyVisible(next.targetEl)) {
                showController(next);
                return;
            }
        }
    }

    function showController(controller) {
        active = controller;
        controller.show();
    }

    // ── Manual trigger ───────────────────────────────────────────────────
    // Registry so TourGuide.show(id) can find a hint that was already
    // registered via add(), no matter where in your code you call it from.
    const controllers = {};

    function manualShow(controller) {
        if (controller.shown) return; // already on screen, nothing to do

        // If something else is currently showing, pause it and put it back
        // at the front of the queue instead of losing it — it'll pick back
        // up automatically once this manually-triggered one is dismissed.
        if (active && active !== controller) {
            const current = active;
            current.hide();
            active = null;
            queue.unshift(current);
        }

        // If it was already waiting in the queue, pull it out — it's about
        // to be shown directly instead.
        const qIdx = queue.indexOf(controller);
        if (qIdx !== -1) queue.splice(qIdx, 1);

        showController(controller);
    }

    function show(id) {
        const controller = controllers[id];
        if (!controller) {
            console.warn(`TourGuide.show(): no hint registered with id "${id}" — make sure TourGuide.add() was called for it first.`);
            return;
        }
        if (!controller.targetEl) {
            // Its target isn't on the page yet — remember this request and
            // fire it automatically the moment add()'s watcher finds it.
            controller._pendingManualShow = true;
            console.warn(`TourGuide.show(): "${id}"'s target isn't on the page yet — it'll show as soon as the target appears.`);
            return;
        }
        manualShow(controller);
    }

    // Hides a hint on demand — whether it's currently showing (hands the
    // turn to whatever's next in the queue) or just waiting in the queue
    // (removes it quietly). Does NOT mark it as permanently seen — unlike
    // dismissing by tapping, this just closes it for now. It can still
    // show again later (e.g. next time its target scrolls into view).
    function hide(id) {
        const controller = controllers[id];
        if (!controller) {
            console.warn(`TourGuide.hide(): no hint registered with id "${id}"`);
            return;
        }
        controller._pendingManualShow = false; // cancel a show() that hadn't fired yet
        retract(controller);
    }

    function add(options) {
        injectStyles();

        const {
            id,
            target,
            text,
            placement = 'auto',
            once = true,
            accentColor = '#FFD60A',
            borderRadius = 12,     // px if a number, or any CSS value as a string (e.g. '4px 20px')
            shadow = true,         // true = default drop shadow, false = none, or a custom CSS box-shadow string
            blur = 0,              // px of background blur behind the callout (frosted-glass look); 0 = off
            blurOpacity = 0.85     // background alpha used only when blur > 0, so the blur is actually visible
        } = options || {};

        if (!id || !target || !text) {
            console.warn('TourGuide.add() needs at least { id, target, text }');
            return;
        }

        let box = null, arrow = null, reposition = null, observer = null;
        let resizeObserver = null, watchRafId = null, lastRect = null;
        let onVisibilityChange = null;

        // controller.targetEl starts null if the element isn't on the page
        // yet and gets filled in once it appears — everything below reads
        // it off the controller (never a captured local) so it keeps
        // working once that happens.
        const controller = {
            id, once, shown: false, _dismiss: null,
            targetEl: typeof target === 'string' ? document.querySelector(target) : target,
            _pendingManualShow: false
        };
        controllers[id] = controller;

        controller.show = function () {
            const targetEl = controller.targetEl;
            controller.shown = true;
            // Shown = seen. Mark it now (not on dismiss) so scrolling the
            // target in and out of view repeatedly never brings it back.
            if (once) {
                markSeen(id);
                if (observer) observer.disconnect();
            }

            box = document.createElement('div');
            box.className = 'tourguide-box';
            box.textContent = text;

            // Background color — solid by default. If `blur` is on, we
            // switch to a translucent version of the same color so the
            // backdrop blur is actually visible through it.
            box.style.setProperty('--tg-accent', blur > 0 ? _colorToRgba(accentColor, blurOpacity) : accentColor);

            box.style.borderRadius = typeof borderRadius === 'number' ? borderRadius + 'px' : borderRadius;

            if (shadow === false) {
                box.style.boxShadow = 'none';
            } else if (typeof shadow === 'string') {
                box.style.boxShadow = shadow;
            } // shadow === true → leave the stylesheet default in place

            if (blur > 0) {
                box.style.backdropFilter = `blur(${blur}px)`;
                box.style.webkitBackdropFilter = `blur(${blur}px)`; // Safari
            }

            // Match the target's own z-index so the hint sits in the same
            // stacking layer as the thing it's pointing at, instead of a
            // fixed arbitrary number. Kept in sync on every reposition too
            // (see matchZIndex below), since a target's z-index can change
            // after the hint is already showing (e.g. it becomes active/
            // focused and gets bumped above its siblings).
            matchZIndex(box, targetEl);

            const closeBtn = document.createElement('button');
            closeBtn.className = 'tourguide-close';
            closeBtn.setAttribute('aria-label', 'Dismiss');
            closeBtn.textContent = '\u00D7'; // ×
            box.appendChild(closeBtn);

            arrow = document.createElement('div');
            arrow.className = 'tourguide-arrow';
            arrow.style.setProperty('--tg-accent', blur > 0 ? _colorToRgba(accentColor, blurOpacity) : accentColor);
            box.appendChild(arrow);

            document.body.appendChild(box);

            reposition = () => {
                positionBox(box, arrow, targetEl, placement);
                matchZIndex(box, targetEl);
            };
            reposition();
            // Measuring can shift the box's size by a pixel once fonts settle —
            // reposition again on the next frame to be safe.
            requestAnimationFrame(reposition);

            requestAnimationFrame(() => box.classList.add('tourguide-visible'));

            window.addEventListener('scroll', reposition, true);
            window.addEventListener('resize', reposition);

            // If the page (tab) itself goes hidden — user switches tabs,
            // minimizes the window, locks the screen, etc. — the callout
            // shouldn't just sit there showing on top of nothing. Retract
            // it the same way we would if the target scrolled off-screen;
            // it'll come back (or hand off to the next queued hint) once
            // the page is visible again and the target re-qualifies via
            // the IntersectionObserver.
            onVisibilityChange = () => {
                if (document.hidden) retract(controller);
            };
            document.addEventListener('visibilitychange', onVisibilityChange);

            // ResizeObserver catches the target changing size (which often
            // means its position shifted too, e.g. an accordion above it
            // opening). Cheap and event-driven, so it's always on while shown.
            resizeObserver = new ResizeObserver(reposition);
            resizeObserver.observe(targetEl);

            // scroll/resize/ResizeObserver don't cover every way an element
            // can move — a CSS transform, a sibling's height animating, a
            // late-loading image pushing things down, etc. To catch those
            // too, poll the target's rect on every frame while the hint is
            // visible and only reposition when it actually changed. This is
            // cheap (getBoundingClientRect + a few comparisons per frame)
            // and self-cancels the moment the hint is hidden.
            lastRect = targetEl.getBoundingClientRect();
            const watchLoop = () => {
                if (!targetEl.isConnected) {
                    // Target vanished from the page entirely (e.g. the
                    // content it lived in got replaced) — nothing sensible
                    // to point at anymore, so close it out rather than
                    // leaving a callout aimed at a detached element.
                    retract(controller);
                    return;
                }
                // Target is still in the DOM, but its screen may have been
                // hidden out from under it — e.g. an app that shows/hides
                // screens with opacity/visibility/transform rather than
                // removing them. Geometrically it's unchanged, so the rect
                // check below wouldn't catch this on its own; check real
                // visibility explicitly and close if it's gone.
                if (!isActuallyVisible(targetEl)) {
                    retract(controller);
                    return;
                }
                const rect = targetEl.getBoundingClientRect();
                if (rectsDiffer(rect, lastRect)) {
                    lastRect = rect;
                    reposition();
                }
                watchRafId = requestAnimationFrame(watchLoop);
            };
            watchRafId = requestAnimationFrame(watchLoop);

            const dismiss = () => {
                if (once) markSeen(id);
                retract(controller);
            };
            box.addEventListener('click', dismiss);
            closeBtn.addEventListener('click', (e) => { e.stopPropagation(); dismiss(); });
            // Tapping the target itself counts as "found it" — dismiss too.
            // This is added alongside whatever click handler the target
            // already has; it doesn't touch or block it.
            targetEl.addEventListener('click', dismiss);
            controller._dismiss = dismiss;
        };

        controller.hide = function () {
            const targetEl = controller.targetEl;
            controller.shown = false;
            if (reposition) {
                window.removeEventListener('scroll', reposition, true);
                window.removeEventListener('resize', reposition);
            }
            if (onVisibilityChange) {
                document.removeEventListener('visibilitychange', onVisibilityChange);
                onVisibilityChange = null;
            }
            if (resizeObserver) {
                resizeObserver.disconnect();
                resizeObserver = null;
            }
            if (watchRafId !== null) {
                cancelAnimationFrame(watchRafId);
                watchRafId = null;
            }
            lastRect = null;
            if (box) {
                box.classList.remove('tourguide-visible');
                const toRemove = box;
                setTimeout(() => toRemove.remove(), 220);
            }
            if (controller._dismiss && targetEl) {
                targetEl.removeEventListener('click', controller._dismiss);
                controller._dismiss = null;
            }
            box = null;
            arrow = null;
            reposition = null;
        };

        // Wires up the click-to-dismiss listener and the IntersectionObserver
        // once we actually have a target element in hand — called right away
        // if it was already on the page, or later once it appears.
        function wireToTarget() {
            const targetEl = controller.targetEl;

            // Tapping the target BEFORE its turn ever comes up (it's still
            // waiting in the queue, or hasn't come into view yet) also
            // counts as "no longer needs this hint" — pull it out silently.
            function onEarlyTargetClick() {
                if (!controller.shown) {
                    if (once) markSeen(id);
                    retract(controller); // no-op if it wasn't active/queued
                }
            }
            targetEl.addEventListener('click', onEarlyTargetClick);

            observer = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    // isIntersecting only means the box geometrically overlaps
                    // the viewport — it says nothing about whether the screen
                    // it's on is the one actually being shown right now (see
                    // isActuallyVisible above). Both have to be true to show.
                    if (entry.isIntersecting && isActuallyVisible(entry.target)) {
                        requestShow(controller);
                    } else {
                        retract(controller);
                    }
                });
            }, { threshold: 0.5 });
            observer.observe(targetEl);

            // A show(id) call that came in before this target existed is
            // waiting on us — honor it now.
            if (controller._pendingManualShow) {
                controller._pendingManualShow = false;
                manualShow(controller);
            }
        }

        if (controller.targetEl) {
            wireToTarget();
            return;
        }

        // Target isn't on the page yet (built later by your own app code) —
        // watch for it instead of giving up. This is also what makes
        // TourGuide.show(id) work for hints whose target hasn't rendered
        // yet: the hint is still registered above, just not wired up until
        // its element actually shows up.
        if (typeof target !== 'string') {
            console.warn(`TourGuide: target element for "${id}" was null/undefined and isn't a selector, so it can't be watched for.`);
            return;
        }
        const WAIT_TIMEOUT_MS = 30000;
        const domWatcher = new MutationObserver(() => {
            const el = document.querySelector(target);
            if (el) {
                clearTimeout(timeoutId);
                domWatcher.disconnect();
                controller.targetEl = el;
                wireToTarget();
            }
        });
        domWatcher.observe(document.body, { childList: true, subtree: true });
        const timeoutId = setTimeout(() => {
            domWatcher.disconnect();
            console.warn(`TourGuide: gave up waiting for target "${target}" (hint "${id}") — it never appeared on the page within 30s.`);
        }, WAIT_TIMEOUT_MS);
    }

    window.TourGuide = {
        version: '2.4.0',
        add,
        show,
        hide,
        reset: forget,
        resetAll: forgetAll
    };
})(window, document);
