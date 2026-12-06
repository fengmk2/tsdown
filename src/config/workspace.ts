import path from 'node:path'
import process from 'node:process'
import { createDebug } from 'obug'
import { glob } from 'tinyglobby'
import { slash } from '../utils/general.ts'
import { loadConfigFile } from './file.ts'
import { mergeConfig } from './options.ts'
import type { InlineConfig, UserConfig, UserConfigFnContext } from './types.ts'

const debug = createDebug('tsdown:config:workspace')

const DEFAULT_EXCLUDE_WORKSPACE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/test?(s)/**',
  '**/t?(e)mp/**',
]

export async function resolveWorkspace(
  config: UserConfig,
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
  rootDeps?: Set<string>,
): Promise<{ configs: UserConfig[]; deps: Set<string> }> {
  const normalized = mergeConfig(config, inlineConfig)
  const rootCwd = normalized.cwd || process.cwd()
  const deps = new Set<string>(rootDeps)

  let { workspace } = normalized
  if (!workspace) {
    return {
      configs: [normalized],
      deps,
    }
  }

  if (workspace === true) {
    workspace = {}
  } else if (typeof workspace === 'string' || Array.isArray(workspace)) {
    workspace = { include: workspace }
  }

  let {
    include: packages = 'auto',
    exclude = DEFAULT_EXCLUDE_WORKSPACE,
    config: workspaceConfig,
  } = workspace
  if (packages === 'auto') {
    packages = (
      await glob('**/package.json', {
        ignore: exclude,
        cwd: rootCwd,
        expandDirectories: false,
      })
    )
      .filter((file) => file !== 'package.json') // exclude root package.json
      .map((file) => slash(path.resolve(rootCwd, file, '..')))
  } else {
    packages = (
      await glob(packages, {
        ignore: exclude,
        cwd: rootCwd,
        onlyDirectories: true,
        absolute: true,
        expandDirectories: false,
      })
    ).map((file) => slash(path.resolve(file)))
  }

  if (packages.length === 0) {
    throw new Error('No workspace packages found, please check your config')
  }

  context = { ...context, rootConfig: normalized }
  const rootDir = path.resolve(rootCwd)
  const configs = (
    await Promise.all(
      packages.map(async (cwd) => {
        // The root config is the base of every package config. Loading it
        // again for the root package would merge it with itself and run each
        // root plugin twice.
        if (path.resolve(cwd) === rootDir) return [normalized]

        debug('loading workspace config %s', cwd)
        const { configs, deps: workspaceDeps } = await loadConfigFile(
          {
            ...inlineConfig,
            config: workspaceConfig,
            cwd,
          },
          context,
          cwd,
        )
        workspaceDeps?.forEach((dep) => deps.add(dep))
        return configs.map((config) =>
          // A package config without `cwd`, as with `workspace.config: false`,
          // must not inherit the root `cwd`.
          mergeConfig(normalized, {
            ...config,
            cwd: config.cwd ? path.resolve(cwd, config.cwd) : cwd,
          }),
        )
      }),
    )
  ).flat()

  return { configs, deps }
}
