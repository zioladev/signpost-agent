// check-args.js: do these arguments fit the tool's own schema?
//
// Adapted from validateInput and its list of supported keywords in @zioladev/interop-runtime 0.1.1
// (src/normalize.ts), Copyright 2026 Ziola, Apache License 2.0, see LICENSE. Changed here: it
// follows nested objects and lists, checks every keyword on that list, and says what is wrong.
//
// It also refuses a whole number that JavaScript can't hold exactly, whatever the schema says.
//
// It only says yes or no. It never renames, drops, converts or fills in anything, because a
// guess about an argument could change what a visitor is asked to approve.
//
// The site stays the authority on its own arguments. A keyword that isn't checked here comes
// back in `unchecked`, so that nobody takes it for checked.

const CHECKED = ['type', 'properties', 'required', 'items', 'enum', 'minimum', 'maximum', 'minLength', 'maxLength', 'additionalProperties'];
const NOTES = ['description', 'default', 'examples', 'title', 'deprecated', 'readOnly', 'writeOnly', '$comment', '$schema', '$id'];
const plain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const FITS = {
  string: (v) => typeof v === 'string',
  number: (v) => typeof v === 'number' && Number.isFinite(v),
  integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === 'boolean',
  array: Array.isArray,
  object: plain,
  null: (v) => v === null,
};

/** @returns {{ wrong: string[], unchecked: string[] }} */
export function checkArgs(schema, args) {
  const wrong = [], unchecked = new Set();

  const look = (rule, value, at) => {
    if (rule === false) return void wrong.push(`${at} isn't allowed`);
    if (!plain(rule)) return;
    const others = Object.keys(rule).filter((k) => !CHECKED.includes(k) && !NOTES.includes(k));
    for (const k of others) unchecked.add(k);

    const types = [rule.type].flat().filter((t) => typeof t === 'string');
    if (types.length && !types.some((t) => (Object.hasOwn(FITS, t) ? FITS[t](value) : (unchecked.add('type'), true)))) {
      return void wrong.push(`${at} has to be of type ${types.join(' or ')}`);
    }
    if (Array.isArray(rule.enum) && !rule.enum.some((v) => JSON.stringify(v) === JSON.stringify(value))) wrong.push(`${at} has to be one of ${JSON.stringify(rule.enum)}`);
    if (typeof value === 'number') {
      if (value < rule.minimum) wrong.push(`${at} has to be at least ${rule.minimum}`);
      if (value > rule.maximum) wrong.push(`${at} has to be at most ${rule.maximum}`);
    }
    if (typeof value === 'string') {
      const { length } = [...value];
      if (length < rule.minLength) wrong.push(`${at} has to have at least ${rule.minLength} characters`);
      if (length > rule.maxLength) wrong.push(`${at} has to have at most ${rule.maxLength} characters`);
    }
    if (Array.isArray(value)) value.forEach((v, i) => look(rule.items, v, `${at}[${i}]`));
    if (!plain(value)) return;

    const inside = (name) => (at === 'the arguments' ? name : `${at}.${name}`);
    const known = plain(rule.properties) ? rule.properties : {};
    for (const name of Array.isArray(rule.required) ? rule.required : []) if (!Object.hasOwn(value, name)) wrong.push(`${inside(name)} is missing`);
    for (const [name, v] of Object.entries(value)) {
      if (Object.hasOwn(known, name)) look(known[name], v, inside(name));
      else if (rule.additionalProperties !== undefined) look(rule.additionalProperties, v, inside(name));
      // A schema that names its arguments and says nothing of others would let them through
      // unseen. That is where a model's own word for one ends up, so it is refused here, unless
      // a keyword that isn't checked may be what allows it.
      else if (Object.keys(known).length && !others.length) wrong.push(`${inside(name)} isn't one of ${JSON.stringify(Object.keys(known))}`);
    }
  };

  // Past 2^53 a whole number has already been rounded when it gets here, so it may not be the one
  // that was meant. An identifier that long has to be text.
  const exact = (value, at) => {
    if (Number.isInteger(value) && !Number.isSafeInteger(value)) wrong.push(`${at} is a whole number too large to be passed on exactly`);
    else if (Array.isArray(value)) value.forEach((v, i) => exact(v, `${at}[${i}]`));
    else if (plain(value)) for (const [name, v] of Object.entries(value)) exact(v, at === 'the arguments' ? name : `${at}.${name}`);
  };

  look(schema, args, 'the arguments');
  exact(args, 'the arguments');
  return { wrong, unchecked: [...unchecked] };
}
