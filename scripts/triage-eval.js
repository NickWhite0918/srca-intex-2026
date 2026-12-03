#!/usr/bin/env node
// Measures AI triage accuracy on the labeled evaluation inquiries (scripts/triage-eval-cases.json).
// Usage: node scripts/triage-eval.js            prints a summary and every miss
//        node scripts/triage-eval.js --json     prints the results as JSON (used by the tests)
// Type and focus area are scored on genuine inquiries only: once something is spam, its type doesn't matter.
// The owner suggestion depends on who is on staff, so it is checked by the integration tests instead.
const path = require('node:path');
const { classify, MODEL_VERSION } = require('../src/triage');
const { cases } = require(path.join(__dirname, 'triage-eval-cases.json'));

function evaluate() {
  const fields = { type: { right: 0, total: 0 }, pillar: { right: 0, total: 0 }, value: { right: 0, total: 0 }, spam: { right: 0, total: 0 } };
  const misses = [];
  const spamCounts = { caught: 0, missed: 0, falseAlarms: 0 };
  for (const c of cases) {
    const f = c.form;
    const got = classify({ type: f.type, message: f.message, pillars: f.pillars || [], organization: f.organization || '', program: f.program || '', giving: f.giving || '', support: f.support || [] });
    for (const field of Object.keys(fields)) {
      if ((field === 'type' || field === 'pillar') && c.expected.spam) continue;
      fields[field].total++;
      if (got[field] === c.expected[field]) fields[field].right++;
      else misses.push({ id: c.id, field, expected: c.expected[field], got: got[field], message: f.message.slice(0, 90) });
    }
    if (c.expected.spam && got.spam) spamCounts.caught++;
    if (c.expected.spam && !got.spam) spamCounts.missed++;
    if (!c.expected.spam && got.spam) spamCounts.falseAlarms++;
  }
  const accuracy = Object.fromEntries(Object.entries(fields).map(([k, { right, total }]) => [k, { right, total, percent: Math.round((right / total) * 1000) / 10 }]));
  return { model: MODEL_VERSION, cases: cases.length, accuracy, spam: spamCounts, misses };
}

if (require.main === module) {
  const result = evaluate();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(result, null, 2)); return; }
  console.log(`AI triage evaluation · model ${result.model} · ${result.cases} inquiries\n`);
  for (const [field, a] of Object.entries(result.accuracy)) console.log(`${field.padEnd(7)} ${String(a.percent).padStart(5)}%  (${a.right}/${a.total})`);
  console.log(`\nSpam: ${result.spam.caught} caught, ${result.spam.missed} missed, ${result.spam.falseAlarms} genuine inquiries wrongly flagged`);
  if (result.misses.length) { console.log('\nMisses:'); for (const m of result.misses) console.log(`  #${m.id} ${m.field}: expected ${m.expected}, got ${m.got} · "${m.message}…"`); }
}
module.exports = { evaluate };
