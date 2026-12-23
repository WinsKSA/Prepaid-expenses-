// fictional numbers only
const a = require('assert'), O = require('../ocr.js'); let n = 0; const t = (m, f) => { f(); n++; console.log('ok   ' + m); };
const mkId = p => { for (let d = 0; d < 10; d++) if (O.validId(p + d)) return p + d; }, ID = mkId('200000001'), ID2 = mkId('211111112');
const AR = `وزارة الموارد البشرية\nرقم الفاتورة: ١٢٣٤٥٦٧٨٩٠١٢\nتاريخ الإصدار 2026/12/20\nتاريخ الاستحقاق 2027/01/20\nرقم الإقامة ${ID}\nالمبلغ الإجمالي ٩٬٧٠٠٫٠٠ ريال\nجوال 0500000000`;
const want = { no: '123456789012', amount: 9700, date: '2026-12-20', id: ID };
t('reads an Arabic invoice: number, total, issue date, Iqama', () => { const f = O.parse(AR); a.strictEqual(f.no, '123456789012'); a.strictEqual(f.amount, 9700); a.strictEqual(f.date, '2026-12-20'); a.deepStrictEqual(f.ids, [ID]); a.strictEqual(O.match(f, want).status, 'matched'); });
t('reads an English invoice with values under the labels', () => { const f = O.parse(`SADAD Bill Number\n88812345678\nInvoice Date\n20/12/2026\nVAT 15.00\nTotal Amount\nSAR 100.00`); a.strictEqual(f.no, '88812345678'); a.strictEqual(f.amount, 100); a.strictEqual(f.date, '2026-12-20'); });
t('reports a wrong amount, wrong number and another person', () => { const f = O.parse(AR); a.deepStrictEqual(O.match(f, { no: '999999999999', amount: 100, id: ID2 }).blocking, ['no', 'amount', 'id']); });
t('one digit different is "check", not "matched"', () => { const m = O.match(O.parse(AR), Object.assign({}, want, { no: '123456789013' })); a.strictEqual(m.fields.no, 'near'); a.strictEqual(m.status, 'partial'); });
t('group invoice: the line amount is found but the total is larger', () => { const f = O.parse(`رقم الفاتورة 123456789\nموظف 9,700.00\nموظف 9,700.00\nالإجمالي 19,400.00`); a.strictEqual(f.amount, 19400); a.strictEqual(O.match(f, { amount: 9700 }).fields.amount, 'part'); });
t('phone, VAT and ID numbers are never taken as the invoice number', () => a.strictEqual(O.parse(`0500000000 300000000000003 ${ID}`).no, ''));
t('a missed total is never replaced by the figure of another line', () => { const f = O.parse(`رقم الفاتورة 123456789012\nالمقابل المالي 9,600.00\nرسوم رخصة العمل 100.00\nالمبلغ الإجمالي ريال`); a.notStrictEqual(f.amount, 100); a.strictEqual(O.match(f, { no: '123456789012', amount: 9700 }).status, 'partial'); });
t('Hijri dates convert', () => { a.strictEqual(O.fromHijri(1448, 7, 14), new Date(Date.UTC(2026, 11, 23)).toISOString().slice(0, 10)); });
t('an unreadable file is never called matched', () => a.strictEqual(O.match(O.parse(''), want).status, 'unread'));
console.log(`\n${n} passed, 0 failed`);
