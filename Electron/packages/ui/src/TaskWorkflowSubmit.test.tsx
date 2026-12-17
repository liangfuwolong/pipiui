// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TaskWorkflowSubmit } from './TaskWorkflowSubmit'
import type { PipiHostAPI, Task } from '@pipi/host-api'
afterEach(cleanup)
const gitSources=[{id:'git-1',name:'采购后端',repositoryUrl:'repo',branch:'main',branches:[{name:'main',commit:'abc123'}]}]
it('requires explicit human submission and sends the edited report with the workflow version', async () => {
  const flow = { id: 'w', stage: 'cr_review', version: 4, history: [{kind: 'result', taskId: 't', result: {summary: '原始分析'}}] }
  const submit = vi.fn().mockResolvedValue({...flow, stage: 'test', version: 5})
  const host = {getTaskWorkflow: vi.fn().mockResolvedValue(flow), submitTaskWorkflow: submit,projectContext:vi.fn().mockResolvedValue(gitSources)} as unknown as PipiHostAPI
  render(<TaskWorkflowSubmit host={host} projectId="p" task={{id:'t'} as Task} />)
  fireEvent.click(await screen.findByRole('button', {name: '人工提交并推进流程'}))
  expect(submit).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('确认后的分析与补充说明'), {target: {value: '人工补充边界'}})
  const fields=within(screen.getByRole('group',{name:'阶段交付资料'}))
  await waitFor(()=>expect((fields.getByLabelText('业务工程') as HTMLSelectElement).value).toBe('git-1'))
  fireEvent.change(fields.getByLabelText('审查问题处理结论'),{target:{value:'已处理'}})
  fireEvent.change(fields.getByLabelText('未验证事项（没有请填“无”）'),{target:{value:'无'}})
  fireEvent.click(screen.getByRole('button', {name: '提交资料并进入下一阶段'}))
  await waitFor(() => expect(submit).toHaveBeenCalledWith('p','t',{version:4,decision:'approve',editedText:'人工补充边界',materials:[],delivery:{sourceId:'git-1',repository:'repo',branch:'main',commit:'abc123',issues:'已处理',unverified:'无'}}))
  expect(await screen.findByText('流程正在其他阶段执行')).toBeTruthy()
})

