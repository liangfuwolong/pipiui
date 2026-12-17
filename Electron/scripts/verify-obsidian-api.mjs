const base='http://127.0.0.1:8210/api/'
const headers={Authorization:`Bearer ${process.env.CONTROL_TOKEN}`}
const projectId='primate-purchase'
const listResponse=await fetch(`${base}vault?projectId=${projectId}`,{headers})
const list=await listResponse.json()
if(!listResponse.ok||!Array.isArray(list)||!list.some(note=>note.path==='首页.md'))throw Error(`Vault list failed: ${JSON.stringify(list).slice(0,500)}`)
const readResponse=await fetch(`${base}vault/note?${new URLSearchParams({projectId,path:'首页.md'})}`,{headers})
const home=await readResponse.json()
if(!readResponse.ok||!home.content?.includes('业务系统'))throw Error(`Vault read failed: ${JSON.stringify(home).slice(0,500)}`)
const searchResponse=await fetch(`${base}project-context/search?${new URLSearchParams({projectId,query:'采购'})}`,{headers})
const search=await searchResponse.json()
if(!searchResponse.ok||!Array.isArray(search.matches))throw Error(`Knowledge search failed: ${JSON.stringify(search).slice(0,500)}`)
console.log(JSON.stringify({ok:true,notes:list.length,editable:list.filter(note=>note.editable).length,systems:list.filter(note=>note.path.startsWith('业务系统/')).length,requirements:list.filter(note=>note.path.startsWith('需求/')).length,matches:search.matches.length}))
