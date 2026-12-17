export async function validateAgentOwner(input, listMembers) {
 if(typeof input.ownerId!=='string'||!input.ownerId.trim())throw Error('请选择 Agent 负责人；本地草稿可暂不指定，注册或同步中央时必须选择团队成员')
 if(!Array.isArray(input.projectScopes)||input.projectScopes.length>20||input.projectScopes.some(id=>typeof id!=='string'||!id.trim())||(!input.teamWide&&!input.projectScopes.length))throw Error('Agent 项目范围无效')
 let owner
 owner=(await listMembers(input.projectScopes[0] || '')).find(member=>member.id===input.ownerId && member.active)
 if(!owner)throw Error('负责人必须是有效团队成员，请刷新成员列表')
 return {...input,ownerId:owner.id,ownerName:owner.name}
}
