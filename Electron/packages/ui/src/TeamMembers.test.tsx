// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TeamInviteDialog } from './TeamMembers'
afterEach(()=>{cleanup();delete (document as any).execCommand;delete (navigator as any).clipboard})

it('invites a member to the project selected from the header dialog', async () => {
 const request = vi.fn(async (path: string) => path === 'projects' ? { projects: ['default', 'primate-purchase'] } : { inviteToken: 'once' })
 render(<TeamInviteDialog projectId="default" request={request} onClose={() => {}} />)
 fireEvent.change(await screen.findByLabelText('加入项目'), { target: { value: 'primate-purchase' } })
 fireEvent.change(screen.getByLabelText('成员姓名'), { target: { value: '张三' } })
 fireEvent.click(screen.getByText('生成邀请链接'))
 await waitFor(() => expect(request).toHaveBeenCalledWith('team/invites', { name: '张三', role: 'member', projectIds: ['primate-purchase'] }))
 expect((screen.getByLabelText('成员邀请链接') as HTMLInputElement).value).toContain('project=primate-purchase')
})

it('copies an invite link when the HTTP page has no clipboard API', async () => {
 const request = vi.fn(async (path: string) => path === 'projects' ? { projects: ['default'] } : { inviteToken: 'once' })
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined})
 const legacyCopy=vi.fn().mockReturnValue(true)
 Object.defineProperty(document,'execCommand',{configurable:true,value:legacyCopy})
 render(<TeamInviteDialog projectId="default" request={request} onClose={() => {}} />)
 fireEvent.change(screen.getByLabelText('成员姓名'), { target: { value: '张三' } })
 fireEvent.click(screen.getByText('生成邀请链接'))
 fireEvent.click(await screen.findByText('复制链接'))
 expect(legacyCopy).toHaveBeenCalledWith('copy')
 expect(screen.getByRole('status').textContent).toBe('邀请链接已复制')
})
