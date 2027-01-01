import { readFileSync } from 'node:fs'
import { relative, sep } from 'node:path'
import type { Program } from 'typescript/sync'
import { isClassDeclaration } from 'typescript/ast'
import type { ClassDeclaration, SourceFile } from 'typescript/ast'
import type { ProjectConfig } from './project.js'
import { isDeclarationFile } from './syntax.js'

/** A file of the program, with its syntax tree. */
interface IndexedFile {
  /** Position of the file in the program, which decides who comes first. */
  readonly fileIndex: number
  readonly sourceFile: SourceFile
}

/** A class, and the file that declares it. */
interface ClassMatch extends IndexedFile {
  readonly node: ClassDeclaration
}

/**
 * What may sit between `class` and the class name, then the name itself.
 * U+0085 and U+200B are white space for TypeScript but not for `\s`.
 */
const CLASS_NAME =
  /class(?:[\s\u0085\u200b]|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n\r\u2028\u2029]*[\n\r\u2028\u2029])+([\p{ID_Start}$_\\][\p{ID_Continue}$\u200c\u200d\\]*)/uy

/** The name, or an escape sequence that could be part of it. */
const TRANSFORM_NAME = /\btransform\b|\\u/

const isUtf16 = (content: Buffer): boolean =>
  (content[0] === 0xff && content[1] === 0xfe) ||
  (content[0] === 0xfe && content[1] === 0xff)

/**
 * Path of each file of a program, as `sourceOptions.filePath` is compared to it.
 *
 * Which class is chosen depends on it, so these are the paths of TypeScript 6:
 * relative to the project for the files that the tsconfig includes, unless
 * another file imported them before their turn, and the full path for the rest.
 * The difference is in the folders above the project. For example, everything
 * in `/app` has 'app/' in its full path.
 */
function getFilePaths(
  fileNames: readonly string[],
  { cwd, rootFiles }: ProjectConfig
): string[] {
  const paths = [...fileNames]
  const indexes = new Map(fileNames.map((fileName, index) => [fileName, index]))
  // A file goes after everything it imports, so the ones between a root file and
  // the next one were loaded by the latter
  let firstOfRoot = 0
  for (const rootFile of rootFiles) {
    const index = indexes.get(rootFile)
    if (index === undefined || index < firstOfRoot) continue
    paths[index] = relative(cwd, rootFile).replaceAll(sep, '/')
    firstOfRoot = index + 1
  }
  return paths
}

/** A copy that does not keep alive the whole text the string was cut from. */
const detach = (text: string): string => Buffer.from(text).toString()

/**
 * Which files may declare each class, according to their text.
 *
 * It only holds strings, so it is still useful after the compiler is closed: a
 * class that is not here does not exist, and nobody needs to be asked.
 */
class SourceCatalog {
  private readonly filesByClass = new Map<string, number[]>()
  /** Files whose text could not be searched, so they may declare anything. */
  private unsearchable: number[] = []
  /** Files where the name `transform` appears, so they may call it. */
  readonly filesMentioningTransform: number[] = []

  /** @param filePaths What `sourceOptions.filePath` is compared to. */
  constructor(
    readonly fileNames: readonly string[],
    private readonly filePaths: readonly string[]
  ) {
    fileNames.forEach((fileName, fileIndex) =>
      this.addFile(fileName, fileIndex)
    )
  }

  /** False only if no file chosen by `filePath` declares the class. */
  mayDeclare(className: string, filePath: string): boolean {
    return (
      this.unsearchable.length > 0 ||
      this.chooseFiles(this.filesDeclaring(className), filePath).length > 0
    )
  }

  /**
   * Keeps the files whose path contains `filePath`. If there are none, it tries
   * again with their full paths.
   */
  chooseFiles(
    fileIndexes: readonly number[],
    filePath: string
  ): readonly number[] {
    const chosenBy = (paths: readonly string[]): number[] =>
      fileIndexes.filter(fileIndex => paths[fileIndex]!.includes(filePath))

    const chosen = chosenBy(this.filePaths)
    return chosen.length > 0 ? chosen : chosenBy(this.fileNames)
  }

  /** In program order. Files that could not be searched are not included. */
  filesDeclaring(className: string): readonly number[] {
    return this.filesByClass.get(className) ?? []
  }

  /** Replaces a guess with the files that are known to declare the class. */
  confirm(className: string, fileIndexes: readonly number[]): void {
    this.filesByClass.set(className, [...new Set(fileIndexes)])
  }

  /** Completes the catalog with the real class names of unsearchable files. */
  resolveUnsearchable(
    getClassNames: (fileIndex: number) => readonly string[]
  ): void {
    for (const fileIndex of this.unsearchable) {
      for (const name of getClassNames(fileIndex)) {
        const files = new Set([...this.filesDeclaring(name), fileIndex])
        this.filesByClass.set(
          name,
          [...files].sort((a, b) => a - b)
        )
      }
    }
    this.unsearchable = []
  }

