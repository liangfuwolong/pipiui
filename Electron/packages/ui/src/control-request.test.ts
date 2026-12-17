// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { controlRequest, ControlRequestError } from './control-request'
afterEach(()=>{vi.unstubAllGlobals();sessionStorage.clear()})
it('keeps the existing identity on connection failures',async()=>{
 sessionStorage.setItem('pipiui-control-token','test-token')
 vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
 await expect(controlRequest('auth/me')).rejects.toThrow('暂时无法连接中央服务器')
 expect(sessionStorage.getItem('pipiui-control-token')).toBe('test-token')
})
it('distinguishes expired login from a truncated response',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({status:401,ok:false}))
 await expect(controlRequest('auth/me')).rejects.toMatchObject({status:401})
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({status:502,ok:false,json:()=>Promise.reject(new SyntaxError('Unexpected end'))}))
 await expect(controlRequest('tasks')).rejects.toThrow('中央服务器响应不完整')
})
it('preserves server validation messages without retrying a submission',async()=>{
 const send=vi.fn().mockResolvedValue({status:409,ok:false,json:async()=>({error:'需求版本已变化'})})
 vi.stubGlobal('fetch',send)
 await expect(controlRequest('workflows/w/review',{version:1})).rejects.toBeInstanceOf(ControlRequestError)
 expect(send).toHaveBeenCalledTimes(1)
})
