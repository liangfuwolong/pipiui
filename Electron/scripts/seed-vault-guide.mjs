const projectId='primate-purchase'
const path='笔记/知识库使用说明.md'
const content=`---
type: "team-note"
project: "${projectId}"
---

# 知识库使用说明

本项目知识库保存在中央服务器，团队成员通过网页「项目知识库 → 知识文档」查看和维护，无需安装 Obsidian。

- [[首页]] 汇总业务系统和需求。
- 「业务系统」「需求」「仓库」目录由中央档案自动生成；修改请回到对应业务页面。
- 「笔记」目录用于团队维护业务规则、术语、架构和验收经验。保存后，知识 Agent 可以检索笔记内容。
- 代码原文保留在中央代码索引中；Vault 记录仓库、分支、提交和索引状态，避免复制整仓代码。

编辑笔记时如提示版本冲突，请刷新后合并他人的改动。
`
const response=await fetch('http://127.0.0.1:8210/api/vault/note',{method:'POST',headers:{Authorization:`Bearer ${process.env.CONTROL_TOKEN}`,'Content-Type':'application/json'},body:JSON.stringify({projectId,path,content,sha256:''})})
const result=await response.json()
if(!response.ok)throw Error(JSON.stringify(result))
const searchResponse=await fetch(`http://127.0.0.1:8210/api/project-context/search?${new URLSearchParams({projectId,query:'无需安装 Obsidian'})}`,{headers:{Authorization:`Bearer ${process.env.CONTROL_TOKEN}`}})
const search=await searchResponse.json()
if(!searchResponse.ok||!search.matches?.some(item=>item.kind==='vault-note'&&item.source===path))throw Error('保存后检索未命中团队笔记')
console.log(JSON.stringify({ok:true,path,sha256:result.sha256,searchable:true}))
