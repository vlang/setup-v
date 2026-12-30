import {describe, expect, test, vi, beforeEach, afterEach} from 'vitest'
import * as cp from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  cleanInstallation,
  getInstallDir,
  getVExecutable,
  getVlang,
  getWindowsBuildCommand,
  resolveVersionRef
} from './installer'
import * as githubApiHelper from './github-api-helper'
import {resolvePrebuiltAssetName} from './github-api-helper'

interface CommandError extends Error {
  stdout?: Buffer
  stderr?: Buffer
}

vi.mock('child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('child_process')>()
  return {...actual, execSync: vi.fn()}
})

vi.mock('./github-api-helper', async importOriginal => {
  const actual = await importOriginal<typeof import('./github-api-helper')>()
  return {
    ...actual,
    downloadPrebuilt: vi.fn()
  }
})

describe('getVExecutable', () => {
  const platformSpy = vi.spyOn(process, 'platform', 'get')

  afterEach(() => {
    platformSpy.mockReset()
  })

  test('uses v.exe on Windows', () => {
    platformSpy.mockReturnValue('win32')
    expect(getVExecutable('/tmp/vlang')).toBe(path.join('/tmp/vlang', 'v.exe'))
  })

  test('uses v on Unix', () => {
    platformSpy.mockReturnValue('linux')
    expect(getVExecutable('/tmp/vlang')).toBe(path.join('/tmp/vlang', 'v'))
  })
})

describe('resolveVersionRef', () => {
  beforeEach(() => {
    vi.spyOn(githubApiHelper, 'getLatestRelease').mockResolvedValue('0.5.1')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('prefers explicit version', async () => {
    await expect(
      resolveVersionRef('token', 'weekly.2024.01', true, true)
    ).resolves.toBe('weekly.2024.01')
  })

  test('resolves stable release without check-latest', async () => {
    await expect(resolveVersionRef('token', '', false, true)).resolves.toBe(
      '0.5.1'
    )
  })

  test('uses default branch when only check-latest is set', async () => {
    await expect(resolveVersionRef('token', '', true, false)).resolves.toBe('')
  })
})

describe('getInstallDir', () => {
  function expectedDefaultDir(arch: string = os.arch()): string {
    const platformMap: Record<string, string> = {
      darwin: 'macos',
      win32: 'windows'
    }
    const osArch = platformMap[arch] || arch
    return path.join(os.homedir(), 'vlang', `vlang_${os.platform()}_${osArch}`)
  }

  test('returns the default path when no custom path is provided', () => {
    expect(getInstallDir()).toBe(expectedDefaultDir())
  })

  test('returns the custom path when provided', () => {
    expect(getInstallDir('x64', '/opt/v')).toBe('/opt/v')
  })

  test('resolves a relative custom path to an absolute path', () => {
    const result = getInstallDir('x64', 'custom-v')
    expect(path.isAbsolute(result)).toBe(true)
  })

  test('ignores the custom path when it is an empty string', () => {
    expect(getInstallDir('x64', '')).toBe(expectedDefaultDir('x64'))
  })
})

describe('getWindowsBuildCommand', () => {
  let tempDir = ''

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-v-'))
  })

  afterEach(() => {
    if (tempDir) {
      fs.rmSync(tempDir, {recursive: true, force: true})
    }
  })

  test('prefers makev.bat when present (MSVC by default)', () => {
    fs.writeFileSync(path.join(tempDir, 'makev.bat'), '@echo off')
    fs.writeFileSync(path.join(tempDir, 'make.bat'), '@echo off')

    expect(getWindowsBuildCommand(tempDir)).toBe('.\\makev.bat')
  })

  test('uses makev.bat with -gcc when useGcc is true', () => {
    fs.writeFileSync(path.join(tempDir, 'makev.bat'), '@echo off')
    fs.writeFileSync(path.join(tempDir, 'make.bat'), '@echo off')

    expect(getWindowsBuildCommand(tempDir, true)).toBe('.\\makev.bat -gcc')
  })

  test('falls back to make.bat for older releases (MSVC by default)', () => {
    fs.writeFileSync(path.join(tempDir, 'make.bat'), '@echo off')

    expect(getWindowsBuildCommand(tempDir)).toBe('.\\make.bat')
  })

  test('falls back to make.bat with -gcc when useGcc is true', () => {
    fs.writeFileSync(path.join(tempDir, 'make.bat'), '@echo off')

    expect(getWindowsBuildCommand(tempDir, true)).toBe('.\\make.bat -gcc')
  })

  test('throws when no build script exists', () => {
    expect(() => getWindowsBuildCommand(tempDir)).toThrow(
      'No Windows build script found'
    )
  })
})

