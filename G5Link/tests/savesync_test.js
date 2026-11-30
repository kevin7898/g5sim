'use strict';
// G5Link records follow the game's savegame: a reload rolls back to the last game save.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CoverageStore } = require('../bridge/coverage.js');
const { FieldStore } = require('../bridge/fields.js');
const { SaveSync } = require('../bridge/savesync.js');

let checks = 0, failures = 0;
const check = (ok, label) => { checks++; if (!ok) { failures++; console.log('  FAIL ' + label); } };
const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'g5savesync-'));
try {
  const SAVE = 'savegame7';
  let maps = new CoverageStore({ dir: tmp, persist: true });
  let fields = new FieldStore({ dir: tmp, persist: true });
  let sync = new SaveSync({ maps: () => maps, fields: () => fields });
  const dir = maps.saveDir(SAVE), cover = path.join(dir, 'seeding-wheat.ndjson');
  const record = text => { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(cover, text + '\n'); };
  const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];

  // the game loads the save: what is there is taken as it is
  record('{"s":1}');
  check(sync.onFrame(SAVE, 'A') === 'baseline', 'first sight of a save takes it as it is');
  check(sync.onFrame(SAVE, 'A') === null, 'later frames of the same session change nothing');
  fields.addBoundary(SAVE, { fieldId: '5', source: 'drawn', polygon: rect(0, 0, 50, 50) });
  record('{"s":2}');

  // the game saves
  check(sync.onSaved({ session: 'A', save: SAVE, n: 1 }, SAVE, 'A'), 'a game save is kept');
  check(!sync.onSaved({ session: 'A', save: SAVE, n: 1 }, SAVE, 'A'), 'the same save is not taken twice');
  check(!sync.onSaved({ session: 'OLD', save: SAVE, n: 9 }, SAVE, 'A'), 'a marker from another session is ignored');

  // more work, then the game crashes or quits without saving
  record('{"s":3}');
  record('{"s":4}');
  fs.writeFileSync(path.join(dir, 'tillage-plow.ndjson'), '{"s":1}\n');
  fields.addBoundary(SAVE, { fieldId: '6', source: 'drawn', polygon: rect(100, 0, 150, 50) });

  // the bridge restarts while the game keeps running: nothing is lost
  maps = new CoverageStore({ dir: tmp, persist: true });
  fields = new FieldStore({ dir: tmp, persist: true });
  sync = new SaveSync({ maps: () => maps, fields: () => fields });
  check(sync.onFrame(SAVE, 'A') === null, 'a bridge restart in the same game session rolls nothing back');
  check(lines(cover).length === 4, 'work since the save is still there while the game runs');

  // the save is loaded again: back to the game's last save
  maps.ops(SAVE);                                   // something was loaded in memory
  check(sync.onFrame(SAVE, 'B') === 'rolledBack', 'loading the save again rolls back');
  check(lines(cover).join() === '{"s":1},{"s":2}', 'coverage is cut back to the last save: ' + lines(cover).join());
  check(!fs.existsSync(path.join(dir, 'tillage-plow.ndjson')), 'an operation started after the save is gone');
  check(!!fields.db(SAVE).fields['5'] && !fields.db(SAVE).fields['6'], 'Ops Center data is the saved copy');
  check(!maps.saves.has(SAVE), 'the stale copy in memory is dropped');
  check(sync.onFrame(SAVE, 'B') === null, 'the rollback happens once per load');

  // a bridge restart during the reloaded session does not roll back again
  record('{"s":5}');
  sync = new SaveSync({ maps: () => maps, fields: () => fields });
  check(sync.onFrame(SAVE, 'B') === null && lines(cover).length === 3, 'the reloaded session is remembered');

  // other saves, demo and unsaved games are left alone
  check(sync.onFrame('unsaved', 'C') === null, 'an unsaved game is not tracked');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`save sync checks: ${checks}, failures: ${failures}`);
process.exit(failures ? 1 : 0);
