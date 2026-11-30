'use strict';
// Keeps G5Link's records in step with the game's savegame. Work is written as it happens, but only what existed at
// the game's last save counts: when a save is loaded again (after a crash, or quitting without saving) everything
// recorded since that save is rolled back, as the game itself does.
//
// maps/<save>/committed.json  {session, opened, savedN, at, files: {name.ndjson: bytes}, fields: bool}
// maps/<save>/ops-fields.saved.json  the Ops Center data at the last save
//
// The mod writes modSettings/FS25_G5Link/saved.json {session, save, n} every time the game saves. A commit records
// each coverage file's length and a copy of ops-fields.json. A new game session for a save (a reload) truncates the
// coverage files to those lengths and puts the copy back. The same session seen again (the bridge restarted while the
// game kept running) changes nothing. A save seen for the first time is taken as it is.

const fs = require('fs');
const path = require('path');

class SaveSync {
  constructor({ maps, fields }) {
    this.maps = maps;          // () => CoverageStore
    this.fields = fields;      // () => FieldStore
    this.seen = null;
  }
  folder(save) { return this.maps().saveDir(save); }
  read(save) {
    try { return JSON.parse(fs.readFileSync(path.join(this.folder(save), 'committed.json'), 'utf8')); } catch (e) { return null; }
  }
  writeState(save, state) {
    const dir = this.folder(save);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'committed.json.tmp'), JSON.stringify(state));
    fs.renameSync(path.join(dir, 'committed.json.tmp'), path.join(dir, 'committed.json'));
  }
  usable(save, session) { return typeof save === 'string' && save && save !== 'unsaved' && typeof session === 'string' && session; }

  // Every fresh telemetry frame, before anything is recorded for it. Returns what happened, for logging and tests.
  onFrame(save, session) {
    if (!this.usable(save, session)) return null;
    const key = save + '|' + session;
    if (this.seen === key) return null;
    this.seen = key;
    const state = this.read(save);
    if (!state) { this.commit(save, session, null); return 'baseline'; }
    if (state.session === session || state.opened === session) return null;
    this.rollback(save, state);
    this.writeState(save, { ...state, opened: session });
    return 'rolledBack';
  }

  // The game saved (saved.json changed). Only the running session of the save on screen counts.
  onSaved(marker, save, session) {
    if (!marker || marker.session !== session || marker.save !== save || !this.usable(save, session)) return false;
    const state = this.read(save);
    if (state && state.session === session && state.savedN === marker.n) return false;
    this.commit(save, session, marker.n);
    return true;
  }

  commit(save, session, savedN) {
    const maps = this.maps(), fields = this.fields();
    maps.flush(Date.now(), true);
    const dir = this.folder(save);
    fs.mkdirSync(dir, { recursive: true });
    const files = {};
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.ndjson')) files[name] = fs.statSync(path.join(dir, name)).size;
    }
    const live = fields.file(save), copy = live.replace(/\.json$/, '.saved.json');
    let hasFields = false;
    try { fs.copyFileSync(live, copy); hasFields = true; } catch (e) { try { fs.unlinkSync(copy); } catch (e2) { /* none */ } }
    this.writeState(save, { session, opened: session, savedN, at: Date.now(), files, fields: hasFields });
  }

  rollback(save, state) {
    const maps = this.maps(), fields = this.fields(), dir = this.folder(save);
    maps.saves.delete(save);                         // drop what was loaded or still waiting to be written
    let names = [];
    try { names = fs.readdirSync(dir); } catch (e) { /* nothing recorded */ }
    for (const name of names) {
      if (!name.endsWith('.ndjson')) continue;
      const file = path.join(dir, name), keep = state.files && state.files[name];
      try {
        if (keep === undefined) fs.unlinkSync(file);                 // started after the last save
        else if (fs.statSync(file).size > keep) fs.truncateSync(file, keep);
      } catch (e) { console.warn('Could not roll back', name + ':', e.message); }
    }
    const live = fields.file(save), copy = live.replace(/\.json$/, '.saved.json');
    try {
      if (state.fields) fs.copyFileSync(copy, live);
      else fs.unlinkSync(live);
    } catch (e) { /* nothing to restore */ }
    fields.saves.delete(save);
    fields.version++;
  }
}

module.exports = { SaveSync };
