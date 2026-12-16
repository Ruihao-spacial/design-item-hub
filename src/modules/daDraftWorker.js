// Auto draft layout off the page's thread (DA Plan tab): a draft can run the engine hundreds of times. In: { daItem,
// items, dirs, budgetMs }. Out: { type: 'progress', dir, n } (at most every 200 ms), then { type: 'done', options, notes }
// or { type: 'error', message }. The page stops it with terminate() (Cancel).
import { draftLayout } from './daDraft.js';

self.onmessage = e => {
  const { daItem, items, dirs, budgetMs } = e.data;
  let last = 0;
  try {
    const r = draftLayout(daItem, items, { dirs, budgetMs, onProgress(dir, n) {
      const t = Date.now();
      if (t - last > 200) { last = t; self.postMessage({ type: 'progress', dir, n }); }
    } });
    self.postMessage({ type: 'done', options: r.options, notes: r.notes });
  } catch (err) {
    self.postMessage({ type: 'error', message: (err && err.message) || String(err) });
  }
};
