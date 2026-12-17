#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module <<'JS'
const url='http://127.0.0.1:8210/api/portfolio-board?kind=workflow'
const response=await fetch(url,{headers:{authorization:`Bearer ${process.env.CONTROL_TOKEN}`}})
const data=await response.json()
const grouped=(data.items||[]).filter(item=>item.workPackages?.length>1)
console.log(JSON.stringify({status:response.status,total:data.items?.length,grouped:grouped.map(item=>({requirementId:item.requirementId,systems:item.workPackages.map(p=>p.systemName),stages:item.workPackages.map(p=>p.stage)}))}))
if(!response.ok)process.exitCode=1
JS
