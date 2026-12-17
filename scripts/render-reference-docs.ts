// The docs site's reference pages, rendered from openapi.json (the API's
// own route definitions), one page per tag, so the reference cannot
// disagree with the API. Examples come from docs-examples.ts.
import { DOCS_EXAMPLES } from './docs-examples.ts';

type Schema = {
  readonly $ref?: string;
  readonly type?: string | readonly string[];
  readonly enum?: readonly unknown[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly required?: readonly string[];
  readonly items?: Schema;
  readonly anyOf?: readonly Schema[];
  readonly oneOf?: readonly Schema[];
  readonly additionalProperties?: Schema | boolean;
  readonly description?: string;
  readonly default?: unknown;
  readonly format?: string;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly maxLength?: number;
};
type Parameter = { readonly name: string; readonly in: string; readonly required?: boolean; readonly schema?: Schema; readonly description?: string };
type Operation = {
  readonly operationId: string;
  readonly tags: readonly string[];
  readonly summary: string;
  readonly description?: string;
  readonly parameters?: readonly Parameter[];
  readonly requestBody?: { readonly content: Readonly<Record<string, { readonly schema: Schema }>> };
  readonly responses: Readonly<Record<string, { readonly description: string; readonly content?: Readonly<Record<string, { readonly schema: Schema }>> }>>;
};
type Spec = { readonly info: { readonly title: string; readonly version: string }; readonly paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>; readonly components: { readonly schemas: Readonly<Record<string, Schema>> } };

const MAX_DEPTH = 4;
// Double braces in prose (the {{sign}} text tag) are code, which the site
// keeps from Vue's template syntax.
const codeBraces = (text: string): string => text.replaceAll(/\{\{[^}]*\}\}/gu, '`$&`');
const escapeCell = (text: string): string => codeBraces(text).replaceAll('|', '\\|').replaceAll('\n', ' ');

function resolve(spec: Spec, schema: Schema): Schema {
  if (schema.$ref === undefined) return schema;
  return spec.components.schemas[schema.$ref.replace('#/components/schemas/', '')] ?? {};
}

function describeType(spec: Spec, schema: Schema): string {
  if (schema.$ref !== undefined) return `\`${schema.$ref.replace('#/components/schemas/', '')}\``;
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants !== undefined) return variants.map((variant) => describeType(spec, variant)).join(' or ');
  if (schema.enum !== undefined) return schema.enum.map((value) => `\`${String(value)}\``).join(', ');
  if (schema.items !== undefined) return `array of ${describeType(spec, schema.items)}`;
  const type = typeof schema.type === 'string' ? schema.type : (schema.type?.join(' or ') ?? 'any');
  return schema.format === undefined ? type : `${type} (${schema.format})`;
}

type Row = { readonly name: string; readonly type: string; readonly required: boolean; readonly note: string };

function noteFor(schema: Schema): string {
  const bits: string[] = [];
  if (schema.description !== undefined) bits.push(schema.description);
  if (schema.default !== undefined) bits.push(`Default \`${JSON.stringify(schema.default)}\`.`);
  if (schema.minimum !== undefined || schema.maximum !== undefined) bits.push(`Range ${String(schema.minimum ?? '')} to ${String(schema.maximum ?? '')}.`);
  if (schema.maxLength !== undefined) bits.push(`At most ${String(schema.maxLength)} characters.`);
  return bits.join(' ');
}

type Position = { readonly prefix: string; readonly depth: number };

function collectRows(spec: Spec, schema: Schema, position: Position): Row[] {
  const { prefix, depth } = position;
  const object = resolve(spec, schema);
  const required = new Set(object.required ?? []);
  return Object.entries(object.properties ?? {}).flatMap(([name, property]) => {
    const resolved = resolve(spec, property);
    const path = prefix === '' ? name : `${prefix}.${name}`;
    const note = noteFor(property) || noteFor(resolved);
    const own: Row = { name: path, type: describeType(spec, property), required: required.has(name), note };
    const nested = resolved.properties !== undefined && depth < MAX_DEPTH ? collectRows(spec, resolved, { prefix: path, depth: depth + 1 }) : [];
    return [own, ...nested];
  });
}

