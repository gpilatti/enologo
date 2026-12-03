// Persistência local em IndexedDB.
//
// Porquê: localStorage tem 5 MB no iOS e guarda strings; 100 garrafas com
// fotos em base64 rebentavam esse limite. Aqui separamos:
//   - "bottles": metadados + ficha + miniatura pequena (~15 KB) para a lista
//   - "photos":  foto completa em Blob, só lida ao abrir a ficha
//   - "kv":      preferências e estado (idioma, device id, flags)
// Na primeira execução migra a adega antiga que estava em localStorage.
(function (root) {
  'use strict';

  var DB_NAME = 'enologo';
  var DB_VERSION = 1;
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('bottles')) db.createObjectStore('bottles', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos');
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return dbPromise;
  }

  function tx(store, mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(store, mode);
        var s = t.objectStore(store);
        var result;
        var r = fn(s);
        if (r && 'onsuccess' in r) r.onsuccess = function () { result = r.result; };
        t.oncomplete = function () { resolve(result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('aborted')); };
      });
    });
  }

  var Store = {
    allBottles: function () { return tx('bottles', 'readonly', function (s) { return s.getAll(); }).then(function (r) { return r || []; }); },
    getBottle: function (id) { return tx('bottles', 'readonly', function (s) { return s.get(id); }); },
    putBottle: function (b) { return tx('bottles', 'readwrite', function (s) { return s.put(b); }); },
    deleteBottle: function (id) {
      return tx('bottles', 'readwrite', function (s) { return s.delete(id); }).then(function () {
        return tx('photos', 'readwrite', function (s) { return s.delete(id); });
      });
    },
    getPhoto: function (id) { return tx('photos', 'readonly', function (s) { return s.get(id); }); },
    putPhoto: function (id, blob) { return tx('photos', 'readwrite', function (s) { return s.put(blob, id); }); },
    get: function (k) { return tx('kv', 'readonly', function (s) { return s.get(k); }); },
    set: function (k, v) { return tx('kv', 'readwrite', function (s) { return s.put(v, k); }); },
    clearAll: function () {
      return Promise.all(['bottles', 'photos'].map(function (n) {
        return tx(n, 'readwrite', function (s) { return s.clear(); });
      }));
    },

    // Pede ao browser para não apagar os dados sob pressão de espaço.
    persist: function () {
      try {
        if (navigator.storage && navigator.storage.persist) return navigator.storage.persist();
      } catch (e) {}
      return Promise.resolve(false);
    },

    estimate: function () {
      try {
        if (navigator.storage && navigator.storage.estimate) return navigator.storage.estimate();
      } catch (e) {}
      return Promise.resolve(null);
    },

    // Migração da V1 (localStorage com base64) para IndexedDB.
    migrateFromLocalStorage: function (makeThumb, dataUrlToBlob) {
      var raw;
      try { raw = localStorage.getItem('enologo_bottles'); } catch (e) { return Promise.resolve(0); }
      if (!raw) return Promise.resolve(0);
      var list;
      try { list = JSON.parse(raw) || []; } catch (e) { list = []; }
      var chain = Promise.resolve();
      list.forEach(function (b) {
        chain = chain.then(function () {
          var photo = b.photo || '';
          var thumbP = photo ? makeThumb(photo).catch(function () { return ''; }) : Promise.resolve('');
          return thumbP.then(function (thumb) {
            var created = b.created_at || new Date().toISOString();
            var bottle = {
              id: String(b.id),
              status: b.status === 'drunk' ? 'drunk' : 'in_cellar',
              created_at: created,
              drunk_at: b.drunk_at || null,
              thumb: thumb,
              ficha: root.EnologoParse.upgradeFicha(b.ficha, new Date(created).getFullYear()),
              context: null,
              lang: 'pt-PT',
            };
            return Store.putBottle(bottle).then(function () {
              return photo ? Store.putPhoto(bottle.id, dataUrlToBlob(photo)) : null;
            });
          });
        });
      });
      return chain.then(function () {
        // A chave antiga muda de nome em vez de ser apagada: fica como cópia
        // de segurança da V1 até haver confiança na migração.
        try {
          localStorage.removeItem('enologo_bottles');
          localStorage.setItem('enologo_bottles_v1_backup', raw);
          localStorage.removeItem('enologo_api_key');
          localStorage.removeItem('enologo_model');
        } catch (e) {}
        return list.length;
      });
    },
  };

  root.Store = Store;
})(window);
