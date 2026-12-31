// 会話をIndexedDB（端末の中のデータベース）に保存する
const DB = (() => {
  let opening;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const req = indexedDB.open('mahou-chat', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('messages', { keyPath: 'id', autoIncrement: true });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return opening;
  }

  // 1回の操作をまとめて行う
  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('messages', mode);
      const req = action(tx.objectStore('messages'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  return {
    add: (message) => run('readwrite', (store) => store.add(message)),
    all: () => run('readonly', (store) => store.getAll()),
  };
})();
