/*!
 * ME MEET Whiteboard — collaborative whiteboard module
 * v1.0.0 — MIT License — © 2026 Menna Emad
 *
 * Standalone module: no build step, no dependencies, no paid services.
 * Embed: <link rel="stylesheet" href="meet-whiteboard.css"> <div id="wb"></div>
 *        <script src="meet-whiteboard.js"></script>
 *        MeetWhiteboard.create({ container:'#wb', room:'lesson-1', user:{...}, transport: ... })
 */
(function (global, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { global.MeetWhiteboard = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var ROOT = (typeof window !== 'undefined') ? window : (typeof self !== 'undefined' ? self : globalThis);

  /* =========================================================================
   * Utilities
   * ========================================================================= */
  var U = {
    uid: function (p) {
      return (p || 'o') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    },
    clamp: function (v, a, b) { return v < a ? a : (v > b ? b : v); },
    round: function (v) { return Math.round(v * 100) / 100; },
    dist: function (x1, y1, x2, y2) { var dx = x2 - x1, dy = y2 - y1; return Math.sqrt(dx * dx + dy * dy); },
    // distance from point to segment
    segDist: function (px, py, x1, y1, x2, y2) {
      var dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      if (l2 === 0) return U.dist(px, py, x1, y1);
      var t = U.clamp(((px - x1) * dx + (py - y1) * dy) / l2, 0, 1);
      return U.dist(px, py, x1 + t * dx, y1 + t * dy);
    },
    isRTL: function (s) {
      return /[\u0590-\u08FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(String(s || ''));
    },
    throttle: function (fn, ms) {
      var last = 0, timer = null, lastArgs = null;
      return function () {
        var now = Date.now(), ctx = this, args = arguments;
        lastArgs = args;
        if (now - last >= ms) { last = now; fn.apply(ctx, args); }
        else if (!timer) {
          timer = setTimeout(function () { timer = null; last = Date.now(); fn.apply(ctx, lastArgs); }, ms - (now - last));
        }
      };
    },
    debounce: function (fn, ms) {
      var t = null;
      return function () {
        var ctx = this, args = arguments;
        clearTimeout(t);
        t = setTimeout(function () { fn.apply(ctx, args); }, ms);
      };
    },
    clone: function (o) { return JSON.parse(JSON.stringify(o)); },
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    colorFor: function (seed) {
      var palette = ['#7018D8', '#801FE8', '#A64DFF', '#E5484D', '#0EA5A4', '#F5A524', '#3B82F6', '#EC4899'];
      var h = 0, s = String(seed || '');
      for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
      return palette[h % palette.length];
    }
  };

  /* =========================================================================
   * Board — object store + hit testing
   * ========================================================================= */
  function Board() {
    this.objects = new Map();   // id -> object
    this.order = [];            // ids, paint order (last = top)
  }

  Board.prototype.get = function (id) { return this.objects.get(id) || null; };

  Board.prototype.put = function (obj, silent) {
    var existing = this.objects.get(obj.id);
    this.objects.set(obj.id, obj);
    if (!existing) { this.order.push(obj.id); }
    if (!silent) this.changed && this.changed();
  };

  Board.prototype.remove = function (ids) {
    var self = this, removed = [];
    (Array.isArray(ids) ? ids : [ids]).forEach(function (id) {
      if (self.objects.has(id)) {
        removed.push(self.objects.get(id));
        self.objects.delete(id);
        var i = self.order.indexOf(id);
        if (i >= 0) self.order.splice(i, 1);
      }
    });
    if (removed.length && this.changed) this.changed();
    return removed;
  };

  Board.prototype.list = function () {
    var self = this;
    return this.order.map(function (id) { return self.objects.get(id); }).filter(Boolean);
  };

  Board.prototype.count = function () { return this.objects.size; };

  Board.prototype.clear = function () {
    this.objects.clear(); this.order = [];
    if (this.changed) this.changed();
  };

  Board.prototype.load = function (list, silent) {
    this.objects.clear(); this.order = [];
    for (var i = 0; i < (list || []).length; i++) {
      var o = list[i];
      if (o && o.id && !this.objects.has(o.id)) { this.objects.set(o.id, o); this.order.push(o.id); }
    }
    if (!silent && this.changed) this.changed();
  };

  // Merge a snapshot: union by id, newest version wins. Never deletes.
  Board.prototype.merge = function (list) {
    var added = 0;
    for (var i = 0; i < (list || []).length; i++) {
      var o = list[i]; if (!o || !o.id) continue;
      var cur = this.objects.get(o.id);
      if (!cur || (o.v || 0) > (cur.v || 0)) {
        this.objects.set(o.id, o);
        if (!cur) this.order.push(o.id);
        added++;
      }
    }
    if (added && this.changed) this.changed();
    return added;
  };

  Board.prototype.bounds = function () {
    var list = this.list(), minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    if (!list.length) return null;
    for (var i = 0; i < list.length; i++) {
      var b = objBounds(list[i]);
      if (!b) continue;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x + b.w > maxX) maxX = b.x + b.w;
      if (b.y + b.h > maxY) maxY = b.y + b.h;
    }
    if (minX === Infinity) return null;
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  // Axis-aligned bounds of one object in world coords
  function objBounds(o) {
    if (!o) return null;
    var pad = (o.width || 1) / 2 + 2;
    if (o.type === 'stroke') {
      var p = o.points || [], minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < p.length; i += 2) {
        if (p[i] < minX) minX = p[i];
        if (p[i] > maxX) maxX = p[i];
        if (p[i + 1] < minY) minY = p[i + 1];
        if (p[i + 1] > maxY) maxY = p[i + 1];
      }
      if (minX === Infinity) return null;
      return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
    }
    if (o.type === 'line' || o.type === 'arrow') {
      var x1 = o.x1, y1 = o.y1, x2 = o.x2, y2 = o.y2;
      return {
        x: Math.min(x1, x2) - pad, y: Math.min(y1, y2) - pad,
        w: Math.abs(x2 - x1) + pad * 2, h: Math.abs(y2 - y1) + pad * 2
      };
    }
    if (o.type === 'text') {
      var m = textMetrics(o);
      var tx = (o.rtl || U.isRTL(o.text)) ? o.x - m.w : o.x;
      return { x: tx, y: o.y, w: m.w, h: m.h };
    }
    return { x: o.x, y: o.y, w: o.w, h: o.h };
  }

  // Text metrics — measured with a shared 2D context, cached on the object
  var _mctx = null;
  function measureText(o) {
    if (!_mctx) _mctx = document.createElement('canvas').getContext('2d');
    var fs = o.fontSize || 28;
    _mctx.font = (o.weight || '600') + ' ' + fs + 'px Cairo, Tajawal, system-ui, sans-serif';
    var lines = String(o.text || '').split('\n'), w = 0;
    for (var i = 0; i < lines.length; i++) {
      var lw = _mctx.measureText(lines[i]).width;
      if (lw > w) w = lw;
    }
    o._tw = Math.max(16, Math.ceil(w));
    return o._tw;
  }

  function textMetrics(o) {
    var fs = o.fontSize || 28, lh = fs * 1.32;
    var lines = String(o.text || '').split('\n');
    var w = o._tw || measureText(o);
    return { w: w, h: Math.max(lh, lines.length * lh) };
  }

  function inBounds(b, x, y, tol) {
    tol = tol || 0;
    return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
  }

  // Topmost object under the point
  Board.prototype.hitTest = function (x, y, tol) {
    tol = tol == null ? 6 : tol;
    var list = this.list();
    for (var i = list.length - 1; i >= 0; i--) {
      var o = list[i];
      if (o.type === 'stroke') {
        var p = o.points || [], half = (o.width || 2) / 2 + tol;
        if (p.length === 2) { if (U.dist(x, y, p[0], p[1]) <= half) return o; continue; }
        for (var k = 0; k < p.length - 2; k += 2) {
          if (U.segDist(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= half) return o;
        }
      } else if (o.type === 'line' || o.type === 'arrow') {
        if (U.segDist(x, y, o.x1, o.y1, o.x2, o.y2) <= (o.width || 2) / 2 + tol) return o;
      } else {
        var b = objBounds(o);
        if (b && inBounds(b, x, y, tol)) {
          if (o.type === 'ellipse') {
            var cx = o.x + o.w / 2, cy = o.y + o.h / 2, rx = Math.abs(o.w) / 2 + tol, ry = Math.abs(o.h) / 2 + tol;
            if (rx > 0 && ry > 0) {
              var nx = (x - cx) / rx, ny = (y - cy) / ry;
              if (nx * nx + ny * ny <= 1) return o;
            }
            continue;
          }
          return o;
        }
      }
    }
    return null;
  };

  /* =========================================================================
   * View — pan / zoom transform
   * ========================================================================= */
  function View() { this.scale = 1; this.tx = 0; this.ty = 0; this.minScale = 0.1; this.maxScale = 8; }

  View.prototype.toScreen = function (wx, wy) { return { x: wx * this.scale + this.tx, y: wy * this.scale + this.ty }; };
  View.prototype.toWorld = function (sx, sy) { return { x: (sx - this.tx) / this.scale, y: (sy - this.ty) / this.scale }; };

  View.prototype.zoomAt = function (sx, sy, factor) {
    var next = U.clamp(this.scale * factor, this.minScale, this.maxScale);
    if (next === this.scale) return;
    var w = this.toWorld(sx, sy);
    this.scale = next;
    this.tx = sx - w.x * this.scale;
    this.ty = sy - w.y * this.scale;
  };

  View.prototype.panBy = function (dx, dy) { this.tx += dx; this.ty += dy; };

  View.prototype.fit = function (bounds, vw, vh, pad) {
    pad = pad == null ? 64 : pad;
    if (!bounds || !vw || !vh) { this.scale = 1; this.tx = 0; this.ty = 0; return; }
    var s = Math.min((vw - pad * 2) / Math.max(bounds.w, 1), (vh - pad * 2) / Math.max(bounds.h, 1));
    this.scale = U.clamp(s, this.minScale, 2);
    this.tx = vw / 2 - (bounds.x + bounds.w / 2) * this.scale;
    this.ty = vh / 2 - (bounds.y + bounds.h / 2) * this.scale;
  };

  /* =========================================================================
   * Renderer — draws objects on the main canvas, cursors/selection on overlay
   * ========================================================================= */
  function Renderer(mainCanvas, overlayCanvas, board, view, theme) {
    this.main = mainCanvas; this.overlay = overlayCanvas;
    this.mctx = mainCanvas.getContext('2d');
    this.octx = overlayCanvas.getContext('2d');
    this.board = board; this.view = view; this.theme = theme || {};
    this.dpr = 1; this.w = 0; this.h = 0;
    this.measurer = document.createElement('canvas').getContext('2d');
    this.cache = document.createElement('canvas');
    this.cacheCtx = this.cache.getContext('2d');
    this.cacheValid = false;
  }

  Renderer.prototype.invalidate = function () { this.cacheValid = false; };

  Renderer.prototype.resize = function (cssW, cssH, dpr) {
    this.dpr = dpr || 1; this.w = cssW; this.h = cssH;
    [this.main, this.overlay].forEach(function (c) {
      c.width = Math.max(1, Math.round(cssW * dpr));
      c.height = Math.max(1, Math.round(cssH * dpr));
      c.style.width = cssW + 'px';
      c.style.height = cssH + 'px';
    });
    this.cache.width = this.main.width;
    this.cache.height = this.main.height;
    this.cacheValid = false;
  };

  Renderer.prototype._prep = function (ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.main.width, this.main.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  };

  // ---- main canvas ----
  // Static scene (background + grid + committed objects) is cached and blitted;
  // only the in-progress stroke/shape is painted per frame.
  Renderer.prototype.renderCache = function () {
    var ctx = this.cacheCtx, v = this.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.cache.width, this.cache.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.theme.canvas || '#ffffff';
    ctx.fillRect(0, 0, this.w, this.h);
    this.drawGrid(ctx);
    ctx.save();
    ctx.translate(v.tx, v.ty);
    ctx.scale(v.scale, v.scale);
    var list = this.board.list();
    for (var i = 0; i < list.length; i++) drawObject(ctx, list[i], this.measurer);
    ctx.restore();
    this.cacheValid = true;
  };

  Renderer.prototype.draw = function (state) {
    var ctx = this.mctx, v = this.view;
    if (!this.cacheValid) this.renderCache();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.main.width, this.main.height);
    ctx.drawImage(this.cache, 0, 0);
    if (state && (state.preview || state.draft)) {
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.save();
      ctx.translate(v.tx, v.ty);
      ctx.scale(v.scale, v.scale);
      if (state.draft) drawObject(ctx, state.draft, this.measurer);
      if (state.preview) drawObject(ctx, state.preview, this.measurer);
      ctx.restore();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };

  Renderer.prototype.drawGrid = function (ctx) {
    if (this.theme.grid === false) return;
    var v = this.view, step = 32 * v.scale;
    if (step < 12) return;
    var ox = v.tx % step, oy = v.ty % step;
    ctx.save();
    ctx.strokeStyle = this.theme.gridColor || 'rgba(25,6,56,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var x = ox; x < this.w; x += step) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, this.h); }
    for (var y = oy; y < this.h; y += step) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(this.w, Math.round(y) + 0.5); }
    ctx.stroke();
    ctx.restore();
  };

  // ---- overlay: selection, handles, remote cursors, laser ----
  Renderer.prototype.drawOverlay = function (state) {
    var ctx = this.octx, v = this.view;
    this._prep(ctx);
    ctx.save();
    ctx.translate(v.tx, v.ty);
    ctx.scale(v.scale, v.scale);

    // selection box
    if (state && state.selection) {
      var o = state.selection, b = objBounds(o);
      if (b) {
        var lw = 1.5 / v.scale;
        ctx.save();
        ctx.strokeStyle = this.theme.accent || '#7018D8';
        ctx.lineWidth = lw;
        ctx.setLineDash([6 / v.scale, 4 / v.scale]);
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.setLineDash([]);
        var hs = 9 / v.scale;
        var pts = handlePoints(o, b);
        for (var i = 0; i < pts.length; i++) {
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = this.theme.accent || '#7018D8';
          ctx.lineWidth = lw;
          ctx.beginPath();
          ctx.rect(pts[i].x - hs / 2, pts[i].y - hs / 2, hs, hs);
          ctx.fill(); ctx.stroke();
        }
        ctx.restore();
      }
    }
    ctx.restore();

    // remote cursors are drawn in screen space for crisp labels
    if (state && state.peers) {
      var ids = Object.keys(state.peers);
      for (var k = 0; k < ids.length; k++) {
        var p = state.peers[ids[k]];
        if (!p || p.x == null) continue;
        var s = v.toScreen(p.x, p.y);
        if (s.x < -80 || s.y < -40 || s.x > this.w + 80 || s.y > this.h + 40) continue;
        drawCursor(ctx, s.x, s.y, p);
      }
    }
  };

  function drawCursor(ctx, x, y, p) {
    var color = p.color || '#A64DFF';
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(0, 16); ctx.lineTo(4.6, 12.2); ctx.lineTo(7.6, 18.4);
    ctx.lineTo(10.4, 17.1); ctx.lineTo(7.4, 11); ctx.lineTo(12.4, 10.6);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    var label = String(p.name || '').slice(0, 24);
    if (label) {
      ctx.font = '600 11px Cairo, Tajawal, system-ui, sans-serif';
      var tw = ctx.measureText(label).width;
      var bx = 14, by = 14, bh = 18, bw = tw + 14;
      ctx.fillStyle = color;
      roundRect(ctx, bx, by, bw, bh, 6);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(label, bx + 7, by + bh / 2 + 0.5);
    }
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---- object painters ----
  function drawObject(ctx, o, measurer) {
    if (!o) return;
    ctx.save();
    ctx.globalAlpha = o.opacity == null ? 1 : o.opacity;
    ctx.strokeStyle = o.color || '#190638';
    ctx.fillStyle = o.fill || 'transparent';
    ctx.lineWidth = o.width || 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (o.type === 'stroke') {
      drawStroke(ctx, o);
    } else if (o.type === 'line' || o.type === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(o.x1, o.y1); ctx.lineTo(o.x2, o.y2);
      ctx.stroke();
      if (o.type === 'arrow') drawArrowHead(ctx, o);
    } else if (o.type === 'rect') {
      var r = Math.min(o.radius || 0, Math.abs(o.w) / 2, Math.abs(o.h) / 2);
      if (r > 0) { roundRect(ctx, o.x, o.y, o.w, o.h, r); } else { ctx.beginPath(); ctx.rect(o.x, o.y, o.w, o.h); }
      if (o.fill && o.fill !== 'transparent') ctx.fill();
      ctx.stroke();
    } else if (o.type === 'ellipse') {
      ctx.beginPath();
      ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, Math.abs(o.w) / 2, Math.abs(o.h) / 2, 0, 0, Math.PI * 2);
      if (o.fill && o.fill !== 'transparent') ctx.fill();
      ctx.stroke();
    } else if (o.type === 'triangle') {
      ctx.beginPath();
      ctx.moveTo(o.x + o.w / 2, o.y);
      ctx.lineTo(o.x + o.w, o.y + o.h);
      ctx.lineTo(o.x, o.y + o.h);
      ctx.closePath();
      if (o.fill && o.fill !== 'transparent') ctx.fill();
      ctx.stroke();
    } else if (o.type === 'text') {
      drawText(ctx, o, measurer);
    }
    ctx.restore();
  }

  function drawStroke(ctx, o) {
    var p = o.points || [];
    if (p.length < 2) return;
    if (p.length === 2) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], Math.max(0.6, (o.width || 2) / 2), 0, Math.PI * 2);
      ctx.fillStyle = o.color || '#190638';
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    if (p.length === 4) { ctx.lineTo(p[2], p[3]); }
    else {
      for (var i = 2; i < p.length - 2; i += 2) {
        var mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2;
        ctx.quadraticCurveTo(p[i], p[i + 1], mx, my);
      }
      ctx.lineTo(p[p.length - 2], p[p.length - 1]);
    }
    ctx.stroke();
  }

  function drawArrowHead(ctx, o) {
    var ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
    var size = Math.max(10, (o.width || 2) * 3.4);
    ctx.beginPath();
    ctx.moveTo(o.x2, o.y2);
    ctx.lineTo(o.x2 - size * Math.cos(ang - 0.42), o.y2 - size * Math.sin(ang - 0.42));
    ctx.lineTo(o.x2 - size * Math.cos(ang + 0.42), o.y2 - size * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fillStyle = o.color || '#190638';
    ctx.fill();
  }

  function drawText(ctx, o, measurer) {
    var fs = o.fontSize || 28;
    var lh = fs * 1.32;
    var lines = String(o.text || '').split('\n');
    var rtl = o.rtl != null ? o.rtl : U.isRTL(o.text);
    ctx.font = (o.weight || '600') + ' ' + fs + 'px Cairo, Tajawal, system-ui, sans-serif';
    ctx.fillStyle = o.color || '#190638';
    ctx.textBaseline = 'top';
    measureText(o);
    for (var j = 0; j < lines.length; j++) {
      ctx.save();
      if (rtl) {
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        ctx.fillText(lines[j], o.x, o.y + j * lh);
      } else {
        ctx.direction = 'ltr';
        ctx.textAlign = 'left';
        ctx.fillText(lines[j], o.x, o.y + j * lh);
      }
      ctx.restore();
    }
  }

  // handle positions for the selection box
  function handlePoints(o, b) {
    if (o.type === 'line' || o.type === 'arrow') {
      return [{ x: o.x1, y: o.y1, k: 'p1' }, { x: o.x2, y: o.y2, k: 'p2' }];
    }
    if (o.type === 'stroke') return [];
    return [
      { x: b.x, y: b.y, k: 'nw' }, { x: b.x + b.w, y: b.y, k: 'ne' },
      { x: b.x, y: b.y + b.h, k: 'sw' }, { x: b.x + b.w, y: b.y + b.h, k: 'se' }
    ];
  }

  /* =========================================================================
   * History — local undo/redo as inverse operations
   * ========================================================================= */
  function History(limit) { this.undoStack = []; this.redoStack = []; this.limit = limit || 120; }
  History.prototype.push = function (entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  };
  History.prototype.canUndo = function () { return this.undoStack.length > 0; };
  History.prototype.canRedo = function () { return this.redoStack.length > 0; };
  History.prototype.undo = function () {
    var e = this.undoStack.pop(); if (!e) return null;
    this.redoStack.push(e); return e;
  };
  History.prototype.redo = function () {
    var e = this.redoStack.pop(); if (!e) return null;
    this.undoStack.push(e); return e;
  };
  History.prototype.clear = function () { this.undoStack.length = 0; this.redoStack.length = 0; };

  /* =========================================================================
   * Transports
   *   Every transport exposes: send(obj), onMessage(fn), close()
   *   Optional: onStatus(fn), status
   * ========================================================================= */

  // 1) Same-browser transport (tabs / windows). No server, no network.
  function LocalTransport(room) {
    this.room = room; this._handlers = []; this.status = 'online';
    var self = this;
    if (typeof BroadcastChannel !== 'undefined') {
      this.ch = new BroadcastChannel('memmet-wb-' + room);
      this.ch.onmessage = function (ev) { self._emit(ev.data); };
    } else {
      // very old browsers: fall back to localStorage events
      this.ch = null;
      this._onStorage = function (ev) {
        if (ev.key !== 'memmet-wb-' + room || !ev.newValue) return;
        try { self._emit(JSON.parse(ev.newValue)); } catch (e) {}
      };
      window.addEventListener('storage', this._onStorage);
    }
  }
  LocalTransport.prototype.send = function (msg) {
    if (this.ch) { this.ch.postMessage(msg); return; }
    try { localStorage.setItem('memmet-wb-' + this.room, JSON.stringify(msg) + '#' + Math.random()); } catch (e) {}
  };
  LocalTransport.prototype.onMessage = function (fn) { this._handlers.push(fn); var self = this; return function () { var i = self._handlers.indexOf(fn); if (i >= 0) self._handlers.splice(i, 1); }; };
  LocalTransport.prototype._emit = function (data) { this._handlers.forEach(function (fn) { try { fn(data); } catch (e) {} }); };
  LocalTransport.prototype.close = function () {
    if (this.ch) this.ch.close();
    if (this._onStorage) window.removeEventListener('storage', this._onStorage);
    this._handlers.length = 0;
  };

  // 2) WebSocket relay transport. Server contract (tiny, ~30 lines, see README):
  //    client -> {type:'join', room} ; {type:'msg', room, data}
  //    server -> {type:'msg', data}
  function WSTransport(url, room, opts) {
    opts = opts || {};
    this.url = url; this.room = room; this.status = 'connecting';
    this._handlers = []; this._statusHandlers = [];
    this._queue = []; this._retry = 0; this._closed = false;
    this._connect();
  }
  WSTransport.prototype._setStatus = function (s) {
    this.status = s;
    this._statusHandlers.forEach(function (fn) { try { fn(s); } catch (e) {} });
  };
  WSTransport.prototype._connect = function () {
    var self = this;
    try { this.ws = new WebSocket(this.url); } catch (e) { this._setStatus('offline'); return; }
    this.ws.onopen = function () {
      self._setStatus('online'); self._retry = 0;
      self.ws.send(JSON.stringify({ type: 'join', room: self.room }));
      while (self._queue.length) self.ws.send(self._queue.shift());
    };
    this.ws.onmessage = function (ev) {
      var m = null;
      try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m && m.type === 'msg' && m.data) self._emit(m.data);
    };
    this.ws.onclose = function () {
      self._setStatus('offline');
      if (self._closed) return;
      self._retry = Math.min(self._retry + 1, 6);
      setTimeout(function () { if (!self._closed) self._connect(); }, 500 * Math.pow(2, self._retry - 1));
    };
    this.ws.onerror = function () { self._setStatus('offline'); };
  };
  WSTransport.prototype.send = function (msg) {
    var payload = JSON.stringify({ type: 'msg', room: this.room, data: msg });
    if (this.ws && this.ws.readyState === 1) this.ws.send(payload);
    else if (this._queue.length < 200) this._queue.push(payload);
  };
  WSTransport.prototype.onMessage = function (fn) { this._handlers.push(fn); var self = this; return function () { var i = self._handlers.indexOf(fn); if (i >= 0) self._handlers.splice(i, 1); }; };
  WSTransport.prototype.onStatus = function (fn) { this._statusHandlers.push(fn); try { fn(this.status); } catch (e) {} };
  WSTransport.prototype._emit = function (d) { this._handlers.forEach(function (fn) { try { fn(d); } catch (e) {} }); };
  WSTransport.prototype.close = function () { this._closed = true; if (this.ws) this.ws.close(); this._handlers.length = 0; };

  // 3) Bridge to ME MEET: ride the meeting's own data channels / signalling.
  //    Pass functions from the meeting engine; nothing else is needed.
  //      MeetWhiteboard.transports.bridge({
  //        send: function(msg){ meeting.broadcast('whiteboard', msg); },
  //        subscribe: function(cb){ return meeting.on('whiteboard', cb); }
  //      })
  function BridgeTransport(cfg) {
    if (!cfg || typeof cfg.send !== 'function' || typeof cfg.subscribe !== 'function') {
      throw new Error('bridge transport needs { send, subscribe }');
    }
    this.cfg = cfg; this.status = 'online'; this._handlers = []; this._unsub = null;
  }
  BridgeTransport.prototype.start = function () {
    var self = this;
    this._unsub = this.cfg.subscribe(function (msg) { self._emit(msg); });
    return this;
  };
  BridgeTransport.prototype.send = function (msg) { try { this.cfg.send(msg); } catch (e) {} };
  BridgeTransport.prototype.onMessage = function (fn) { this._handlers.push(fn); var self = this; return function () { var i = self._handlers.indexOf(fn); if (i >= 0) self._handlers.splice(i, 1); }; };
  BridgeTransport.prototype._emit = function (d) { this._handlers.forEach(function (fn) { try { fn(d); } catch (e) {} }); };
  BridgeTransport.prototype.close = function () { if (this._unsub) this._unsub(); this._handlers.length = 0; };

  // 4) PeerJS star transport — demo only (free public broker, no account).
  //    Host claims "<room>-h"; guests connect to it; host relays to everyone.
  function PeerTransport(room, opts) {
    opts = opts || {};
    var Peer = opts.Peer || ROOT.Peer;
    if (!Peer) throw new Error('PeerJS is not loaded');
    this.room = room; this.status = 'connecting'; this.role = opts.role || 'guest';
    this._handlers = []; this._statusHandlers = []; this.conns = {}; this._closed = false;
    var self = this;
    var hostId = 'memmetwb-' + room.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) + '-h';
    this.hostId = hostId;
    if (this.role === 'host') {
      this.peer = new Peer(hostId, opts.peerOptions || {});
      this.peer.on('open', function () { self._setStatus('online'); });
      this.peer.on('connection', function (conn) { self._bind(conn); });
      this.peer.on('error', function (err) {
        if (err && err.type === 'unavailable-id') { self._setStatus('host-taken'); }
        else { self._setStatus('offline'); }
      });
    } else {
      this.peer = new Peer(null, opts.peerOptions || {});
      this.peer.on('open', function () {
        var conn = self.peer.connect(hostId, { reliable: true, serialization: 'json' });
        self._bind(conn);
      });
      this.peer.on('error', function () { self._setStatus('offline'); });
    }
  }
  PeerTransport.prototype._bind = function (conn) {
    var self = this;
    this.conns[conn.peer] = conn;
    conn.on('data', function (data) {
      var msg = data;
      if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (e) { return; } }
      if (msg && msg.__relay) { self._sendRaw(msg.to, msg.payload); return; }
      self._emit(msg);
    });
    conn.on('open', function () {
      self._setStatus('online');
      if (self.role === 'host') {
        // announce the new guest to everyone (so cursors appear before first move)
        Object.keys(self.conns).forEach(function (id) { if (id !== conn.peer) self._sendRaw(id, { __peerJoin: conn.peer }); });
      }
    });
    conn.on('close', function () { delete self.conns[conn.peer]; });
    conn.on('error', function () { delete self.conns[conn.peer]; });
  };
  PeerTransport.prototype._sendRaw = function (to, payload) {
    var c = this.conns[to];
    if (c && c.open) { try { c.send(payload); } catch (e) {} }
  };
  PeerTransport.prototype.send = function (msg) {
    var self = this;
    var ids = Object.keys(this.conns);
    ids.forEach(function (id) {
      if (self.role === 'host' && msg && msg.from === id) return; // no echo back to sender
      self._sendRaw(id, msg);
    });
    // guests send everything to the host; the host relays
    if (this.role === 'guest' && this.conns[this.hostId]) this._sendRaw(this.hostId, msg);
  };
  PeerTransport.prototype.onMessage = function (fn) { this._handlers.push(fn); var self = this; return function () { var i = self._handlers.indexOf(fn); if (i >= 0) self._handlers.splice(i, 1); }; };
  PeerTransport.prototype.onStatus = function (fn) { this._statusHandlers.push(fn); try { fn(this.status); } catch (e) {} };
  PeerTransport.prototype._setStatus = function (s) { this.status = s; this._statusHandlers.forEach(function (fn) { try { fn(s); } catch (e) {} }); };
  PeerTransport.prototype._emit = function (d) { this._handlers.forEach(function (fn) { try { fn(d); } catch (e) {} }); };
  PeerTransport.prototype.close = function () {
    this._closed = true;
    try { Object.keys(this.conns).forEach(function (id) { try { this.conns[id].close(); } catch (e) {} }, this); } catch (e) {}
    try { this.peer.destroy(); } catch (e) {}
    this._handlers.length = 0;
  };

  /* =========================================================================
   * Sync — presence, ops relay, snapshot on join, heartbeats
   * ========================================================================= */
  function Sync(opts) {
    this.transport = opts.transport;
    this.self = opts.self;
    this.room = opts.room || 'default';
    this.joinTime = Date.now();
    this.peers = {};                       // id -> peer state
    this.onOp = opts.onOp || function () {};
    this.onSnapshot = opts.onSnapshot || function () {};
    this.onPeers = opts.onPeers || function () {};
    this.onStatus = opts.onStatus || function () {};
    this.getSnapshot = opts.getSnapshot || function () { return []; };
    this.started = false;
    this._unsub = null;
  }

  Sync.prototype.start = function () {
    if (this.started) return this;
    this.started = true;
    var self = this;
    if (this.transport.start) this.transport.start();
    this._unsub = this.transport.onMessage(function (msg) { self._onMessage(msg); });
    if (this.transport.onStatus) this.transport.onStatus(function (s) { self.onStatus(s); });
    this.send({ t: 'hello', id: this.self.id, name: this.self.name, color: this.self.color, joinTime: this.joinTime });
    this._beat = setInterval(function () { self.send({ t: 'beat', id: self.self.id }); self._prune(); }, 5000);
    this._prune();
    return this;
  };

  Sync.prototype.send = function (msg) {
    msg.from = msg.from || this.self.id;
    try { this.transport.send(msg); } catch (e) {}
  };

  Sync.prototype._touch = function (id, info) {
    var p = this.peers[id];
    var isNew = !p;
    if (!p) { p = this.peers[id] = { id: id, joinTime: info.joinTime || Date.now() }; }
    if (info.name) p.name = info.name;
    if (info.color) p.color = info.color;
    p.lastSeen = Date.now();
    if (isNew) this.onPeers(this.peerList());
    return p;
  };

  Sync.prototype._prune = function () {
    var now = Date.now(), changed = false, self = this;
    Object.keys(this.peers).forEach(function (id) {
      if (now - (self.peers[id].lastSeen || 0) > 16000) { delete self.peers[id]; changed = true; }
    });
    if (changed) this.onPeers(this.peerList());
  };

  Sync.prototype.peerList = function () {
    var self = this;
    return Object.keys(this.peers).map(function (id) { return self.peers[id]; });
  };

  // the peer that has been in the room longest answers a newcomer with state
  Sync.prototype._isOldest = function (newcomerJoin) {
    var self = this, oldest = this.joinTime, oldestId = this.self.id;
    Object.keys(this.peers).forEach(function (id) {
      var p = self.peers[id];
      if (p.joinTime < oldest || (p.joinTime === oldest && id < oldestId)) { oldest = p.joinTime; oldestId = id; }
    });
    if (newcomerJoin != null && (newcomerJoin < oldest || (newcomerJoin === oldest && 'zzz' < oldestId))) return false;
    return oldestId === this.self.id;
  };

  Sync.prototype._onMessage = function (msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.from === this.self.id) return;            // ignore our own echo
    var id = msg.from || msg.id;
    if (!id) return;

    switch (msg.t) {
      case 'hello': {
        this._touch(id, msg);
        this.send({ t: 'welcome', id: this.self.id, name: this.self.name, color: this.self.color, joinTime: this.joinTime, to: id });
        if (this._isOldest(msg.joinTime)) {
          var objs = this.getSnapshot();
          if (objs && objs.length) this.send({ t: 'snapshot', to: id, objects: objs, joinTime: this.joinTime });
        }
        break;
      }
      case 'welcome': {
        if (msg.to && msg.to !== this.self.id) break;
        this._touch(id, msg);
        break;
      }
      case 'snapshot': {
        if (msg.to && msg.to !== this.self.id) break;
        this._touch(id, msg);
        if (msg.objects && msg.objects.length) this.onSnapshot(msg.objects);
        break;
      }
      case 'op': {
        this._touch(id, msg);
        if (msg.op) this.onOp(msg.op, id);
        break;
      }
      case 'cursor': {
        var p = this._touch(id, msg);
        p.x = msg.x; p.y = msg.y;
        if (msg.tool) p.tool = msg.tool;
        if (this.onCursor) this.onCursor(p);
        break;
      }
      case 'beat': {
        this._touch(id, msg);
        break;
      }
      case 'bye': {
        if (this.peers[id]) { delete this.peers[id]; this.onPeers(this.peerList()); }
        break;
      }
    }
  };

  Sync.prototype.broadcastOp = function (op) { this.send({ t: 'op', op: op }); };

  Sync.prototype.cursor = U.throttle(function (x, y, tool) {
    this.send({ t: 'cursor', x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, tool: tool, name: this.self.name, color: this.self.color });
  }, 70);

  Sync.prototype.stop = function () {
    this.send({ t: 'bye', id: this.self.id });
    clearInterval(this._beat);
    if (this._unsub) this._unsub();
    try { this.transport.close(); } catch (e) {}
  };

  /* =========================================================================
   * Icons (inline SVG paths, 24x24)
   * ========================================================================= */
  var ICONS = {
    select: 'M4 3l7 17 2.2-6.6L20 11z',
    pen: 'M3 21l4.5-1.2L20 7.3a2.1 2.1 0 0 0-3-3L4.2 16.5z',
    eraser: 'M8 20h12M4.5 15.5l6-6a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8l-3.2 3.2H7.7z',
    line: 'M4 20L20 4',
    arrow: 'M4 20L20 4M20 4h-6M20 4v6',
    rect: 'M4 5h16v14H4z',
    ellipse: 'M12 5c4.4 0 8 3.1 8 7s-3.6 7-8 7-8-3.1-8-7 3.6-7 8-7z',
    triangle: 'M12 4l8 16H4z',
    text: 'M5 6V4h14v2M12 4v16M8 20h8',
    pan: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
    undo: 'M9 7L4 12l5 5M4 12h9a6 6 0 0 1 0 12h-1',
    redo: 'M15 7l5 5-5 5M20 12h-9a6 6 0 0 0 0 12h1',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
    copy: 'M9 9h10v12H9zM5 15V3h10v2',
    up: 'M12 20V5M6 11l6-6 6 6',
    fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    download: 'M12 3v12M7 11l5 5 5-5M4 21h16',
    upload: 'M12 21V9M7 13l5-5 5 5M4 3h16',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    check: 'M4 12l6 6L20 6',
    link: 'M9 15l6-6M7 12l-2 2a3.5 3.5 0 0 0 5 5l2-2M17 12l2-2a3.5 3.5 0 0 0-5-5l-2 2',
    fill: 'M5 12l7-7 7 7-7 7zM19 16c1.2 1.6 2 2.6 2 3.6a2 2 0 1 1-4 0c0-1 .8-2 2-3.6z'
  };

  function svgIcon(name, size) {
    var d = ICONS[name] || '';
    var s = size || 20;
    return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" ' +
      'stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
  }

  /* =========================================================================
   * Whiteboard — controller
   * ========================================================================= */
  var DEFAULTS = {
    tool: 'pen',
    color: '#190638',
    width: 3,
    fontSize: 30,
    readOnly: false,
    persist: true,
    grid: true,
    theme: 'light',
    locale: 'ar',
    labels: null
  };

  var LABELS_AR = {
    select: 'تحديد', pen: 'قلم', eraser: 'ممحاة', line: 'خط', arrow: 'سهم',
    rect: 'مستطيل', ellipse: 'دائرة', triangle: 'مثلث', text: 'نص', pan: 'تحريك',
    undo: 'تراجع', redo: 'إعادة', clear: 'مسح الكل', fit: 'ملاءمة', zoomIn: 'تكبير', zoomOut: 'تصغير',
    save: 'حفظ صورة', exportJson: 'تصدير', importJson: 'استيراد', delete: 'حذف', duplicate: 'نسخ',
    toFront: 'للأمام', color: 'اللون', width: 'السماكة', online: 'متصل', offline: 'غير متصل',
    connecting: 'جارٍ الاتصال', saved: 'محفوظ', saving: 'جارٍ الحفظ', peers: 'مشارك',
    you: 'أنت', readOnly: 'وضع المشاهدة', clearConfirm: 'امسح كل محتوى السبورة؟', fill: 'تعبئة'
  };
  var LABELS_EN = {
    select: 'Select', pen: 'Pen', eraser: 'Eraser', line: 'Line', arrow: 'Arrow',
    rect: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', text: 'Text', pan: 'Pan',
    undo: 'Undo', redo: 'Redo', clear: 'Clear', fit: 'Fit', zoomIn: 'Zoom in', zoomOut: 'Zoom out',
    save: 'Save PNG', exportJson: 'Export', importJson: 'Import', delete: 'Delete', duplicate: 'Duplicate',
    toFront: 'Bring to front', color: 'Colour', width: 'Stroke', online: 'Online', offline: 'Offline',
    connecting: 'Connecting', saved: 'Saved', saving: 'Saving', peers: 'peers',
    you: 'You', readOnly: 'View only', clearConfirm: 'Clear the whole board?', fill: 'Fill'
  };

  var PALETTE = ['#190638', '#7018D8', '#A64DFF', '#E5484D', '#0EA5A4', '#F5A524', '#2F7DF6'];

  function Whiteboard(options) {
    var self = this;
    this.opts = Object.assign({}, DEFAULTS, options || {});
    this.L = this.opts.labels || (this.opts.locale === 'en' ? LABELS_EN : LABELS_AR);

    this.container = typeof this.opts.container === 'string'
      ? document.querySelector(this.opts.container) : this.opts.container;
    if (!this.container) throw new Error('MeetWhiteboard: container not found');

    this.room = String(this.opts.room || 'default');
    this.user = Object.assign({
      id: U.uid('u'),
      name: this.opts.locale === 'en' ? 'Guest' : 'ضيف',
      color: U.colorFor(Math.random().toString(36))
    }, this.opts.user || {});
    if (!this.user.color) this.user.color = U.colorFor(this.user.id);

    this.tool = this.opts.tool;
    this.color = this.opts.color;
    this.strokeWidth = this.opts.width;
    this.fontSize = this.opts.fontSize;
    this.fillShapes = false;
    this.readOnly = !!this.opts.readOnly;
    this.theme = this.opts.theme || 'light';

    this.board = new Board();
    this.view = new View();
    this.history = new History();
    this.selection = null;
    this._hidden = {};
    this._pointers = new Map();
    this._gesture = null;
    this._action = null;
    this._dirty = true;
    this._saveState = 'saved';
    this._listeners = {};

    this.board.changed = function () { self._invalidate(); };

    this._buildDOM();
    this._renderer = new Renderer(this.canvas, this.overlay, this.board, this.view, this._themeColors());
    this._resize();
    this._bindEvents();
    this._restore();
    this._startSync();
    this._loop();
    this._fitSoon();
  }

  Whiteboard.prototype._invalidate = function () {
    this._dirty = true;
    if (this._renderer) this._renderer.invalidate();
  };

  Whiteboard.prototype._themeColors = function () {
    return this.theme === 'dark'
      ? { canvas: '#12042A', ink: '#F4ECFF', gridColor: 'rgba(216,180,254,0.10)', accent: '#A64DFF' }
      : { canvas: '#FFFFFF', ink: '#190638', gridColor: 'rgba(25,6,56,0.055)', accent: '#7018D8' };
  };

  Whiteboard.prototype._buildDOM = function () {
    var L = this.L, self = this;
    var root = document.createElement('div');
    root.className = 'mwb mwb-theme-' + this.theme;
    root.setAttribute('dir', 'rtl');
    root.setAttribute('data-tool', this.tool);
    if (this.readOnly) root.classList.add('is-readonly');

    var tools = ['select', 'pen', 'eraser', 'line', 'arrow', 'rect', 'ellipse', 'triangle', 'text', 'pan'];
    var toolButtons = tools.map(function (t) {
      return '<button type="button" class="mwb-btn mwb-tool" data-tool="' + t + '" title="' + U.esc(L[t]) + '" aria-label="' + U.esc(L[t]) + '">' + svgIcon(t) + '</button>';
    }).join('');

    var swatches = PALETTE.map(function (c, i) {
      return '<button type="button" class="mwb-swatch' + (c === self.color ? ' is-active' : '') + '" data-color="' + c + '" title="' + c + '" aria-label="' + c + '"><span style="background:' + c + '"></span></button>';
    }).join('');

    var widths = [2, 4, 8].map(function (w) {
      return '<button type="button" class="mwb-wbtn' + (w === self.strokeWidth ? ' is-active' : '') + '" data-width="' + w + '" title="' + w + '"><span style="width:' + (w + 2) + 'px;height:' + (w + 2) + 'px"></span></button>';
    }).join('');

    root.innerHTML = [
      '<div class="mwb-stage">',
      '  <canvas class="mwb-canvas"></canvas>',
      '  <canvas class="mwb-overlay"></canvas>',
      '  <div class="mwb-texthost"></div>',
      '  <div class="mwb-hud mwb-hud-top">',
      '    <div class="mwb-presence" data-role="presence"></div>',
      '    <div class="mwb-room" data-role="room"></div>',
      '  </div>',
      '  <div class="mwb-hud mwb-hud-bottom">',
      '    <div class="mwb-zoom">',
      '      <button type="button" class="mwb-btn mwb-mini" data-act="zoomOut" title="' + U.esc(L.zoomOut) + '">' + svgIcon('minus', 16) + '</button>',
      '      <span class="mwb-zoom-val" data-role="zoom">100%</span>',
      '      <button type="button" class="mwb-btn mwb-mini" data-act="zoomIn" title="' + U.esc(L.zoomIn) + '">' + svgIcon('plus', 16) + '</button>',
      '      <button type="button" class="mwb-btn mwb-mini" data-act="fit" title="' + U.esc(L.fit) + '">' + svgIcon('fit', 16) + '</button>',
      '    </div>',
      '    <div class="mwb-save" data-role="save"></div>',
      '  </div>',
      '  <div class="mwb-selbar" data-role="selbar" hidden>',
      '    <button type="button" class="mwb-btn mwb-mini" data-act="toFront" title="' + U.esc(L.toFront) + '">' + svgIcon('up', 16) + '</button>',
      '    <button type="button" class="mwb-btn mwb-mini" data-act="duplicate" title="' + U.esc(L.duplicate) + '">' + svgIcon('copy', 16) + '</button>',
      '    <button type="button" class="mwb-btn mwb-mini is-danger" data-act="delete" title="' + U.esc(L.delete) + '">' + svgIcon('trash', 16) + '</button>',
      '  </div>',
      '</div>',
      '<div class="mwb-bar" role="toolbar" aria-label="أدوات السبورة">',
      '  <div class="mwb-group mwb-tools">' + toolButtons + '</div>',
      '  <div class="mwb-group mwb-colors">' + swatches +
      '    <button type="button" class="mwb-btn mwb-fill' + (self.fillShapes ? ' is-active' : '') + '" data-act="fill" title="' + U.esc(L.fill) + '">' + svgIcon('fill', 18) + '</button>',
      '  </div>',
      '  <div class="mwb-group mwb-widths">' + widths + '</div>',
      '  <div class="mwb-group mwb-history">',
      '    <button type="button" class="mwb-btn" data-act="undo" title="' + U.esc(L.undo) + '">' + svgIcon('undo') + '</button>',
      '    <button type="button" class="mwb-btn" data-act="redo" title="' + U.esc(L.redo) + '">' + svgIcon('redo') + '</button>',
      '  </div>',
      '  <div class="mwb-group mwb-file">',
      '    <button type="button" class="mwb-btn" data-act="save" title="' + U.esc(L.save) + '">' + svgIcon('download') + '</button>',
      '    <button type="button" class="mwb-btn" data-act="exportJson" title="' + U.esc(L.exportJson) + '">' + svgIcon('link') + '</button>',
      '    <button type="button" class="mwb-btn" data-act="importJson" title="' + U.esc(L.importJson) + '">' + svgIcon('upload') + '</button>',
      '    <button type="button" class="mwb-btn is-danger" data-act="clear" title="' + U.esc(L.clear) + '">' + svgIcon('trash') + '</button>',
      '  </div>',
      '</div>',
      '<input type="file" class="mwb-fileinput" accept="application/json,.json" hidden>'
    ].join('');

    this.container.innerHTML = '';
    this.container.appendChild(root);
    this.root = root;
    this.stage = root.querySelector('.mwb-stage');
    this.canvas = root.querySelector('.mwb-canvas');
    this.overlay = root.querySelector('.mwb-overlay');
    this.texthost = root.querySelector('.mwb-texthost');
    this.fileInput = root.querySelector('.mwb-fileinput');
    this._$presence = root.querySelector('[data-role="presence"]');
    this._$room = root.querySelector('[data-role="room"]');
    this._$zoom = root.querySelector('[data-role="zoom"]');
    this._$save = root.querySelector('[data-role="save"]');
    this._$selbar = root.querySelector('[data-role="selbar"]');

    this._$room.textContent = this.room;
    this._syncToolUI();
  };

  /* =========================================================================
   * Layout & rendering loop
   * ========================================================================= */
  Whiteboard.prototype._resize = function () {
    var r = this.stage.getBoundingClientRect();
    var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (this._w === w && this._h === h && this._dpr === dpr) return;
    this._w = w; this._h = h; this._dpr = dpr;
    this._renderer.resize(w, h, dpr);
    this._invalidate(); this._overlayDirty = true;
  };

  Whiteboard.prototype._loop = function () {
    var self = this;
    function frame() {
      if (self._destroyed) return;
      if (self._dirty) {
        self._dirty = false;
        self._renderer.draw({ preview: self._preview, draft: self._draft });
        self._overlayDirty = true;
      }
      if (self._overlayDirty) {
        self._overlayDirty = false;
        self._renderer.drawOverlay({ selection: self.selection, peers: self.sync ? self.sync.peers : {} });
      }
      self._raf = requestAnimationFrame(frame);
    }
    this._raf = requestAnimationFrame(frame);
  };

  Whiteboard.prototype._fitSoon = function () {
    var self = this;
    setTimeout(function () {
      var b = self.board.bounds();
      if (b) self.view.fit(b, self._w, self._h); else { self.view.scale = 1; self.view.tx = 0; self.view.ty = 0; }
      self._invalidate(); self._updateZoomLabel();
    }, 30);
  };

  /* =========================================================================
   * Events
   * ========================================================================= */
  Whiteboard.prototype.on = function (evt, fn) {
    (this._listeners[evt] = this._listeners[evt] || []).push(fn);
    return this;
  };
  Whiteboard.prototype._emit = function (evt, data) {
    (this._listeners[evt] || []).forEach(function (fn) { try { fn(data); } catch (e) {} });
  };

  Whiteboard.prototype._bindEvents = function () {
    var self = this, root = this.root;

    root.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn || !root.contains(btn)) return;
      e.preventDefault();
      if (btn.dataset.tool) { self.setTool(btn.dataset.tool); return; }
      if (btn.dataset.color) { self.setColor(btn.dataset.color); return; }
      if (btn.dataset.width) { self.setWidth(parseInt(btn.dataset.width, 10)); return; }
      if (btn.dataset.act) { self._command(btn.dataset.act); return; }
    });

    var stage = this.stage;
    stage.addEventListener('pointerdown', function (e) { self._onPointerDown(e); });
    stage.addEventListener('pointermove', function (e) { self._onPointerMove(e); });
    stage.addEventListener('pointerup', function (e) { self._onPointerUp(e); });
    stage.addEventListener('pointercancel', function (e) { self._onPointerUp(e, true); });
    stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = self._local(e);
      if (e.ctrlKey || e.metaKey || e.altKey) {
        self.view.zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.012));
      } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        self.view.panBy(-e.deltaX, 0);
      } else {
        self.view.panBy(0, -e.deltaY);
      }
      self._invalidate(); self._overlayDirty = true; self._updateZoomLabel();
    }, { passive: false });

    // pinch on trackpads / touchpads that report gestures
    stage.addEventListener('gesturestart', function (e) { e.preventDefault(); }, { passive: false });

    root.addEventListener('keydown', function (e) { self._onKey(e); });
    root.addEventListener('keydown', function (e) { if (e.key === ' ') self._space = true; });
    root.addEventListener('keyup', function (e) { if (e.key === ' ') self._space = false; });

    this.fileInput.addEventListener('change', function () {
      var f = self.fileInput.files && self.fileInput.files[0];
      if (f) self._importFile(f);
      self.fileInput.value = '';
    });

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(function () { self._resize(); });
      this._ro.observe(this.stage);
    } else {
      window.addEventListener('resize', function () { self._resize(); });
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { self._dirty = true; });
    }
    root.setAttribute('tabindex', '0');
  };

  Whiteboard.prototype._local = function (e) {
    var r = this.stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  Whiteboard.prototype._onKey = function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'TEXTAREA' || tag === 'INPUT') return;
    var k = e.key.toLowerCase();
    var map = { v: 'select', p: 'pen', e: 'eraser', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', g: 'triangle', t: 'text', h: 'pan' };
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); this.redo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); this._command('duplicate'); return; }
    if (k === 'delete' || k === 'backspace') {
      if (this.selection) { e.preventDefault(); this._command('delete'); }
      return;
    }
    if (k === 'escape') { this.select(null); this._closeTextEditor(true); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (map[k]) { e.preventDefault(); this.setTool(map[k]); }
  };

  /* =========================================================================
   * Tools & UI state
   * ========================================================================= */
  Whiteboard.prototype.setTool = function (tool) {
    if (this.readOnly && tool !== 'select' && tool !== 'pan') return;
    this.tool = tool;
    this.root.setAttribute('data-tool', tool);
    this._syncToolUI();
    if (tool !== 'select') this.select(null);
    this._emit('tool', tool);
  };

  Whiteboard.prototype._syncToolUI = function () {
    var self = this;
    this.root.querySelectorAll('.mwb-tool').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.tool === self.tool);
    });
  };

  Whiteboard.prototype.setColor = function (color) {
    this.color = color;
    this.root.querySelectorAll('.mwb-swatch').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.color === color);
    });
    if (this.selection) this._updateObject(this.selection.id, { color: color });
  };

  Whiteboard.prototype.setWidth = function (w) {
    this.strokeWidth = w;
    this.root.querySelectorAll('.mwb-wbtn').forEach(function (b) {
      b.classList.toggle('is-active', parseInt(b.dataset.width, 10) === w);
    });
    if (this.selection && this.selection.type !== 'text') this._updateObject(this.selection.id, { width: w });
  };

  Whiteboard.prototype._updateZoomLabel = function () {
    if (this._$zoom) this._$zoom.textContent = Math.round(this.view.scale * 100) + '%';
  };

  Whiteboard.prototype.select = function (obj) {
    this.selection = obj || null;
    this._overlayDirty = true;
    this._dirty = true;
    if (this._$selbar) this._$selbar.hidden = !this.selection;
    this._emit('select', this.selection);
  };

  Whiteboard.prototype._command = function (act) {
    switch (act) {
      case 'undo': this.undo(); break;
      case 'redo': this.redo(); break;
      case 'delete': this.deleteSelection(); break;
      case 'duplicate': this.duplicateSelection(); break;
      case 'toFront': this.bringToFront(); break;
      case 'fit': this.fit(); break;
      case 'zoomIn': this.zoom(1.25); break;
      case 'zoomOut': this.zoom(0.8); break;
      case 'save': this.exportPNG(); break;
      case 'exportJson': this.exportJSON(); break;
      case 'importJson': this.fileInput.click(); break;
      case 'clear': this.clear(true); break;
      case 'fill':
        this.fillShapes = !this.fillShapes;
        this.root.querySelector('.mwb-fill').classList.toggle('is-active', this.fillShapes);
        break;
    }
  };

  /* =========================================================================
   * Pointer interaction
   * ========================================================================= */
  Whiteboard.prototype._onPointerDown = function (e) {
    if (e.button === 2) return;
    var p = this._local(e);
    this._pointers.set(e.pointerId, p);

    if (this._pointers.size === 2) {
      this._cancelDrag();
      var pts = Array.from(this._pointers.values());
      this._gesture = {
        d0: U.dist(pts[0].x, pts[0].y, pts[1].x, pts[1].y),
        s0: this.view.scale,
        cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2,
        tx0: this.view.tx, ty0: this.view.ty
      };
      return;
    }
    if (this._pointers.size > 2) return;

    try { this.stage.setPointerCapture(e.pointerId); } catch (err) {}
    var w = this.view.toWorld(p.x, p.y);
    var panMode = this.tool === 'pan' || e.button === 1 || this._space;

    if (this.readOnly) {
      this._drag = { mode: 'pan', sx: p.x, sy: p.y, tx: this.view.tx, ty: this.view.ty };
      return;
    }
    if (panMode) {
      this._drag = { mode: 'pan', sx: p.x, sy: p.y, tx: this.view.tx, ty: this.view.ty };
      return;
    }

    switch (this.tool) {
      case 'select': {
        if (this.selection) {
          var h = this._handleAt(w);
          if (h) {
            this._drag = { mode: 'resize', handle: h.k, objId: this.selection.id, start: w, orig: U.clone(this.selection) };
            return;
          }
        }
        var hit = this.board.hitTest(w.x, w.y, 8 / this.view.scale);
        this.select(hit);
        if (hit) this._drag = { mode: 'move', objId: hit.id, start: w, orig: U.clone(hit), moved: false };
        break;
      }
      case 'pen': {
        var stroke = {
          id: U.uid('s'), type: 'stroke', points: [U.round(w.x), U.round(w.y)],
          color: this.color, width: this.strokeWidth, opacity: 1,
          author: this.user.id, v: 1, ts: Date.now()
        };
        this._draft = stroke;
        this._draftSent = false;
        this._drag = { mode: 'draw', objId: stroke.id, last: w, lastSent: 0 };
        this._dirty = true;
        break;
      }
      case 'eraser': {
        this._drag = { mode: 'erase', removed: {} };
        this._eraseAt(w);
        break;
      }
      case 'line': case 'arrow': case 'rect': case 'ellipse': case 'triangle': {
        this._drag = { mode: 'shape', type: this.tool, start: w, id: null };
        this._preview = this._makeShape(this.tool, w, w);
        this._dirty = true;
        break;
      }
      case 'text': {
        var existing = this.board.hitTest(w.x, w.y, 4 / this.view.scale);
        if (existing && existing.type === 'text') { this._openTextEditor(null, existing); }
        else { this._openTextEditor(w, null); }
        break;
      }
    }
  };

  Whiteboard.prototype._onPointerMove = function (e) {
    var p = this._local(e);
    if (this._pointers.has(e.pointerId)) this._pointers.set(e.pointerId, p);

    if (this._gesture && this._pointers.size >= 2) {
      var pts = Array.from(this._pointers.values());
      var d = U.dist(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
      var cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
      var factor = d / Math.max(1, this._gesture.d0);
      var next = U.clamp(this._gesture.s0 * factor, this.view.minScale, this.view.maxScale);
      // keep the pinch centre anchored, then follow the centre movement
      var wx = (this._gesture.cx - this._gesture.tx0) / this._gesture.s0;
      var wy = (this._gesture.cy - this._gesture.ty0) / this._gesture.s0;
      this.view.scale = next;
      this.view.tx = cx - wx * next;
      this.view.ty = cy - wy * next;
      this._invalidate(); this._overlayDirty = true; this._updateZoomLabel();
      return;
    }

    var w = this.view.toWorld(p.x, p.y);
    if (this.sync && !this.readOnly) this.sync.cursor(w.x, w.y, this.tool);

    if (!this._drag) return;
    var d0 = this._drag;

    if (d0.mode === 'pan') {
      this.view.tx = d0.tx + (p.x - d0.sx);
      this.view.ty = d0.ty + (p.y - d0.sy);
      this._invalidate(); this._overlayDirty = true;
      return;
    }
    if (d0.mode === 'draw') {
      var obj = this._draft;
      if (!obj) return;
      var lastX = obj.points[obj.points.length - 2], lastY = obj.points[obj.points.length - 1];
      if (U.dist(lastX, lastY, w.x, w.y) < 1.2 / this.view.scale) return;
      obj.points.push(U.round(w.x), U.round(w.y));
      this._dirty = true;
      var now = Date.now();
      if (this.sync) {
        if (!this._draftSent) { this._draftSent = true; d0.lastSent = now; this.sync.broadcastOp({ kind: 'add', obj: obj }); }
        else if (now - d0.lastSent > 90) { d0.lastSent = now; obj.v = (obj.v || 1) + 1; this.sync.broadcastOp({ kind: 'update', obj: obj }); }
      }
      return;
    }
    if (d0.mode === 'shape') {
      this._preview = this._makeShape(d0.type, d0.start, w, e.shiftKey);
      this._dirty = true;
      return;
    }
    if (d0.mode === 'erase') { this._eraseAt(w); return; }
    if (d0.mode === 'move') {
      var o = this.board.get(d0.objId);
      if (!o) return;
      var dx = w.x - d0.start.x, dy = w.y - d0.start.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.5) d0.moved = true;
      applyTranslate(o, d0.orig, dx, dy);
      this._dirty = true; this._overlayDirty = true;
      return;
    }
    if (d0.mode === 'resize') {
      var ro = this.board.get(d0.objId);
      if (!ro) return;
      applyResize(ro, d0.orig, d0.handle, w);
      this._dirty = true; this._overlayDirty = true;
      return;
    }
  };

  Whiteboard.prototype._onPointerUp = function (e, cancelled) {
    this._pointers.delete(e.pointerId);
    if (this._pointers.size < 2) this._gesture = null;
    var d = this._drag;
    this._drag = null;
    if (!d) return;

    if (d.mode === 'draw') {
      var obj = this._draft;
      this._draft = null;
      if (!obj) return;
      if (obj.points.length < 4) {
        // a single tap: draw a dot
        obj.points.push(obj.points[0] + 0.6, obj.points[1] + 0.6);
      }
      obj.v = (obj.v || 1) + 1;
      this.board.put(obj);
      this.history.push({ kind: 'add', obj: U.clone(obj) });
      if (this._draftSent) this._broadcast({ kind: 'update', obj: obj });
      else this._broadcast({ kind: 'add', obj: obj });
      this._draftSent = false;
      this._afterChange();
    } else if (d.mode === 'shape') {
      var shape = this._preview;
      this._preview = null;
      if (shape && Math.abs(shape.w || shape.x2 - shape.x1) + Math.abs(shape.h || shape.y2 - shape.y1) > 3) {
        shape.id = U.uid('sh');
        shape.author = this.user.id;
        shape.v = 1;
        shape.ts = Date.now();
        if (this.fillShapes && shape.type !== 'line' && shape.type !== 'arrow') shape.fill = hexAlpha(this.color, 0.16);
        this.board.put(shape);
        this.history.push({ kind: 'add', obj: U.clone(shape) });
        this._broadcast({ kind: 'add', obj: shape });
      }
      this._dirty = true;
      this._afterChange();
    } else if (d.mode === 'erase') {
      var ids = Object.keys(d.removed);
      if (ids.length) {
        var objs = ids.map(function (id) { return d.removed[id]; });
        this.history.push({ kind: 'remove', objs: U.clone(objs) });
        this._broadcast({ kind: 'remove', ids: ids });
        this._afterChange();
      }
      this._hidden = {};
      this._dirty = true;
    } else if (d.mode === 'move' || d.mode === 'resize') {
      var o = this.board.get(d.objId);
      if (o) {
        var before = d.orig, after = U.clone(o);
        if (JSON.stringify(pick(before)) !== JSON.stringify(pick(after))) {
          o.v = (o.v || 1) + 1;
          after = U.clone(o);
          this.history.push({ kind: 'update', before: before, after: after });
          this._broadcast({ kind: 'update', obj: after });
          this._afterChange();
        }
      }
    }
    this._dirty = true; this._overlayDirty = true;
  };

  Whiteboard.prototype._cancelDrag = function () {
    var d = this._drag;
    this._drag = null;
    if (!d) return;
    if (d.mode === 'draw') { this._draft = null; this._draftSent = false; }
    if (d.mode === 'shape') { this._preview = null; }
    if ((d.mode === 'move' || d.mode === 'resize') && d.orig) { this.board.put(U.clone(d.orig)); }
    this._dirty = true;
  };

  function pick(o) {
    var c = U.clone(o); delete c.v; delete c.ts; return c;
  }

  function applyTranslate(o, orig, dx, dy) {
    if (orig.type === 'stroke') {
      var pts = [];
      for (var i = 0; i < orig.points.length; i += 2) { pts.push(U.round(orig.points[i] + dx), U.round(orig.points[i + 1] + dy)); }
      o.points = pts;
    } else if (orig.type === 'line' || orig.type === 'arrow') {
      o.x1 = U.round(orig.x1 + dx); o.y1 = U.round(orig.y1 + dy);
      o.x2 = U.round(orig.x2 + dx); o.y2 = U.round(orig.y2 + dy);
    } else {
      o.x = U.round(orig.x + dx); o.y = U.round(orig.y + dy);
    }
  }

  function applyResize(o, orig, handle, w) {
    if (orig.type === 'line' || orig.type === 'arrow') {
      if (handle === 'p1') { o.x1 = U.round(w.x); o.y1 = U.round(w.y); }
      else { o.x2 = U.round(w.x); o.y2 = U.round(w.y); }
      return;
    }
    var b = objBounds(orig);
    var left = b.x, top = b.y, right = b.x + b.w, bottom = b.y + b.h;
    if (handle === 'nw') { left = w.x; top = w.y; }
    if (handle === 'ne') { right = w.x; top = w.y; }
    if (handle === 'sw') { left = w.x; bottom = w.y; }
    if (handle === 'se') { right = w.x; bottom = w.y; }
    var nx = Math.min(left, right), ny = Math.min(top, bottom);
    var nw = Math.max(4, Math.abs(right - left)), nh = Math.max(4, Math.abs(bottom - top));
    if (orig.type === 'text') {
      var ratio = nh / Math.max(1, b.h);
      o.fontSize = Math.max(10, Math.round((orig.fontSize || 28) * ratio));
      o.x = U.round(nx + (orig.rtl ? nw : 0));
      o.y = U.round(ny);
      return;
    }
    o.x = U.round(nx); o.y = U.round(ny);
    o.w = U.round(nw); o.h = U.round(nh);
  }

  Whiteboard.prototype._makeShape = function (type, a, b, constrain) {
    var x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y;
    if (constrain) {
      var dx = x2 - x1, dy = y2 - y1, m = Math.max(Math.abs(dx), Math.abs(dy));
      x2 = x1 + Math.sign(dx) * m; y2 = y1 + Math.sign(dy) * m;
    }
    var base = { type: type, color: this.color, width: this.strokeWidth, opacity: 1, fill: 'transparent' };
    if (type === 'line' || type === 'arrow') {
      return Object.assign(base, { x1: U.round(x1), y1: U.round(y1), x2: U.round(x2), y2: U.round(y2) });
    }
    return Object.assign(base, {
      x: U.round(Math.min(x1, x2)), y: U.round(Math.min(y1, y2)),
      w: U.round(Math.abs(x2 - x1)), h: U.round(Math.abs(y2 - y1)),
      radius: type === 'rect' ? 8 : 0
    });
  };

  Whiteboard.prototype._handleAt = function (w) {
    if (!this.selection) return null;
    var b = objBounds(this.selection);
    if (!b) return null;
    var pts = handlePoints(this.selection, b), tol = 12 / this.view.scale;
    for (var i = 0; i < pts.length; i++) {
      if (U.dist(w.x, w.y, pts[i].x, pts[i].y) <= tol) return pts[i];
    }
    return null;
  };

  Whiteboard.prototype._eraseAt = function (w) {
    var r = Math.max(10, this.strokeWidth * 3) / this.view.scale;
    var hit = this.board.hitTest(w.x, w.y, r);
    if (hit && !this._hidden[hit.id]) {
      var copy = U.clone(hit);
      this._hidden[hit.id] = true;
      this.board.remove(hit.id);
      if (this._drag && this._drag.mode === 'erase') this._drag.removed[hit.id] = copy;
      if (this.selection && this.selection.id === hit.id) this.select(null);
      this._dirty = true;
    }
  };

  function hexAlpha(hex, a) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
  }

  /* =========================================================================
   * Object operations (local + broadcast)
   * ========================================================================= */
  Whiteboard.prototype._broadcast = function (op) {
    if (this.sync) this.sync.broadcastOp(op);
  };

  Whiteboard.prototype._afterChange = function () {
    this._dirty = true;
    this._scheduleSave();
    this._emit('change', { count: this.board.count() });
  };

  Whiteboard.prototype._addObject = function (obj, record) {
    obj.v = obj.v || 1;
    this.board.put(obj);
    if (record) this.history.push({ kind: 'add', obj: U.clone(obj) });
    this._broadcast({ kind: 'add', obj: obj });
    this._afterChange();
    return obj;
  };

  Whiteboard.prototype._updateObject = function (id, patch, record) {
    var obj = this.board.get(id);
    if (!obj) return null;
    var before = U.clone(obj);
    Object.assign(obj, patch);
    obj.v = (obj.v || 1) + 1;
    this.board.put(obj);
    if (record !== false) this.history.push({ kind: 'update', before: before, after: U.clone(obj) });
    this._broadcast({ kind: 'update', obj: obj });
    this._afterChange();
    return obj;
  };

  Whiteboard.prototype._removeObjects = function (ids, record) {
    var self = this;
    var objs = ids.map(function (id) { return self.board.get(id); }).filter(Boolean).map(U.clone);
    if (!objs.length) return;
    this.board.remove(ids);
    if (record) this.history.push({ kind: 'remove', objs: objs });
    this._broadcast({ kind: 'remove', ids: ids });
    if (this.selection && ids.indexOf(this.selection.id) >= 0) this.select(null);
    this._afterChange();
  };

  Whiteboard.prototype._applyRemoteOp = function (op) {
    if (!op) return;
    if (op.kind === 'add') {
      if (!op.obj || !op.obj.id) return;
      var cur = this.board.get(op.obj.id);
      if (!cur || (op.obj.v || 0) >= (cur.v || 0)) this.board.put(op.obj);
    } else if (op.kind === 'update') {
      var o = op.obj; if (!o || !o.id) return;
      var local = this.board.get(o.id);
      if (!local || (o.v || 0) >= (local.v || 0)) {
        this.board.put(o);
        if (this.selection && this.selection.id === o.id) this.selection = o;
      }
    } else if (op.kind === 'remove') {
      this.board.remove(op.ids || []);
      if (this.selection && (op.ids || []).indexOf(this.selection.id) >= 0) this.select(null);
    } else if (op.kind === 'clear') {
      this.board.clear(); this.select(null); this.history.clear();
    } else if (op.kind === 'replace') {
      this.board.load(op.objects || [], true);
      this.select(null); this.history.clear();
    }
    this._invalidate(); this._overlayDirty = true;
    this._scheduleSave();
    this._emit('change', { count: this.board.count() });
  };

  /* =========================================================================
   * Undo / redo
   * ========================================================================= */
  Whiteboard.prototype.undo = function () {
    var e = this.history.undo();
    if (!e) return;
    if (e.kind === 'add') { this._removeObjects([e.obj.id], false); }
    else if (e.kind === 'remove') {
      var self = this;
      e.objs.forEach(function (o) { var c = U.clone(o); c.v = (c.v || 1) + 1; self.board.put(c); self._broadcast({ kind: 'add', obj: c }); });
      this._afterChange();
    } else if (e.kind === 'update') {
      var b = U.clone(e.before); b.v = (b.v || 1) + 1;
      this.board.put(b); this._broadcast({ kind: 'update', obj: b }); this._afterChange();
      if (this.selection && this.selection.id === b.id) this.selection = b;
    }
    this._dirty = true; this._overlayDirty = true;
    this._emit('history', { canUndo: this.history.canUndo(), canRedo: this.history.canRedo() });
  };

  Whiteboard.prototype.redo = function () {
    var e = this.history.redo();
    if (!e) return;
    if (e.kind === 'add') {
      var a = U.clone(e.obj); a.v = (a.v || 1) + 1;
      this.board.put(a); this._broadcast({ kind: 'add', obj: a }); this._afterChange();
    } else if (e.kind === 'remove') {
      this._removeObjects(e.objs.map(function (o) { return o.id; }), false);
    } else if (e.kind === 'update') {
      var f = U.clone(e.after); f.v = (f.v || 1) + 1;
      this.board.put(f); this._broadcast({ kind: 'update', obj: f }); this._afterChange();
      if (this.selection && this.selection.id === f.id) this.selection = f;
    }
    this._dirty = true; this._overlayDirty = true;
    this._emit('history', { canUndo: this.history.canUndo(), canRedo: this.history.canRedo() });
  };

  Whiteboard.prototype.deleteSelection = function () {
    if (!this.selection) return;
    this._removeObjects([this.selection.id], true);
    this.select(null);
  };

  Whiteboard.prototype.duplicateSelection = function () {
    if (!this.selection) return;
    var copy = U.clone(this.selection);
    copy.id = U.uid('o'); copy.v = 1; copy.ts = Date.now();
    if (copy.type === 'stroke') {
      for (var i = 0; i < copy.points.length; i += 2) { copy.points[i] += 24; copy.points[i + 1] += 24; }
    } else if (copy.type === 'line' || copy.type === 'arrow') {
      copy.x1 += 24; copy.y1 += 24; copy.x2 += 24; copy.y2 += 24;
    } else { copy.x += 24; copy.y += 24; }
    this.board.put(copy);
    this.history.push({ kind: 'add', obj: U.clone(copy) });
    this._broadcast({ kind: 'add', obj: copy });
    this.select(copy);
    this._afterChange();
  };

  Whiteboard.prototype.bringToFront = function () {
    if (!this.selection) return;
    var id = this.selection.id;
    var i = this.board.order.indexOf(id);
    if (i >= 0) { this.board.order.splice(i, 1); this.board.order.push(id); this._dirty = true; }
  };

  Whiteboard.prototype.clear = function (confirmFirst) {
    if (confirmFirst && this.board.count() && !window.confirm(this.L.clearConfirm)) return;
    this.board.clear(); this.select(null); this.history.clear();
    this._broadcast({ kind: 'clear' });
    this._afterChange();
    this._dirty = true;
  };

  /* =========================================================================
   * View helpers
   * ========================================================================= */
  Whiteboard.prototype.fit = function () {
    var b = this.board.bounds();
    if (b) this.view.fit(b, this._w, this._h);
    else { this.view.scale = 1; this.view.tx = 0; this.view.ty = 0; }
    this._invalidate(); this._overlayDirty = true; this._updateZoomLabel();
  };

  Whiteboard.prototype.zoom = function (factor) {
    this.view.zoomAt(this._w / 2, this._h / 2, factor);
    this._invalidate(); this._overlayDirty = true; this._updateZoomLabel();
  };

  /* =========================================================================
   * Text editing
   * ========================================================================= */
  Whiteboard.prototype._openTextEditor = function (worldPt, existing) {
    var self = this;
    this._closeTextEditor(true);
    var ta = document.createElement('textarea');
    ta.className = 'mwb-textinput';
    ta.setAttribute('dir', 'auto');
    ta.setAttribute('spellcheck', 'false');
    ta.rows = 1;
    this.texthost.appendChild(ta);
    this._editor = { el: ta, existing: existing, anchor: existing ? { x: existing.x, y: existing.y } : { x: worldPt.x, y: worldPt.y } };
    ta.style.color = existing ? existing.color : this.color;
    ta.value = existing ? existing.text : '';

    var pos = function () {
      var a = self._editor.anchor;
      var s = self.view.toScreen(a.x, a.y);
      var fs = (existing ? existing.fontSize : self.fontSize) * self.view.scale;
      ta.style.fontSize = Math.max(11, fs) + 'px';
      ta.style.lineHeight = 1.32;
      ta.style.top = s.y + 'px';
      ta.style.left = s.x + 'px';
      ta.style.width = Math.max(60, ta.scrollWidth + 6) + 'px';
      ta.style.height = 'auto';
      ta.style.height = Math.max(fs * 1.4, ta.scrollHeight) + 'px';
      if (U.isRTL(ta.value)) {
        ta.style.transform = 'translateX(-100%)';
        ta.style.textAlign = 'right';
      } else {
        ta.style.transform = 'none';
        ta.style.textAlign = 'left';
      }
    };
    ta.addEventListener('input', pos);
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); self._closeTextEditor(true); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); self._closeTextEditor(false); }
    });
    ta.addEventListener('blur', function () { setTimeout(function () { if (self._editor && self._editor.el === ta) self._closeTextEditor(false); }, 80); });
    ta.addEventListener('pointerdown', function (e) { e.stopPropagation(); });

    pos();
    setTimeout(function () { ta.focus(); if (existing) ta.select(); }, 10);
  };

  Whiteboard.prototype._closeTextEditor = function (cancel) {
    var ed = this._editor;
    if (!ed) return;
    this._editor = null;
    var text = ed.el.value.replace(/\s+$/, '');
    try { ed.el.remove(); } catch (e) {}
    if (cancel) return;
    if (ed.existing) {
      if (!text) { this._removeObjects([ed.existing.id], true); return; }
      if (text !== ed.existing.text) this._updateObject(ed.existing.id, { text: text, rtl: U.isRTL(text) }, true);
      return;
    }
    if (!text) return;
    var obj = {
      id: U.uid('t'), type: 'text', x: U.round(ed.anchor.x), y: U.round(ed.anchor.y),
      text: text, rtl: U.isRTL(text), color: this.color, fontSize: this.fontSize,
      width: 1, opacity: 1, author: this.user.id, v: 1, ts: Date.now()
    };
    this.board.put(obj);
    this.history.push({ kind: 'add', obj: U.clone(obj) });
    this._broadcast({ kind: 'add', obj: obj });
    this._afterChange();
    this.setTool('select');
    this.select(obj);
  };

  /* =========================================================================
   * Sync / persistence
   * ========================================================================= */
  Whiteboard.prototype._startSync = function () {
    var self = this;
    if (!this.opts.transport) { this._setStatus('local'); this._renderPresence(); return; }
    this.sync = new Sync({
      transport: this.opts.transport,
      room: this.room,
      self: this.user,
      getSnapshot: function () { return self.board.list(); },
      onOp: function (op) { self._applyRemoteOp(op); },
      onSnapshot: function (list) {
        var added = self.board.merge(list);
        if (added) { self._afterChange(); self._dirty = true; }
      },
      onPeers: function (list) { self._renderPresence(); self._overlayDirty = true; },
      onCursor: function (peer) { self._overlayDirty = true; },
      onStatus: function (s) { self._setStatus(s); }
    }).start();
    this._setStatus(this.sync.transport.status || 'online');
    this._renderPresence();
  };

  Whiteboard.prototype._setStatus = function (s) {
    this.status = s;
    var chip = this.root.querySelector('.mwb-status-dot');
    if (chip) chip.className = 'mwb-status-dot is-' + s;
    this._emit('status', s);
  };

  Whiteboard.prototype._renderPresence = function () {
    var self = this;
    var peers = this.sync ? this.sync.peerList() : [];
    var all = [{ id: this.user.id, name: this.user.name, color: this.user.color, me: true }].concat(peers);
    var shown = all.slice(0, 5);
    var html = shown.map(function (p) {
      var initials = String(p.name || '?').trim().slice(0, 2);
      return '<span class="mwb-avatar" style="background:' + (p.color || '#7018D8') + '" title="' + U.esc(p.name + (p.me ? ' (' + self.L.you + ')' : '')) + '">' + U.esc(initials) + '</span>';
    }).join('');
    if (all.length > shown.length) html += '<span class="mwb-avatar is-more">+' + (all.length - shown.length) + '</span>';
    html += '<span class="mwb-peer-count">' + all.length + ' ' + U.esc(this.L.peers) + '</span>';
    html += '<span class="mwb-status-dot is-' + (this.status || 'online') + '"></span>';
    if (this._$presence) this._$presence.innerHTML = html;
    this._overlayDirty = true;
  };

  Whiteboard.prototype._storageKey = function () { return 'memmet.wb.' + this.room; };

  Whiteboard.prototype._scheduleSave = function () {
    if (!this.opts.persist) return;
    this._saveState = 'saving';
    if (this._$save) this._$save.textContent = this.L.saving;
    this._saveDebounced();
  };

  Whiteboard.prototype._saveNow = function () {
    if (!this.opts.persist) return;
    try {
      var payload = { v: 1, app: 'me-meet-whiteboard', room: this.room, objects: this.board.list(), savedAt: Date.now() };
      localStorage.setItem(this._storageKey(), JSON.stringify(payload));
      this._saveState = 'saved';
      if (this._$save) this._$save.textContent = this.L.saved;
      this._emit('saved', payload.savedAt);
    } catch (e) {
      if (this._$save) this._$save.textContent = '—';
    }
  };

  Whiteboard.prototype._restore = function () {
    var self = this;
    this._saveDebounced = U.debounce(function () { self._saveNow(); }, 500);
    if (!this.opts.persist) return;
    try {
      var raw = localStorage.getItem(this._storageKey());
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.objects)) {
        this.board.load(data.objects, true);
        this._dirty = true;
      }
    } catch (e) {}
  };

  /* =========================================================================
   * Export / import
   * ========================================================================= */
  function downloadBlob(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  }

  Whiteboard.prototype.toJSON = function () {
    return { v: 1, app: 'me-meet-whiteboard', room: this.room, objects: this.board.list(), savedAt: Date.now() };
  };

  Whiteboard.prototype.loadJSON = function (data, broadcast) {
    var list = Array.isArray(data) ? data : (data && data.objects) || [];
    this.board.load(list, true);
    this.history.clear();
    this.select(null);
    this._dirty = true; this._overlayDirty = true;
    this._fitSoon();
    this._afterChange();
    if (broadcast) this._broadcast({ kind: 'replace', objects: list });
  };

  Whiteboard.prototype.exportJSON = function () {
    var data = JSON.stringify(this.toJSON(), null, 2);
    downloadBlob(new Blob([data], { type: 'application/json' }), 'me-meet-board-' + this.room + '.json');
    return data;
  };

  Whiteboard.prototype._importFile = function (file) {
    var self = this;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var list = Array.isArray(data) ? data : data.objects;
        if (!Array.isArray(list)) throw new Error('bad file');
        if (self.board.count() && !window.confirm('استبدال محتوى السبورة بالملف المستورد؟')) return;
        self.loadJSON(list, true);
      } catch (e) {
        window.alert('الملف غير صالح');
      }
    };
    reader.readAsText(file);
  };

  Whiteboard.prototype.renderToCanvas = function (scale) {
    scale = scale || 2;
    var b = this.board.bounds();
    if (!b) return null;
    var pad = 40;
    var c = document.createElement('canvas');
    c.width = Math.ceil((b.w + pad * 2) * scale);
    c.height = Math.ceil((b.h + pad * 2) * scale);
    var ctx = c.getContext('2d');
    ctx.fillStyle = this._themeColors().canvas;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(scale, 0, 0, scale, (-b.x + pad) * scale, (-b.y + pad) * scale);
    var measurer = document.createElement('canvas').getContext('2d');
    this.board.list().forEach(function (o) { drawObject(ctx, o, measurer); });
    return c;
  };

  Whiteboard.prototype.exportPNG = function () {
    var c = this.renderToCanvas(2);
    if (!c) return null;
    var self = this;
    if (c.toBlob) c.toBlob(function (blob) { downloadBlob(blob, 'me-meet-board-' + self.room + '.png'); }, 'image/png');
    return c;
  };

  /* =========================================================================
   * Public API
   * ========================================================================= */
  Whiteboard.prototype.getObjects = function () { return this.board.list(); };
  Whiteboard.prototype.getPeerCount = function () { return this.sync ? this.sync.peerList().length + 1 : 1; };

  Whiteboard.prototype.setReadOnly = function (v) {
    this.readOnly = !!v;
    this.root.classList.toggle('is-readonly', this.readOnly);
    if (this.readOnly) { this.select(null); this.setTool('select'); }
  };

  Whiteboard.prototype.setTheme = function (theme) {
    this.theme = theme === 'dark' ? 'dark' : 'light';
    this.root.className = this.root.className.replace(/mwb-theme-\w+/, 'mwb-theme-' + this.theme);
    this._renderer.theme = this._themeColors();
    this._invalidate();
  };

  Whiteboard.prototype.setUser = function (u) {
    Object.assign(this.user, u || {});
    if (this.sync) Object.assign(this.sync.self, this.user);
    this._renderPresence();
  };

  Whiteboard.prototype.stats = function () {
    return {
      version: VERSION,
      room: this.room,
      objects: this.board.count(),
      peers: this.getPeerCount(),
      tool: this.tool,
      scale: Math.round(this.view.scale * 100) / 100,
      status: this.status,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo()
    };
  };

  Whiteboard.prototype.destroy = function () {
    this._destroyed = true;
    cancelAnimationFrame(this._raf);
    if (this._ro) this._ro.disconnect();
    if (this.sync) this.sync.stop();
    if (this.opts.persist) { try { this._saveNow(); } catch (e) {} }
    if (this.container) this.container.innerHTML = '';
  };

  /* =========================================================================
   * Factory
   * ========================================================================= */
  function create(opts) { return new Whiteboard(opts); }

  return {
    VERSION: VERSION,
    create: create,
    Whiteboard: Whiteboard,
    defaults: DEFAULTS,
    palette: PALETTE,
    labels: { ar: LABELS_AR, en: LABELS_EN },
    transports: {
      local: function (room) { return new LocalTransport(room); },
      ws: function (url, room, opts) { return new WSTransport(url, room, opts); },
      bridge: function (cfg) { return new BridgeTransport(cfg); },
      peerjs: function (room, opts) { return new PeerTransport(room, opts); }
    }
  };
});