function table(rows: readonly Row[]): string {
  if (rows.length === 0) return '';
  const lines = rows.map((row) => `| \`${row.name}\` | ${escapeCell(row.type)} | ${row.required ? 'yes' : 'no'} | ${escapeCell(row.note)} |`);
  return `| Field | Type | Required | Notes |\n| --- | --- | --- | --- |\n${lines.join('\n')}\n`;
}

function parameterTable(spec: Spec, parameters: readonly Parameter[], where: string): string {
  const rows = parameters.filter((parameter) => parameter.in === where).map((parameter) => ({
    name: parameter.name, type: describeType(spec, parameter.schema ?? {}), required: parameter.required === true, note: noteFor(parameter.schema ?? {}) || (parameter.description ?? ''),
  }));
  return rows.length === 0 ? '' : `**${where === 'path' ? 'Path' : 'Query'} parameters**\n\n${table(rows)}\n`;
}

function renderBody(spec: Spec, operation: Operation): string {
  const content = operation.requestBody?.content;
  if (content === undefined) return '';
  const schema = (content['application/json'] ?? Object.values(content)[0])?.schema;
  if (schema === undefined) return '';
  const types = Object.keys(content).map((type) => `\`${type}\``).join(' or ');
  const multipart = 'multipart/form-data' in content ? 'In multipart, nested fields use bracket paths such as `signer[name]` and `metadata[ref]`, and `file` is the PDF itself; the SDKs stream it.\n\n' : '';
  return `**Request body** (${types})\n\n${multipart}${table(collectRows(spec, schema, { prefix: '', depth: 0 }))}\n`;
}

function renderResponses(spec: Spec, operation: Operation): string {
  const lines = Object.entries(operation.responses).map(([status, response]) => {
    const schema = response.content?.['application/json']?.schema;
    const name = schema === undefined ? '' : ` (${describeType(spec, schema)})`;
    return `- \`${status}\`: ${response.description}${name}`;
  });
  return `**Responses**\n\n${lines.join('\n')}\n\nA \`4XX\` or \`5XX\` body is an \`Error\`: see [errors](/errors).\n`;
}

function renderExample(operation: Operation): string {
  const example = DOCS_EXAMPLES[operation.operationId];
  if (example === undefined) throw new TypeError(`scripts/docs-examples.ts has no example for ${operation.operationId}; add one.`);
  return `::: code-group\n\n\`\`\`bash [curl]\n${example.curl}\n\`\`\`\n\n\`\`\`ts [TypeScript]\n${example.typescript}\n\`\`\`\n\n\`\`\`python [Python]\n${example.python}\n\`\`\`\n\n\`\`\`rust [Rust]\n${example.rust}\n\`\`\`\n\n:::\n`;
}

function renderOperation(spec: Spec, route: { readonly method: string; readonly path: string }, operation: Operation): string {
  const parameters = operation.parameters ?? [];
  return [
    `## ${operation.summary} {#${operation.operationId}}`,
    `\`${route.method.toUpperCase()} ${route.path}\``,
    codeBraces(operation.description ?? ''),
    parameterTable(spec, parameters, 'path'),
    parameterTable(spec, parameters, 'query'),
    renderBody(spec, operation),
    renderResponses(spec, operation),
    renderExample(operation),
  ].filter((part) => part !== '').join('\n\n');
}

const slugify = (tag: string): string => tag.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-').replaceAll(/^-|-$/gu, '');

export type ReferencePage = { readonly path: string; readonly title: string; readonly markdown: string };

export function renderReferencePages(specJSON: string): ReferencePage[] {
  const spec = JSON.parse(specJSON) as Spec;
  const byTag = new Map<string, string[]>();
  for (const [path, methods] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(methods)) {
      const tag = operation.tags[0] ?? 'Other';
      byTag.set(tag, [...(byTag.get(tag) ?? []), renderOperation(spec, { method, path }, operation)]);
    }
  }
  const header = `<!-- Generated by pnpm docs:build from openapi.json (API version ${spec.info.version}). Do not edit by hand. -->`;
  return [...byTag.entries()].map(([tag, sections]) => ({
    path: `reference/${slugify(tag)}.md`, title: tag, markdown: `${header}\n\n# ${tag}\n\n${sections.join('\n\n')}\n`,
  }));
}
