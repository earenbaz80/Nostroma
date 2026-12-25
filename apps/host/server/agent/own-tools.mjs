/**
 * Tool registry for Nostroma's own agent loop.
 *
 * A tool definition has a canonical name, description, JSON Schema parameters, an optional
 * Settings group, an optional availability check and an async execute(args, context) handler.
 * The model only ever sees canonical schemas for tools that are enabled in Settings -> Tools and
 * available for the current context. Arguments are normalised, coerced and validated before any
 * handler runs. Every result is one JSON string; failures and thrown errors follow the same shape:
 * { "ok": false, "error": { "code", "message" } }.
 */

const NUMERIC_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

const errorJson = (code, message) => JSON.stringify({ ok: false, error: { code, message } });

/** JSON with sorted keys, so duplicates with the same arguments in another order share one key. */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function settingsOff(context) {
  const view = context?.tools;
  const off = view?.off;
  if (off instanceof Set) return off;
  if (Array.isArray(off)) return new Set(off);
  return new Set();
}

const ARG_ALIASES = Object.freeze({
  file_path: ['filePath', 'filepath', 'filename', 'file', 'path'],
  content: ['contents', 'text', 'body', 'file_text'],
  old_string: ['oldString', 'old_str', 'oldText', 'old_text'],
  new_string: ['newString', 'new_str', 'newText', 'new_text'],
  replace_all: ['replaceAll'],
  command: ['cmd', 'shell_command'],
  timeout_ms: ['timeoutMs'],
  run_in_background: ['runInBackground'],
  max_results: ['maxResults'],
  ignore_case: ['ignoreCase'],
});

/** Map common model spellings to a canonical argument only when the schema defines that argument. */
function normaliseAliases(raw, schema) {
  const props = schema?.properties ?? {};
  let out = raw;
  for (const [canonical, aliases] of Object.entries(ARG_ALIASES)) {
    if (!Object.hasOwn(props, canonical) || Object.hasOwn(raw, canonical)) continue;
    for (const alias of aliases) {
      if (alias === canonical || Object.hasOwn(props, alias) || !Object.hasOwn(raw, alias)) continue;
      if (out === raw) out = { ...raw };
      out[canonical] = out[alias];
      delete out[alias];
      break;
    }
  }
  return out;
}

const typeLabel = type => ({
  string: 'text', integer: 'a whole number', number: 'a number', boolean: 'true or false',
  array: 'a list', object: 'an object', null: 'null',
})[type] ?? String(type);

const typeListLabel = types => types.map(typeLabel).join(' or ');

function matchesType(type, value) {
  switch (type) {
    case 'string': return typeof value === 'string';
    case 'integer': return typeof value === 'number' && Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'array': return Array.isArray(value);
    case 'object': return !!value && typeof value === 'object' && !Array.isArray(value);
    case 'null': return value === null;
    default: return true;
  }
}

function coerceNumeric(value, types) {
  if (typeof value !== 'string') return value;
  if (!types.includes('integer') && !types.includes('number')) return value;
  const text = value.trim();
  if (!NUMERIC_TEXT.test(text)) return value;
  const number = Number(text);
  if (!Number.isFinite(number)) return value;
  if (types.includes('integer') && !types.includes('number') && !Number.isInteger(number)) return value;
  return number;
}

/** Accept "true", "false" and an empty optional flag from local models as booleans; other targets stay strict. */
function coerceBoolean(value, types, local) {
  if (!local) return value;
  if (typeof value !== 'string' || !types.includes('boolean') || types.includes('string')) return value;
  const text = value.trim().toLowerCase();
  if (text === 'true') return true;
  if (text === 'false' || text === '') return false;
  return value;
}

