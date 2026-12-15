import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mocked Tauri file system: this checks how the Mac app saves, not the real disk.
const fs = vi.hoisted(() => ({ files: new Map<string, string>(), written: [] as string[], failWrite: false, failRename: null as unknown, failRemove: null as unknown, workspace: '/ws' as string | undefined, dirs: new Map<string, { name: string; isDirectory: boolean }[]>() }))
vi.mock('@tauri-apps/plugin-store', () => ({ load: async () => ({ get: async () => fs.workspace, set: async () => {} }) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), ask: vi.fn() }))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: async (p: string) => fs.files.has(p) || fs.dirs.has(p),
  mkdir: async () => {},
  readDir: async (p: string) => fs.dirs.get(p) ?? [],
  readFile: async (p: string) => (p.endsWith('.ab1') ? new Uint8Array([65, 66, 73, 70]) : Promise.reject(new Error(`no file ${p}`))),
  readTextFile: async (p: string) => fs.files.get(p) ?? Promise.reject(new Error(`no file ${p}`)),
  writeTextFile: async (p: string, text: string, opts?: { append?: boolean }) => {
    fs.written.push(p)
    if (fs.failWrite) throw new Error('disk full')
    fs.files.set(p, opts?.append ? (fs.files.get(p) ?? '') + text : text)
  },
  rename: async (from: string, to: string) => {
    if (fs.failRename) throw fs.failRename
    fs.files.set(to, fs.files.get(from)!)
    fs.files.delete(from)
  },
  remove: async (p: string) => {
    if (fs.failRemove) throw fs.failRemove
    fs.files.delete(p)
  },
}))
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn() }))
vi.mock('@tauri-apps/plugin-opener', () => ({ revealItemInDir: vi.fn() }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn() }))

import { open } from '@tauri-apps/plugin-dialog'
import { createMacPlatform } from '../src/platform-mac'

beforeEach(() => {
  fs.files.clear()
  fs.written.length = 0
  fs.failWrite = false
  fs.failRename = null
  fs.failRemove = null
  fs.workspace = '/ws'
  fs.dirs.clear()
})

describe('the Mac store', () => {
  it('lists the folders inside a folder, sorted, and none for a missing one', async () => {
    const { store, list } = await createMacPlatform()
    fs.dirs.set('/ws/profiles/demo/panels', [{ name: 'p-2', isDirectory: true }, { name: 'notes.txt', isDirectory: false }, { name: 'p-1', isDirectory: true }])
    expect(await store.folders!('profiles/demo/panels')).toEqual(['p-1', 'p-2'])
    expect(await list('profiles/demo/panels')).toEqual(['p-1', 'p-2'])
    expect(await store.folders!('profiles/demo/results')).toEqual([])
    // Listing only reads.
    expect(fs.written).toEqual([])
  })

  it('replaces a file whole, through a temporary file', async () => {
    const { store } = await createMacPlatform()
    await store.write('a/panel.json', 'one')
    await store.write('a/panel.json', 'two')
    // Never written in place, so a crash mid-write can't leave half a file.
    expect(fs.written).toEqual(['/ws/a/panel.json.tmp', '/ws/a/panel.json.tmp'])
    expect([...fs.files]).toEqual([['/ws/a/panel.json', 'two']])
    expect(await store.read('a/panel.json')).toBe('two')
  })

  it('keeps the old file when a write fails', async () => {
    const { store } = await createMacPlatform()
    await store.write('a/panel.json', 'one')
    fs.failWrite = true
    await expect(store.write('a/panel.json', 'two')).rejects.toThrow(/disk full/)
    expect(fs.files.get('/ws/a/panel.json')).toBe('one')
  })

  it('removes the temporary file when the rename fails, and reports the original error', async () => {
    const { store } = await createMacPlatform()
    await store.write('a/panel.json', 'one')
    fs.failRename = new Error('permission denied')
    await expect(store.write('a/panel.json', 'two')).rejects.toThrow(/^permission denied$/)
    expect([...fs.files]).toEqual([['/ws/a/panel.json', 'one']])
  })

  it("says so when the temporary file can't be removed either, keeping the original error", async () => {
    const { store } = await createMacPlatform()
    // Tauri reports errors as plain strings.
    fs.failRename = 'permission denied'
    fs.failRemove = new Error('read-only volume')
    const error = await store.write('a/panel.json', 'two').then(() => null, (e: unknown) => e as Error)
    expect(error?.message).toBe("permission denied. The temporary file /ws/a/panel.json.tmp couldn't be removed either (read-only volume); you can delete it.")
    expect(error?.cause).toBe('permission denied')
  })

  it('appends to logs, and writes nothing before a workspace is chosen', async () => {
    const { store } = await createMacPlatform()
    await store.append!('log.jsonl', 'a\n')
    await store.append!('log.jsonl', 'b\n')
    expect(fs.files.get('/ws/log.jsonl')).toBe('a\nb\n')
    fs.workspace = undefined
    fs.files.clear()
    const none = await createMacPlatform()
    await expect(none.store.write('a.json', 'x')).rejects.toThrow(/workspace folder/)
    expect(fs.files.size).toBe(0)
  })
})

describe('opening chromatograms', () => {
  it('reads the chosen .ab1 files as bytes, and returns null when nothing was chosen', async () => {
    const platform = await createMacPlatform()
    vi.mocked(open).mockResolvedValueOnce(['/data/run 1/forward.ab1', '/data/run 1/reverse.ab1'] as never)
    const files = await platform.openChromatograms!()
    expect(files?.map((f) => f.name)).toEqual(['forward.ab1', 'reverse.ab1'])
    expect([...files![0]!.bytes]).toEqual([65, 66, 73, 70])
    expect(vi.mocked(open).mock.calls[0]![0]).toMatchObject({ multiple: true, filters: [{ extensions: ['ab1', 'abi'] }] })
    vi.mocked(open).mockResolvedValueOnce(null)
    expect(await platform.openChromatograms!()).toBeNull()
  })

  it('names files picked on Windows by their file name', async () => {
    const platform = await createMacPlatform()
    vi.mocked(open).mockResolvedValueOnce(['C:\\data\\run 1\\forward.ab1'] as never)
    expect((await platform.openChromatograms!())?.map((f) => f.name)).toEqual(['forward.ab1'])
  })
})
