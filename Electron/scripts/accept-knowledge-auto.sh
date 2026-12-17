#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module -e '
  const base="http://127.0.0.1:8210/api";
  const headers={authorization:`Bearer ${process.env.CONTROL_TOKEN}`,"content-type":"application/json"};
  const path="笔记/知识库自动提交与巡检.md";
  const url=`${base}/vault/note?projectId=primate-purchase&path=${encodeURIComponent(path)}`;
  const current=await fetch(url,{headers});
  const old=current.ok?await current.json():null;
  const content="# 知识库自动提交与巡检\n\n采购项目 Vault 由中央服务器保存。代码仓库的 Markdown 每晚北京时间 02:30 后扫描；Vault 每 10 分钟检查并将已保存的安全文档增量提交到 Codeup knowledge 仓库。\n\n疑似包含凭据的文档跳过并在同步记录中标明。每次有新提交，团队知识库 Agent 接收巡检任务，核对资料来源、关联与索引质量；Git 同步本身由确定性服务执行。需求、任务和审批仍以中央数据库为准。\n";
  const saved=await fetch(url,{method:"POST",headers,body:JSON.stringify({path,content,sha256:old?.sha256||""})});
  if(!saved.ok)throw Error(`笔记保存 HTTP ${saved.status}: ${JSON.stringify(await saved.json())}`);
  const sync=await fetch(`${base}/knowledge-git/sync?projectId=primate-purchase`,{method:"POST",headers,body:"{}"});
  const result=await sync.json();
  console.log(JSON.stringify({httpStatus:sync.status,status:result.status,commit:result.commit,changedFiles:result.changedFiles,agentTaskId:result.agentTaskId,agentTaskError:result.agentTaskError}));
  if(!sync.ok||result.status!=="completed"||!result.agentTaskId)process.exitCode=1;
'
