import {describe,it,expect,vi,afterEach} from 'vitest'
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react'
import {ProjectPicker} from './ProjectPicker'

afterEach(cleanup)

describe('ProjectPicker',()=>{
 it('selects an existing project from the dropdown without creating it',async()=>{
  const request=vi.fn(async()=>({projects:['primate-purchase','aoxiang-intransit']}))
  const selected=vi.fn()
  render(<ProjectPicker current="default" request={request} onSelect={selected} onSelectAll={()=>{}} onClose={()=>{}}/>)
  expect(await screen.findByRole('option',{name:'primate-purchase'})).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'primate'}})
  fireEvent.click(screen.getByRole('option',{name:'primate-purchase'}))
  expect(selected).toHaveBeenCalledWith('primate-purchase')
  expect(request).toHaveBeenCalledTimes(1)
 })
 it('creates only when no project matches and Enter is pressed',async()=>{
  const request=vi.fn(async(path:string,input?:unknown)=>path==='projects'&&input?{id:'new-project',created:true}:{projects:['primate-purchase']})
  const selected=vi.fn()
  render(<ProjectPicker current="default" request={request} onSelect={selected} onSelectAll={()=>{}} onClose={()=>{}}/>)
  await screen.findByRole('option',{name:'primate-purchase'})
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'new-project'}})
  fireEvent.submit(screen.getByRole('combobox').closest('form')!)
  await waitFor(()=>expect(selected).toHaveBeenCalledWith('new-project'))
  expect(request).toHaveBeenCalledWith('projects',{id:'new-project',name:'new-project'})
 })
 it('creates a Chinese named project without sending the name as an ID',async()=>{
  const request=vi.fn(async(path:string,input?:unknown)=>path==='projects'&&input?{id:'project-abc123',name:'经营管理',created:true}:{projects:[],details:[]})
  const selected=vi.fn()
  render(<ProjectPicker current="default" request={request} onSelect={selected} onSelectAll={()=>{}} onClose={()=>{}}/>)
  await screen.findByText('暂无项目，输入名称后创建。')
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'经营管理'}})
  fireEvent.click(screen.getByRole('button',{name:'创建新项目'}))
  await waitFor(()=>expect(selected).toHaveBeenCalledWith('project-abc123'))
  expect(request).toHaveBeenCalledWith('projects',{name:'经营管理'})
 })
 it('finds an existing project by its Chinese name',async()=>{
  const request=vi.fn(async()=>({projects:['project-abc123'],details:[{id:'project-abc123',name:'经营管理'}]}))
  const selected=vi.fn()
  render(<ProjectPicker current="default" request={request} onSelect={selected} onSelectAll={()=>{}} onClose={()=>{}}/>)
  await screen.findByRole('option',{name:/经营管理/})
  fireEvent.change(screen.getByRole('combobox'),{target:{value:'经营'}})
  fireEvent.click(screen.getByRole('option',{name:/经营管理/}))
  expect(selected).toHaveBeenCalledWith('project-abc123')
  expect(request).toHaveBeenCalledTimes(1)
 })
 it('opens the cross-project board from the top option',async()=>{
  const all=vi.fn()
  render(<ProjectPicker current="default" request={async()=>({projects:['primate-purchase']})} onSelect={()=>{}} onSelectAll={all} onClose={()=>{}}/>)
  fireEvent.click(await screen.findByRole('option',{name:/全部项目/}))
  expect(all).toHaveBeenCalledOnce()
 })
})
