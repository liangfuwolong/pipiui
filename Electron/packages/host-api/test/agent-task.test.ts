import { describe, expect, it } from 'vitest'
import {
  AGENT_EXECUTION_MODES,
  TASK_EVENT_KINDS,
  TASK_STATUSES,
  type AgentConfig,
  type DifyTaskRequest,
  type Task,
} from '../src/index.js'

describe('agent and task domain contracts', () => {
  it('keeps the complete task state and event vocabularies stable', () => {
    expect(TASK_STATUSES).toEqual([
      'draft', 'queued', 'assigned', 'running', 'paused', 'waiting_approval', 'waiting_dependency', 'failed', 'cancelled', 'completed',
    ])
    expect(TASK_EVENT_KINDS).toEqual([
      'created', 'assigned', 'claimed', 'started', 'progress', 'tool_call', 'approval', 'subtask', 'completed', 'failed', 'cancelled', 'paused',
    ])
    expect(AGENT_EXECUTION_MODES).toEqual(['local', 'dify', 'hybrid'])
  })

  it('represents Dify mapping and task data using JSON-safe values', () => {
    const request: DifyTaskRequest = {
      taskId: 'task-1', projectId: 'project-1', title: 'Summarize',
      input: { prompt: 'hello', attachments: ['a.txt'] }, agentId: 'agent-1', agentVersion: 1,
    }
    const task: Task = {
      id: request.taskId, title: request.title, description: '', creator: 'user', projectId: request.projectId,
      status: 'queued', priority: 'normal', input: request.input, artifacts: [], createdAt: 1, updatedAt: 1,
    }
    const agent: AgentConfig = {
      id: 'agent-1', name: 'Local', slug: 'local', description: '', systemPrompt: '', modelPolicy: {},
      tools: ['read'], projectScopes: ['project-1'], permissions: [], delegateTargets: [], executionMode: 'local', status: 'active', version: 1,
    }
    expect(JSON.parse(JSON.stringify({ request, task, agent }))).toEqual({ request, task, agent })
  })
})
