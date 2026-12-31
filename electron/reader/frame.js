/*
 * The read view in the frame of the notes window: the page asks for what reader.js offers, and gets its answer. What
 * the note wants (a link, a box, a web picture) goes to the program as an address, as on the phone: reader.js.
 */
'use strict';
(function () {
  var offered = ['render', 'outline', 'goHeading', 'foldAll', 'find', 'step', 'clearFind', 'webImage'];
  var keys = ['f', 'e', 'k', 'n', 's'];

  // The page is at an address of its own kind (file:), which has no name to give here; nothing secret is said.
  function tell(what) { window.parent.postMessage(what, '*'); }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var ask = event.data;
    if (!ask || offered.indexOf(ask.call) < 0) return;
    if (ask.top) window.scrollTo(0, 0);
    Promise.resolve(LilyPad[ask.call].apply(null, ask.args)).then(function (result) {
      tell({ id: ask.id, result: result === undefined ? null : result });
    });
  });

  // The keys of the window, when the note has the focus.
  window.addEventListener('keydown', function (event) {
    var ctrl = event.ctrlKey || event.metaKey;
    if (event.altKey || !(ctrl ? keys.indexOf(event.key.toLowerCase()) >= 0 : event.key === 'F2' || event.key === 'Escape')) return;
    event.preventDefault();
    tell({ key: event.key, ctrl: ctrl });
  });
  tell({ ready: true });
})();
