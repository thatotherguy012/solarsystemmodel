// Has the tester gone blind? A tester whose sequences no longer reach the interesting moments passes everything.
//
// Each line: what is counted, the least there must be of it in 1000 sequences, and what a healthy run shows. The healthy
// figures are eight blocks of 1000 sequences (seeds 1 to 8000) against the round-3 engine of 23 December 2026, 05:29. How the limits were chosen:
//   - what happens hundreds of times: 60 % of the LOWEST of the eight blocks (they differ among themselves by 10 to 25 %);
//   - what happens less than about 120 times: about four standard deviations below the mean, taking the counts as chance
//     events (so a healthy run falls below it less than once in ten thousand).
// When the engine or the weights change on purpose, measure again and set all of them; never lower one to get a pass.
export const LEAST = {
  writes: [1700, '2826 to 3079', 'writes of a story file'],
  laptopWrites: [320, '541 to 680', 'of them by the laptop, which runs the engine under test'],
  questions: [590, '990 to 1105', 'questions about the file that were opened'],
  behind: [200, '338 to 420', 'times "another tab is ahead" was opened'],
  defaultsTabs: [40, '62 to 95', 'highlighted buttons between two tabs'],
  defaultsFile: [6, '18 to 33', 'highlighted buttons in a question about the file'],
  replaced: [31, '58 to 73', 'times a file was replaced by a story that does not contain it (after an answer, with a copy)'],
  copies: [11000, '18490 to 19646', 'copies stored'],
  faults: [610, '1021 to 1212', 'reads and writes that met a fault'],
  restored: [56, '94 to 123', 'deleted files brought back'],
  undone: [170, '290 to 364', 'undos and redos (only where the tool has them)'],
  checks: [56000, '93883 to 97261', 'checks'],
};
/** @returns {string[]} what there was too little of, in `n` sequences. Fewer than 500 sequences say nothing. */
export function blindSpots(stats, n, { undo = true } = {}) {
  if (n < 500) return [];
  return Object.entries(LEAST).filter(([k, [least]]) => (k !== 'undone' || undo) && (stats[k] ?? 0) < (least * n) / 1000)
    .map(([k, [least, healthy, what]]) => `${what} (${k}): ${stats[k] ?? 0} in ${n} sequences; at least ${Math.round((least * n) / 1000)} expected, and a healthy run shows ${healthy} in 1000`);
}
