'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const names = ['texts', 'state', 'signIn', 'giveUp', 'signInWith', 'signOut', 'pickFolder', 'useSuggested', 'openFolder', 'syncNow', 'answer',
  'fillAgain', 'pair', 'pairShown', 'forgetPhone', 'setNotes', 'setMinutes', 'setAutostart', 'removeCopy', 'releases', 'quit',
  'flushed', 'licences', 'notesState', 'notesList', 'notesSearch', 'notesRefresh', 'noteOpen', 'notePut', 'notePutBack', 'noteTick', 'noteClose', 'noteView', 'noteNew', 'folderNew',
  'noteRename', 'noteMove', 'folderRename', 'folderMove', 'noteDelete', 'folderDelete', 'noteShow', 'recipePropose', 'recipeQuantities', 'recipeKeep', 'recipeSave', 'ingredients', 'ingredientsCopy'];
contextBridge.exposeInMainWorld('bridge', {
  ...Object.fromEntries(names.map((name) => [name, (...args) => ipcRenderer.invoke(name, ...args)])),
  ...Object.fromEntries(['state', 'notes', 'reader', 'flush'].map((name) => [`on${name[0].toUpperCase()}${name.slice(1)}`, (tell) => ipcRenderer.on(name, (_, what) => tell(what))])),
});
