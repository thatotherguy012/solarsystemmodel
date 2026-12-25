// Where the code under test is: --src, or STORY_SRC, or the src folder of the project these files lie in.
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function sourceFolder(given = null) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const places = [given, process.env.STORY_SRC, path.join(here, '../../../src'), path.join(here, '../../frozen/src/src')].filter(Boolean);
  const found = (given || process.env.STORY_SRC ? places.slice(0, 1) : places).find((p) => existsSync(path.join(p, 'sim', 'storyFile.js')));
  if (!found) throw new Error(`No sim/storyFile.js in ${places[0]}`);
  return found;
}
