const test=require('node:test');const assert=require('node:assert/strict');const {escapeHtml,sha256,randomToken}=require('../src/utils/security');
test('HTML escaping prevents markup injection',()=>assert.equal(escapeHtml('<script>'), '&lt;script&gt;'));
test('SHA-256 is stable and 64 hex characters',()=>assert.match(sha256('sim-pkl'),/^[a-f0-9]{64}$/));
test('random token has requested byte length',()=>assert.equal(randomToken(16).length,32));
