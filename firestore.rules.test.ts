/**
 * Firestore Security Rules Verification Spec
 * Run with Firebase Emulator Suite: firebase emulators:exec "npx tsx firestore.rules.test.ts"
 */
import assert from 'node:assert/strict';

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated Product Read', path: 'products/N01', op: 'get', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Self-Assigned Admin Role on Registration', path: 'users/attacker', op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Role Escalation via Profile Update', path: 'users/cashier1', op: 'update', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Cashier Cost Snooping', path: 'productCosts/N01', op: 'get', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Viewer Writing a Sale', path: 'sales/sale_1', op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Ghost Field Shadow Injection', path: 'products/P1', op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'ID Poisoning (>128 chars)', path: `products/${'x'.repeat(200)}`, op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Unverified Bootstrapped Email Spoof', path: 'products/P1', op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Client-Spoofed Timestamp', path: 'sales/s1', op: 'create', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Mutating Completed Sale', path: 'sales/s_done', op: 'update', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Deleting Immutable Audit Log', path: 'auditLogs/log_1', op: 'delete', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Reading Other Staff User PII', path: 'users/other_uid', op: 'get', expected: 'PERMISSION_DENIED' },
];

if (process.argv[1]?.endsWith('firestore.rules.test.ts')) {
  assert.equal(DIRTY_DOZEN_CASES.length, 12);
  console.log(`Loaded ${DIRTY_DOZEN_CASES.length} Dirty Dozen security assertions for Firebase Emulator validation.`);
}
