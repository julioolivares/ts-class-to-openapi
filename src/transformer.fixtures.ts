import path from 'path'

const messages = {
  errors: {
    tsconfigNotFound: (path: string) => `tsconfig.json not found at ${path}`,
    classNotFound: (className: string) =>
      `Class ${className} not found in source files`,
    fileNotFound: (filePath: string) => `File ${filePath} not found`,
  },
}

const TS_CONFIG_DEFAULT_PATH = path.resolve(process.cwd(), 'tsconfig.json')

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

const jsPrimitives = {
  String: { type: 'String', value: 'string' },
  Any: { type: 'Any', value: 'string' },
  Unknown: { type: 'Unknown', value: 'string' },
  // On purpose: most numbers of a class without decorators are identifiers, and
  // the examples made from the schema must not show decimals. @IsNumber() asks
  // for them.
  Number: { type: 'Number', value: 'number', format: 'integer' },
  Boolean: { type: 'Boolean', value: 'boolean' },
  Symbol: { type: 'Symbol', value: 'string' },
  BigInt: { type: 'BigInt', value: 'integer', format: 'int64' },
  null: { type: 'null', value: 'null' },
  Object: { type: 'Object', value: 'object' },
  Array: { type: 'Array', value: 'array' },
  Date: { type: 'Date', value: 'string', format: 'date-time' },
  Function: { type: 'Function', value: 'function' },
  Buffer: { type: 'Buffer', value: 'string', format: 'binary' },
  Uint8Array: { type: 'Uint8Array', value: 'string', format: 'binary' },
  UploadFile: { type: 'UploadFile', value: 'string', format: 'binary' },
  UploadFileDto: { type: 'UploadFileDto', value: 'string', format: 'binary' },
  File: { type: 'File', value: 'string', format: 'binary' },
}

const validatorDecorators = {
  Length: { name: 'Length', type: 'string' },
  MinLength: { name: 'MinLength', type: 'string' },
  MaxLength: { name: 'MaxLength', type: 'string' },
  IsInt: { name: 'IsInt', type: 'integer', format: 'int32' },
  IsNumber: { name: 'IsNumber', type: 'number', format: 'double' },
  IsString: { name: 'IsString', type: 'string', format: 'string' },
  IsPositive: { name: 'IsPositive', type: 'integer' },
  IsDate: { name: 'IsDate', type: 'string', format: 'date-time' },
  IsEmail: { name: 'IsEmail', type: 'string', format: 'email' },
  IsNotEmpty: { name: 'IsNotEmpty' },
  IsOptional: { name: 'IsOptional' },
  IsBoolean: { name: 'IsBoolean', type: 'boolean' },
  IsArray: { name: 'IsArray', type: 'array' },
  Min: { name: 'Min' },
  Max: { name: 'Max' },
  ArrayNotEmpty: { name: 'ArrayNotEmpty' },
  ArrayMaxSize: { name: 'ArrayMaxSize' },
  ArrayMinSize: { name: 'ArrayMinSize' },
  IsEnum: { name: 'IsEnum', type: 'string' },
  IsIn: { name: 'IsIn' },
  IsNotIn: { name: 'IsNotIn' },
  Matches: { name: 'Matches' },
  IsUrl: { name: 'IsUrl', type: 'string', format: 'uri' },
  IsUUID: { name: 'IsUUID', type: 'string', format: 'uuid' },
  IsDateString: { name: 'IsDateString', type: 'string', format: 'date-time' },
}

const tsUtilityTypes = {
  Partial: { type: 'Partial', value: 'Partial<' },
  Required: { type: 'Required', value: 'Required<' },
}

const constants = {
  TS_CONFIG_DEFAULT_PATH,
  JS_KEYWORDS,
  jsPrimitives,
  validatorDecorators,
  tsUtilityTypes,
}

export { messages, constants }
