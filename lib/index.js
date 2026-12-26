/**
 * 肥鱼涂鸦本（dsh-whale-doodle）· 宿主端入口。
 * 0 Agent 工具；inject = []；挂载只读 GET 路由 + 唯一受控 POST 锐评路由；永不阻断宿主启动。
 * @module dsh-whale-doodle
 */
import { createHostAdapter, describeError, isObject, tryGet } from './host.js'
import { createHttpHandler } from './http.js'
import { createRoutes } from './routes.js'

export const name = 'dsh-whale-doodle'
export const inject = []

function warn(ctx, message) {
  const text = '[whale-doodle] ' + message
  try {
    if (ctx && typeof ctx.logger?.warn === 'function') ctx.logger.warn(text)
    else if (typeof console !== 'undefined' && typeof console.warn === 'function') console.warn(text)
  } catch { /* logging must never break load */ }
}

/** @type {WeakMap<object, Function[]>} */
const mountedRouteReleases = new WeakMap()

function releaseMountedRoutes(ctx, webServer) {
  const releases = mountedRouteReleases.get(webServer)
  if (!Array.isArray(releases)) return
  mountedRouteReleases.delete(webServer)
  for (const release of releases.splice(0)) {
    try { release() } catch (error) { warn(ctx, '回收旧面板路由失败：' + describeError(error)) }
  }
}

function registerCleanup(ctx, scope, cleanup) {
  if (typeof ctx?.effect === 'function') {
    try { ctx.effect(() => cleanup, 'whale-doodle: panel routes'); return true } catch (error) {
      warn(ctx, 'ctx.effect 注册面板路由回收失败：' + describeError(error))
    }
  }
  if (typeof scope?.on === 'function') {
    try { scope.on('dispose', cleanup); return true } catch (error) {
      warn(ctx, 'scope.on(dispose) 注册面板路由回收失败：' + describeError(error))
    }
  }
  if (typeof ctx?.on === 'function') {
    try { ctx.on('dispose', cleanup); return true } catch (error) {
      warn(ctx, 'ctx.on(dispose) 注册面板路由回收失败：' + describeError(error))
    }
  }
  return false
}

function mountRoutes(ctx, routes) {
  if (typeof ctx?.inject !== 'function') {
    warn(ctx, 'ctx.inject 不可用：面板 HTTP 路由未注册（宿主不提供 webServer 注入）')
    return
  }
  if (tryGet(ctx, 'webServer') === undefined) {
    warn(ctx, 'webServer 服务暂未提供：等待宿主注入面板路由（缺失时仅影响面板，不阻断启动）')
  }
  try {
    ctx.inject(['webServer'], (scope) => {
      try {
        if (!isObject(scope?.webServer) || typeof scope.webServer.register !== 'function') {
          warn(ctx, 'webServer 服务不可用：面板 HTTP 路由未注册')
          return
        }
        const mount = () => {
          const webServer = scope.webServer
          releaseMountedRoutes(ctx, webServer)
          const releases = []
          try {
            for (const route of routes) {
              const registration = {
                kind: 'exact', path: route.path, handler: createHttpHandler(ctx, route),
                auth: 'required',
              }
              releases.push(webServer.register(registration))
            }
          } catch (error) {
            for (const release of releases.splice(0)) {
              try { release() } catch (inner) { warn(ctx, '回滚部分面板路由失败：' + describeError(inner)) }
            }
            throw error
          }
          mountedRouteReleases.set(webServer, releases)
          return () => {
            if (mountedRouteReleases.get(webServer) === releases) mountedRouteReleases.delete(webServer)
            for (const release of releases.splice(0)) {
              try { release() } catch (error) { warn(ctx, '注销面板路由失败：' + describeError(error)) }
            }
          }
        }
        if (typeof scope.effect === 'function') {
          scope.effect(mount, 'whale-doodle: panel routes')
        } else {
          const cleanup = mount()
          if (typeof cleanup === 'function' && registerCleanup(ctx, scope, cleanup)) return
          warn(ctx, 'scope.effect 不可用且没有可用的 dispose 钩子：面板路由已挂载，热重载时按 webServer 引用回收旧路由')
        }
      } catch (error) {
        warn(ctx, '注册面板路由失败：' + describeError(error))
      }
    })
  } catch (error) {
    warn(ctx, 'webServer 注入失败：' + describeError(error))
  }
}

/**
 * @param {*} ctx cordis plugin context
 * @param {{ home?: string, ttlMs?: number, maxSessions?: number }} [config]
 */
export function apply(ctx, config = {}) {
  const options = isObject(config) ? config : {}
  let routes
  try {
    const host = createHostAdapter(ctx, {
      ...(typeof options.home === 'string' && options.home !== '' ? { home: options.home } : {}),
      ...(Number.isInteger(options.maxSessions) ? { maxSessions: options.maxSessions } : {}),
    })
    routes = createRoutes({
      host,
      ctx,
      ...(Number.isInteger(options.ttlMs) ? { ttlMs: options.ttlMs } : {}),
      now: () => Date.now(),
    })
  } catch (error) {
    warn(ctx, '肥鱼涂鸦本初始化失败，面板路由降级为不注册：' + describeError(error))
    return
  }
  // 0 Agent 工具：绝不触碰 ctx.tools 服务。
  mountRoutes(ctx, routes)
}
