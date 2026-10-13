// ============================================
// iOS Keyboard — Invisible Focus Hack (PADDING + OLDKL TRANSLATE)
// ============================================
// Elements with class "oldkl" use the original translateY method.
// Everything else uses the padding method.

const chatMessages = document.getElementById('chatMessages');
const messageInput = document.getElementById('messageInput');
const btmchat = document.getElementById('btmchat');

// ── FEW-MESSAGES FIX ──────────────────────────────────────────────────────
// #chatMessages is a flex column. When it only holds a few messages, the
// extra keyboard padding doesn't make the content overflow — flex simply
// SHRINKS the children to absorb it. scrollHeight then stays equal to
// clientHeight, so there is nothing to scroll and nothing to lift, and the
// last messages sit under the keyboard. Only once there are enough messages
// to hit their min-content size do they start overflowing (which is why it
// "works with enough messages in the DOM"). Forbid shrinking so padding
// always turns into real scrollable room.
(function injectKbEngineStyles() {
  const st = document.createElement('style');
  st.id = 'kbengine-styles';
  st.textContent = `
    #chatMessages { overflow-y: auto; overscroll-behavior-y: contain; padding-bottom: 0 !important; }
    #chatMessages > * { flex-shrink: 0 !important; }
    /* Bottom room is a REAL flex item, not padding. Padding on a flex scroll
       container is not reliably counted in scrollHeight (esp. WebKit), which
       is why short chats never got scroll room / lift. A pseudo-element item
       always counts, and doesn't disturb lastElementChild / insertBefore. */
    #chatMessages::after {
      content: '';
      display: block;
      flex: 0 0 auto;
      height: var(--kb-pad, 0px);
    }
  `;
  document.head.appendChild(st);
})();

let measuredKeyboardHeight = parseInt(localStorage.getItem('kbHeight')) || 435;
// Baseline = full height WITHOUT keyboard. On iOS window.innerHeight does not
// shrink when the keyboard opens, so take the max of both: if the keyboard is
// already up at load (autofocus), visualViewport.height alone is too small and
// the keyboard height would be measured as 0.
let maxViewportHeight = window.visualViewport
  ? Math.max(window.innerHeight, window.visualViewport.height)
  : window.innerHeight;
let cacheSaveTimer = null;
let isLifting = false;
let isAtBottom = true;
let currentAnimation = null;

let activeOtherInput = null;
let activeOtherContainer = null;
let activeOtherRect = null;

// Live-only keyboard height for "other inputs". Never cached.
let otherInputKbHeight = 0;

// Extra bottom padding added while the message input has grown past its
// 1-line height (see autoGrow() in script.js, which calls
// window._setInputGrowExtra on every keystroke). smoothLiftMessages folds
// this into basePadding so keyboard-lift and typing-growth padding add
// together instead of one wiping out the other whenever the lift
// animation recalculates (which happens on every viewport resize while
// the keyboard is open).
let _inputGrowExtra = 0;
// Current bottom room (px) applied to #chatMessages via --kb-pad.
let _curPad = null;
function setChatPad(px) {
  _curPad = px;
  chatMessages.style.setProperty('--kb-pad', px + 'px');
  chatMessages.style.setProperty('padding-bottom', '0px', 'important');
}
// Keyboard height last used by smoothLiftMessages, kept so growth changes
// while the keyboard is open can re-run the SAME lifted target instead of
// collapsing back to the no-keyboard base padding.
let _lastKbHeightForLift = 0;
window._setInputGrowExtra = function(px) {
  _inputGrowExtra = Math.max(0, px || 0);
  // Route through smoothLiftMessages itself (short duration) so this is
  // always an eased transition, never a hard snap, and always lands on
  // the correct target — base padding alone with no keyboard, or
  // base + keyboard-lift when the keyboard is up. adjustScroll: false
  // because growth should only change padding — it must never force
  // scrollTop to an absolute target, or every keystroke (and the very
  // first call on load) yanks the view to whatever scrollHeight/clientHeight
  // computes to at that instant, which is what was scrolling the chat to
  // the top.
  //
  // keepPinned: true is the one exception. If the user is sitting at the
  // bottom (reading the latest message), the padding animation itself
  // keeps them pinned there on EVERY frame while it grows/shrinks.
  // Snapping scrollTop here, before the padding has actually changed, used
  // to leave the view stuck at the OLD bottom — so when a paste (or a
  // restored draft) made the input jump to full height, the last messages
  // ended up behind it until you scrolled or re-focused the input.
  smoothLiftMessages(_lastKbHeightForLift, 120, { adjustScroll: false, keepPinned: true });
};

