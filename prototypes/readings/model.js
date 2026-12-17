// Offline transcription only. Keep decimal precision as entered, including trailing zeros.
const Readings = (() => {
  const keys = ['c', 'a', 'b'];
  const maxChanges = 5000;

  function seed() {
    const names = ['Coral-01', 'Coral-02', 'Indigo-01', 'Indigo-02', 'Amber-01', 'Amber-02'];
    const rows = names.map((name, i) => ({id: 'R0' + (i + 1), name, c: '', a: '', b: ''}));
    rows[0].c = '24.80';
    rows[1].c = '31.20';
    rows[1].a = '1.81';
    return {format: 'labnote.readings', version: 1, date: '2026-12-15', rows, log: []};
  }

  function valid(s) {
    return typeof s === 'string' && s.length <= 24 &&
      (s === '' || /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s));
  }

  function commit(book, id, key, raw) {
    const row = book.rows.find(item => item.id === id);
    if (!row || !keys.includes(key)) throw new Error('无法定位这条读数。');
    if (typeof raw !== 'string' || !valid(raw.trim())) {
      throw new Error('请输入完整的数字，最多 24 个字符，或留空。');
    }
    const after = raw.trim().replace(',', '.');
    const before = row[key];
    if (before === after) return false;
    if (book.log.length >= maxChanges) throw new Error('已达示例更改记录上限，请保存副本。');
    book.log.push({id, key, before, after, time: new Date().toISOString()});
    row[key] = after;
    return true;
  }

  // JSON imports must contain only the known fields and the fixed fictional sample list.
  function hasFields(obj, fields) {
    return obj !== null && typeof obj === 'object' && !Array.isArray(obj) &&
      Object.keys(obj).length === fields.length &&
      fields.every(key => Object.prototype.hasOwnProperty.call(obj, key));
  }

  function timestamp(s) {
    return typeof s === 'string' && s.length === 24 && Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString() === s;
  }

  function validate(book) {
    const ref = seed();
    if (!hasFields(book, Object.keys(ref)) || book.format !== ref.format ||
        book.version !== ref.version || book.date !== ref.date ||
        !Array.isArray(book.rows) || book.rows.length !== ref.rows.length ||
        !Array.isArray(book.log) || book.log.length > maxChanges) {
      throw new Error('副本格式、日期或记录数量与本示例不符。');
    }

    // Replay to detect inconsistent histories. This is not a signature or proof of origin.
    for (const change of book.log) {
      if (!hasFields(change, ['id', 'key', 'before', 'after', 'time'])) {
        throw new Error('副本的更改记录格式不符。');
      }
      const {id, key, before, after, time} = change;
      const row = ref.rows.find(item => item.id === id);
      if (!row || !keys.includes(key) || before !== row[key] || before === after ||
          !valid(after) || after.includes(',') || !timestamp(time)) {
        throw new Error('副本的更改记录包含无效读数、时间或不连续的更改。');
      }
      row[key] = after;
    }
    for (const [i, expected] of ref.rows.entries()) {
      const row = book.rows[i];
      const fields = Object.keys(expected);
      if (!hasFields(row, fields) || fields.some(k => row[k] !== expected[k])) {
        throw new Error('副本中的样本顺序、名称或读数与更改记录不一致。');
      }
    }
    return book;
  }

  function draft(book) {
    const lines = ['NanoDrop readings · Draft', book.date, ''];
    for (const {id, name, c, a, b} of book.rows) {
      const fields = [];
      if (c) fields.push('Concentration ' + c + ' ng/µL');
      if (a) fields.push('A260/A280 ' + a);
      if (b) fields.push('A260/A230 ' + b);
      if (fields.length) lines.push(id + ' · ' + name + ' — ' + fields.join(', '));
    }
    return lines.join(String.fromCharCode(10)).trimEnd();
  }

  return {seed, valid, commit, validate, draft};
})();

if (typeof module === 'object' && module && module.exports) module.exports = Readings;
