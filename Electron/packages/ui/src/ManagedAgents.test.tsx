// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { PipiHostAPI } from '@pipi/host-api'
import { ManagedAgents } from './ManagedAgents'

afterEach(cleanup)
it('imports a prompt file into the editable definition without publishing it',async()=>{
  const host=setup();fireEvent.click(screen.getByText('+ 创建本地 Agent'))
  const file={name:'产品提示词.md',size:40,text:async()=>'按项目资料评估需求，引用依据。'}
  fireEvent.change(screen.getByLabelText('导入职责提示词（MD/TXT，最大 128 KB）'),{target:{files:[file]}})
  await waitFor(()=>expect(screen.getByLabelText('职责提示词')).toHaveProperty('value','按项目资料评估需求，引用依据。'))
  expect(host.saveManagedAgent).not.toHaveBeenCalled()
})
it('allows choosing a directory without an existing project or chat', async () => {
  const host = {
    pickProjectDirectory: vi.fn().mockResolvedValue('D:/example'),
    addProject: vi.fn().mockResolvedValue({ id: 'example', name: '示例', path: 'D:/example' }),
    listManagedAgents: vi.fn().mockResolvedValue([]),
    saveManagedAgent: vi.fn(),
  }
  render(<ManagedAgents host={host as unknown as PipiHostAPI} project={{ id: '', name: '', path: '' }} />)
  expect(host.listManagedAgents).not.toHaveBeenCalled()
  expect(screen.getByText('+ 创建本地 Agent')).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByText('选择工作目录'))
  await waitFor(() => expect(host.listManagedAgents).toHaveBeenCalledWith('example', 'local'))
  expect(screen.getByText('+ 创建本地 Agent')).toHaveProperty('disabled', false)
})
function setup() {
  const host = {
    listAgentMembers: vi.fn().mockResolvedValue([{id:'member',name:'张工',username:'zhang',active:true}]),
    pickProjectDirectory: vi.fn().mockResolvedValue('D:/purchase'),
    addProject: vi.fn().mockResolvedValue({ id: 'purchase', path: 'D:/purchase', name: '采购' }),
    listManagedAgents: vi.fn().mockResolvedValue([]),
    saveManagedAgent: vi.fn().mockImplementation(async (_id, agent) => ({ ...agent, id: 'a', version: 1 })),
  }
  render(<ManagedAgents host={host as unknown as PipiHostAPI} project={{ id: 'p', name: '项目', path: 'D:/p' }} />)
  return host
}
function fill() {
  fireEvent.click(screen.getByText('+ 创建本地 Agent'))
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '采购审查' } })
  fireEvent.change(screen.getByLabelText('调用名称'), { target: { value: 'purchase-review' } })
  fireEvent.change(screen.getByLabelText('角色'), { target: { value: 'review' } })
}
it('saves a local definition in the selected directory without registering centrally', async () => {
  const host = setup()
  fireEvent.click(screen.getByText('选择工作目录'))
  await waitFor(() => expect(screen.getByLabelText('本地工作目录')).toHaveProperty('value', 'D:/purchase'))
  fill()
  fireEvent.click(screen.getByText('保存到本地'))
  await waitFor(() => expect(host.saveManagedAgent).toHaveBeenCalledWith('purchase', expect.objectContaining({ name: '采购审查', role: 'review', projectScopes: ['purchase'] }), 'local'))
  expect(await screen.findByText('已保存到本地；中央配置未变更。')).toBeTruthy()
})
it('explicitly registers and keeps the form recoverable after a server failure', async () => {
  const host = setup()
  host.saveManagedAgent.mockRejectedValueOnce(new Error('服务器暂不可用，草稿已保存'))
  fill()
  await screen.findByRole('option',{name:'张工（zhang）'});fireEvent.change(screen.getByLabelText('负责人'),{target:{value:'member'}})
  fireEvent.click(screen.getByText('保存并注册到服务器'))
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('服务器暂不可用'))
  expect(host.saveManagedAgent).toHaveBeenCalledWith('p', expect.objectContaining({ name: '采购审查' }), 'register')
  expect(screen.getByLabelText('名称')).toHaveProperty('value', '采购审查')
})
it('generates the technical identifier and applies role templates without overwriting custom instructions', async () => {
  const host = setup()
  fireEvent.click(screen.getByText('+ 创建本地 Agent'))
  expect(screen.getByLabelText('调用名称')).toHaveProperty('value',expect.stringMatching(/^agent-/))
  fireEvent.change(screen.getByLabelText('名称'),{target:{value:'采购 CR'}})
  fireEvent.change(screen.getByLabelText('角色'),{target:{value:'review'}})
  expect(screen.getByLabelText('职责提示词')).toHaveProperty('value',expect.stringContaining('代码审查'))
  fireEvent.change(screen.getByLabelText('职责提示词'),{target:{value:'专门检查采购权限'}})
  fireEvent.change(screen.getByLabelText('角色'),{target:{value:'test'}})
  expect(screen.getByLabelText('职责提示词')).toHaveProperty('value','专门检查采购权限')
  fireEvent.click(screen.getByText('保存到本地'))
  await waitFor(()=>expect(host.saveManagedAgent).toHaveBeenCalledWith('p',expect.objectContaining({name:'采购 CR',slug:expect.stringMatching(/^agent-/),systemPrompt:'专门检查采购权限'}),'local'))
})
it('shows validation beside registration without silently stopping on a hidden required field',async()=>{
 const host=setup();fireEvent.click(screen.getByText('+ 创建本地 Agent'));
 fireEvent.click(screen.getByText('保存并注册到服务器'));
 const alert=await screen.findByRole('alert');expect(alert.closest('.agent-editor-actions')).not.toBeNull();
 expect(alert.textContent).toContain('请填写 Agent 名称');expect(host.saveManagedAgent).not.toHaveBeenCalled();
});
it('shows progress and prevents duplicate registration while waiting for the server',async()=>{
 const host=setup();let finish:any;host.saveManagedAgent.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}));fill();
 await screen.findByRole('option',{name:'张工（zhang）'});fireEvent.change(screen.getByLabelText('负责人'),{target:{value:'member'}})
 fireEvent.click(screen.getByText('保存并注册到服务器'));
 expect(screen.getByText('正在处理，请稍候…')).toHaveProperty('disabled',true);
 expect(screen.getByRole('status').textContent).toContain('中央服务器确认');
 finish({id:'a',name:'采购审查',slug:'purchase-review',status:'active',version:1,description:''});
 await screen.findByText(/Agent 已注册到团队 Agent 池/);
});

