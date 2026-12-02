// Firestore security rules tests. Run with: npm run test:rules (needs Java for the emulator).
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, Timestamp } from 'firebase/firestore';

let env;
const OWNER = 'owner@example.com';
const STAFF = 'staff@example.com';
const STRANGER = 'stranger@example.com';

const ctx = (email) => env.authenticatedContext(email, { email, email_verified: true }).firestore();
const order = (by, extra = {}) => ({
  type: 'Dine-in', table: 'T1', items: [{ name: 'Tea', price: 15, qty: 2 }], total: 30, payment: 'UPI',
  status: 'PREPARING', acknowledged: false, createdAt: Timestamp.now(), createdBy: by, ...extra
});

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'spaceq-pos-test',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') }
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    await setDoc(doc(db, 'staff', OWNER), { role: 'owner' });
    await setDoc(doc(db, 'staff', STAFF), { role: 'staff' });
    await setDoc(doc(db, 'orders', 'Q1-001'), order(STAFF));
    await setDoc(doc(db, 'menu', 'm1'), { name: 'Tea', price: 15 });
    await setDoc(doc(db, 'counters', 'd1'), { seq: 5 });
  });
});

test('signed-out users can read nothing', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(db, 'orders', 'Q1-001')));
  await assertFails(getDoc(doc(db, 'menu', 'm1')));
});

test('non-staff Google users are blocked', async () => {
  const db = ctx(STRANGER);
  await assertFails(getDoc(doc(db, 'orders', 'Q1-001')));
  await assertFails(setDoc(doc(db, 'orders', 'Q1-002'), order(STRANGER)));
});

test('staff can read only their own staff record', async () => {
  await assertSucceeds(getDoc(doc(ctx(STAFF), 'staff', STAFF)));
  await assertFails(getDoc(doc(ctx(STAFF), 'staff', OWNER)));
  await assertFails(setDoc(doc(ctx(OWNER), 'staff', STRANGER), { role: 'owner' }));
});

test('staff can create a valid order', async () => {
  await assertSucceeds(setDoc(doc(ctx(STAFF), 'orders', 'Q1-002'), order(STAFF)));
});

test('orders must be valid and attributed to the creator', async () => {
  const db = ctx(STAFF);
  await assertFails(setDoc(doc(db, 'orders', 'Q1-003'), order(OWNER)));                 // wrong createdBy
  await assertFails(setDoc(doc(db, 'orders', 'Q1-004'), order(STAFF, { total: -5 })));  // negative total
  await assertFails(setDoc(doc(db, 'orders', 'Q1-005'), order(STAFF, { items: [] })));  // no items
  await assertFails(setDoc(doc(db, 'orders', 'Q1-006'), order(STAFF, { status: 'READY' })));
  await assertFails(setDoc(doc(db, 'orders', 'Q1-007'), order(STAFF, { hacked: true })));
});

test('staff can change order status but not amounts', async () => {
  const db = ctx(STAFF);
  const meta = { updatedAt: Timestamp.now(), updatedBy: STAFF };
  await assertSucceeds(updateDoc(doc(db, 'orders', 'Q1-001'), { status: 'READY', ...meta }));
  await assertFails(updateDoc(doc(db, 'orders', 'Q1-001'), { total: 0, ...meta }));
  await assertFails(updateDoc(doc(db, 'orders', 'Q1-001'), { status: 'FREE', ...meta }));
});

test('bills can never be deleted', async () => {
  await assertFails(deleteDoc(doc(ctx(OWNER), 'orders', 'Q1-001')));
});

test('only owners manage the menu and settings', async () => {
  await assertFails(setDoc(doc(ctx(STAFF), 'menu', 'm2'), { name: 'Coffee', price: 25 }));
  await assertSucceeds(setDoc(doc(ctx(OWNER), 'menu', 'm2'), { name: 'Coffee', price: 25 }));
  await assertFails(setDoc(doc(ctx(OWNER), 'menu', 'm3'), { name: 'Bad', price: -1 }));
  await assertFails(deleteDoc(doc(ctx(STAFF), 'menu', 'm1')));
  await assertSucceeds(deleteDoc(doc(ctx(OWNER), 'menu', 'm1')));
  await assertFails(setDoc(doc(ctx(STAFF), 'settings', 'store'), { name: 'X' }));
  await assertSucceeds(setDoc(doc(ctx(OWNER), 'settings', 'store'), { name: 'SpaceQ Cafe' }));
});

test('order counter only moves up by one', async () => {
  const db = ctx(STAFF);
  await assertSucceeds(setDoc(doc(db, 'counters', 'd2'), { seq: 1 }));
  await assertFails(setDoc(doc(db, 'counters', 'd3'), { seq: 50 }));
  await assertSucceeds(setDoc(doc(db, 'counters', 'd1'), { seq: 6 }));
  await assertFails(setDoc(doc(db, 'counters', 'd1'), { seq: 2 }));
});
