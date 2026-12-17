import test from 'node:test'
import assert from 'node:assert/strict'
import {chunkIndexText} from '../src/git-sources.mjs'
import {validateContextIndex} from '../src/shared-context.mjs'

test('long minified lines are indexed in valid chunks with their original line numbers',()=>{
 const text=`header\n${'a'.repeat(29157)}\nfooter`
 const entries=chunkIndexText(text,'_sdk.global.js')
 assert(entries.length>8)
 assert(entries.every(entry=>entry.text.length<=3500&&entry.sha256.length===64&&entry.line>=1))
 assert.equal(entries.filter(entry=>entry.line===2).map(entry=>entry.text).join(''),'a'.repeat(29157))
 assert.doesNotThrow(()=>validateContextIndex({sources:[{path:'_sdk.global.js'}],entries,warnings:[],skipped:[]}))
})
