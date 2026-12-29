import fs from 'node:fs'
import path from 'node:path'

/** The names the owner typed, by conversation, in Kitchen's own file. Only those: an empty name removes one. */
export function openNames(file: string): { get(conversation: string): string | undefined; set(conversation: string, name: string): void } {
  // undefined: the file is there but cannot be read now, so it must not be written over
  const read = (): Map<string, string> | undefined => {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? new Map() : undefined
    }
    try {
      return new Map(Object.entries(JSON.parse(text) as object).filter((e): e is [string, string] => typeof e[1] === 'string'))
    } catch {
      // broken: a copy is kept, beside any earlier one, before a save replaces it
      try {
        fs.copyFileSync(file, file + '.bad', fs.constants.COPYFILE_EXCL)
      } catch {
        try {
          fs.copyFileSync(file, `${file}.${Date.now()}.bad`)
        } catch {
          return undefined
        }
      }
      return new Map()
    }
  }
  let names = read()
  return {
    get: (c) => names?.get(c),
    set(c, name) {
      names ??= read()
      if (!names) throw new Error('the names file cannot be read')
      const next = new Map(names)
      if (name) next.set(c, name)
      else next.delete(c)
      const tmp = `${file}.${process.pid}.tmp`
      fs.mkdirSync(path.dirname(file), { recursive: true })
      try {
        fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(next)), { flush: true }) // on disk before it replaces the old one
        fs.renameSync(tmp, file)
      } catch (e) {
        fs.rmSync(tmp, { force: true })
        throw e
      }
      names = next
    }
  }
}
