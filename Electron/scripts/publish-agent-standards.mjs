import {readFile} from 'node:fs/promises'
const token=(await readFile('D:/pipiui/.pi/control-token.txt','utf8')).trim()
const request=async(path,input)=>{const response=await fetch(`http://47.110.232.14:8210/api/${path}`,{method:input?'POST':'GET',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},...(input?{body:JSON.stringify(input)}:{})}); if(!response.ok)throw new Error(`HTTP ${response.status}`);return response.json()}
const files={product:'产品评估规范.md',development:'研发分析规范.md',cr:'代码审查规范.md',test:'测试分析规范.md'}
const labels={product:['采购产品 Agent','评估采购需求、可行性、研发投入、影响面和验收标准'],development:['采购研发 Agent','分析研发方案、改动范围、实现步骤与验证计划'],cr:['采购代码审查 Agent','审查需求一致性、代码质量、安全性、回归风险和测试覆盖'],test:['采购测试 Agent','制定测试用例、覆盖范围、预期结果和人工验收建议']}
const bindings=await request('workflow-bindings?projectId=primate-purchase')
const agents=await request('agents')
for(const binding of bindings)for(const [role,name] of Object.entries(files)){
 const agent=agents.find(a=>a.id===binding.agents[role]); if(!agent)throw new Error('缺少绑定角色')
 if(agent.executionStandard){
   const [name,description]=labels[role]
   if(agent.name!==name || agent.description!==description) Object.assign(agent,await request('agents',{...agent,name,description}))
   console.log(JSON.stringify({role,existing:true,version:agent.version}));continue
 }
 const text=await readFile(`D:/pipiui/交付/Agent执行规范/${name}`,'utf8')
 const saved=await request('agents',{...agent,executionStandard:{name,text}})
 Object.assign(agent,saved)
 console.log(JSON.stringify({role,name,version:saved.executionStandard.version,sha256:saved.executionStandard.sha256}))
}