/** Validate one value and return { value } with coercions applied, or { error } with a plain sentence. */
function validateValue(tool, value, schema, path, local = false) {
  const label = path || 'the arguments';
  const types = schema?.type ? (Array.isArray(schema.type) ? schema.type : [schema.type]) : [];
  let next = coerceNumeric(value, types);
  next = coerceBoolean(next, types, local);
  if (types.length && !types.some(type => matchesType(type, next))) {
    return { error: `The tool "${tool}" expects "${label}" to be ${typeListLabel(types)}.` };
  }
  if (Array.isArray(schema?.enum) && !schema.enum.includes(next)) {
    return { error: `The tool "${tool}" expects "${label}" to be one of: ${schema.enum.map(String).join(', ')}.` };
  }
  if (typeof next === 'number') {
    if (Number.isFinite(schema?.minimum) && next < schema.minimum) return { error: `The tool "${tool}" expects "${label}" to be at least ${schema.minimum}.` };
    if (Number.isFinite(schema?.maximum) && next > schema.maximum) return { error: `The tool "${tool}" expects "${label}" to be at most ${schema.maximum}.` };
  }
  if (typeof next === 'string') {
    if (Number.isFinite(schema?.minLength) && next.length < schema.minLength) return { error: `The tool "${tool}" expects "${label}" to be at least ${schema.minLength} characters.` };
    if (Number.isFinite(schema?.maxLength) && next.length > schema.maxLength) return { error: `The tool "${tool}" expects "${label}" to be at most ${schema.maxLength} characters.` };
  }
  if (Array.isArray(next)) {
    if (Number.isFinite(schema?.minItems) && next.length < schema.minItems) return { error: `The tool "${tool}" expects "${label}" to have at least ${schema.minItems} items.` };
    if (Number.isFinite(schema?.maxItems) && next.length > schema.maxItems) return { error: `The tool "${tool}" expects "${label}" to have at most ${schema.maxItems} items.` };
    if (schema?.items) {
      const out = [];
      for (let i = 0; i < next.length; i++) {
        const inner = validateValue(tool, next[i], schema.items, `${path}[${i}]`, local);
        if (inner.error) return inner;
        out.push(inner.value);
      }
      next = out;
    }
  } else if (next && typeof next === 'object') {
    const inner = validateObject(tool, next, schema, path, local);
    if (inner.error) return inner;
    next = inner.value;
  }
  return { value: next };
}

function validateObject(tool, raw, schema, prefix = '', local = false) {
  const props = schema?.properties ?? {};
  const required = Array.isArray(schema?.required) ? schema.required : [];
  const out = {};
  for (const key of required) {
    if (!Object.hasOwn(raw, key) || raw[key] === undefined) {
      const path = prefix ? `${prefix}.${key}` : key;
      return { error: `The tool "${tool}" needs "${path}".` };
    }
  }
  for (const [key, value] of Object.entries(raw)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!Object.hasOwn(props, key)) {
      if (schema?.additionalProperties === true) { out[key] = value; continue; }
      return { error: `The tool "${tool}" does not accept "${path}".` };
    }
    const checked = validateValue(tool, value, props[key], path, local);
    if (checked.error) return checked;
    out[key] = checked.value;
  }
  return { value: out };
}

