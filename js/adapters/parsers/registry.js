/*
 * JESKO Flight Dynamics - Device Adapter System
 * Parser Registry
 * ----------------------------------------------------
 * Every flight computer speaks its own language. A parser turns one raw
 * line of that language into the common data model.
 *
 * A parser is a small object:
 *
 *   {
 *     label:   'name shown in the parser list',
 *     detect:  function (line) { return true; },   // is this my format?
 *     parse:   function (line) { return { sample: {...}, extra: {...} }; }
 *   }
 *
 * Registering a new parser is one line:
 *
 *   registerParser('my-flight-computer', myFlightComputer);
 *
 * The parser then shows up in the Parser list of the ground station and
 * can be picked for any data source.
 */

const registry = new Map();

/** register one parser - one line is enough */
export function registerParser(name, parser) {
  if (!name || !parser || typeof parser.parse !== 'function') {
    throw new Error('a parser needs a name and a parse() function');
  }
  const p = Object.assign({ name: name, label: name, detect: function () { return false; } }, parser);
  p.name = name;
  registry.set(name, p);
  return p;
}

/** one parser by name */
export function getParser(name) {
  return registry.get(name) || null;
}

/** every registered parser, in the order they were registered */
export function listParsers() {
  return Array.from(registry.values());
}

/** the names of every registered parser */
export function parserNames() {
  return Array.from(registry.keys());
}

/**
 * Find the parser that recognises this line.
 * The first registered parser that says yes wins.
 */
export function detectParser(line) {
  const parsers = listParsers();
  for (let i = 0; i < parsers.length; i++) {
    try {
      if (parsers[i].detect(line)) return parsers[i];
    } catch (e) { /* a broken detector must not stop the search */ }
  }
  return null;
}

/** take a parser away (used by the tests) */
export function unregisterParser(name) {
  return registry.delete(name);
}
