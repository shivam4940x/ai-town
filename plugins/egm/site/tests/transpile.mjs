// Transpile an Astro <script> block for the unit tests.
// Bun has Bun.Transpiler; Node 22.18+ has module.stripTypeScriptTypes.
import * as nodeModule from 'node:module';

export function transpileScript(source) {
  if (typeof Bun !== 'undefined' && typeof Bun.Transpiler === 'function') {
    return new Bun.Transpiler({ loader: 'ts', target: 'node' }).transformSync(source);
  }
  const strip = nodeModule.stripTypeScriptTypes;
  if (typeof strip === 'function') {
    return strip(source, { mode: 'strip' });
  }
  throw new Error('No TypeScript transpiler available');
}