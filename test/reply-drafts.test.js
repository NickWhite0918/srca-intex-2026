const {test}=require('node:test'),assert=require('node:assert/strict');
const {redact}=require('../src/reply-drafts');
test('reply summaries redact contact identifiers without treating names as patterns',()=>{
  assert.equal(redact('A+B from Example asks; email person@example.test.', ['A+B','Example']), '[contact] from [contact] asks; email [email].');
  assert.equal(redact('Reach me at +677 555 0199 or -9.43120, 159.95540.'), 'Reach me at [phone] or [location].');
});