// ── SMOOTH LIFT HELPER (chat messages) ─────────────────────────────────────

// Helper to calculate the safe area baseline dynamically
function getBasePadding() {
  const div = document.createElement('div');
  div.style.paddingBottom = 'calc(50px + env(safe-area-inset-bottom))';
  document.body.appendChild(div);
  const basePx = parseFloat(getComputedStyle(div).paddingBottom) || 50;
  document.body.removeChild(div);
  return basePx + _inputGrowExtra;
}

// How close (px) to the very bottom still counts as "pinned to the latest
// message". Matches the tolerance used by the scroll listener further down.
const PIN_TOLERANCE = 5;

function distFromBottom() {
  return chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight;
}

function smoothLiftMessages(kbHeight, duration = 250, opts = {}) {
  const { adjustScroll = true, keepPinned = false } = opts;
  if (currentAnimation) cancelAnimationFrame(currentAnimation);
  _lastKbHeightForLift = kbHeight;

  // keepPinned (used by input-growth): decide up front — BEFORE any padding
  // changes — whether the view is sitting at the bottom. Checks real
  // geometry as well as the isAtBottom flag, because the flag is only
  // updated by scroll events and can lag behind a programmatic scroll that
  // just happened (e.g. the chat loader jumping to the newest message a
  // frame before a restored draft resizes the input).
  let pinned = keepPinned && !adjustScroll &&
    (isAtBottom || distFromBottom() < PIN_TOLERANCE);

  const basePadding = getBasePadding();
  const safeAreaBottom = getSafeAreaBottom();

  // When keyboard is open, subtract the safe-area inset from the lift,
  // since iOS already accounts for it once the keyboard covers that area.
  const targetPadding = kbHeight > 0
    ? basePadding + kbHeight - safeAreaBottom
    : basePadding;

  const startPadding = _curPad !== null ? _curPad : basePadding;
  const startScroll = chatMessages.scrollTop;
  const startTime = performance.now();

  // Only the real keyboard open/close lift should ever move scroll position.
  // A pure padding change (typing growth, with the keyboard state unchanged)
  // must NOT touch scrollTop — forcing it here on every keystroke is what
  // was yanking the view to the top on load / whenever this ran before the
  // chat had settled at the bottom.
  // startScrollHeight already contains startPadding, so swap it for the
  // target padding instead of stacking both. Never below 0 (few messages).
  // The scroll position simply FOLLOWS the padding change 1:1
  // (scrollTop = startScroll + (pad - startPad)). That keeps messages
  // glued to the input bar every frame, and if the animation is ever
  // restarted mid-flight it picks up from the current state with no
  // jump (the old absolute-target version re-aimed on every restart).
  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);

    // Pick up a late pin: if something else (e.g. the chat loader finishing
    // its own scroll-to-bottom mid-animation) has put us at the bottom since
    // this animation started, follow the remaining padding change too.
    // Measured before padding is touched, so it reflects the previous frame.
    if (keepPinned && !pinned && distFromBottom() < PIN_TOLERANCE) pinned = true;

    const currentPad = startPadding + (targetPadding - startPadding) * eased;
    setChatPad(currentPad);
    if (adjustScroll) {
      chatMessages.scrollTop = startScroll + (currentPad - startPadding);
    } else if (pinned) {
      // Padding just changed, so scrollHeight did too — re-pin to the NEW
      // bottom so the last message rides up (or down) with the input instead
      // of being left behind it. scrollTop clamps to the real max.
      chatMessages.scrollTop = chatMessages.scrollHeight;
    }

    if (progress < 1) {
      currentAnimation = requestAnimationFrame(step);
    } else {
      // targetPadding already equals basePadding (which folds in
      // _inputGrowExtra) when kbHeight is 0, so no separate reset needed —
      // that used to be a second, un-eased snap on top of this one.
      setChatPad(targetPadding);
      if (!adjustScroll && pinned) {
        chatMessages.scrollTop = chatMessages.scrollHeight;
      }
      currentAnimation = null;
    }
  }

  currentAnimation = requestAnimationFrame(step);
}

