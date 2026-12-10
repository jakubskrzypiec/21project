'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const automail = require('../src/services/automail');

test('mail z filmikiem ma film, realizacje, stronę i podpis', () => {
  const { subject, body } = automail.tresc('https://youtu.be/abc');
  assert.match(subject, /film/);
  assert.ok(body.startsWith('Dzień dobry,'));
  assert.ok(body.includes('https://youtu.be/abc'));
  for (const [, url] of automail.REALIZACJE) assert.ok(body.includes(url));
  assert.ok(body.includes('https://21project.pl'));
  assert.ok(body.includes('Pozdrawiam'));
  assert.ok(!/na co dzień/i.test(body));
});
