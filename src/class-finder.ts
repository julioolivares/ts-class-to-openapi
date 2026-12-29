/** Finds the declaration of a class that exists when the code runs. */
import type * as ts from './compiler/index.js'
import { getDeclaredProperties } from './class-members.js'

/** Words that go before a `;`, a `}` or a space without being a field. */
const JS_KEYWORDS: ReadonlySet<string> = new Set([
  'constructor',
  'static',
  'get',
  'set',
  'async',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'throw',
  'new',
  'delete',
  'typeof',
  'void',
  'try',
  'catch',
  'finally',
  'this',
  'super',
  'class',
  'const',
  'let',
  'var',
  'function',
  'yield',
  'await',
  'import',
  'export',
  'default',
  'extends',
  'implements',
  'in',
  'of',
  'do',
  'with',
  'continue',
  'instanceof',
  'true',
  'false',
  'null',
  'undefined',
])

/**
 * Finds the class with the name of a constructor. If there are several ones, and
 * no path to choose with, it takes the one whose properties are more similar.
 * @param filePath Only consider files whose path contains it, if any.
 */
function findClass(
  sources: ts.SourceIndex,
  cls: Function,
  filePath: string
): ts.ClassDeclaration | undefined {
  const matches = sources.findClasses(cls.name, filePath)
  const match =
    matches.length > 1 && !filePath ? findMostSimilar(cls, matches) : matches[0]
  return match?.node
}

/** The first one of the matches that share more properties with the class. */
function findMostSimilar(
  cls: Function,
  matches: readonly ts.ClassMatch[]
): ts.ClassMatch | undefined {
  const runtimeNames = new Set([
    ...findNamesInSource(cls),
    ...findNamesInPrototype(cls),
  ])

  let bestMatch: ts.ClassMatch | undefined
  let bestScore = -1
  for (const match of matches) {
    // The hidden ones too, because they exist when the code runs
    const score = match.node.members
      .flatMap(getDeclaredProperties)
      .filter(({ name }) => runtimeNames.has(name.text)).length
    if (score > bestScore) {
      bestScore = score
      bestMatch = match
    }
  }
  return bestMatch
}

/**
 * The names that look like a property in the text of a class. It is never
 * instantiated, because its constructor may do anything.
 */
function findNamesInSource(cls: Function): string[] {
  let source: string
  try {
    source = Function.prototype.toString.call(cls)
  } catch {
    // It might be unavailable for some kinds of classes
    return []
  }
  // Assignments of the constructor: `this.name = ...`
  const assigned = [...source.matchAll(/this\.(\w+)\s*=/g)]
  // Fields, which go after a `}` or a `;`, also if the code is minified
  const fields = [...source.matchAll(/[;}](\w+)(?=[=;}\s])/g)].filter(
    ([, name]) => !JS_KEYWORDS.has(name!)
  )
  return [...assigned, ...fields].map(([, name]) => name!)
}

/** Its methods and accessors. */
function findNamesInPrototype(cls: Function): string[] {
  try {
    return Object.getOwnPropertyNames(cls.prototype).filter(
      name => name !== 'constructor'
    )
  } catch {
    // An arrow function has no prototype
    return []
  }
}

export { findClass }
