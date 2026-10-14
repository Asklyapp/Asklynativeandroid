// Prepended by the app's local server to every same-origin worker script (see bridge.js).
// WebKit 2.42 on WPE/Android answers FileSystemFileHandle.createSyncAccessHandle() with
// NotSupportedError ("Backend does not support this operation"). This gives workers a
// replacement that reads/writes a real file in the app's storage through the local server
// (synchronous XHR -> /__fs -> NativeFs). Nothing is kept in memory; every call hits the disk.
// If the engine's own createSyncAccessHandle works, it is used and this stays idle.
(function () {
  if (self.__asklyFs) return;
  self.__asklyFs = true;
  var TOKEN = "__ASKLY_TOKEN__";
  if (typeof FileSystemFileHandle === "undefined" || typeof FileSystemDirectoryHandle === "undefined") return;

  var paths = new WeakMap();
  function pathOf(h) { var p = paths.get(h); return p === undefined ? "/" + h.name : p; }
  function join(dir, name) { return (dir === "/" ? "" : dir) + "/" + name; }
  function track(h, p) { try { paths.set(h, p); } catch (e) {} return h; }

  function call(op, p, extra, body, wantBytes) {
    var x = new XMLHttpRequest();
    x.open(body ? "POST" : "GET",
      "/__fs?t=" + TOKEN + "&op=" + op + "&p=" + encodeURIComponent(p) + (extra || ""), false);
    if (wantBytes) x.responseType = "arraybuffer";
    if (body) x.setRequestHeader("Content-Type", "application/octet-stream");
    x.send(body || null);
    if (x.status !== 200) throw new DOMException("Device storage error " + x.status, "UnknownError");
    return wantBytes ? x.response : x.responseText;
  }

  // ---- remember each handle's path (the sync handle needs it) ----
  var SM = self.StorageManager && StorageManager.prototype;
  if (SM && SM.getDirectory) {
    var oGet = SM.getDirectory;
    SM.getDirectory = function () {
      return oGet.apply(this, arguments).then(function (h) { return track(h, "/"); });
    };
  }
  var DP = FileSystemDirectoryHandle.prototype;
  ["getFileHandle", "getDirectoryHandle"].forEach(function (m) {
    var o = DP[m];
    if (!o) return;
    DP[m] = function (name) {
      var self2 = this;
      return o.apply(this, arguments).then(function (h) { return track(h, join(pathOf(self2), name)); });
    };
  });
  if (DP.removeEntry) {
    var oRem = DP.removeEntry;
    DP.removeEntry = function (name) {
      var self2 = this;
      return oRem.apply(this, arguments).then(function (r) {
        try { call("delete", join(pathOf(self2), name)); } catch (e) {}
        return r;
      });
    };
  }
  function wrapIter(m, pick) {
    var o = DP[m];
    if (!o) return;
    DP[m] = function () {
      var self2 = this, it = o.apply(this, arguments);
      return (async function* () {
        for (;;) {
          var r = await it.next();
          if (r.done) return;
          var h = pick(r.value);
          if (h && h.name !== undefined) track(h, join(pathOf(self2), h.name));
          yield r.value;
        }
      })();
    };
  }
  var hadAsyncIter = DP[Symbol.asyncIterator] && DP[Symbol.asyncIterator] === DP.entries;
  wrapIter("entries", function (v) { return v[1]; });
  wrapIter("values", function (v) { return v; });
  if (hadAsyncIter) DP[Symbol.asyncIterator] = DP.entries;

  // ---- the replacement sync access handle ----
  function view(b) {
    return b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  }
  function SyncHandle(p) { this._p = p; this._closed = false; }
  SyncHandle.prototype._chk = function () {
    if (this._closed) throw new DOMException("Handle is closed", "InvalidStateError");
  };
  SyncHandle.prototype.getSize = function () { this._chk(); return parseInt(call("size", this._p), 10) || 0; };
  SyncHandle.prototype.read = function (buf, opts) {
    this._chk();
    var at = (opts && opts.at) || 0, v = view(buf);
    var got = new Uint8Array(call("read", this._p, "&at=" + at + "&len=" + v.byteLength, null, true));
    v.set(got);
    return got.byteLength;
  };
  SyncHandle.prototype.write = function (buf, opts) {
    this._chk();
    var at = (opts && opts.at) || 0, v = view(buf);
    call("write", this._p, "&at=" + at, v.slice());
    return v.byteLength;
  };
  SyncHandle.prototype.truncate = function (n) { this._chk(); call("truncate", this._p, "&size=" + n); };
  SyncHandle.prototype.flush = function () { this._chk(); call("flush", this._p); };
  SyncHandle.prototype.close = function () { this._closed = true; };

  var FP = FileSystemFileHandle.prototype;
  var oCreate = FP.createSyncAccessHandle;
  FP.createSyncAccessHandle = function () {
    var self2 = this;
    var first = oCreate ? oCreate.apply(this, arguments)
                        : Promise.reject(new DOMException("unsupported", "NotSupportedError"));
    return first.catch(function (e) {
      if (e && e.name === "NotSupportedError") return new SyncHandle(pathOf(self2));
      throw e;
    });
  };
  try { self.__asklyFsActive = true; } catch (e) {}
})();