describe('cleanInstallation', () => {
  let tempDir = ''

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-v-clean-'))
  })

  afterEach(() => {
    if (tempDir) {
      fs.rmSync(tempDir, {recursive: true, force: true})
    }
  })

  function mockVInstallation(dir: string): void {
    const nonEssentialDirs = [
      'examples',
      'tests',
      'test',
      'benchmarks',
      'bench',
      'doc',
      'ci',
      '.git'
    ]
    for (const sub of nonEssentialDirs) {
      const subDir = path.join(dir, sub)
      fs.mkdirSync(subDir, {recursive: true})
      fs.writeFileSync(path.join(subDir, 'stub.txt'), 'stub')
    }

    const matchersDir = path.join(dir, '.github', 'problem-matchers')
    fs.mkdirSync(matchersDir, {recursive: true})
    fs.writeFileSync(path.join(matchersDir, 'v.json'), '{"problemMatcher": []}')

    const workflowsDir = path.join(dir, '.github', 'workflows')
    fs.mkdirSync(workflowsDir, {recursive: true})
    fs.writeFileSync(path.join(workflowsDir, 'ci.yml'), 'name: CI')

    const nonEssentialFiles = [
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'README.md',
      'CODE_OF_CONDUCT.md'
    ]
    for (const file of nonEssentialFiles) {
      fs.writeFileSync(path.join(dir, file), 'stub')
    }

    const essentialDirs = ['vlib', 'cmd', 'thirdparty']
    for (const sub of essentialDirs) {
      const subDir = path.join(dir, sub)
      fs.mkdirSync(subDir, {recursive: true})
      fs.writeFileSync(path.join(subDir, 'stub.txt'), 'stub')
    }

    const essentialFiles = [
      'v',
      'v.mod',
      'GNUmakefile',
      'makev.bat',
      'make.bat'
    ]
    for (const file of essentialFiles) {
      fs.writeFileSync(path.join(dir, file), 'stub')
    }
  }

  test('removes non-essential directories', () => {
    mockVInstallation(tempDir)

    cleanInstallation(tempDir)

    for (const dir of [
      'examples',
      'tests',
      'test',
      'benchmarks',
      'bench',
      'doc',
      'ci',
      '.git'
    ]) {
      expect(fs.existsSync(path.join(tempDir, dir))).toBe(false)
    }
    expect(fs.existsSync(path.join(tempDir, '.github', 'workflows'))).toBe(
      false
    )
  })

  test('keeps problem matchers that the runner reads asynchronously', () => {
    mockVInstallation(tempDir)

    cleanInstallation(tempDir)

    expect(
      fs.existsSync(path.join(tempDir, '.github', 'problem-matchers', 'v.json'))
    ).toBe(true)
    expect(
      fs.readFileSync(
        path.join(tempDir, '.github', 'problem-matchers', 'v.json'),
        'utf8'
      )
    ).toBe('{"problemMatcher": []}')
  })

  test('removes non-essential files', () => {
    mockVInstallation(tempDir)

    cleanInstallation(tempDir)

    for (const file of [
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'README.md',
      'CODE_OF_CONDUCT.md'
    ]) {
      expect(fs.existsSync(path.join(tempDir, file))).toBe(false)
    }
  })

  test('keeps essential files and directories', () => {
    mockVInstallation(tempDir)

    cleanInstallation(tempDir)

    expect(fs.existsSync(getVExecutable(tempDir))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'vlib'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'cmd'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'thirdparty'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'v.mod'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'GNUmakefile'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'makev.bat'))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'make.bat'))).toBe(true)
  })

  test('keeps essential file contents intact', () => {
    mockVInstallation(tempDir)

    cleanInstallation(tempDir)

    expect(
      fs.readFileSync(path.join(tempDir, 'vlib', 'stub.txt'), 'utf8')
    ).toBe('stub')
    expect(fs.readFileSync(path.join(tempDir, 'cmd', 'stub.txt'), 'utf8')).toBe(
      'stub'
    )
  })

  test('does not throw when install dir has nothing to clean', () => {
    fs.writeFileSync(path.join(tempDir, 'v'), 'stub')
    fs.mkdirSync(path.join(tempDir, 'vlib'), {recursive: true})

    expect(() => cleanInstallation(tempDir)).not.toThrow()
    expect(fs.existsSync(getVExecutable(tempDir))).toBe(true)
    expect(fs.existsSync(path.join(tempDir, 'vlib'))).toBe(true)
  })

  test('is idempotent', () => {
    mockVInstallation(tempDir)

    expect(() => {
      cleanInstallation(tempDir)
      cleanInstallation(tempDir)
    }).not.toThrow()
  })
})

