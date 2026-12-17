#!/bin/sh
set -eu
cd /opt/pipiui
docker compose exec -T control node --input-type=module -e '
 const base="http://127.0.0.1:8210/api/portfolio-board";
 const headers={authorization:`Bearer ${process.env.CONTROL_TOKEN}`};
 for(const kind of ["workflow","task"]){
  const response=await fetch(`${base}?kind=${kind}`,{headers});
  const body=await response.json();
  console.log(JSON.stringify({kind,httpStatus:response.status,projectCount:body.projects?.length,projects:body.projects?.map(p=>({id:p.projectId,workflows:p.workflows,tasks:p.tasks})),items:body.items?.length,nextPage:Boolean(body.nextCursor),error:body.error}));
  if(!response.ok)process.exitCode=1;
 }
 const all=await fetch(`${base}?kind=workflow&includeTest=true`,{headers});
 const allData=await all.json();
 console.log(JSON.stringify({includeTest:true,httpStatus:all.status,projectCount:allData.projects?.length,error:allData.error}));
 if(!all.ok)process.exitCode=1;
'