let cachedSafeAreaBottom = null;

function getSafeAreaBottom() {
  if (cachedSafeAreaBottom !== null) return cachedSafeAreaBottom;
  const div = document.createElement('div');
  div.style.paddingBottom = 'env(safe-area-inset-bottom)';
  document.body.appendChild(div);
  cachedSafeAreaBottom = parseFloat(getComputedStyle(div).paddingBottom) || 0;
  document.body.removeChild(div);
  return cachedSafeAreaBottom;
}


// ── BOTTOM CHAT BAR ────────────────────────────────────────────────────────
// Default: padding method. If btmchat has class "oldkl": translateY method.

const BTM_BASE_PADDING = parseFloat(getComputedStyle(btmchat).paddingBottom) || 0;

// ── SEQUENCED LIFT: bar first → measure keyboard → messages once ──────────
// The messages used to be lifted immediately with a guessed height, then
// re-lifted (cancel + restart) on every visualViewport resize event while
// the keyboard was still animating. That stack of restarts is the jank.
// Now the bottom bar moves right away, and the messages lift ONCE, after
// the keyboard height has stopped changing.
let liftTimer = null;
let lastBtmKb = null;

function scheduleMessageLift(delay) {
  clearTimeout(liftTimer);
  liftTimer = setTimeout(() => {
    if (document.activeElement !== messageInput) return;
    const live = window.visualViewport
      ? maxViewportHeight - window.visualViewport.height
      : 0;
    const kb = live > 100 ? live : measuredKeyboardHeight;
    measuredKeyboardHeight = kb;
    smoothLiftMessages(kb, 320);
  }, delay);
}

function setBtmChatPadding(kbHeight, duration = 0.25) {
  // Don't restart the CSS transition if nothing changed.
  if (kbHeight === lastBtmKb) return;
  lastBtmKb = kbHeight;
  if (btmchat.classList.contains('oldkl')) {
    // OLD METHOD — translate
    btmchat.style.transition = `transform ${duration}s ease-out`;
    btmchat.style.transform = kbHeight > 0
      ? `translateY(-${kbHeight - 30}px)`
      : '';
  } else {
    // NEW METHOD — padding
    btmchat.style.transition = `padding-bottom ${duration}s ease-out`;
    btmchat.style.paddingBottom = kbHeight > 0
      ? `${BTM_BASE_PADDING + kbHeight - 30}px`
      : '';
  }
}

// ── OTHER INPUT LIFT HELPERS ───────────────────────────────────────────────
// Default: padding method. If the container has class "oldkl" (or the input
// is inside an ".oldkl" ancestor): original translateY method.

function getLiftTarget(input) {
  return input.closest('[data-lift-container]') || input.parentElement;
}

// Finds the element that should be lifted. If an .oldkl element wraps the
// input (or is the input's lift container), that wins and uses translate.
function resolveLiftContainer(input) {
  const oldAncestor = input.closest('.oldkl');
  if (oldAncestor) return { container: oldAncestor, useTranslate: true };

  const container = input.closest('.lift-parent') || getLiftTarget(input);
  if (!container) return { container: null, useTranslate: false };

  return { container, useTranslate: container.classList.contains('oldkl') };
}