describe('getVlang build failure handling', () => {
  let tempHome = ''
  let originalHome: string | undefined

  beforeEach(() => {
    tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-v-home-'))
    originalHome = process.env.HOME
    process.env.HOME = tempHome
    vi.spyOn(githubApiHelper, 'downloadRepository').mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.mocked(cp.execSync).mockReset()
    if (originalHome === undefined) {
      delete process.env.HOME
    } else {
      process.env.HOME = originalHome
    }
    if (tempHome) {
      fs.rmSync(tempHome, {recursive: true, force: true})
    }
  })

  test('throws a user-friendly error when the build fails', async () => {
    const buildError = new Error('make failed') as CommandError
    buildError.stdout = Buffer.from('compiling v.c...')
    buildError.stderr = Buffer.from(
      'error: unknown function: help.print_and_exit'
    )
    vi.mocked(cp.execSync).mockImplementation(() => {
      throw buildError
    })

    await expect(
      getVlang({
        authToken: 'token',
        version: '',
        checkLatest: false,
        stable: false
      })
    ).rejects.toThrow(
      /Failed to build V from source[\s\S]*help\.print_and_exit[\s\S]*transient[\s\S]*stable: true/
    )
  })

  test('retries the build once and succeeds on the second attempt', async () => {
    const buildError = new Error('make failed') as CommandError
    buildError.stderr = Buffer.from('error: transient hiccup')
    vi.mocked(cp.execSync)
      .mockImplementationOnce(() => {
        throw buildError
      })
      .mockImplementationOnce(() => Buffer.from('build succeeded'))

    const installDir = await getVlang({
      authToken: 'token',
      version: '',
      checkLatest: false,
      stable: false
    })

    expect(installDir).toBe(getInstallDir())
    expect(vi.mocked(cp.execSync)).toHaveBeenCalledTimes(2)
  })
})

describe('resolvePrebuiltAssetName', () => {
  test('maps windows x64 to v_windows.zip', () => {
    expect(resolvePrebuiltAssetName('win32', 'x64')).toBe('v_windows.zip')
  })

  test('maps linux x64 and arm64', () => {
    expect(resolvePrebuiltAssetName('linux', 'x64')).toBe('v_linux.zip')
    expect(resolvePrebuiltAssetName('linux', 'arm64')).toBe('v_linux_arm64.zip')
  })

  test('normalizes architecture aliases (x86_64/aarch64) from the action input', () => {
    expect(resolvePrebuiltAssetName('linux', 'x86_64')).toBe('v_linux.zip')
    expect(resolvePrebuiltAssetName('linux', 'aarch64')).toBe(
      'v_linux_arm64.zip'
    )
    expect(resolvePrebuiltAssetName('win32', 'x86_64')).toBe('v_windows.zip')
    expect(resolvePrebuiltAssetName('darwin', 'aarch64')).toBe(
      'v_macos_arm64.zip'
    )
  })

  test('maps darwin x64 and arm64', () => {
    expect(resolvePrebuiltAssetName('darwin', 'x64')).toBe('v_macos_x86_64.zip')
    expect(resolvePrebuiltAssetName('darwin', 'arm64')).toBe(
      'v_macos_arm64.zip'
    )
  })

  test('returns undefined when no prebuilt exists (windows arm64)', () => {
    expect(resolvePrebuiltAssetName('win32', 'arm64')).toBeUndefined()
  })
})

describe('getVlang prebuilt install', () => {
  let tempDir = ''
  let repoSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-v-prebuilt-'))
    repoSpy = vi
      .spyOn(githubApiHelper, 'downloadRepository')
      .mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (tempDir) {
      fs.rmSync(tempDir, {recursive: true, force: true})
    }
  })

  test('uses the prebuilt binary and skips source build when available', async () => {
    vi.mocked(githubApiHelper.downloadPrebuilt).mockImplementation(
      async (_t, _o, _r, _v, _p, _a, installDir) => {
        fs.mkdirSync(installDir as string, {recursive: true})
        fs.writeFileSync(getVExecutable(installDir as string), '')
        return true
      }
    )

    const installDir = await getVlang({
      authToken: 'token',
      version: '0.5.1',
      installPath: tempDir,
      clean: false
    })

    expect(githubApiHelper.downloadPrebuilt).toHaveBeenCalled()
    expect(repoSpy).not.toHaveBeenCalled()
    expect(vi.mocked(cp.execSync)).not.toHaveBeenCalled()
    expect(installDir).toBe(tempDir)
  })

  test('falls back to source build when no prebuilt is available', async () => {
    vi.mocked(githubApiHelper.downloadPrebuilt).mockResolvedValue(false)
    vi.mocked(cp.execSync).mockReturnValue(Buffer.from('build succeeded'))
    // downloadRepository runs after getVlang's early cleanup, so it must
    // (re)create the dir and a build script so buildV can run on any OS
    vi.mocked(githubApiHelper.downloadRepository).mockImplementation(
      async () => {
        fs.mkdirSync(tempDir, {recursive: true})
        fs.writeFileSync(path.join(tempDir, 'makev.bat'), '@echo off')
        fs.writeFileSync(path.join(tempDir, 'make.bat'), '@echo off')
      }
    )

    const installDir = await getVlang({
      authToken: 'token',
      version: '0.5.1',
      installPath: tempDir,
      clean: false
    })

    expect(githubApiHelper.downloadPrebuilt).toHaveBeenCalled()
    expect(repoSpy).toHaveBeenCalled()
    expect(vi.mocked(cp.execSync)).toHaveBeenCalled()
    expect(installDir).toBe(tempDir)
  })

  test('resolvePrebuiltAssetName returns undefined for an unsupported platform', () => {
    expect(resolvePrebuiltAssetName('freebsd', 'x64')).toBeUndefined()
  })
})
