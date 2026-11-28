'use strict';
// Guidance map motion: the pose between 4 Hz game reports turns and moves smoothly.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'guidance.js'), 'utf8');
const a = src.indexOf('  // ---------------------------------------------------------------- smooth motion');
const b = src.indexOf('\n  function newReading', a);
const end = src.indexOf('\n  }\n', b) + 5;
let now = 0;
const pose = { ok: false, x: 0, z: 0, h: 0, speed: 0, dir: 1, t: 0 };
const rad = d => d * Math.PI / 180;
const fwdOf = h => ({ x: Math.sin(rad(h)), z: -Math.cos(rad(h)) });
const { livePose, newReading } = new Function('pose', 'fwdOf', 'performance',
  src.slice(a, end) + 'return { livePose, newReading };')(pose, fwdOf, { now: () => now });

let checks = 0, failures = 0;
const check = (ok, label) => { checks++; if (!ok) { failures++; console.log('  FAIL ' + label); } };
const turn = (x, y) => ((y - x + 540) % 360) - 180;

// A steady 20 deg/s turn at 8 km/h, reported every 250 ms with whole-degree headings (as the mod writes them),
// drawn at 30 fps. Before, the heading jumped 5 degrees four times a second.
const truth = t => {
  const v = 8 / 3.6, w = rad(20), h0 = rad(45);
  return { h: (45 + 20 * t) % 360, x: v / w * (Math.cos(h0) - Math.cos(h0 + w * t)), z: -v / w * (Math.sin(h0 + w * t) - Math.sin(h0)) };
};
let seq = 0, next = 0, last = null, worstStep = 0, worstErr = 0, worstPos = 0;
for (let frame = 0; frame < 300; frame++) {
  now = frame * 1000 / 30;
  if (now >= next) {
    const r = truth(next / 1000);
    newReading({ session: 's', seq: ++seq, time: next }, { id: 'v', x: r.x, z: r.z, heading: Math.round(r.h), speed: 8, dir: 1 });
    next += 250;
  }
  // the bridge re-sends the same reading for other news: it must not move anything
  if (frame % 7 === 3) {
    const before = livePose();
    newReading({ session: 's', seq, time: next - 250 }, { id: 'v', x: pose.x, z: pose.z, heading: pose.h, speed: 8, dir: 1 });
    check(Math.abs(turn(before.h, livePose().h)) < 1e-9, 'a repeated reading moves nothing');
  }
  const p = livePose(), r = truth(now / 1000);
  if (frame > 45) {
    worstStep = Math.max(worstStep, Math.abs(turn(last.h, p.h)));
    worstErr = Math.max(worstErr, Math.abs(turn(r.h, p.h)));
    worstPos = Math.max(worstPos, Math.hypot(p.x - r.x, p.z - r.z));
  }
  last = p;
}
check(worstStep < 1.4, `heading turns in small even steps (0.67 deg per frame ideal), worst ${worstStep.toFixed(2)}`);
check(worstErr < 2.5, `heading stays near the truth, worst ${worstErr.toFixed(2)} deg`);
check(worstPos < 0.25, `position stays near the truth, worst ${worstPos.toFixed(2)} m`);

// stopped: no turning on; a teleport is shown at once
now += 250;
newReading({ session: 's', seq: ++seq, time: next }, { id: 'v', x: 500, z: 500, heading: 10, speed: 0, dir: 1 });
now += 400;
const p = livePose();
check(p.x === 500 && p.z === 500 && p.h === 10, 'teleport and standstill show the reported pose');

console.log(`motion checks: ${checks}, failures: ${failures}`);
process.exit(failures ? 1 : 0);
