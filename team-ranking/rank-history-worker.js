/* Web Worker: computes cumulative rank history off the main thread. */
importScripts('ranking.js');

self.addEventListener('message', function (event) {
  var data = event.data || {};
  try {
    var history = self.RankingEngine.buildRankHistory(data.games, { model: data.model, resolution: data.resolution });
    self.postMessage({ requestId: data.requestId, history: history });
  } catch (err) {
    self.postMessage({ requestId: data.requestId, error: err && err.message ? err.message : String(err) });
  }
});
