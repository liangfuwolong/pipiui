import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveChunks, parseModelJson, validateAgentResult, mergeCrResults } from '../worker/server-agent-worker.mjs'

test('server worker chunks archives within the control-server limit and preserves content',()=>{
 const value={text:'中'.repeat(100000)};const chunks=archiveChunks(value)
 assert.ok(chunks.length>1);assert.ok(chunks.every(chunk=>chunk.length<=65536))
 assert.deepEqual(JSON.parse(Buffer.concat(chunks.map(chunk=>Buffer.from(chunk,'base64'))).toString()),value)
})

test('server worker parses fenced JSON and enforces agent result contracts',()=>{
 const cr=parseModelJson('```json\n{"reportType":"code_review","findings":[],"unverified":[]}\n```')
 assert.equal(validateAgentResult('team-cr-sql-performance',cr),cr)
 assert.throws(()=>validateAgentResult('team-cr-sql-performance',{reportType:'knowledge_index'}),/code_review/)
 const knowledge={reportType:'knowledge_index',statistics:{added:1},unverified:[]}
 assert.equal(validateAgentResult('team-project-knowledge-indexer',knowledge),knowledge)
 const answer={answer:'需要主管审批。',confidence:'high',citations:[{source:'需求-1',line:12}],unknowns:[]}
 assert.equal(validateAgentResult('team-project-knowledge-indexer',answer,'knowledge_qa'),answer)
 assert.throws(()=>validateAgentResult('team-project-knowledge-indexer',{answer:'缺少引用'},'knowledge_qa'),/answer\/citations\/unknowns/)
})
test('chunked CR merge preserves version evidence and deduplicates findings',()=>{
 const result=mergeCrResults([{reportType:'code_review',verdict:'passed',versionVerified:true,scope:['a'],findings:[],rechecks:[],unverified:[],summary:'a'},{reportType:'code_review',verdict:'changes_requested',versionVerified:true,scope:['b'],findings:[{title:'慢 SQL',file:'a.xml',line:2}],rechecks:[],unverified:['未连数据库'],summary:'b'},{reportType:'code_review',verdict:'changes_requested',versionVerified:true,scope:['b'],findings:[{title:'慢 SQL',file:'a.xml',line:2}],rechecks:[],unverified:['未连数据库'],summary:'c'}])
 assert.equal(result.versionVerified,true)
 assert.equal(result.verdict,'changes_requested')
 assert.equal(result.findings.length,1)
 assert.deepEqual(result.scope,['a','b'])
})
