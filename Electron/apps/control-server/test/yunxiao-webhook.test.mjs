import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeYunxiaoEvent,redactWebhookPayload,webhookSecret} from '../src/yunxiao-webhook.mjs'

test('normalizes Yunxiao/GitLab-style merge request payloads',()=>{
 const event=normalizeYunxiaoEvent({'x-codeup-event':'Merge Request Hook'},{object_kind:'merge_request',project:{path_with_namespace:'team/repo'},object_attributes:{iid:12,action:'update',source:{sha:'abc'},target:{sha:'def'},last_commit:{id:'head'}}})
 assert.deepEqual(event,{eventType:'Merge Request Hook',repository:'team/repo',repositoryUrl:undefined,mergeRequestId:'12',sourceSha:'head',targetSha:'def',action:'update',ref:undefined,sourceBranch:undefined,targetBranch:undefined,title:undefined,webUrl:undefined,author:undefined})
})

test('supports common Codeup token headers and redacts nested secrets',()=>{
 assert.equal(webhookSecret({'x-codeup-token':'value'}),'value')
 assert.equal(webhookSecret({authorization:'Bearer fallback'}),'fallback')
 const value=redactWebhookPayload({repository:'demo',token:'secret',nested:{password:'secret',text:'ok'}})
 assert.deepEqual(value,{repository:'demo',token:'[REDACTED]',nested:{password:'[REDACTED]',text:'ok'}})
})
