// A small JSON5 reader (https://spec.json5.org): comments, trailing commas,
// unquoted keys, single-quoted and multi-line strings, hex / signed / leading-
// or trailing-dot numbers, Infinity and NaN. Expo reads app.json with JSON5,
// so a file Expo accepts must not be reported as broken here.

const WHITESPACE = /[\s\uFEFF\u00A0\u2028\u2029]/;
const IDENTIFIER = /[$_\p{L}\p{Nl}][$_\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}\p{Pc}\u200C\u200D]*/uy;
const IDENTIFIER_PART = /[$_\p{L}\p{Nl}\p{Nd}\p{Mn}\p{Mc}\p{Pc}\u200C\u200D]+/uy;
const UNICODE_ESCAPE = /\\u([0-9a-fA-F]{4})/y;
const NUMBER = /[+-]?(?:Infinity|NaN|0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?![$\w])/y;
const LITERAL = /(?:true|false|null)(?![$\w])/y;
const SIMPLE_ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };

/** Parse JSON5 text. Throws a SyntaxError that names the line and column. */
export function parseJson5(text) {
  text = String(text);
  let i = 0;

  const fail = (what) => {
    const before = text.slice(0, i).split('\n');
    throw new SyntaxError(`${what} at line ${before.length} column ${before[before.length - 1].length + 1}`);
  };
  const unexpected = () => fail(i >= text.length ? 'Unexpected end of input' : `Unexpected "${text[i]}"`);

  const skip = () => {
    for (;;) {
      const c = text[i];
      if (c !== undefined && WHITESPACE.test(c)) i++;
      else if (c === '/' && text[i + 1] === '/') {
        while (i < text.length && !'\n\r\u2028\u2029'.includes(text[i])) i++;
      } else if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        if (end === -1) { i = text.length; fail('Unterminated comment'); }
        i = end + 2;
      } else return;
    }
  };

  const sticky = (re) => {
    re.lastIndex = i;
    const m = re.exec(text);
    if (m) i += m[0].length;
    return m?.[0];
  };

  // An unquoted key; any of its characters may be written as a \uXXXX escape.
  const identifier = () => {
    let out = '';
    for (;;) {
      UNICODE_ESCAPE.lastIndex = i;
      const esc = UNICODE_ESCAPE.exec(text);
      if (esc) { out += String.fromCharCode(parseInt(esc[1], 16)); i += esc[0].length; continue; }
      const part = sticky(out === '' ? IDENTIFIER : IDENTIFIER_PART);
      if (part === undefined) return out === '' ? undefined : out;
      out += part;
    }
  };

  const string = () => {
    const quote = text[i++];
    let out = '';
    for (;;) {
      if (i >= text.length) fail('Unterminated string');
      const c = text[i++];
      if (c === quote) return out;
      if (c === '\n' || c === '\r') { i--; fail('Unterminated string'); }
      if (c !== '\\') { out += c; continue; }
      const e = text[i++];
      if (e === undefined) fail('Unterminated string');
      if (e === 'x' || e === 'u') {
        const len = e === 'x' ? 2 : 4;
        const hex = text.slice(i, i + len);
        if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) fail('Invalid escape sequence');
        out += String.fromCharCode(parseInt(hex, 16));
        i += len;
      } else if (e === '\r') { if (text[i] === '\n') i++; } // line continuation
      else if (e === '\n' || e === '\u2028' || e === '\u2029') { /* line continuation */ }
      else out += Object.hasOwn(SIMPLE_ESCAPES, e) ? SIMPLE_ESCAPES[e] : e;
    }
  };

  const value = () => {
    skip();
    const c = text[i];
    if (c === '{') {
      i++;
      const obj = {};
      for (;;) {
        skip();
        if (text[i] === '}') { i++; return obj; }
        const key = text[i] === '"' || text[i] === "'" ? string() : identifier();
        if (key === undefined) unexpected();
        skip();
        if (text[i] !== ':') unexpected();
        i++;
        // defineProperty so a "__proto__" key is data, as with JSON.parse
        Object.defineProperty(obj, key, { value: value(), writable: true, enumerable: true, configurable: true });
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') unexpected();
      }
    }
    if (c === '[') {
      i++;
      const arr = [];
      for (;;) {
        skip();
        if (text[i] === ']') { i++; return arr; }
        arr.push(value());
        skip();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') unexpected();
      }
    }
    if (c === '"' || c === "'") return string();
    const literal = sticky(LITERAL);
    if (literal) return literal === 'true' ? true : literal === 'false' ? false : null;
    const number = sticky(NUMBER);
    if (number === undefined) unexpected();
    const sign = number[0] === '-' ? -1 : 1;
    const digits = number.replace(/^[+-]/, '');
    if (digits === 'Infinity') return sign * Infinity;
    if (digits === 'NaN') return NaN;
    return sign * (/^0[xX]/.test(digits) ? parseInt(digits, 16) : Number(digits));
  };

  const result = value();
  skip();
  if (i < text.length) unexpected();
  return result;
}