it('allows human submission while the agent is running without importing a previous stage result', async () => {
  const flow = {id:'w',stage:'development',activeTaskId:'t',version:2,history:[{kind:'result',taskId:'old',result:{summary:'上一阶段'}}]}
  const submit = vi.fn().mockResolvedValue({...flow,stage:'cr',activeTaskId:'next',version:3})
  const host = {getTaskWorkflow:vi.fn().mockResolvedValue(flow),submitTaskWorkflow:submit,projectContext:vi.fn().mockResolvedValue(gitSources)} as unknown as PipiHostAPI
  render(<TaskWorkflowSubmit host={host} projectId="p" task={{id:'t',status:'running'} as Task}/>)
  fireEvent.click(await screen.findByRole('button',{name:'人工提交并推进流程'}))
  expect((screen.getByLabelText('确认后的分析与补充说明') as HTMLTextAreaElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('确认后的分析与补充说明'),{target:{value:'人工判断完成'}})
  fireEvent.click(screen.getByRole('button',{name:'提交资料并进入下一阶段'}))
  expect(submit).not.toHaveBeenCalled()
  const fields=within(screen.getByRole('group',{name:'阶段交付资料'}))
  await waitFor(()=>expect((fields.getByLabelText('业务工程') as HTMLSelectElement).value).toBe('git-1'))
  for(const label of ['实际改动说明','自测结果与证据','未验证事项（没有请填“无”）','人工判断依据（提前提交或版本存在疑问时必填）']) fireEvent.change(fields.getByLabelText(label),{target:{value:'人工核实资料'}})
  fireEvent.click(screen.getByRole('button',{name:'提交资料并进入下一阶段'}))
  await waitFor(()=>expect(submit).toHaveBeenCalledWith('p','t',expect.objectContaining({version:2,decision:'approve'})))
})

it('reruns CR with new instructions and a new task', async () => {
 const flow={id:'w',stage:'cr_review',version:8,history:[{kind:'result',taskId:'t',result:{summary:'旧审查'}}]}
 const submit=vi.fn().mockResolvedValue({...flow,stage:'cr',activeTaskId:'new',version:9})
 const host={getTaskWorkflow:vi.fn().mockResolvedValue(flow),submitTaskWorkflow:submit} as unknown as PipiHostAPI
 render(<TaskWorkflowSubmit host={host} projectId="p" task={{id:'t'} as Task}/>)
 fireEvent.click(await screen.findByRole('button',{name:'补充说明 / 再分析'}))
 const button=await screen.findByRole('button',{name:'补充提示词并重新执行本阶段'})
 expect((button as HTMLButtonElement).disabled).toBe(true)
 fireEvent.change(screen.getByLabelText('本轮补充提示词'),{target:{value:'空值已修复，请复审'}})
 fireEvent.click(button)
 await waitFor(()=>expect(submit).toHaveBeenCalledWith('p','t',{version:8,decision:'retry',editedText:'空值已修复，请复审',materials:[],codeVersion:undefined}))
})

it('keeps the draft version when a refresh changes the workflow', async () => {
 const flow={id:'w',stage:'product_review',version:2,history:[{kind:'result',taskId:'t',result:{summary:'原始结论'}}]}
 const get=vi.fn().mockResolvedValue(flow)
 const submit=vi.fn().mockResolvedValue({...flow,stage:'development',version:4})
 const host={getTaskWorkflow:get,submitTaskWorkflow:submit} as unknown as PipiHostAPI
 render(<TaskWorkflowSubmit host={host} projectId="p" task={{id:'t'} as Task}/>)
 fireEvent.click(await screen.findByRole('button',{name:'人工提交并推进流程'}))
 fireEvent.change(screen.getByLabelText('确认后的分析与补充说明'),{target:{value:'我的草稿'}})
 get.mockResolvedValue({...flow,version:3})
 await screen.findByText(/填写期间流程已更新/,{},{timeout:4500})
 expect((screen.getByRole('button',{name:'提交资料并进入下一阶段'}) as HTMLButtonElement).disabled).toBe(true)
 expect((screen.getByLabelText('确认后的分析与补充说明') as HTMLTextAreaElement).value).toBe('我的草稿')
 expect(submit).not.toHaveBeenCalled()
 fireEvent.change(screen.getByLabelText('验收条件'),{target:{value:'满足边界用例'}})
 fireEvent.change(screen.getByLabelText('未验证事项（没有请填“无”）'),{target:{value:'无'}})
 fireEvent.click(screen.getByRole('button',{name:'已核对，保留草稿并使用当前版本'}))
 fireEvent.click(screen.getByRole('button',{name:'提交资料并进入下一阶段'}))
 await waitFor(()=>expect(submit).toHaveBeenCalledWith('p','t',expect.objectContaining({version:3,editedText:'我的草稿'})))
})

it('shows primary actions before optional rerun inputs and opens the current task from history',async()=>{
 const flow={id:'w',stage:'development',activeTaskId:'new',version:3,history:[{kind:'dispatch',stage:'product',taskId:'old'},{kind:'dispatch',stage:'development',taskId:'new'}]};
 const host={getTaskWorkflow:vi.fn().mockResolvedValue(flow)} as unknown as PipiHostAPI;const open=vi.fn();
 render(<TaskWorkflowSubmit host={host} projectId="p" task={{id:'old'} as Task} onOpenTask={open}/>);
 fireEvent.click(await screen.findByRole('button',{name:'打开当前节点任务'}));expect(open).toHaveBeenCalledWith('new');
 expect(screen.queryByLabelText('本轮补充提示词')).toBeNull();
 expect(screen.getByRole('navigation',{name:'需求生命周期'})).toBeTruthy();
 expect(screen.queryByRole('button',{name:'人工提交并推进流程'})).toBeNull();
});
