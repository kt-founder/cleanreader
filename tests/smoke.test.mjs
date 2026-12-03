import {test} from 'node:test';
import assert from 'node:assert/strict';
const base=process.env.BASE_URL || 'http://127.0.0.1:3000';
test('health',async()=>{const r=await fetch(base+'/api/health');assert.equal(r.status,200);assert.equal((await r.json()).status,'ok');});
test('home',async()=>{const r=await fetch(base);assert.equal(r.status,200);assert.match(await r.text(),/CleanReader/);});
test('reject private URL',async()=>{const r=await fetch(base+'/api/reader?url='+encodeURIComponent('https://127.0.0.1/'));assert.ok([400,403,502].includes(r.status));});
