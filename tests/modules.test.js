const a = require('assert'), L = require('../modules.js'), HR = require('../hr.js'), E = require('../engine.js'); let n = 0, bad = 0;
const t = (m, f) => { try { f(); n++; console.log('ok   ' + m); } catch (e) { bad++; console.log('FAIL ' + m + ' ' + e.message); process.exitCode = 1; } };
const P = o => Object.assign({ id: 'P1', empNo: 'E1', type: 'FINE', violation: 'Late', discoveredDate: '2026-12-01', days: 2, month: '2026-12' }, o);
t('penalty: 5 days a month, 30 days, written notice and statement', () => {
  a.deepStrictEqual(L.penaltyProblems(P(), [], [], false), []); a.ok(/5 days/.test(L.penaltyProblems(P({ days: 6 }), [], [])[0]));
  a.ok(/already has 4/.test(L.penaltyProblems(P(), [P({ id: 'P2', days: 4, status: 'Approved' })], [])[0])); a.deepStrictEqual(L.penaltyProblems(P(), [P({ id: 'P2', days: 4, status: 'Cancelled' })], []), []);
  a.ok(/locked/.test(L.penaltyProblems(P(), [], ['2026-12'])[0])); a.strictEqual(L.penaltyProblems(P(), [], [], true).length, 2);
  a.deepStrictEqual(L.penaltyProblems(P({ notifiedDate: '2026-12-31', statement: 'x' }), [], [], true), []); a.ok(/30 days/.test(L.penaltyProblems(P({ notifiedDate: '2027-01-01', statement: 'x' }), [], [], true)[0]));
});
const emp = { empNo: 'E1', nameEn: 'Test', status: 'Active', saudi: false, hr: { hireDate: '2020-01-01', basic: 2400, housing: 600 } };
t('approved fines reach payroll and the journal stays balanced', () => {
  const run = HR.payroll([emp], '2026-12-01', { penalties: [P({ status: 'Approved' }), P({ id: 'P3', type: 'SUSPEND', days: 1, status: 'Approved' }), P({ id: 'P4', status: 'Open' })] }), l = run.lines[0];
  a.strictEqual(l.fine, 200); a.strictEqual(l.absence, 100); a.strictEqual(l.net, 2700); const j = HR.payrollJournal(run); a.ok(j.balanced); a.strictEqual(j.entries[0].lines.find(x => x.accountKey === 'fines').credit, 200);
  a.strictEqual(HR.payroll([emp], '2026-12-01', { penalties: [P({ days: 4, status: 'Approved' }), P({ id: 'P5', days: 4, status: 'Approved' })] }).lines[0].fine, 500); a.strictEqual(HR.payroll([emp], '2026-12-01', {}).lines[0].net, 3000);
});
const C = o => Object.assign({ id: 'EX-1', empNo: 'E1', category: 'Fuel', amount: 115, vat: 15, date: '2026-11-28', costCentre: 'X', status: 'Paid', approvedDate: '2026-11-30', paidDate: '2026-12-02' }, o);
t('claims: expense on approval, bank on payment, balanced, by cost centre', () => {
  const A = E.DEFAULT_SETTINGS.accounts, n1 = L.claimsJournal([C()], '2026-11-01', A), d = L.claimsJournal([C()], '2026-12-01', A); a.ok(n1.balanced && d.balanced); a.strictEqual(n1.entries.length, 1); a.strictEqual(n1.entries[0].lines[0].debit, 100); a.strictEqual(n1.entries[0].lines[0].account, 'Fuel Expense');
  a.strictEqual(d.entries[0].lines[1].account, A.bank); a.ok(d.entries[0].lines.every(l => l.cls === 'X')); a.strictEqual(L.claimsJournal([C({ status: 'Submitted' })], '2026-11-01', A).entries.length, 0);
});
t('claims: VAT limit, future date and repeated receipt', () => { a.strictEqual(L.claimProblems(C(), '2026-12-23').length, 0); a.strictEqual(L.claimProblems(C({ vat: 30 }), '2026-12-23').length, 1); a.strictEqual(L.claimProblems(C({ date: '2027-01-01' }), '2026-12-23').length, 1); a.ok(L.sameReceipt(C({ id: 'EX-2' }), [C()])); a.ok(!L.sameReceipt(C(), [C()])); });
t('leaving clearance is held by custody, loans and claims', () => { const j = { type: 'OFFBOARD', done: {} }, g = (c, k) => L.journeyTasks(j, Object.assign({ emp, today: '2026-12-23', openCustody: 0, loanBalance: 0, openClaims: 0 }, c)).list.find(x => x.k === k).state; a.strictEqual(g({}, 'custody'), 'DONE'); a.strictEqual(g({ openCustody: 1 }, 'custody'), 'OPEN'); a.strictEqual(g({ loanBalance: 5 }, 'loans'), 'OPEN'); a.strictEqual(g({}, 'settle'), 'OPEN'); });
t('joining steps tick from records and skip Iqama steps for Saudis', () => { const x = L.journeyTasks({ type: 'ONBOARD', done: { induction: 'NA' } }, { emp: Object.assign({}, emp, { saudi: true, costCentre: 'X' }), today: '2026-12-23' }); a.ok(!x.list.some(q => q.k === 'transfer')); a.strictEqual(x.list.find(q => q.k === 'cc').state, 'DONE'); a.strictEqual(x.ok, 2); });
t('reviews: score, probation decision and 180 days', () => { a.strictEqual(L.reviewScore({ quality: 5, output: 4 }), 4.5); a.strictEqual(L.reviewProblems({ empNo: 'E1', dueDate: '2026-12-01', type: 'Probation', scores: {} }, '2026-09-01', true).length, 2); const v = { empNo: 'E1', dueDate: '2026-12-01', type: 'Probation', decision: 'Extend' }; a.strictEqual(L.reviewProblems(Object.assign({ extendTo: '2026-06-29' }, v), '2026-01-01', false).length, 0); a.strictEqual(L.reviewProblems(Object.assign({ extendTo: '2026-06-30' }, v), '2026-01-01', false).length, 1); });
t('documents and change log', () => { a.strictEqual(L.docState({ expiry: '2026-12-22' }, '2026-12-23')[0], 'Expired'); a.strictEqual(L.docState({ expiry: '2027-02-21' }, '2026-12-23')[0], 'Expiring'); a.strictEqual(L.docState({}, '2026-12-23')[0], 'No expiry'); a.deepStrictEqual(L.changes({ a: 1, hr: { b: 2 }, updatedAt: 1 }, { a: 1, hr: { b: 3 }, updatedAt: 2 }), [['hr.b', 2, 3]]); });
console.log(`\n${n} passed, ${bad} failed`);
