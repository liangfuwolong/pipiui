#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module -e '
  const base="http://127.0.0.1:8210/api";
  const headers={authorization:`Bearer ${process.env.CONTROL_TOKEN}`};
  const paths=["knowledge-graph?projectId=primate-purchase","team-notes/workload?projectId=primate-purchase&date=2026-12-16","team-notes?projectId=primate-purchase&kind=standup","knowledge-git/runs?projectId=primate-purchase"];
  for(const path of paths){
    const response=await fetch(`${base}/${path}`,{headers});
    const data=await response.json();
    console.log(JSON.stringify({path:path.split("?")[0],status:response.status,nodes:data.nodes?.length,agents:data.agents?.length,items:Array.isArray(data)?data.length:undefined,runs:data.runs?.length,error:data.error}));
    if(!response.ok)process.exitCode=1;
  }
'