it('requires owner only for central registration and lists team members',async()=>{
 const host=setup();fill();await screen.findByRole('option',{name:'张工（zhang）'});
 fireEvent.click(screen.getByText('保存并注册到服务器'));
 expect((await screen.findByRole('alert')).textContent).toContain('负责人');expect(host.saveManagedAgent).not.toHaveBeenCalled();
 fireEvent.change(screen.getByLabelText('负责人'),{target:{value:'member'}});fireEvent.click(screen.getByText('保存并注册到服务器'));
 await waitFor(()=>expect(host.saveManagedAgent).toHaveBeenCalledWith('p',expect.objectContaining({ownerId:'member',ownerName:'张工'}),'register'));
});

it('keeps the desktop agent manager scoped to local definitions', async () => {
 const host=setup()
 await waitFor(()=>expect(host.listManagedAgents).toHaveBeenCalledWith('p','local'))
 expect(screen.getByRole('heading',{name:'本地 Agent'})).toBeTruthy()
 expect(screen.queryByRole('button',{name:'中央 Agent'})).toBeNull()
 expect(screen.getByText(/团队 Agent 池和其他成员的 Agent 请在中央工作台管理/)).toBeTruthy()
})

it('shows central loading, active agents and an explicit disabled-agent filter', async () => {
 const host={listManagedAgents:vi.fn(),saveManagedAgent:vi.fn(),listAgentMembers:vi.fn().mockResolvedValue([])}
 host.listManagedAgents.mockImplementation((_id, mode) => mode === 'local' ? Promise.resolve([]) : Promise.resolve([
   {id:'active',name:'采购研发',description:'处理研发任务',status:'active',version:1},
   {id:'disabled',name:'历史验收',description:'旧任务',status:'disabled',version:1},
 ]))
 render(<ManagedAgents host={host as unknown as PipiHostAPI} project={{id:'p',name:'项目',path:''}} />)
 await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('共 2 个，显示 1 个已启用'))
 expect(screen.getByRole('heading',{name:'中央 Agent'})).toBeTruthy()
 expect(screen.getByText('采购研发')).toBeTruthy()
 expect(screen.queryByText('历史验收')).toBeNull()
 fireEvent.click(screen.getByLabelText('显示已停用 Agent'))
 expect(screen.getByText('历史验收')).toBeTruthy()
})
