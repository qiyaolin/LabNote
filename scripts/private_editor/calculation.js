// HyperFormula computes values and the dependency graph. This layer only describes
// how to display them. Create a fresh inspector after an edit.
const result = (kind, text, missing = null) => ({kind, text, missing});
const key = a => a.sheet + ':' + a.row + ':' + a.col;

// The static graph includes unused branches. Defer these formulas to the engine.
const handlesBlanks = /\b(?:IF|IFS|IFERROR|IFNA|ISBLANK|ISNUMBER|ISTEXT|ISNONTEXT|ISERROR|ISERR|ISNA|COUNT|COUNTA|COUNTBLANK|COUNTIFS?|SUMIFS?|AVERAGEIFS?|CHOOSE|SWITCH|FILTER|INDEX|MATCH|[VH]LOOKUP|ROWS?|COLUMNS?)\s*\(/i;

function* references(precedents) {
  for (const ref of precedents) {
    if (!ref.start) {
      if (ref.sheet >= 0) yield ref;
      continue;
    }
    const {start, end} = ref;
    // Whole columns and rows have no finite list of required entries.
    if (!Number.isFinite(end.row) || !Number.isFinite(end.col)) continue;
    for (let row = start.row; row <= end.row; row++) {
      for (let col = start.col; col <= end.col; col++) yield {sheet: start.sheet, row, col};
    }
  }
}

function* describe(hf, address) {
  const value = hf.getCellValue(address);
  const error = value !== null && typeof value === 'object';
  if (error && ['CYCLE', 'REF', 'NAME', 'ERROR'].includes(value.type)) return result('error', value.value);
  const formula = hf.getCellFormula(address);
  // Quoted sheet names and literal strings may contain e.g. "IF(".
  if (formula && !handlesBlanks.test(formula.replace(/'[^']*'|"[^"]*"/g, ' '))) {
    for (const input of references(hf.getCellPrecedents(address))) {
      const source = yield input;
      if (source.kind === 'pending') return source;
      if (source.kind === 'empty' && !hf.getCellFormula(input)) return result('pending', '待填写', input);
    }
  }
  if (error) return result('error', value.value);
  if (value == null || (typeof value === 'string' && !value.trim())) return result('empty', '');
  if (typeof value === 'number') return result('number', String(formula ? value : hf.getCellSerialized(address)));
  return result('text', typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value);
}

export function inspector(hf) {
  const cache = new Map();
  return function inspect(address) {
    // Suspend the parent until each precedent is available. Long chains use no recursion.
    const stack = [];
    let answer;
    function visit(cell) {
      const id = key(cell);
      answer = cache.get(id);
      if (!answer) {
        cache.set(id, result('error', '#CYCLE!'));
        stack.push({id, cursor: describe(hf, cell)});
      }
    }
    visit(address);
    while (stack.length) {
      const {id, cursor} = stack.at(-1);
      const next = cursor.next(answer);
      if (!next.done) {
        visit(next.value);
      } else {
        answer = next.value;
        cache.set(id, answer);
        stack.pop();
      }
    }
    return answer;
  };
}
