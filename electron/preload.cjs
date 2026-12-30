'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const names = ['texts', 'state', 'signIn', 'giveUp', 'signInWith', 'signOut', 'pickFolder', 'useSuggested', 'openFolder', 'syncNow', 'answer',
  'fillAgain', 'pair', 'pairShown', 'forgetPhone', 'setNotes', 'setMinutes', 'setAutostart', 'removeCopy', 'releases', 'quit'];
contextBridge.exposeInMainWorld('bridge', {
  ...Object.fromEntries(names.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  onState: (tell) => ipcRenderer.on('state', (_, state) => tell(state)),
});
