/** Chooses files with the patterns that are given to the command line. */
import { isAbsolute, relative, resolve, sep } from 'node:path'

/**
 * Creates a function that says if a pattern includes a file. A pattern is a
 * file, a folder with everything inside, or a glob with `*`, `**`, `?` and
 * `{a,b}`. The command line expands it because not every shell does.
 * @param cwd What the patterns are relative to.
 */
function createFileMatcher(
  pattern: string,
  cwd: string
): (fileName: string) => boolean {
  const path = pattern.replaceAll(sep, '/')
  // What goes before the glob is a folder, which may be above `cwd`
  const globStart = path.search(/[^/]*[*?{]/)
  const isGlob = globStart !== -1
  const folder = resolve(cwd, isGlob ? path.slice(0, globStart) : path)
  const toRelative = (fileName: string): string =>
    relative(folder, fileName).replaceAll(sep, '/')

  const glob = isGlob
    ? toRelative(resolve(folder, path.slice(globStart)))
    : '**'
  const flags = process.platform === 'win32' ? 'iu' : 'u'
  const regExp = new RegExp(`^${toRegExpSource(glob)}(?:/.*)?$`, flags)
  return fileName => {
    const name = toRelative(fileName)
    // It is absolute if the file is in another drive of Windows
    const isInside = !name.startsWith('../') && !isAbsolute(name)
    return isInside && regExp.test(name)
  }
}

function toRegExpSource(glob: string): string {
  return glob.replace(
    /\*\*\/|\*\*|\*|\?|\{[^{}]*\}|[\\^$.+()[\]{}|/]/g,
    token => {
      if (token === '**/') return '(?:.*/)?'
      if (token === '**') return '.*'
      if (token === '*') return '[^/]*'
      if (token === '?') return '[^/]'
      if (token.length > 1) {
        const options = token.slice(1, -1).split(',').map(toRegExpSource)
        return `(?:${options.join('|')})`
      }
      return `\\${token}`
    }
  )
}

export { createFileMatcher }
