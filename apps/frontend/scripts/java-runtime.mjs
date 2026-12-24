// Adapt the checksum-pinned TeaVM loader for a console-only worker under CSP.
// These function boundaries refer to the exact vendor file in runtimes.mjs.
// Its compiler emits two fixed Java-to-JavaScript helpers even for Hello World.
export function restrictJavaRuntime(source) {
  const replace = (start, end, implementation) => {
    const first = source.indexOf(start)
    const last = source.indexOf(end, first + start.length)
    if (first < 0 || last < 0) throw new Error('Unexpected TeaVM loader structure: ' + start)
    source = source.slice(0, first) + implementation + source.slice(last)
  }
  replace(
    'function D(e){',
    'function x(e,t,n){',
    'function D(){throw new Error("Java global objects are unavailable.");}function O(){throw new Error("Java global objects are unavailable.");}',
  )
  replace(
    'function J(e,t){',
    't.teavmJso={',
    `
function J(value, key) {
  if (key !== "length" || !Array.isArray(value)) throw new Error("Java host properties are unavailable.");
  return value.length;
}
function S(fn, spread) {
  return function (...args) {
    if (spread) args = [...args.slice(0, fn.length - 1), args.slice(fn.length - 1)];
    try { return fn(...args); } catch (error) { j(error); }
  };
}
function W(_name, constructor) {
  return function (marker, javaObject) {
    return constructor.call(this, marker, javaObject);
  };
}
`,
  )
  replace(
    'const C=[];for(let e=0;e<32;++e)',
    'function e(e){return new Proxy',
    `
t.teavmJso.createFunction1 = (argument, body) => {
  if (argument === "str" && body === "return str;") return value => value;
  if (argument === "callback" && body === "{if(typeof callback==='function'){callback();}}")
    return callback => { if (typeof callback === "function") callback(); };
  throw new Error("JavaScript interop is unavailable to Java programs.");
};
t.teavmJso.callFunction1 = (fn, argument) => {
  try { return fn(argument); } catch (error) { x(error); }
};
}
`,
  )
  return source
}
