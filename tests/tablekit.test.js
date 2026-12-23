const a = require('assert'), T = require('../tablekit.js'); let n = 0; const t = (m, f) => { f(); n++; console.log('ok   ' + m); };
t('Arabic spelling variants, diacritics and digits match', () => { a.ok(T.matches('أحمد فاطِمة', 'احمد فاطمه')); a.ok(T.matches('EMP-0012', 'emp-٠٠١٢')); a.ok(T.matches('Ali Hassan Cook', 'cook ali')); a.ok(!T.matches('Ali Hassan', 'ali omar')); });
t('Filter columns: categories yes; dates, numbers and unique names no', () => { a.deepStrictEqual(T.facet(['B', 'A', 'A', '—']), ['A', 'B']); a.strictEqual(T.facet(['1 Jan 2027', '2 Jan 2027', '1 Jan 2027']), null); a.strictEqual(T.facet(['10', '20', '10']), null); a.strictEqual(T.facet('abcdefghij'.split('')), null); a.strictEqual(T.facet(['A', 'A']), null); });
t('Money parsing for filtered totals', () => { a.strictEqual(T.num('1,234.50'), 1234.5); a.strictEqual(T.num('(20.00)'), -20); a.strictEqual(T.num('Total'), null); });
t('Wrong keyboard language still finds the record', () => { a.strictEqual(T.swapKeys('اخص'), 'how'); a.ok(T.matches('Ahmed Ali', 'شاةثي')); a.ok(T.matches('محمد علي', 'lpl]')); });
console.log(`\n${n} passed, 0 failed`);