export function createOwnTools({ definitions = [], tools = () => undefined, platform = process.platform } = {}) {
  const registry = new Map();
  let settingsProvider = tools;

  function register(definition) {
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('A tool definition must be an object.');
    const name = String(definition.name ?? '');
    if (!TOOL_NAME.test(name)) throw new Error(`The tool name "${name}" must start with a letter and use lowercase letters, digits or underscores.`);
    if (typeof definition.description !== 'string' || !definition.description.trim()) throw new Error(`The tool "${name}" needs a description.`);
    if (definition.group !== undefined && (typeof definition.group !== 'string' || !definition.group.trim())) throw new Error(`The tool "${name}" has an invalid group.`);
    const parameters = definition.parameters;
    if (typeof parameters !== 'function' && (!parameters || parameters.type !== 'object' || !parameters.properties || typeof parameters.properties !== 'object' || Array.isArray(parameters.properties))) {
      throw new Error(`The tool "${name}" needs an object JSON schema for its parameters.`);
    }
    if (typeof definition.execute !== 'function') throw new Error(`The tool "${name}" needs an execute handler.`);
    if (registry.has(name)) throw new Error(`A tool named "${name}" is already registered.`);
    registry.set(name, definition);
    return definition;
  }

  const contextOf = context => ({ platform, ...(context && typeof context === 'object' ? context : {}) });

  function schemaFor(definition, context) {
    const raw = typeof definition.parameters === 'function' ? definition.parameters(context) : definition.parameters;
    if (!raw || raw.type !== 'object' || !raw.properties || typeof raw.properties !== 'object' || Array.isArray(raw.properties)) {
      throw new Error(`The tool "${definition.name}" needs an object JSON schema for its parameters.`);
    }
    return raw;
  }

  function availableContext(context) {
    const ctx = contextOf(context);
    if (!ctx.tools && typeof settingsProvider === 'function') {
      try { ctx.tools = settingsProvider() ?? undefined; } catch { ctx.tools = undefined; }
    }
    return ctx;
  }

  function isAvailable(name, context) {
    const definition = registry.get(name);
    if (!definition) return false;
    const ctx = availableContext(context);
    if (definition.group && settingsOff(ctx).has(definition.group)) return false;
    if (typeof definition.available !== 'function') return definition.available !== false;
    try { return definition.available(ctx) !== false; } catch { return false; }
  }

  /** Only enabled and available tools reach the model, always with their canonical schema. */
  function openAiSchemas(context) {
    const ctx = availableContext(context);
    return [...registry.values()]
      .filter(definition => isAvailable(definition.name, ctx))
      .map(definition => ({
        type: 'function',
        function: { name: definition.name, description: definition.description, parameters: schemaFor(definition, ctx) },
      }));
  }

  function names(context) {
    return [...registry.values()].filter(definition => isAvailable(definition.name, context)).map(definition => definition.name);
  }

  function prepareFor(name, rawArgs, context) {
    const definition = registry.get(name);
    if (!definition) return { ok: false, code: 'unknown_tool', message: `The tool "${String(name ?? '')}" is not registered.` };
    const ctx = availableContext(context);
    if (!isAvailable(name, ctx)) return { ok: false, code: 'tool_unavailable', message: `The tool "${name}" is not available now.` };

    let args = rawArgs;
    if (typeof args === 'string') {
      const text = args.trim();
      if (!text) args = {};
      else {
        try { args = JSON.parse(text); } catch {
          return { ok: false, code: 'invalid_arguments', message: `The arguments for "${name}" were not valid JSON.` };
        }
      }
    } else if (args === undefined || args === null) {
      args = {};
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      return { ok: false, code: 'invalid_arguments', message: `The arguments for "${name}" must be a JSON object.` };
    }

    let parameters;
    try { parameters = schemaFor(definition, ctx); } catch (e) {
      return { ok: false, code: 'tool_error', message: e?.message ? String(e.message) : `The tool "${name}" has no usable parameters.` };
    }
    args = normaliseAliases(args, parameters);
    const checked = validateObject(name, args, parameters, '', ctx.local === true);
    if (checked.error) return { ok: false, code: 'invalid_arguments', message: checked.error };
    return { ok: true, definition, args: checked.value, ctx };
  }

  /** Validate a call without running it; returns canonical arguments and a stable duplicate key. */
  function prepare(name, rawArgs, context) {
    const prepared = prepareFor(name, rawArgs, context);
    if (!prepared.ok) return { ok: false, code: prepared.code, message: prepared.message };
    return { ok: true, args: prepared.args, key: `${prepared.definition.name}\0${stableStringify(prepared.args)}` };
  }

  async function runTool(name, rawArgs, context) {
    const prepared = prepareFor(name, rawArgs, context);
    if (!prepared.ok) return errorJson(prepared.code, prepared.message);
    const { definition, args, ctx } = prepared;

    let value;
    try {
      value = await definition.execute(args, ctx);
    } catch (e) {
      const message = e && typeof e.message === 'string' && e.message.trim() ? e.message : `The tool "${name}" failed.`;
      return errorJson('tool_error', message);
    }
    try {
      const text = JSON.stringify(value === undefined ? null : value);
      if (typeof text !== 'string') throw new Error('not serialisable');
      return text;
    } catch {
      return errorJson('tool_error', `The result of "${name}" could not be turned into JSON.`);
    }
  }

  for (const definition of definitions) register(definition);

  function unregister(name) { return registry.delete(name); }

  return {
    register,
    unregister,
    get: name => registry.get(name) ?? null,
    names,
    isAvailable,
    openAiSchemas,
    prepare,
    runTool,
    setTools(provider) { settingsProvider = typeof provider === 'function' ? provider : () => provider; },
  };
}