function liftOtherInput(input, kbHeight, rect) {
  const { container, useTranslate } = resolveLiftContainer(input);
  if (!container) return;

  const liftParentAncestor = input.closest('.lift-parent');
  const r = rect || input.getBoundingClientRect();

  if (useTranslate) {
    // ── OLD METHOD (translateY) ──
    if (liftParentAncestor) {
      container.style.transition = 'transform 0.25s ease-out';
      container.style.transform = `translateY(-${kbHeight}px)`;
    } else {
      const spaceBelow = window.innerHeight - r.bottom;

      if (spaceBelow < kbHeight) {
        const moveAmount = kbHeight - spaceBelow + 5;
        container.style.transition = 'transform 0.25s ease-out';
        container.style.transform = `translateY(-${moveAmount}px)`;
      } else {
        container.style.transform = '';
      }
    }
  } else {
    // ── NEW METHOD (padding) ──
    if (container.dataset.origPadBottom === undefined) {
      container.dataset.origPadBottom = getComputedStyle(container).paddingBottom;
    }
    const basePad = parseFloat(container.dataset.origPadBottom) || 0;

    let extra = 0;
    if (liftParentAncestor) {
      extra = kbHeight;
    } else {
      const spaceBelow = window.innerHeight - r.bottom;
      if (spaceBelow < kbHeight) {
        extra = kbHeight - spaceBelow + 5;
      }
    }

    container.style.transition = 'padding-bottom 0.25s ease-out';
    container.style.paddingBottom = extra > 0 ? `${basePad + extra}px` : '';

    if (extra > 0) {
      requestAnimationFrame(() => {
        input.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  activeOtherInput = input;
  activeOtherContainer = container;
  activeOtherRect = r;
}

function dropOtherInput() {
  if (!activeOtherContainer) return;
  const container = activeOtherContainer;

  if (container.classList.contains('oldkl')) {
    // ── OLD METHOD (translateY) ──
    container.style.transition = 'transform 0.3s ease';
    container.style.transform = '';
  } else {
    // ── NEW METHOD (padding) ──
    container.style.transition = 'padding-bottom 0.3s ease';
    container.style.paddingBottom = '';
    delete container.dataset.origPadBottom;
  }

  setTimeout(() => {
    container.style.transition = '';
  }, 300);

  activeOtherInput = null;
  activeOtherContainer = null;
  activeOtherRect = null;
}

// ── 1. Measure & cache keyboard height (REALTIME UPDATES) ─────────────────

if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', () => {
    const vvh = window.visualViewport.height;
    if (vvh > maxViewportHeight) maxViewportHeight = vvh;

    const kbHeight = maxViewportHeight - vvh;
    if (kbHeight > 100) {
      measuredKeyboardHeight = kbHeight;

      if (document.activeElement?.id === 'messageInput') {
        setBtmChatPadding(measuredKeyboardHeight, 0.25);
        // Wait until the keyboard stops resizing, then lift messages once.
        scheduleMessageLift(90);
      }

      otherInputKbHeight = kbHeight;
      if (activeOtherInput && document.activeElement === activeOtherInput) {
        liftOtherInput(activeOtherInput, otherInputKbHeight, activeOtherRect);
      }

      clearTimeout(cacheSaveTimer);
      cacheSaveTimer = setTimeout(() => {
        localStorage.setItem('kbHeight', kbHeight);
      }, 300);
    }
  });
}

// Initial bottom room so the very first lift starts from the right value.
setChatPad(getBasePadding());

// ── 2. MAIN CHAT INPUT — Invisible Focus Hack ─────────────────────────────

messageInput.addEventListener('touchstart', handleChatInputPointer, { passive: false });
messageInput.addEventListener('mousedown', handleChatInputPointer, { passive: false });

function handleChatInputPointer(e) {
  if (document.activeElement === messageInput) return;

  e.preventDefault();
  isLifting = true;

  messageInput.style.opacity = '0';
  messageInput.style.transition = 'none';

  messageInput.focus();

  const kb = measuredKeyboardHeight;

  // 1. Lift the bar immediately. 2. Messages follow once the real keyboard
  // height is known (resize events re-arm this; 280ms is the fallback when
  // the keyboard is already open / height unchanged and no resize fires).
  setBtmChatPadding(kb, 0.25);
  scheduleMessageLift(280);

  requestAnimationFrame(() => {
    messageInput.style.transition = 'opacity 0.50s ease';
    messageInput.style.opacity = '1';
  });

  setTimeout(() => {
    if (window.visualViewport) {
      const currentKb = window.innerHeight - window.visualViewport.height;
      if (currentKb > 100) {
        localStorage.setItem('kbHeight', currentKb);
        measuredKeyboardHeight = currentKb;
      }
    }
  }, 300);
}

// Fallback for programmatic focus
// Shared by every non-tap focus (autofocus attribute, .focus() from code,
// focus restored on page load). Same sequence as a tap: bar first, then
// messages once the keyboard height has settled.
function liftForMessageInput() {
  setBtmChatPadding(measuredKeyboardHeight, 0.25);
  scheduleMessageLift(280);
}

// iOS natively scrolls the page to reveal a field focused without a tap, and
// it does so a bit AFTER the focus event (while the keyboard animates), so a
// single scrollTo(0,0) lands too early. Pin the page at 0 every frame for the
// whole keyboard animation, and keep the field invisible meanwhile (same idea
// as the tap path's invisible-focus hack) so the shift is never seen.
let jumpGuardRaf = null;
function guardAgainstNativeJump(el, ms = 700) {
  if (el) {
    el.style.transition = 'none';
    el.style.opacity = '0';
    setTimeout(() => {
      el.style.transition = 'opacity 0.3s ease';
      el.style.opacity = '1';
    }, Math.min(ms - 200, 450));
  }
  cancelAnimationFrame(jumpGuardRaf);
  const end = performance.now() + ms;
  (function tick() {
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    if (document.documentElement.scrollTop) document.documentElement.scrollTop = 0;
    if (document.body.scrollTop) document.body.scrollTop = 0;
    if (performance.now() < end) jumpGuardRaf = requestAnimationFrame(tick);
  })();
}

messageInput.addEventListener('focus', () => {
  if (isLifting) {
    isLifting = false;
    return;
  }

  // Not a tap: iOS scrolls the page to reveal the field (the "jump").
  // Cancel that, then run the normal sequenced lift.
  guardAgainstNativeJump(messageInput);
  liftForMessageInput();
});

// Autofocus can win the race against this script (field already focused
// before the listener above existed), so catch that case explicitly.
function checkInitialFocus() {
  if (document.activeElement === messageInput) {
    guardAgainstNativeJump(messageInput);
    liftForMessageInput();
  }
}
checkInitialFocus();
document.addEventListener('DOMContentLoaded', checkInitialFocus);
window.addEventListener('load', checkInitialFocus);

messageInput.addEventListener('blur', () => {
  clearTimeout(liftTimer);
  smoothLiftMessages(0, 300);
  setBtmChatPadding(0, 0.3);

  setTimeout(() => {
    btmchat.style.transition = '';
  }, 300);

  isLifting = false;
});

// ── 3. Auto-resize textarea ────────────────────────────────────────────────
// Actual growth of #messageInput is handled in script.js's own IIFE, which
// calls window._setInputGrowExtra() (defined above) directly whenever the
// height changes. No listener needed here — a second one here previously
// fought that one for the same element/event.

// ── 4. OTHER INPUTS — Universal Keyboard Lift (Live + Smooth) ────────────

document.addEventListener('touchstart', handleOtherInputPointer, { passive: false, capture: true });
document.addEventListener('mousedown', handleOtherInputPointer, { passive: false, capture: true });

function handleOtherInputPointer(e) {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput') return;
  if (document.activeElement === input) return;

  e.preventDefault();

  const rect = input.getBoundingClientRect();

  input.style.opacity = '0';
  input.style.transition = 'none';

  otherPointerFocus = true;
  input.focus();
  otherPointerFocus = false;

  const alreadyOpenKb = window.visualViewport
    ? (window.innerHeight - window.visualViewport.height)
    : 0;

  if (alreadyOpenKb > 100) {
    otherInputKbHeight = alreadyOpenKb;
    liftOtherInput(input, otherInputKbHeight, rect);
  } else {
    const { container } = resolveLiftContainer(input);
    activeOtherInput = input;
    activeOtherContainer = container;
    activeOtherRect = rect;
  }

  requestAnimationFrame(() => {
    input.style.transition = 'opacity 0.15s ease';
    input.style.opacity = '1';
  });
}

// Non-tap focus on other inputs (autofocus / .focus() from code): register
// the input exactly like the tap path does, so the resize handler lifts it
// once the keyboard height is known.
let otherPointerFocus = false;

document.addEventListener('focusin', (e) => {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput') return;
  if (otherPointerFocus || activeOtherInput === input) return;

  guardAgainstNativeJump(input);
  const rect = input.getBoundingClientRect();
  const alreadyOpenKb = window.visualViewport
    ? (window.innerHeight - window.visualViewport.height)
    : 0;

  if (alreadyOpenKb > 100) {
    otherInputKbHeight = alreadyOpenKb;
    liftOtherInput(input, otherInputKbHeight, rect);
  } else {
    const { container } = resolveLiftContainer(input);
    activeOtherInput = input;
    activeOtherContainer = container;
    activeOtherRect = rect;
  }
});

document.addEventListener('focusout', (e) => {
  const input = e.target;
  if (input.tagName !== 'INPUT' && input.tagName !== 'TEXTAREA') return;
  if (input.id === 'messageInput') return;
  dropOtherInput();
});

// ── 5. Scroll tracking ───────────────────────────────────────────────────

chatMessages.addEventListener('scroll', () => {
  const nearBottom = chatMessages.scrollHeight - chatMessages.scrollTop - chatMessages.clientHeight < 5;
  isAtBottom = nearBottom;
});

// ── 6. Touch rubber-band ─────────────────────────────────────────────────

let touchStartY = 0;
let isBouncing = false;

chatMessages.addEventListener('touchstart', (e) => {
  if (document.activeElement !== messageInput) return;
  touchStartY = e.touches[0].clientY;
}, { passive: true });

chatMessages.addEventListener('touchmove', (e) => {
  if (document.activeElement !== messageInput) return;
  const deltaY = e.touches[0].clientY - touchStartY;
  isAtBottom = distFromBottom() < PIN_TOLERANCE;

  if (isAtBottom && deltaY < 0) {
    e.preventDefault();
    chatMessages.style.transform = `translateY(${deltaY * 0.25}px)`;
    isBouncing = true;
  }
}, { passive: false });

chatMessages.addEventListener('touchend', () => {
  if (document.activeElement !== messageInput) return;
  if (isBouncing) {
    chatMessages.style.transition = 'transform 0.4s cubic-bezier(0.25, 0.46, 0.45, 0.94)';
    chatMessages.style.transform = 'translateY(0)';
    setTimeout(() => { chatMessages.style.transition = ''; }, 400);
    isBouncing = false;
  }
});

// ── 7. Mouse wheel at bottom ───────────────────────────────────────────────

let wheelTimer = null;

chatMessages.addEventListener('wheel', (e) => {
  if (isAtBottom && e.deltaY > 0) {
    e.preventDefault();
  }
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    if (isAtBottom) {
      chatMessages.scrollTo({ top: chatMessages.scrollHeight, behavior: 'smooth' });
    }
  }, 400);
}, { passive: false });

// ── 8. Prevent body scroll when keyboard open ──────────────────────────────

let keyboardOpen = false;

document.addEventListener('focusin', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    keyboardOpen = true;
  }
});

document.addEventListener('focusout', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    keyboardOpen = false;
  }
});

document.addEventListener('touchmove', (e) => {
  if (!keyboardOpen) return;

  if (chatMessages.contains(e.target)) return;

  let el = e.target;
  while (el && el !== document.body) {
    const style = window.getComputedStyle(el);
    const isScrollable = (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
    if (isScrollable) return;
    el = el.parentElement;
  }
  e.preventDefault();
}, { passive: false });

// ── 9. Fix visualViewport scroll offset ───────────────────────────────────

if (window.visualViewport) {
  window.visualViewport.addEventListener('scroll', () => {
    if (window.visualViewport.offsetTop > 0) {
      window.scrollTo(0, 0);
    }
  });
}

