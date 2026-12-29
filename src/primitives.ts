/**
 * The types that JavaScript and the platforms define: how they are called, and
 * what they are in JSON.
 */

/** Without a value, the ones that are described as another one of the list. */
const jsPrimitives = {
  String: { type: 'String', value: 'string' },
  Any: { type: 'Any' },
  Unknown: { type: 'Unknown' },
  // On purpose: most numbers of a class without decorators are identifiers, and
  // the examples made from the schema must not show decimals. @IsNumber() asks
  // for them.
  Number: { type: 'Number', value: 'number', format: 'integer' },
  Boolean: { type: 'Boolean', value: 'boolean' },
  Symbol: { type: 'Symbol' },
  BigInt: { type: 'BigInt', value: 'integer', format: 'int64' },
  null: { type: 'null', value: 'null' },
  Object: { type: 'Object', value: 'object' },
  Array: { type: 'Array', value: 'array' },
  Date: { type: 'Date', value: 'string', format: 'date-time' },
  Buffer: { type: 'Buffer' },
  Uint8Array: { type: 'Uint8Array' },
  UploadFile: { type: 'UploadFile', value: 'string', format: 'binary' },
  UploadFileDto: { type: 'UploadFileDto' },
  File: { type: 'File' },
}

const PRIMITIVE_NAMES: ReadonlySet<string> = new Set(
  Object.values(jsPrimitives).map(({ type }) => type.toLowerCase())
)

const UPLOAD_FILE_NAMES: ReadonlySet<string> = new Set(
  [jsPrimitives.UploadFile.type, jsPrimitives.UploadFileDto.type].map(type =>
    type.toLowerCase()
  )
)

/** Whether a type is one of these, in upper or lower case. */
const isPrimitiveName = (name: string): boolean =>
  PRIMITIVE_NAMES.has(name.toLowerCase())

/**
 * Whether a type is `UploadFile` or `UploadFileDto`, the files that applications
 * declare themselves. `File` and `Buffer` are types of the platform.
 */
const isUploadFileOrDtoName = (name: string): boolean =>
  UPLOAD_FILE_NAMES.has(name.toLowerCase())

/**
 * Whether a type is one of the binary data of the platform. They may have a type
 * argument that says nothing about the data: `Uint8Array<ArrayBuffer>`.
 */
const isBinaryName = (name: string): boolean =>
  name === jsPrimitives.Buffer.type || name === jsPrimitives.Uint8Array.type

export { isBinaryName, isPrimitiveName, isUploadFileOrDtoName, jsPrimitives }
