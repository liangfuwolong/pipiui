#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module -e '
  const response=await fetch("http://127.0.0.1:8210/api/knowledge-git/sync?projectId=primate-purchase",{
    method:"POST",headers:{authorization:`Bearer ${process.env.CONTROL_TOKEN}`,"content-type":"application/json"},body:"{}"
  });
  const result=await response.json();
  console.log(JSON.stringify({httpStatus:response.status,result}));
  if(!response.ok)process.exitCode=1;
'
