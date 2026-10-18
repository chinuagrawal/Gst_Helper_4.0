import assert from 'node:assert/strict';
import { readRoute, routeHash, canNavigateBack, signedInRoute } from '../src/utils/navigation.js';
for (const route of [{ screen: 'dashboard' }, { screen: 'clients' },
  { screen: 'filing', clientId: 'client with & symbols', month: 9, year: 2026 }]) {
  assert.deepEqual(readRoute(routeHash(route)), route);
}
assert.deepEqual(readRoute(''), { screen: 'dashboard' });
assert.deepEqual(readRoute('#/filing?client=a&month=13&year=2026'), { screen: 'dashboard' });
assert.deepEqual(readRoute('#/filing?month=9&year=2026'), { screen: 'dashboard' });
console.log('PASS: dashboard, client list, and monthly filing URLs round-trip; invalid routes fall back safely.');
for (const hash of ['', '#/', '#/login', '#questions']) {
  assert.equal(signedInRoute(hash), '#/dashboard');
  assert.equal(signedInRoute(signedInRoute(hash)), '#/dashboard');
}
for (const hash of ['#/clients', '#/clients?new=1', '#/filing?client=a&month=9&year=2026']) {
  assert.equal(signedInRoute(hash), hash);
}
for (const state of [null, {}, { gstHelperDepth: 0 }, { gstHelperDepth: -1 }, { gstHelperDepth: '1' }]) {
  assert.equal(canNavigateBack(state), false);
}
assert.equal(canNavigateBack({ gstHelperDepth: 1 }), true);
console.log('PASS: signed-in history skips public/login routes and keyboard Back stays inside the workspace.');
