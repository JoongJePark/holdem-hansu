// Per-question answer robustness under an explicitly enumerated set of solves.
// EVs and thresholds are in BB at the question's decision point.
export function classifyRobustAnswer({optionIds, actionIds, expectedSolutionIds, solutions, toleranceBb, wrongMarginBb}) {
  if (!Number.isFinite(toleranceBb) || toleranceBb < 0 || !Number.isFinite(wrongMarginBb) || wrongMarginBb <= toleranceBb)
    throw new Error('Explicit thresholds required: 0 <= toleranceBb < wrongMarginBb');
  if (!Array.isArray(optionIds) || optionIds.length < 2 || new Set(optionIds).size !== optionIds.length)
    throw new Error('Complete unique option inventory required');
  if (!Array.isArray(actionIds) || !actionIds.length || new Set(actionIds).size !== actionIds.length ||
      optionIds.some(id => !actionIds.includes(id)))
    throw new Error('Complete modeled action inventory required, including every quiz option');
  if (!Array.isArray(expectedSolutionIds) || !expectedSolutionIds.length || new Set(expectedSolutionIds).size !== expectedSolutionIds.length)
    throw new Error('Complete unique solve inventory required');
  const excluded = reason => ({status: 'excluded', reason, acceptedOptionIds: [], rejectedOptionIds: [],
    preferredOptionId: null, scope: 'Observed solve/range set only', certifiesFullGameGTO: false});
  if (!Array.isArray(solutions) || solutions.length !== expectedSolutionIds.length ||
      new Set(solutions.map(s => s.id)).size !== solutions.length || solutions.some(s => !expectedSolutionIds.includes(s.id)))
    return excluded('missing-or-duplicate-solution');
  for (const s of solutions) {
    if (!s.evsBb || Object.keys(s.evsBb).length !== actionIds.length || actionIds.some(id => !Number.isFinite(s.evsBb[id])))
      return excluded('missing-or-invalid-option-value');
  }
  const rows = optionIds.map(id => {
    // A better modeled action omitted from the quiz must still count against its answers.
    const losses = solutions.map(s => Math.max(...actionIds.map(a => s.evsBb[a])) - s.evsBb[id]);
    const values = solutions.map(s => s.evsBb[id]);
    return {id, maximumLossBb: Math.max(...losses), minimumLossBb: Math.min(...losses),
      absoluteEVSpreadBb: Math.max(...values) - Math.min(...values)};
  });
  // A tiny floating comparison epsilon is not a configurable quality allowance.
  const eps = 1e-10;
  const accepted = rows.filter(r => r.maximumLossBb <= toleranceBb + eps);
  const rejected = rows.filter(r => r.minimumLossBb + eps >= wrongMarginBb);
  const ambiguous = rows.filter(r => !accepted.includes(r) && !rejected.includes(r));
  const diagnostics = {rows, ambiguousOptionIds: ambiguous.map(r => r.id),
    maximumAbsoluteEVSpreadBb: Math.max(...rows.map(r => r.absoluteEVSpreadBb))};
  if (!accepted.length) return {...excluded('no-robust-answer'), diagnostics};
  if (ambiguous.length) return {...excluded('ambiguous-option'), diagnostics};
  if (!rejected.length) return {...excluded('all-options-acceptable'), diagnostics};
  const preferred = [...accepted].sort((a, b) => a.maximumLossBb - b.maximumLossBb || a.id.localeCompare(b.id))[0];
  return {status: accepted.length > 1 ? 'multiple-correct' : 'single-correct',
    acceptedOptionIds: accepted.map(r => r.id), rejectedOptionIds: rejected.map(r => r.id),
    preferredOptionId: preferred.id, toleranceBb, wrongMarginBb, diagnostics,
    scope: 'Observed solve/range set only', certifiesFullGameGTO: false};
}
