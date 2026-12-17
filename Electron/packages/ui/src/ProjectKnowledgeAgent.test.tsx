import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ProjectKnowledgeAgent, extractKnowledgeAnswer } from './ProjectKnowledgeAgent'

describe('ProjectKnowledgeAgent', () => {
  it('dispatches a project-scoped question and renders the sourced answer', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce({ result: { structuredContent: { matches: [{ system: '采购', source: '需求-1', line: 12, version: 'v1', text: '审批规则' }], graph: { nodes: [], edges: [] } } } })
      .mockResolvedValueOnce([{ id: 'knowledge', name: '项目知识 Agent', slug: 'team-project-knowledge-indexer', status: 'active', teamWide: true }])
      .mockResolvedValueOnce({ id: 'task-1', status: 'queued', agentSnapshot: { name: '项目知识 Agent' } })
      .mockResolvedValueOnce({ id: 'task-1', status: 'completed', result: { answer: '需要主管审批。', confidence: 'high', citations: [{ source: '需求-1', line: 12 }], unknowns: [] } })
    render(<ProjectKnowledgeAgent projectId="purchase" request={request} />)
    fireEvent.change(screen.getByLabelText('向项目知识 Agent 提问'), { target: { value: '审批规则是什么？' } })
    fireEvent.click(screen.getByRole('button', { name: '提问' }))
    await waitFor(() => expect(screen.getByText('需要主管审批。')).toBeTruthy())
    expect(request).toHaveBeenCalledWith('tasks', expect.objectContaining({ projectId: 'purchase', taskKind: 'knowledge_qa', assigneeAgentId: 'knowledge' }))
  })

  it('keeps unknown result fields inspectable', () => {
    expect(extractKnowledgeAnswer({ output: '待核实' })).toEqual({ answer: '待核实', citations: [] })
  })
})