  /** Records what the text of a file says. */
  private addFile(fileName: string, fileIndex: number): void {
    // Declaration files cannot contain calls
    const mayCall = !isDeclarationFile(fileName)
    const content = this.read(fileName)

    if (!content) {
      this.unsearchable.push(fileIndex)
      if (mayCall) this.filesMentioningTransform.push(fileIndex)
      return
    }

    if (mayCall && TRANSFORM_NAME.test(content.toString('latin1'))) {
      this.filesMentioningTransform.push(fileIndex)
    }
    if (content.includes('class')) {
      this.addClasses(content.toString('utf8'), fileIndex)
    }
  }

  /** Bytes of a file, or undefined if its text cannot be searched as UTF-8. */
  private read(fileName: string): Buffer | undefined {
    try {
      const content = readFileSync(fileName)
      return isUtf16(content) ? undefined : content
    } catch {
      // Not a plain file on disk: only the compiler can tell what is inside
      return undefined
    }
  }

  private addClasses(text: string, fileIndex: number): void {
    const names = new Set<string>()
    for (
      let start = text.indexOf('class');
      start !== -1;
      start = text.indexOf('class', start + 5)
    ) {
      CLASS_NAME.lastIndex = start
      const name = CLASS_NAME.exec(text)?.[1]
      if (name) names.add(name)
    }

    // Unicode escapes: let the syntax tree tell the real name
    if ([...names].some(name => name.includes('\\'))) {
      this.unsearchable.push(fileIndex)
      return
    }
    for (const name of names) {
      const files = this.filesByClass.get(name)
      if (files) files.push(fileIndex)
      else this.filesByClass.set(detach(name), [fileIndex])
    }
  }
}

/**
 * Finds classes by name across every file of the program.
 *
 * Fetching the syntax tree of a file is expensive (the default libraries and
 * `node_modules` alone are tens of megabytes), so only the files that may
 * declare the class according to the catalog are fetched. The catalog can only
 * be wrong by naming too many files: the syntax tree always decides.
 */
class SourceIndex {
  readonly catalog: SourceCatalog
  private readonly matches = new Map<string, readonly ClassMatch[]>()

  constructor(
    private readonly program: Program,
    config: ProjectConfig
  ) {
    const fileNames = program.getSourceFileNames()
    this.catalog = new SourceCatalog(fileNames, getFilePaths(fileNames, config))
  }

  /**
   * Top level classes with the given name, in program order.
   * @param filePath Only in the files chosen by it. All of them if it is empty.
   */
  findClasses(name: string, filePath = ''): readonly ClassMatch[] {
    let matches = this.matches.get(name)
    if (!matches) {
      matches = this.loadClasses(name)
      this.matches.set(name, matches)
    }
    if (!filePath) return matches

    const files = this.catalog.chooseFiles(
      matches.map(({ fileIndex }) => fileIndex),
      filePath
    )
    return matches.filter(({ fileIndex }) => files.includes(fileIndex))
  }

  /** Top level classes with a name of the chosen files, in program order. */
  findClassesIn(isIncluded: (fileName: string) => boolean): ClassDeclaration[] {
    return this.catalog.fileNames.flatMap((fileName, fileIndex) =>
      !isDeclarationFile(fileName) &&
      !fileName.includes('/node_modules/') &&
      isIncluded(fileName)
        ? this.classesIn(fileIndex)
            .map(({ node }) => node)
            .filter(({ name }) => name)
        : []
    )
  }

  /** Files where the name `transform` appears, in program order. */
  filesMentioningTransform(): IndexedFile[] {
    return this.catalog.filesMentioningTransform.flatMap(fileIndex =>
      this.load(fileIndex)
    )
  }

  /** Reads the syntax trees that the catalog suggests, and corrects it. */
  private loadClasses(name: string): readonly ClassMatch[] {
    this.catalog.resolveUnsearchable(fileIndex =>
      this.classesIn(fileIndex).flatMap(({ node }) => node.name?.text ?? [])
    )

    const candidates = this.catalog.filesDeclaring(name)
    if (candidates.length === 0) return []

    const matches = candidates
      .flatMap(fileIndex => this.classesIn(fileIndex))
      .filter(({ node }) => node.name?.text === name)
    this.catalog.confirm(
      name,
      matches.map(({ fileIndex }) => fileIndex)
    )
    return matches
  }

  /** Every top level class of a file. */
  private classesIn(fileIndex: number): ClassMatch[] {
    return this.load(fileIndex).flatMap(file =>
      file.sourceFile.statements
        .filter(isClassDeclaration)
        .map(node => ({ ...file, node }))
    )
  }

  /** The syntax tree of a file, or nothing if the program does not have it. */
  private load(fileIndex: number): IndexedFile[] {
    const fileName = this.catalog.fileNames[fileIndex]!
    const sourceFile = this.program.getSourceFile(fileName)
    return sourceFile ? [{ fileIndex, sourceFile }] : []
  }
}

export { SourceCatalog, SourceIndex, type ClassMatch }
