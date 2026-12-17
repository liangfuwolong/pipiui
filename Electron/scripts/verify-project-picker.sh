#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module <<'JS'
const response=await fetch('http://127.0.0.1:8210/api/projects',{headers:{authorization:`Bearer ${process.env.CONTROL_TOKEN}`}})
const data=await response.json()
console.log(JSON.stringify({status:response.status,projects:data.projects}))
if(!response.ok||!Array.isArray(data.projects)||!data.projects.includes('primate-purchase'))process.exitCode=1
JS
