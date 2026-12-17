// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { deliveryEvidence, WorkflowEvidence } from './WorkflowEvidence'
afterEach(cleanup)
const version = { repository: '采购', branch: 'feature', commit: 'abc1234' }
const review = (stage: string) => ({ kind: 'review', stage, decision: 'approve', delivery: { ...version, verification: '自测通过' }, actor: '张三', at: 1 })
it('shows missing evidence without claiming acceptance', () => {
 render(<WorkflowEvidence workflow={{ history: [] }} />)
 expect(screen.getAllByText(/· 待提交/)).toHaveLength(5)
 expect(screen.getByText(/不代表系统已验证/)).toBeTruthy()
})
it('invalidates downstream records even when timestamps match and preserves requirement evidence', () => {
 const history = [review('product_review'), review('development_review'), review('cr_review'), review('acceptance'), { kind: 'review', stage: 'acceptance', decision: 'revise', at: 1 }]
 expect(deliveryEvidence({ history, codeVersion: version }).map(r => r.status)).toEqual(['已提交', '需重新验证', '需重新验证', '需重新验证', '待提交'])
 history.push(review('development_review'))
 expect(deliveryEvidence({ history, codeVersion: version })[1].status).toBe('已提交')
})
it('never presents a different code version or legacy delivery as current', () => {
 expect(deliveryEvidence({ history: [review('cr_review')], codeVersion: { ...version, commit: 'new' } })[2].status).toBe('需重新验证')
 expect(deliveryEvidence({ history: [{ ...review('cr_review'), delivery: undefined }] })[2].status).toBe('旧记录缺少交付资料')
})
it('product revision invalidates requirement evidence while CR retry preserves development', () => {
 const history = [review('product_review'), review('development_review'), review('cr_review')]
 expect(deliveryEvidence({ history: [...history, { kind: 'review', stage: 'product_review', decision: 'revise' }] })[0].status).toBe('需重新验证')
 expect(deliveryEvidence({ history: [...history, { kind: 'invalidation', stage: 'cr' }] }).map(r => r.status)).toEqual(['已提交', '已提交', '需重新验证', '待提交', '待提交'])
})
