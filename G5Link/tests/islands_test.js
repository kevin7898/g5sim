'use strict';
// Ops Center islands: a map outline with holes stitched in by seams splits into outer edge and islands.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'ops', 'ops.js'), 'utf8');
const a = src.indexOf('// ---------------------------------------------------------------- islands');
const b = src.indexOf('function islandSvg', a);
const { ringArea, splitIslands, joinIslands } = new Function(src.slice(a, b) + 'return { ringArea, splitIslands, joinIslands };')();
const { polygonArea } = require('../bridge/fields.js');

let checks = 0, failures = 0;
const check = (ok, label) => { checks++; if (!ok) { failures++; console.log('  FAIL ' + label); } };
const outer = [[0, 0], [100, 0], [100, 100], [0, 100]];
const one = [[10, 10], [10, 20], [20, 20], [20, 10]];          // 100 m2
const two = [[50, 50], [50, 80], [80, 80], [80, 50]];          // 900 m2
const map = joinIslands(outer, [one, two]);                    // the shape the map gives
check(Math.abs(polygonArea(map) - 9000) < 0.1, 'a stitched outline measures the field without its islands');
const split = splitIslands(map);
check(Math.abs(ringArea(split.outer) - 10000) < 0.1, 'outer edge found');
check(split.islands.length === 2 && Math.round(ringArea(split.islands[0])) === 900 && Math.round(ringArea(split.islands[1])) === 100, 'both islands, biggest first');
const oneLeft = joinIslands(split.outer, [split.islands[1]]);
check(Math.abs(polygonArea(oneLeft) - 9900) < 0.1 && splitIslands(oneLeft).islands.length === 1, 'removing one keeps the other');
check(Math.abs(polygonArea(joinIslands(split.outer, [])) - 10000) < 0.1, 'removing all leaves the outer edge');
check(splitIslands(outer).islands.length === 0, 'a plain outline has none');
console.log(`island checks: ${checks}, failures: ${failures}`);
process.exit(failures ? 1 : 0);
