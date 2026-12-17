export class ControlRequestError extends Error {
  constructor(message: string, public status?: number) { super(message) }
}
export async function controlRequest(path: string, input?: unknown) {
  let response: Response
  try {
    response = await fetch(`/api/${path}`, {
      method: input === undefined ? 'GET' : 'POST',
      headers: {Authorization: `Bearer ${sessionStorage.getItem('pipiui-control-token') ?? ''}`, 'Content-Type': 'application/json'},
      ...(input === undefined ? {} : {body: JSON.stringify(input)}),
    })
  } catch {
    throw new ControlRequestError('暂时无法连接中央服务器，请检查网络后刷新。已填写内容请先保留；提交是否成功请核对任务记录。')
  }
  if (response.status === 401) throw new ControlRequestError('登录已失效，请重新登录。', 401)
  let data: any
  try { data = await response.json() }
  catch { throw new ControlRequestError('中央服务器响应不完整，请稍后刷新。提交是否成功请核对任务记录，避免重复提交。', response.status) }
  if (!response.ok) throw new ControlRequestError(data?.error || `中央请求失败（${response.status}），请稍后重试。`, response.status)
  return data
}
