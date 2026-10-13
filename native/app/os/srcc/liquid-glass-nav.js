/*
 * Liquid Glass background for Askly's bottom navigation bar.
 * Ported from the Liquid Glass UI shader library — scoped down to render
 * only into `.bottom-nav-container` as a background canvas, rather than
 * wrapping the bar's own buttons/children.
 *
 * Edge intensity is fixed at 0.099 per spec.
 */
(function () {
  var EDGE_INTENSITY = 0.099;

  function loadHtml2Canvas(cb) {
    if (window.html2canvas) return cb();
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
    s.onload = cb;
    s.onerror = function () {
      console.error('liquid-glass-nav: failed to load html2canvas');
    };
    document.head.appendChild(s);
  }

  function compileShader(gl, type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error('liquid-glass-nav shader error:', gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  function createProgram(gl, vsSource, fsSource) {
    var vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    var fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;
    var program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error('liquid-glass-nav program link error:', gl.getProgramInfoLog(program));
      return null;
    }
    return program;
  }

  var VS_SOURCE =
    'attribute vec2 a_position;\n' +
    'attribute vec2 a_texcoord;\n' +
    'varying vec2 v_texcoord;\n' +
    'void main() {\n' +
    '  gl_Position = vec4(a_position, 0, 1);\n' +
    '  v_texcoord = a_texcoord;\n' +
    '}\n';

  var FS_SOURCE =
    'precision mediump float;\n' +
    'uniform sampler2D u_image;\n' +
    'uniform vec2 u_resolution;\n' +
    'uniform vec2 u_textureSize;\n' +
    'uniform float u_blurRadius;\n' +
    'uniform float u_borderRadius;\n' +
    'uniform vec2 u_containerPosition;\n' +
    'uniform float u_edgeIntensity;\n' +
    'uniform float u_rimIntensity;\n' +
    'uniform float u_baseIntensity;\n' +
    'uniform float u_edgeDistance;\n' +
    'uniform float u_rimDistance;\n' +
    'uniform float u_baseDistance;\n' +
    'uniform float u_cornerBoost;\n' +
    'uniform float u_rippleEffect;\n' +
    'uniform float u_tintOpacity;\n' +
    'varying vec2 v_texcoord;\n' +
    '\n' +
    'float pillDistance(vec2 coord, vec2 size, float radius) {\n' +
    '  vec2 center = size * 0.5;\n' +
    '  vec2 pixelCoord = coord * size;\n' +
    '  vec2 capsuleStart = vec2(radius, center.y);\n' +
    '  vec2 capsuleEnd = vec2(size.x - radius, center.y);\n' +
    '  vec2 capsuleAxis = capsuleEnd - capsuleStart;\n' +
    '  float capsuleLength = length(capsuleAxis);\n' +
    '  if (capsuleLength > 0.0) {\n' +
    '    vec2 toPoint = pixelCoord - capsuleStart;\n' +
    '    float t = clamp(dot(toPoint, capsuleAxis) / dot(capsuleAxis, capsuleAxis), 0.0, 1.0);\n' +
    '    vec2 closestPointOnAxis = capsuleStart + t * capsuleAxis;\n' +
    '    return length(pixelCoord - closestPointOnAxis) - radius;\n' +
    '  }\n' +
    '  return length(pixelCoord - center) - radius;\n' +
    '}\n' +
    '\n' +
    'float roundedRectDistance(vec2 coord, vec2 size, float radius) {\n' +
    '  vec2 center = size * 0.5;\n' +
    '  vec2 pixelCoord = coord * size;\n' +
    '  vec2 toCorner = abs(pixelCoord - center) - (center - radius);\n' +
    '  float outsideCorner = length(max(toCorner, 0.0));\n' +
    '  float insideCorner = min(max(toCorner.x, toCorner.y), 0.0);\n' +
    '  return (outsideCorner + insideCorner - radius);\n' +
    '}\n' +
    '\n' +
    'bool isPill(vec2 size, float radius) {\n' +
    '  float heightRatioDiff = abs(radius - size.y * 0.5);\n' +
    '  bool radiusMatchesHeight = heightRatioDiff < 2.0;\n' +
    '  bool isWiderThanTall = size.x > size.y + 4.0;\n' +
    '  return radiusMatchesHeight && isWiderThanTall;\n' +
    '}\n' +
    '\n' +
    'void main() {\n' +
    '  vec2 coord = v_texcoord;\n' +
    '  vec2 containerSize = u_resolution;\n' +
    '  vec2 textureSize = u_textureSize;\n' +
    '  vec2 containerCenter = u_containerPosition;\n' +
    '  vec2 containerOffset = (coord - 0.5) * containerSize;\n' +
    '  vec2 pagePixel = containerCenter + containerOffset;\n' +
    '  vec2 textureCoord = pagePixel / textureSize;\n' +
    '\n' +
    '  float distFromEdgeShape;\n' +
    '  vec2 shapeNormal;\n' +
    '  bool pill = isPill(u_resolution, u_borderRadius);\n' +
    '  if (pill) {\n' +
    '    distFromEdgeShape = -pillDistance(coord, u_resolution, u_borderRadius);\n' +
    '    vec2 center = vec2(0.5, 0.5);\n' +
    '    vec2 pixelCoord = coord * u_resolution;\n' +
    '    vec2 capsuleStart = vec2(u_borderRadius, center.y * u_resolution.y);\n' +
    '    vec2 capsuleEnd = vec2(u_resolution.x - u_borderRadius, center.y * u_resolution.y);\n' +
    '    vec2 capsuleAxis = capsuleEnd - capsuleStart;\n' +
    '    float capsuleLength = length(capsuleAxis);\n' +
    '    if (capsuleLength > 0.0) {\n' +
    '      vec2 toPoint = pixelCoord - capsuleStart;\n' +
    '      float t = clamp(dot(toPoint, capsuleAxis) / dot(capsuleAxis, capsuleAxis), 0.0, 1.0);\n' +
    '      vec2 closestPointOnAxis = capsuleStart + t * capsuleAxis;\n' +
    '      vec2 normalDir = pixelCoord - closestPointOnAxis;\n' +
    '      shapeNormal = length(normalDir) > 0.0 ? normalize(normalDir) : vec2(0.0, 1.0);\n' +
    '    } else {\n' +
    '      shapeNormal = normalize(coord - center);\n' +
    '    }\n' +
    '  } else {\n' +
    '    distFromEdgeShape = -roundedRectDistance(coord, u_resolution, u_borderRadius);\n' +
    '    vec2 center = vec2(0.5, 0.5);\n' +
    '    shapeNormal = normalize(coord - center);\n' +
    '  }\n' +
    '  distFromEdgeShape = max(distFromEdgeShape, 0.0);\n' +
    '\n' +
    '  float distFromLeft = coord.x;\n' +
    '  float distFromRight = 1.0 - coord.x;\n' +
    '  float distFromTop = coord.y;\n' +
    '  float distFromBottom = 1.0 - coord.y;\n' +
    '  float distFromEdge = distFromEdgeShape / min(u_resolution.x, u_resolution.y);\n' +
    '\n' +
    '  float normalizedDistance = distFromEdge * min(u_resolution.x, u_resolution.y);\n' +
    '  float baseIntensity = 1.0 - exp(-normalizedDistance * u_baseDistance);\n' +
    '  float edgeIntensity = exp(-normalizedDistance * u_edgeDistance);\n' +
    '  float rimIntensity = exp(-normalizedDistance * u_rimDistance);\n' +
    '\n' +
    '  float baseComponent = baseIntensity * u_baseIntensity;\n' +
    '  float totalIntensity = baseComponent + edgeIntensity * u_edgeIntensity + rimIntensity * u_rimIntensity;\n' +
    '\n' +
    '  vec2 baseRefraction = shapeNormal * totalIntensity;\n' +
    '\n' +
    '  float cornerProximityX = min(distFromLeft, distFromRight);\n' +
    '  float cornerProximityY = min(distFromTop, distFromBottom);\n' +
    '  float cornerDistance = max(cornerProximityX, cornerProximityY);\n' +
    '  float cornerNormalized = cornerDistance * min(u_resolution.x, u_resolution.y);\n' +
    '  float cornerBoost = exp(-cornerNormalized * 0.3) * u_cornerBoost;\n' +
    '  vec2 cornerRefraction = shapeNormal * cornerBoost;\n' +
    '\n' +
    '  vec2 perpendicular = vec2(-shapeNormal.y, shapeNormal.x);\n' +
    '  float rippleEffect = sin(distFromEdge * 25.0) * u_rippleEffect * rimIntensity;\n' +
    '  vec2 textureRefraction = perpendicular * rippleEffect;\n' +
    '\n' +
    '  vec2 totalRefraction = baseRefraction + cornerRefraction + textureRefraction;\n' +
    '  textureCoord += totalRefraction;\n' +
    '\n' +
    '  vec4 color = vec4(0.0);\n' +
    '  vec2 texelSize = 1.0 / u_textureSize;\n' +
    '  float sigma = u_blurRadius / 2.0;\n' +
    '  vec2 blurStep = texelSize * sigma * 2.0;\n' +
    '  float totalWeight = 0.0;\n' +
    '  for (float i = -3.0; i <= 3.0; i += 1.0) {\n' +
    '    for (float j = -3.0; j <= 3.0; j += 1.0) {\n' +
    '      float dist = length(vec2(i, j));\n' +
    '      if (dist > 3.0) continue;\n' +
    '      float weight = exp(-(dist * dist) / (2.0 * sigma * sigma));\n' +
    '      vec2 offset = vec2(i, j) * blurStep;\n' +
    '      color += texture2D(u_image, textureCoord + offset) * weight;\n' +
    '      totalWeight += weight;\n' +
    '    }\n' +
    '  }\n' +
    '  color /= totalWeight;\n' +
    '\n' +
    '  float gradientPosition = coord.y;\n' +
    '  vec3 topTint = vec3(1.0, 1.0, 1.0);\n' +
    '  vec3 bottomTint = vec3(0.7, 0.7, 0.7);\n' +
    '  vec3 gradientTint = mix(topTint, bottomTint, gradientPosition);\n' +
    '  vec3 tintedColor = mix(color.rgb, gradientTint, u_tintOpacity);\n' +
    '  color = vec4(tintedColor, color.a);\n' +
    '\n' +
    '  float maskDistance;\n' +
    '  if (pill) {\n' +
    '    maskDistance = pillDistance(coord, u_resolution, u_borderRadius);\n' +
    '  } else {\n' +
    '    maskDistance = roundedRectDistance(coord, u_resolution, u_borderRadius);\n' +
    '  }\n' +
    '  float mask = 1.0 - smoothstep(-1.0, 1.0, maskDistance);\n' +
    '\n' +
    '  gl_FragColor = vec4(color.rgb, mask);\n' +
    '}\n';

  function LiquidGlassNav(el) {
    this.el = el;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'liquidGlassNavCanvas';
    this.el.insertBefore(this.canvas, this.el.firstChild);

    this.gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (!this.gl) {
      console.warn('liquid-glass-nav: WebGL not supported, keeping CSS fallback background');
      return;
    }

    this.width = 0;
    this.height = 0;
    this.borderRadius = 33;
    this.refs = {};
    this.snapshotImg = null;

    this._resize();
    this._captureAndInit();

    var self = this;
    window.addEventListener('resize', function () {
      self._resize();
      self._scheduleRecapture();
    });
    window.addEventListener('scroll', function () {
      self._requestRender();
    }, { passive: true });

    // The feed content scrolling underneath the bar changes what should
    // show through the glass, so periodically refresh the page snapshot.
    var feedEl = document.querySelector('.questions-container') || document.body;
    feedEl.addEventListener('scroll', function () {
      self._scheduleRecapture();
    }, { passive: true });
  }

  LiquidGlassNav.prototype._resize = function () {
    var rect = this.el.getBoundingClientRect();
    var w = Math.ceil(rect.width);
    var h = Math.ceil(rect.height);
    // Ignore transient 0x0 (e.g. screen briefly hidden on logout) so we
    // don't zero out the canvas/borderRadius and lose the last good frame.
    if (w === 0 || h === 0) return;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.borderRadius = h / 2; // pill shape, matches border-radius:33px on a ~66px-tall bar
    this.canvas.width = w;
    this.canvas.height = h;
    if (this.gl && this.refs.resolutionLoc) {
      this.gl.viewport(0, 0, w, h);
      this.gl.uniform2f(this.refs.resolutionLoc, w, h);
      this.gl.uniform1f(this.refs.borderRadiusLoc, this.borderRadius);
    }
  };

  LiquidGlassNav.prototype._getPosition = function () {
    var rect = this.canvas.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  };

  // Normalizes any CSS color string to a plain rgb()/rgba() by round
  // -tripping it through a 2D canvas context's fillStyle. The browser
  // does the actual color-space math; what we get back out is always
  // a universally-parseable rgb()/rgba() string, regardless of whether
  // the input was color-mix(), a named color, hex, etc. This matters
  // because getComputedStyle() itself can serialize a resolved
  // color-mix(in srgb, ...) value back out as color(srgb ...) — a
  // *different* modern function html2canvas also can't parse — so
  // sanitizing the CSS text alone (removing authored color-mix calls)
  // isn't enough; the computed values placed on the clone need this too.
  var colorNormalizeCtx = null;
  function normalizeColor(value) {
    if (!value) return value;
    if (!colorNormalizeCtx) {
      var c = document.createElement('canvas');
      c.width = 1;
      c.height = 1;
      colorNormalizeCtx = c.getContext('2d');
    }
    try {
      colorNormalizeCtx.fillStyle = '#000';
      colorNormalizeCtx.fillStyle = value;
      var resolved = colorNormalizeCtx.fillStyle;
      // Canvas always normalizes to '#rrggbb' or 'rgba(r, g, b, a)' —
      // both fully supported by html2canvas.
      return resolved;
    } catch (e) {
      return 'rgba(0,0,0,0)';
    }
  }

  var COLOR_PROPS = {
    color: 1, backgroundColor: 1, borderTopColor: 1, borderRightColor: 1,
    borderBottomColor: 1, borderLeftColor: 1
  };

  // Same-origin stylesheets loaded via <link> are left completely
  // untouched by the <style>-tag sanitizer above — html2canvas fetches
  // and parses their raw text directly, color-mix() and all. Pre-fetch
  // and sanitize them once, then swap each matching <link> for an
  // inline <style> with the cleaned CSS in onclone (which can't
  // reliably await a fetch call across html2canvas versions).
  LiquidGlassNav.prototype._prefetchSanitizedStylesheets = function () {
    var self = this;
    if (this._sanitizedCssPromise) return this._sanitizedCssPromise;
    var links = Array.prototype.slice.call(
      document.querySelectorAll('link[rel="stylesheet"]')
    );
    var origin = window.location.origin;
    var sameOrigin = links.filter(function (link) {
      var href = link.href || '';
      return href.indexOf(origin) === 0;
    });
    this._sanitizedCssPromise = Promise.all(
      sameOrigin.map(function (link) {
        return fetch(link.href)
          .then(function (res) { return res.text(); })
          .then(function (text) {
            return { href: link.getAttribute('href'), css: self._stripUnsupportedColorFns(text) };
          })
          .catch(function (e) {
            console.warn('liquid-glass-nav: could not prefetch stylesheet', link.href, e);
            return { href: link.getAttribute('href'), css: '' };
          });
      })
    ).then(function (results) {
      var map = {};
      results.forEach(function (r) { map[r.href] = r.css; });
      return map;
    });
    return this._sanitizedCssPromise;
  };

  // Properties worth baking in as inline styles on the clone. Kept to a
  // focused visual set (not the full computed style, which is 300+
  // properties and would balloon capture time).
  var STYLE_PROPS = [
    'color', 'backgroundColor', 'backgroundImage', 'backgroundPosition',
    'backgroundSize', 'backgroundRepeat', 'borderTopColor', 'borderRightColor',
    'borderBottomColor', 'borderLeftColor', 'borderTopWidth', 'borderRightWidth',
    'borderBottomWidth', 'borderLeftWidth', 'borderTopStyle', 'borderRightStyle',
    'borderBottomStyle', 'borderLeftStyle', 'borderTopLeftRadius', 'borderTopRightRadius',
    'borderBottomLeftRadius', 'borderBottomRightRadius', 'boxShadow', 'opacity',
    'display', 'visibility', 'position', 'top', 'right', 'bottom', 'left',
    'width', 'height', 'margin', 'padding', 'fontSize', 'fontWeight', 'fontFamily',
    'lineHeight', 'textAlign', 'flexDirection', 'justifyContent', 'alignItems',
    'gap', 'transform', 'zIndex', 'overflow', 'objectFit'
  ];

  // Replaces color-mix(...)/color(...) calls with a plain fallback so
  // html2canvas's CSS parser (which doesn't understand these functions)
  // never sees them. Walks char-by-char tracking paren depth so nested
  // parens inside the function (e.g. color-mix(in srgb, rgba(0,0,0,1) 50%, ...))
  // are handled correctly — a plain regex can't balance those reliably.
  LiquidGlassNav.prototype._stripUnsupportedColorFns = function (css) {
    if (!css) return css;
    var fnNames = ['color-mix(', 'color('];
    var out = css;
    fnNames.forEach(function (fnStart) {
      var result = '';
      var i = 0;
      while (i < out.length) {
        var idx = out.indexOf(fnStart, i);
        if (idx === -1) {
          result += out.slice(i);
          break;
        }
        result += out.slice(i, idx);
        var depth = 1;
        var j = idx + fnStart.length;
        while (j < out.length && depth > 0) {
          if (out[j] === '(') depth++;
          else if (out[j] === ')') depth--;
          j++;
        }
        // Replace the whole function call with a safe, visually-neutral
        // fallback. Exact color fidelity doesn't matter for a blurred,
        // refracted glass backdrop.
        result += 'rgba(128,128,128,0.5)';
        i = j;
      }
      out = result;
    });
    return out;
  };

  LiquidGlassNav.prototype._inlineComputedStyles = function (clonedDoc) {
    var origin = window.location.origin;

    // Walk the live and cloned trees in lockstep via TreeWalker instead of
    // flat querySelectorAll lists. This app's feed re-renders constantly
    // (typing indicators, live messages), so a flat index-based diff
    // between two separately-taken NodeLists mismatches on almost every
    // capture and previously caused the whole pass to bail — leaving the
    // clone with its stylesheets stripped and nothing inlined in their
    // place, i.e. an unstyled, effectively blank page to snapshot.
    // Walking both trees together and styling whatever still lines up
    // degrades gracefully instead of failing all-or-nothing.
    var liveWalker = clonedDoc.createTreeWalker
      ? document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
      : null;
    var cloneWalker = clonedDoc.createTreeWalker
      ? clonedDoc.createTreeWalker(clonedDoc.body, NodeFilter.SHOW_ELEMENT)
      : null;

    if (!liveWalker || !cloneWalker) return;

    var styleEl = function (live, clone) {
      var computed = window.getComputedStyle(live);
      var buf = '';
      for (var p = 0; p < STYLE_PROPS.length; p++) {
        var prop = STYLE_PROPS[p];
        var val = computed[prop];
        if (!val) continue;
        if (COLOR_PROPS[prop]) {
          val = normalizeColor(val);
        }
        if (prop === 'backgroundImage' &&
            /^url\((['"]?)https?:\/\//.test(val.trim()) &&
            val.indexOf(origin) === -1) {
          val = 'none';
        }
        if (prop === 'boxShadow' && val !== 'none') {
          // box-shadow can itself be produced by CSS that embeds
          // color-mix()/color() inside it; getComputedStyle usually
          // resolves these but drop the whole shadow defensively if a
          // color function token still slipped through, rather than
          // risk handing html2canvas something it can't parse.
          if (/color-mix\(|(?:^|[^-\w])color\(/.test(val)) {
            val = 'none';
          }
        }
        var kebab = prop.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
        buf += kebab + ':' + val + ';';
      }
      clone.setAttribute('style', buf);
    };

    var liveNode = liveWalker.nextNode();
    var cloneNode = cloneWalker.nextNode();
    var count = 0;
    var maxNodes = 6000; // safety valve against runaway DOMs
    while (liveNode && cloneNode && count < maxNodes) {
      // Tag name mismatch means the trees have diverged (a live re-render
      // inserted/removed a node mid-walk) — resync by tag name on the
      // clone side within a small lookahead window rather than giving up.
      if (liveNode.tagName === cloneNode.tagName) {
        styleEl(liveNode, cloneNode);
        liveNode = liveWalker.nextNode();
        cloneNode = cloneWalker.nextNode();
      } else {
        cloneNode = cloneWalker.nextNode();
      }
      count++;
    }
  };

  LiquidGlassNav.prototype._captureAndInit = function () {
    var self = this;
    if (typeof html2canvas !== 'function') return;
    if (this._capturing) return; // avoid overlapping captures
    this._capturing = true;

    this._prefetchSanitizedStylesheets().then(function (sanitizedCssMap) {
      return self._runCapture(sanitizedCssMap);
    }).catch(function (err) {
      self._capturing = false;
      console.error('liquid-glass-nav: stylesheet prefetch failed', err);
    });
  };

  LiquidGlassNav.prototype._runCapture = function (sanitizedCssMap) {
    var self = this;
    html2canvas(document.body, {
      scale: 1,
      useCORS: true,
      // Cross-origin images without CORS headers (user avatars/photos
      // served from Supabase Storage) taint the whole canvas when
      // allowTaint is true — toDataURL() then silently returns an empty
      // "data:," URL instead of throwing, which is why this was failing
      // at img.onload/onerror rather than the html2canvas .catch below.
      // With allowTaint false, html2canvas just skips the untaintable
      // image instead of poisoning the entire snapshot.
      allowTaint: false,
      backgroundColor: null,
      foreignObjectRendering: false,
      imageTimeout: 4000,
      onclone: function (clonedDoc) {
        try {
          self._inlineComputedStyles(clonedDoc);
          // Any inline <style> tags (rare in this app, but defensive)
          clonedDoc.querySelectorAll('style').forEach(function (styleTag) {
            styleTag.textContent = self._stripUnsupportedColorFns(styleTag.textContent);
          });
          // Same-origin <link rel="stylesheet"> tags (this is where
          // native/app/os/srcc/style.css and its 50+ color-mix() rules
          // actually live) are NOT touched by html2canvas's own
          // handling — it fetches and parses that raw file directly.
          // Swap each one for a <style> containing the pre-fetched,
          // pre-sanitized text instead of leaving the <link> in place.
          var origin = window.location.origin;
          clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach(function (link) {
            var href = link.getAttribute('href') || '';
            var absoluteHref = link.href || '';
            if (absoluteHref.indexOf(origin) === 0 && sanitizedCssMap[href] !== undefined) {
              var styleTag = clonedDoc.createElement('style');
              styleTag.textContent = sanitizedCssMap[href];
              link.parentNode.replaceChild(styleTag, link);
            } else {
              // Cross-origin, or prefetch failed for this one — can't
              // safely hand it to html2canvas, so drop it rather than
              // risk the parse error again.
              link.parentNode.removeChild(link);
            }
          });
          // Strip any cross-origin <img> src and background-image so
          // html2canvas never attempts to draw an untaintable resource
          // in the first place — belt-and-braces alongside allowTaint:
          // false above, and avoids per-image network fetch delays for
          // content (user avatars) that doesn't need to show through
          // the glass anyway.
          clonedDoc.querySelectorAll('img').forEach(function (img) {
            var src = img.getAttribute('src') || '';
            if (/^https?:\/\//.test(src) && src.indexOf(origin) !== 0) {
              img.removeAttribute('src');
              img.style.visibility = 'hidden';
            }
          });
          clonedDoc.querySelectorAll('*').forEach(function (el) {
            var bg = el.style.backgroundImage;
            if (bg && /^url\((['"]?)https?:\/\//.test(bg.trim()) && bg.indexOf(origin) === -1) {
              el.style.backgroundImage = 'none';
            }
          });
        } catch (e) {
          console.warn('liquid-glass-nav: onclone cleanup skipped', e);
        }
      },
      ignoreElements: function (element) {
        return element.id === 'liquidGlassNavCanvas' ||
          (element.classList && element.classList.contains('bottom-nav-container'));
      }
    }).then(function (snapshot) {
      self._capturing = false;
      var dataUrl;
      try {
        dataUrl = snapshot.toDataURL();
      } catch (e) {
        // SecurityError: canvas still tainted despite the filtering
        // above (e.g. a background-image set via CSS var we couldn't
        // see from inline styles). Fall back to the CSS glass look
        // for this pass rather than crash the whole nav.
        console.error('liquid-glass-nav: toDataURL blocked (tainted canvas)', e);
        return;
      }
      if (!dataUrl || dataUrl === 'data:,') {
        console.error('liquid-glass-nav: empty snapshot data URL');
        if (!self._retried) {
          self._retried = true;
          setTimeout(function () { self._captureAndInit(); }, 500);
        }
        return;
      }
      var img = new Image();
      img.onload = function () {
        self.snapshotImg = img;
        if (!self.refs.program) {
          self._setupShader(img);
        } else {
          self._updateTexture(img);
        }
      };
      img.onerror = function (e) {
        console.error('liquid-glass-nav: snapshot image failed to load', e);
      };
      img.src = dataUrl;
    }).catch(function (err) {
      self._capturing = false;
      console.error('liquid-glass-nav: html2canvas error', err && (err.message || err.toString ? err.toString() : err));
      // Retry once after a short delay — first-load font/image timing can
      // trip a transient failure even after the CORS-stylesheet fix above.
      if (!self._retried) {
        self._retried = true;
        setTimeout(function () { self._captureAndInit(); }, 500);
      }
    });
  };

  LiquidGlassNav.prototype._scheduleRecapture = function () {
    var self = this;
    clearTimeout(this._recaptureTimeout);
    this._recaptureTimeout = setTimeout(function () {
      self._captureAndInit();
    }, 250);
  };

  LiquidGlassNav.prototype._updateTexture = function (img) {
    var gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.refs.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.uniform2f(this.refs.textureSizeLoc, img.width, img.height);
    this._requestRender();
  };

  LiquidGlassNav.prototype._setupShader = function (image) {
    var gl = this.gl;
    var program = createProgram(gl, VS_SOURCE, FS_SOURCE);
    if (!program) return;
    gl.useProgram(program);

    var positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);

    var texcoordBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, texcoordBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 0]), gl.STATIC_DRAW);

    var positionLoc = gl.getAttribLocation(program, 'a_position');
    var texcoordLoc = gl.getAttribLocation(program, 'a_texcoord');

    var refs = {
      program: program,
      positionBuffer: positionBuffer,
      texcoordBuffer: texcoordBuffer,
      positionLoc: positionLoc,
      texcoordLoc: texcoordLoc,
      resolutionLoc: gl.getUniformLocation(program, 'u_resolution'),
      textureSizeLoc: gl.getUniformLocation(program, 'u_textureSize'),
      blurRadiusLoc: gl.getUniformLocation(program, 'u_blurRadius'),
      borderRadiusLoc: gl.getUniformLocation(program, 'u_borderRadius'),
      containerPositionLoc: gl.getUniformLocation(program, 'u_containerPosition'),
      edgeIntensityLoc: gl.getUniformLocation(program, 'u_edgeIntensity'),
      rimIntensityLoc: gl.getUniformLocation(program, 'u_rimIntensity'),
      baseIntensityLoc: gl.getUniformLocation(program, 'u_baseIntensity'),
      edgeDistanceLoc: gl.getUniformLocation(program, 'u_edgeDistance'),
      rimDistanceLoc: gl.getUniformLocation(program, 'u_rimDistance'),
      baseDistanceLoc: gl.getUniformLocation(program, 'u_baseDistance'),
      cornerBoostLoc: gl.getUniformLocation(program, 'u_cornerBoost'),
      rippleEffectLoc: gl.getUniformLocation(program, 'u_rippleEffect'),
      tintOpacityLoc: gl.getUniformLocation(program, 'u_tintOpacity'),
      imageLoc: gl.getUniformLocation(program, 'u_image')
    };

    var texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    refs.texture = texture;

    this.refs = refs;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, texcoordBuffer);
    gl.enableVertexAttribArray(texcoordLoc);
    gl.vertexAttribPointer(texcoordLoc, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(refs.resolutionLoc, this.canvas.width, this.canvas.height);
    gl.uniform2f(refs.textureSizeLoc, image.width, image.height);
    gl.uniform1f(refs.blurRadiusLoc, 5.0);
    gl.uniform1f(refs.borderRadiusLoc, this.borderRadius);
    gl.uniform1f(refs.edgeIntensityLoc, EDGE_INTENSITY);
    gl.uniform1f(refs.rimIntensityLoc, 0.05);
    gl.uniform1f(refs.baseIntensityLoc, 0.01);
    gl.uniform1f(refs.edgeDistanceLoc, 0.15);
    gl.uniform1f(refs.rimDistanceLoc, 0.8);
    gl.uniform1f(refs.baseDistanceLoc, 0.1);
    gl.uniform1f(refs.cornerBoostLoc, 0.02);
    gl.uniform1f(refs.rippleEffectLoc, 0.1);
    gl.uniform1f(refs.tintOpacityLoc, 0.2);

    var position = this._getPosition();
    gl.uniform2f(refs.containerPositionLoc, position.x, position.y);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(refs.imageLoc, 0);

    this._startRenderLoop();
  };

  LiquidGlassNav.prototype._startRenderLoop = function () {
    var self = this;
    var render = function () {
      if (!self.gl || !self.refs.program) return;
      var gl = self.gl;
      gl.clear(gl.COLOR_BUFFER_BIT);
      var position = self._getPosition();
      gl.uniform2f(self.refs.containerPositionLoc, position.x, position.y);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };
    this._render = render;
    render();

    this._requestRender = function () {
      if (self._rafPending) return;
      self._rafPending = true;
      requestAnimationFrame(function () {
        self._rafPending = false;
        render();
      });
    };
  };

  LiquidGlassNav.prototype._requestRender = function () {
    // Overwritten once the render loop starts; no-op until then.
  };

  function init() {
    var navEl = document.querySelector('.bottom-nav-container');
    if (!navEl) return;

    // The nav bar lives inside #appScreen, which stays `display:none`
    // until script.js adds the `active` class post-auth. Measuring it
    // before then yields a 0x0 rect and the canvas never renders.
    // Poll until it actually has layout size, then boot.
    var attempts = 0;
    var maxAttempts = 600; // ~60s at 100ms, generous for slow auth/login flows
    var tryInit = function () {
      var rect = navEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        loadHtml2Canvas(function () {
          new LiquidGlassNav(navEl);
        });
        return;
      }
      attempts++;
      if (attempts < maxAttempts) {
        setTimeout(tryInit, 100);
      } else {
        console.warn('liquid-glass-nav: gave up waiting for .bottom-nav-container to become visible');
      }
    };
    tryInit();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
