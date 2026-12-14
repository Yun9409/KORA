import { loadLaylaDbSnapshot, saveLaylaDbSnapshot } from './laylaMiniAppStore';

export interface ExecuteSqlResult {
  rows: Record<string, unknown>[];
  rowsAffected: number;
  insertId: number;
}

interface ColumnSchema {
  name: string;
  primaryKey: boolean;
  autoIncrement: boolean;
  isIntegerType: boolean;
  notNull: boolean;
  unique: boolean;
  hasDefault: boolean;
  defaultValue: unknown;
}

interface TableSchema {
  name: string;
  columns: ColumnSchema[];
  nextAutoId: number;
  rows: Record<string, unknown>[];
  sql: string;
}

interface PersistedDbState {
  tables: Record<string, TableSchema>;
}

const memoryDbCache = new Map<string, PersistedDbState>();
const packMutexQueue = new Map<string, Promise<unknown>>();

function withPackMutex<T>(packId: string, fn: () => Promise<T>): Promise<T> {
  const prev = packMutexQueue.get(packId) || Promise.resolve();
  const next = prev.then(fn, fn);
  const cleanup = next.then(
    () => undefined,
    () => undefined
  );
  packMutexQueue.set(packId, cleanup);
  return next;
}

async function loadDbState(packId: string): Promise<PersistedDbState> {
  const cached = memoryDbCache.get(packId);
  if (cached) return cached;
  let tables: Record<string, TableSchema> = {};
  if (typeof indexedDB !== 'undefined') {
    const snap = await loadLaylaDbSnapshot(packId).catch(() => null);
    if (snap?.tables && typeof snap.tables === 'object') {
      tables = snap.tables as Record<string, TableSchema>;
    }
  }
  const state: PersistedDbState = { tables };
  memoryDbCache.set(packId, state);
  return state;
}

async function persistDbState(packId: string, state: PersistedDbState): Promise<void> {
  memoryDbCache.set(packId, state);
  if (typeof indexedDB !== 'undefined') {
    await saveLaylaDbSnapshot(packId, state.tables);
  }
}

export function clearLaylaDbMemoryCache(packId?: string): void {
  if (packId) memoryDbCache.delete(packId);
  else memoryDbCache.clear();
}

type TokenKind = 'word' | 'string' | 'ident' | 'number' | 'param' | 'op' | 'punct';

interface Token {
  kind: TokenKind;
  value: string;
  upper: string;
}

function tokenizeSql(sql: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (ch === "'") {
      let s = '';
      i++;
      while (i < n) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            s += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += sql[i++];
      }
      tokens.push({ kind: 'string', value: s, upper: s });
      continue;
    }
    if (ch === '"' || ch === '`') {
      const quote = ch;
      let s = '';
      i++;
      while (i < n) {
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            s += quote;
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += sql[i++];
      }
      tokens.push({ kind: 'ident', value: s, upper: s.toUpperCase() });
      continue;
    }
    if (ch === '?') {
      tokens.push({ kind: 'param', value: '?', upper: '?' });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(sql[i + 1] || ''))) {
      let num = '';
      let seenDot = false;
      while (i < n && (/[0-9]/.test(sql[i]) || (!seenDot && sql[i] === '.'))) {
        if (sql[i] === '.') seenDot = true;
        num += sql[i++];
      }
      tokens.push({ kind: 'number', value: num, upper: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let word = '';
      while (i < n && /[A-Za-z0-9_$]/.test(sql[i])) {
        word += sql[i++];
      }
      tokens.push({ kind: 'word', value: word, upper: word.toUpperCase() });
      continue;
    }
    const two = sql.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>', '==', '||'].includes(two)) {
      tokens.push({ kind: 'op', value: two, upper: two });
      i += 2;
      continue;
    }
    if (['=', '<', '>', '+', '-', '*', '/', '%'].includes(ch)) {
      tokens.push({ kind: 'op', value: ch, upper: ch });
      i++;
      continue;
    }
    if (['(', ')', ',', ';', '.'].includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, upper: ch });
      i++;
      continue;
    }
    throw new Error(`SQL syntax error near "${ch}"`);
  }

  return tokens;
}

class SqlParser {
  private pos = 0;
  private paramIdx = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly params: unknown[]
  ) {}

  peek(offset = 0): Token | undefined {
    return this.tokens[this.pos + offset];
  }

  next(): Token {
    const t = this.tokens[this.pos++];
    if (!t) throw new Error('Unexpected end of SQL statement.');
    return t;
  }

  atEnd(): boolean {
    return this.pos >= this.tokens.length;
  }

  matchWord(word: string): boolean {
    const t = this.peek();
    if (t && t.kind === 'word' && t.upper === word) {
      this.pos++;
      return true;
    }
    return false;
  }

  matchPunct(ch: string): boolean {
    const t = this.peek();
    if (t && t.kind === 'punct' && t.value === ch) {
      this.pos++;
      return true;
    }
    return false;
  }

  matchOp(op: string): boolean {
    const t = this.peek();
    if (t && t.kind === 'op' && t.value === op) {
      this.pos++;
      return true;
    }
    return false;
  }

  expectWord(word: string): void {
    if (!this.matchWord(word)) {
      const got = this.peek()?.value ?? 'EOF';
      throw new Error(`Expected "${word}" but found "${got}".`);
    }
  }

  expectPunct(ch: string): void {
    if (!this.matchPunct(ch)) {
      const got = this.peek()?.value ?? 'EOF';
      throw new Error(`Expected "${ch}" but found "${got}".`);
    }
  }

  expectOpOrEq(): void {
    if (!this.matchOp('=')) {
      const got = this.peek()?.value ?? 'EOF';
      throw new Error(`Expected "=" but found "${got}".`);
    }
  }

  parseIdent(): string {
    const t = this.next();
    if (t.kind === 'word' || t.kind === 'ident') {
      return t.value;
    }
    throw new Error(`Expected identifier but found "${t.value}".`);
  }

  consumeParam(): unknown {
    if (this.paramIdx >= this.params.length) {
      return null;
    }
    const v = this.params[this.paramIdx++];
    return v === undefined ? null : v;
  }
}

type ExprNode =
  | { type: 'literal'; value: unknown }
  | { type: 'ident'; table?: string; name: string }
  | { type: 'star' }
  | { type: 'unary'; op: string; arg: ExprNode }
  | { type: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { type: 'isnull'; arg: ExprNode; negate: boolean }
  | { type: 'in'; arg: ExprNode; list: ExprNode[]; negate: boolean }
  | { type: 'like'; arg: ExprNode; pattern: ExprNode; negate: boolean }
  | { type: 'call'; name: string; args: ExprNode[] };

function parseExpression(p: SqlParser): ExprNode {
  return parseOr(p);
}

function parseOr(p: SqlParser): ExprNode {
  let left = parseAnd(p);
  while (p.matchWord('OR')) {
    left = { type: 'binary', op: 'OR', left, right: parseAnd(p) };
  }
  return left;
}

function parseAnd(p: SqlParser): ExprNode {
  let left = parseNot(p);
  while (p.matchWord('AND')) {
    left = { type: 'binary', op: 'AND', left, right: parseNot(p) };
  }
  return left;
}

function parseNot(p: SqlParser): ExprNode {
  if (p.matchWord('NOT')) {
    return { type: 'unary', op: 'NOT', arg: parseNot(p) };
  }
  return parseComparison(p);
}

function parseComparison(p: SqlParser): ExprNode {
  let left = parseAdditive(p);

  while (true) {
    if (p.matchWord('IS')) {
      const negate = p.matchWord('NOT');
      p.expectWord('NULL');
      left = { type: 'isnull', arg: left, negate };
      continue;
    }
    const negate = p.matchWord('NOT');
    if (p.matchWord('IN')) {
      p.expectPunct('(');
      const list: ExprNode[] = [];
      if (!p.matchPunct(')')) {
        do {
          list.push(parseExpression(p));
        } while (p.matchPunct(','));
        p.expectPunct(')');
      }
      left = { type: 'in', arg: left, list, negate };
      continue;
    }
    if (p.matchWord('LIKE')) {
      const pattern = parseAdditive(p);
      left = { type: 'like', arg: left, pattern, negate };
      continue;
    }
    if (negate) {
      throw new Error('Unexpected "NOT" in expression.');
    }

    const t = p.peek();
    if (t && t.kind === 'op' && ['=', '==', '!=', '<>', '<', '<=', '>', '>='].includes(t.value)) {
      p.next();
      left = { type: 'binary', op: t.value, left, right: parseAdditive(p) };
      continue;
    }
    break;
  }

  return left;
}

function parseAdditive(p: SqlParser): ExprNode {
  let left = parseMultiplicative(p);
  while (true) {
    if (p.matchOp('+')) {
      left = { type: 'binary', op: '+', left, right: parseMultiplicative(p) };
    } else if (p.matchOp('-')) {
      left = { type: 'binary', op: '-', left, right: parseMultiplicative(p) };
    } else if (p.matchOp('||')) {
      left = { type: 'binary', op: '||', left, right: parseMultiplicative(p) };
    } else {
      break;
    }
  }
  return left;
}

function parseMultiplicative(p: SqlParser): ExprNode {
  let left = parseUnary(p);
  while (true) {
    if (p.matchOp('*')) {
      left = { type: 'binary', op: '*', left, right: parseUnary(p) };
    } else if (p.matchOp('/')) {
      left = { type: 'binary', op: '/', left, right: parseUnary(p) };
    } else if (p.matchOp('%')) {
      left = { type: 'binary', op: '%', left, right: parseUnary(p) };
    } else {
      break;
    }
  }
  return left;
}

function parseUnary(p: SqlParser): ExprNode {
  if (p.matchOp('-')) {
    return { type: 'unary', op: '-', arg: parseUnary(p) };
  }
  if (p.matchOp('+')) {
    return parseUnary(p);
  }
  return parsePrimary(p);
}

function parsePrimary(p: SqlParser): ExprNode {
  const t = p.peek();
  if (!t) throw new Error('Unexpected end of SQL expression.');

  if (p.matchPunct('(')) {
    const inner = parseExpression(p);
    p.expectPunct(')');
    return inner;
  }
  if (p.matchOp('*')) {
    return { type: 'star' };
  }
  if (t.kind === 'param') {
    p.next();
    return { type: 'literal', value: p.consumeParam() };
  }
  if (t.kind === 'string') {
    p.next();
    return { type: 'literal', value: t.value };
  }
  if (t.kind === 'number') {
    p.next();
    return { type: 'literal', value: Number(t.value) };
  }
  if (t.kind === 'word') {
    if (t.upper === 'NULL') {
      p.next();
      return { type: 'literal', value: null };
    }
    if (t.upper === 'TRUE') {
      p.next();
      return { type: 'literal', value: 1 };
    }
    if (t.upper === 'FALSE') {
      p.next();
      return { type: 'literal', value: 0 };
    }
    p.next();
    if (p.matchPunct('(')) {
      const args: ExprNode[] = [];
      if (!p.matchPunct(')')) {
        do {
          args.push(parseExpression(p));
        } while (p.matchPunct(','));
        p.expectPunct(')');
      }
      return { type: 'call', name: t.upper, args };
    }
    if (p.matchPunct('.')) {
      const col = p.parseIdent();
      return { type: 'ident', table: t.value, name: col };
    }
    return { type: 'ident', name: t.value };
  }
  if (t.kind === 'ident') {
    p.next();
    if (p.matchPunct('.')) {
      const col = p.parseIdent();
      return { type: 'ident', table: t.value, name: col };
    }
    return { type: 'ident', name: t.value };
  }

  throw new Error(`Unexpected token "${t.value}" in SQL expression.`);
}

function findColumnValue(row: Record<string, unknown>, colName: string): unknown {
  if (colName in row) return row[colName];
  const lower = colName.toLowerCase();
  for (const [k, v] of Object.entries(row)) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function isTruthy(val: unknown): boolean {
  if (val === null || val === undefined || val === false || val === 0 || val === '') {
    return false;
  }
  return true;
}

function compareSqlValues(a: unknown, b: unknown): number {
  if (a === null || a === undefined) {
    return b === null || b === undefined ? 0 : -1;
  }
  if (b === null || b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') {
    return a < b ? -1 : a > b ? 1 : 0;
  }
  const na = typeof a === 'boolean' ? (a ? 1 : 0) : Number(a);
  const nb = typeof b === 'boolean' ? (b ? 1 : 0) : Number(b);
  if (
    typeof a !== 'string' &&
    typeof b !== 'string' &&
    !Number.isNaN(na) &&
    !Number.isNaN(nb)
  ) {
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function sqlLikeMatch(value: unknown, pattern: unknown): boolean {
  if (value === null || value === undefined || pattern === null || pattern === undefined) {
    return false;
  }
  const str = String(value);
  const pat = String(pattern);
  let regexStr = '^';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '%') regexStr += '.*';
    else if (ch === '_') regexStr += '.';
    else regexStr += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  regexStr += '$';
  return new RegExp(regexStr, 'is').test(str);
}

const AGGREGATE_FUNCS = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX']);

function exprContainsAggregate(node: ExprNode): boolean {
  if (node.type === 'call') {
    if (AGGREGATE_FUNCS.has(node.name)) return true;
    return node.args.some(exprContainsAggregate);
  }
  if (node.type === 'unary') return exprContainsAggregate(node.arg);
  if (node.type === 'binary') {
    return exprContainsAggregate(node.left) || exprContainsAggregate(node.right);
  }
  if (node.type === 'isnull' || node.type === 'in') {
    return exprContainsAggregate(node.arg);
  }
  if (node.type === 'like') {
    return exprContainsAggregate(node.arg) || exprContainsAggregate(node.pattern);
  }
  return false;
}

function evalExpr(
  node: ExprNode,
  row: Record<string, unknown>,
  groupRows?: Record<string, unknown>[]
): unknown {
  switch (node.type) {
    case 'literal':
      return node.value;
    case 'star':
      return '*';
    case 'ident': {
      const val = findColumnValue(row, node.name);
      return val === undefined ? null : val;
    }
    case 'unary': {
      const v = evalExpr(node.arg, row, groupRows);
      if (node.op === 'NOT') return isTruthy(v) ? 0 : 1;
      if (node.op === '-') return v === null ? null : -Number(v);
      return v;
    }
    case 'isnull': {
      const v = evalExpr(node.arg, row, groupRows);
      const isNull = v === null || v === undefined;
      return (node.negate ? !isNull : isNull) ? 1 : 0;
    }
    case 'in': {
      const target = evalExpr(node.arg, row, groupRows);
      if (target === null || target === undefined) return 0;
      const found = node.list.some((item) => {
        const val = evalExpr(item, row, groupRows);
        return val !== null && val !== undefined && compareSqlValues(target, val) === 0;
      });
      return (node.negate ? !found : found) ? 1 : 0;
    }
    case 'like': {
      const left = evalExpr(node.arg, row, groupRows);
      const pat = evalExpr(node.pattern, row, groupRows);
      const matched = sqlLikeMatch(left, pat);
      return (node.negate ? !matched : matched) ? 1 : 0;
    }
    case 'binary': {
      if (node.op === 'AND') {
        const l = evalExpr(node.left, row, groupRows);
        if (!isTruthy(l)) return 0;
        return isTruthy(evalExpr(node.right, row, groupRows)) ? 1 : 0;
      }
      if (node.op === 'OR') {
        const l = evalExpr(node.left, row, groupRows);
        if (isTruthy(l)) return 1;
        return isTruthy(evalExpr(node.right, row, groupRows)) ? 1 : 0;
      }
      const l = evalExpr(node.left, row, groupRows);
      const r = evalExpr(node.right, row, groupRows);
      if (node.op === '||') {
        if (l === null || r === null) return null;
        return `${String(l)}${String(r)}`;
      }
      if (['+', '-', '*', '/', '%'].includes(node.op)) {
        if (l === null || r === null) return null;
        const nl = Number(l);
        const nr = Number(r);
        if (node.op === '+') return nl + nr;
        if (node.op === '-') return nl - nr;
        if (node.op === '*') return nl * nr;
        if (node.op === '/') return nr === 0 ? null : nl / nr;
        return nr === 0 ? null : nl % nr;
      }
      if (l === null || r === null) {
        return 0;
      }
      const cmp = compareSqlValues(l, r);
      switch (node.op) {
        case '=':
        case '==':
          return cmp === 0 ? 1 : 0;
        case '!=':
        case '<>':
          return cmp !== 0 ? 1 : 0;
        case '<':
          return cmp < 0 ? 1 : 0;
        case '<=':
          return cmp <= 0 ? 1 : 0;
        case '>':
          return cmp > 0 ? 1 : 0;
        case '>=':
          return cmp >= 0 ? 1 : 0;
      }
      return 0;
    }
    case 'call': {
      const fn = node.name;
      if (AGGREGATE_FUNCS.has(fn)) {
        const rows = groupRows ?? [row];
        if (fn === 'COUNT') {
          if (node.args.length === 0 || node.args[0].type === 'star') {
            return rows.length;
          }
          let count = 0;
          for (const r of rows) {
            const v = evalExpr(node.args[0], r);
            if (v !== null && v !== undefined) count++;
          }
          return count;
        }
        const arg = node.args[0];
        if (!arg) return null;
        const vals: unknown[] = [];
        for (const r of rows) {
          const v = evalExpr(arg, r);
          if (v !== null && v !== undefined) vals.push(v);
        }
        if (vals.length === 0) return null;
        if (fn === 'SUM') {
          return vals.reduce<number>((acc, v) => acc + Number(v), 0);
        }
        if (fn === 'AVG') {
          const sum = vals.reduce<number>((acc, v) => acc + Number(v), 0);
          return sum / vals.length;
        }
        if (fn === 'MIN') {
          return vals.reduce((best, v) => (compareSqlValues(v, best) < 0 ? v : best));
        }
        if (fn === 'MAX') {
          return vals.reduce((best, v) => (compareSqlValues(v, best) > 0 ? v : best));
        }
      }

      const args = node.args.map((a) => evalExpr(a, row, groupRows));
      switch (fn) {
        case 'COALESCE':
        case 'IFNULL':
          for (const a of args) {
            if (a !== null && a !== undefined) return a;
          }
          return null;
        case 'LOWER':
          return args[0] === null || args[0] === undefined ? null : String(args[0]).toLowerCase();
        case 'UPPER':
          return args[0] === null || args[0] === undefined ? null : String(args[0]).toUpperCase();
        case 'TRIM':
          return args[0] === null || args[0] === undefined ? null : String(args[0]).trim();
        case 'LENGTH':
          return args[0] === null || args[0] === undefined ? null : String(args[0]).length;
        case 'ABS':
          return args[0] === null || args[0] === undefined ? null : Math.abs(Number(args[0]));
        case 'SUBSTR':
        case 'SUBSTRING': {
          if (args[0] === null || args[0] === undefined) return null;
          const str = String(args[0]);
          const start = Math.max(0, Number(args[1] ?? 1) - 1);
          const len = args[2] !== undefined ? Number(args[2]) : undefined;
          return len !== undefined ? str.slice(start, start + len) : str.slice(start);
        }
        default:
          throw new Error(`Unsupported SQL function: ${fn}`);
      }
    }
  }
}

function resolveTable(state: PersistedDbState, rawName: string): TableSchema {
  if (state.tables[rawName]) return state.tables[rawName];
  const lower = rawName.toLowerCase();
  for (const [k, tbl] of Object.entries(state.tables)) {
    if (k.toLowerCase() === lower) return tbl;
  }
  throw new Error(`no such table: ${rawName}`);
}

function hasTable(state: PersistedDbState, rawName: string): string | null {
  if (state.tables[rawName]) return rawName;
  const lower = rawName.toLowerCase();
  for (const k of Object.keys(state.tables)) {
    if (k.toLowerCase() === lower) return k;
  }
  return null;
}

function parseColumnDefinition(p: SqlParser): ColumnSchema {
  const name = p.parseIdent();
  const typeWords: string[] = [];
  let primaryKey = false;
  let autoIncrement = false;
  let notNull = false;
  let unique = false;
  let hasDefault = false;
  let defaultValue: unknown = null;

  let parenDepth = 0;
  while (!p.atEnd()) {
    const t = p.peek();
    if (!t) break;
    if (parenDepth === 0 && t.kind === 'punct' && (t.value === ',' || t.value === ')')) {
      break;
    }
    if (t.kind === 'punct' && t.value === '(') {
      parenDepth++;
      p.next();
      continue;
    }
    if (t.kind === 'punct' && t.value === ')') {
      parenDepth--;
      p.next();
      continue;
    }
    if (parenDepth > 0) {
      p.next();
      continue;
    }
    if (p.matchWord('PRIMARY')) {
      p.expectWord('KEY');
      primaryKey = true;
      continue;
    }
    if (p.matchWord('AUTOINCREMENT')) {
      autoIncrement = true;
      continue;
    }
    if (p.matchWord('NOT')) {
      p.expectWord('NULL');
      notNull = true;
      continue;
    }
    if (p.matchWord('NULL')) {
      continue;
    }
    if (p.matchWord('UNIQUE')) {
      unique = true;
      continue;
    }
    if (p.matchWord('DEFAULT')) {
      hasDefault = true;
      const defExpr = parseUnary(p);
      defaultValue = evalExpr(defExpr, {});
      continue;
    }
    const tok = p.next();
    if (tok.kind === 'word') typeWords.push(tok.upper);
  }

  const isIntegerType = typeWords.some((w) => w === 'INTEGER' || w === 'INT');
  return {
    name,
    primaryKey,
    autoIncrement,
    isIntegerType,
    notNull,
    unique,
    hasDefault,
    defaultValue,
  };
}

function defaultExprLabel(node: ExprNode): string {
  if (node.type === 'ident') return node.name;
  if (node.type === 'call') {
    const args = node.args.map(defaultExprLabel).join(', ');
    return `${node.name}(${args})`;
  }
  if (node.type === 'star') return '*';
  return 'expr';
}

function executeCreateTable(
  p: SqlParser,
  state: PersistedDbState,
  rawSql: string
): ExecuteSqlResult {
  let ifNotExists = false;
  if (p.matchWord('IF')) {
    p.expectWord('NOT');
    p.expectWord('EXISTS');
    ifNotExists = true;
  }
  const tableName = p.parseIdent();
  const existingKey = hasTable(state, tableName);
  if (existingKey) {
    if (ifNotExists) return { rows: [], rowsAffected: 0, insertId: 0 };
    throw new Error(`table ${tableName} already exists`);
  }

  p.expectPunct('(');
  const columns: ColumnSchema[] = [];
  const tablePrimaryKeys: string[] = [];

  if (!p.matchPunct(')')) {
    do {
      if (p.matchWord('PRIMARY')) {
        p.expectWord('KEY');
        p.expectPunct('(');
        do {
          tablePrimaryKeys.push(p.parseIdent().toLowerCase());
        } while (p.matchPunct(','));
        p.expectPunct(')');
      } else if (p.matchWord('UNIQUE') || p.matchWord('CHECK') || p.matchWord('FOREIGN') || p.matchWord('CONSTRAINT')) {
        let depth = 0;
        while (!p.atEnd()) {
          const t = p.peek();
          if (!t) break;
          if (depth === 0 && t.kind === 'punct' && (t.value === ',' || t.value === ')')) break;
          if (t.kind === 'punct' && t.value === '(') depth++;
          if (t.kind === 'punct' && t.value === ')') depth--;
          p.next();
        }
      } else {
        columns.push(parseColumnDefinition(p));
      }
    } while (p.matchPunct(','));
    p.expectPunct(')');
  }

  for (const col of columns) {
    if (tablePrimaryKeys.includes(col.name.toLowerCase())) {
      col.primaryKey = true;
    }
  }

  state.tables[tableName] = {
    name: tableName,
    columns,
    nextAutoId: 1,
    rows: [],
    sql: rawSql.trim(),
  };

  return { rows: [], rowsAffected: 0, insertId: 0 };
}

function executeDropTable(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  let ifExists = false;
  if (p.matchWord('IF')) {
    p.expectWord('EXISTS');
    ifExists = true;
  }
  const tableName = p.parseIdent();
  const key = hasTable(state, tableName);
  if (!key) {
    if (ifExists) return { rows: [], rowsAffected: 0, insertId: 0 };
    throw new Error(`no such table: ${tableName}`);
  }
  delete state.tables[key];
  return { rows: [], rowsAffected: 0, insertId: 0 };
}

function executeAlterTable(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  const tableName = p.parseIdent();
  const tbl = resolveTable(state, tableName);
  p.expectWord('ADD');
  p.matchWord('COLUMN');
  const col = parseColumnDefinition(p);
  if (tbl.columns.some((c) => c.name.toLowerCase() === col.name.toLowerCase())) {
    throw new Error(`duplicate column name: ${col.name}`);
  }
  tbl.columns.push(col);
  for (const row of tbl.rows) {
    row[col.name] = col.hasDefault ? col.defaultValue : null;
  }
  return { rows: [], rowsAffected: 0, insertId: 0 };
}

function executeInsert(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  let conflictMode: 'ABORT' | 'REPLACE' | 'IGNORE' = 'ABORT';
  if (p.matchWord('OR')) {
    if (p.matchWord('REPLACE')) conflictMode = 'REPLACE';
    else if (p.matchWord('IGNORE')) conflictMode = 'IGNORE';
    else throw new Error('Expected REPLACE or IGNORE after INSERT OR.');
  }
  p.expectWord('INTO');
  const tableName = p.parseIdent();
  const tbl = resolveTable(state, tableName);

  let targetCols: string[] | null = null;
  if (p.matchPunct('(')) {
    targetCols = [];
    do {
      targetCols.push(p.parseIdent());
    } while (p.matchPunct(','));
    p.expectPunct(')');
  }

  p.expectWord('VALUES');
  const valueTuples: ExprNode[][] = [];
  do {
    p.expectPunct('(');
    const tuple: ExprNode[] = [];
    if (!p.matchPunct(')')) {
      do {
        tuple.push(parseExpression(p));
      } while (p.matchPunct(','));
      p.expectPunct(')');
    }
    valueTuples.push(tuple);
  } while (p.matchPunct(','));

  const colNames = targetCols ?? tbl.columns.map((c) => c.name);
  let rowsAffected = 0;
  let lastInsertId = 0;

  for (const tuple of valueTuples) {
    if (tuple.length !== colNames.length) {
      throw new Error(`table ${tbl.name} has ${colNames.length} columns but ${tuple.length} values were supplied`);
    }
    const newRow: Record<string, unknown> = {};
    for (const col of tbl.columns) {
      newRow[col.name] = col.hasDefault ? col.defaultValue : null;
    }

    for (let i = 0; i < colNames.length; i++) {
      const requestedCol = colNames[i];
      const schemaCol = tbl.columns.find(
        (c) => c.name.toLowerCase() === requestedCol.toLowerCase()
      );
      const canonicalName = schemaCol ? schemaCol.name : requestedCol;
      const val = evalExpr(tuple[i], {});
      newRow[canonicalName] = val === undefined ? null : val;
    }

    let rowIdAssigned = 0;
    const pkIntCol = tbl.columns.find((c) => c.primaryKey && (c.isIntegerType || c.autoIncrement));
    if (pkIntCol) {
      const provided = newRow[pkIntCol.name];
      if (provided === null || provided === undefined) {
        const assigned = tbl.nextAutoId++;
        newRow[pkIntCol.name] = assigned;
        rowIdAssigned = assigned;
      } else {
        const num = Number(provided);
        if (Number.isFinite(num)) {
          rowIdAssigned = num;
          if (num >= tbl.nextAutoId) tbl.nextAutoId = Math.floor(num) + 1;
        }
      }
    } else {
      rowIdAssigned = tbl.nextAutoId++;
    }

    let skipRow = false;
    for (const col of tbl.columns) {
      if (col.notNull && !col.primaryKey && (newRow[col.name] === null || newRow[col.name] === undefined)) {
        if (conflictMode === 'IGNORE') {
          skipRow = true;
          break;
        }
        throw new Error(`NOT NULL constraint failed: ${tbl.name}.${col.name}`);
      }
    }
    if (skipRow) continue;

    const conflictCols = tbl.columns.filter((c) => c.primaryKey || c.unique);
    let conflictIdx = -1;
    for (const col of conflictCols) {
      const val = newRow[col.name];
      if (val === null || val === undefined) continue;
      const idx = tbl.rows.findIndex((r) => compareSqlValues(r[col.name], val) === 0);
      if (idx >= 0) {
        conflictIdx = idx;
        break;
      }
    }

    if (conflictIdx >= 0) {
      if (conflictMode === 'IGNORE') {
        continue;
      }
      if (conflictMode === 'REPLACE') {
        tbl.rows[conflictIdx] = newRow;
        rowsAffected++;
        lastInsertId = rowIdAssigned;
        continue;
      }
      throw new Error(`UNIQUE constraint failed on table ${tbl.name}`);
    }

    tbl.rows.push(newRow);
    rowsAffected++;
    lastInsertId = rowIdAssigned;
  }

  return { rows: [], rowsAffected, insertId: lastInsertId };
}

function executeUpdate(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  const tableName = p.parseIdent();
  const tbl = resolveTable(state, tableName);
  p.expectWord('SET');

  const assignments: Array<{ col: string; expr: ExprNode }> = [];
  do {
    const rawCol = p.parseIdent();
    const schemaCol = tbl.columns.find((c) => c.name.toLowerCase() === rawCol.toLowerCase());
    if (!schemaCol) throw new Error(`no such column: ${rawCol}`);
    p.expectOpOrEq();
    assignments.push({ col: schemaCol.name, expr: parseExpression(p) });
  } while (p.matchPunct(','));

  const whereExpr = p.matchWord('WHERE') ? parseExpression(p) : null;

  let rowsAffected = 0;
  for (const row of tbl.rows) {
    if (whereExpr && !isTruthy(evalExpr(whereExpr, row))) continue;
    for (const { col, expr } of assignments) {
      row[col] = evalExpr(expr, row);
    }
    rowsAffected++;
  }

  return { rows: [], rowsAffected, insertId: 0 };
}

function executeDelete(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  p.expectWord('FROM');
  const tableName = p.parseIdent();
  const tbl = resolveTable(state, tableName);
  const whereExpr = p.matchWord('WHERE') ? parseExpression(p) : null;

  const before = tbl.rows.length;
  if (!whereExpr) {
    tbl.rows = [];
  } else {
    tbl.rows = tbl.rows.filter((row) => !isTruthy(evalExpr(whereExpr, row)));
  }

  return { rows: [], rowsAffected: before - tbl.rows.length, insertId: 0 };
}

interface SelectItem {
  expr: ExprNode;
  alias: string | null;
}

function executeSelect(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  const distinct = p.matchWord('DISTINCT');
  const selectItems: SelectItem[] = [];

  do {
    const expr = parseExpression(p);
    let alias: string | null = null;
    if (p.matchWord('AS')) {
      alias = p.parseIdent();
    } else {
      const next = p.peek();
      if (
        next &&
        next.kind === 'word' &&
        !['FROM', 'WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET'].includes(next.upper)
      ) {
        alias = p.parseIdent();
      }
    }
    selectItems.push({ expr, alias });
  } while (p.matchPunct(','));

  let sourceRows: Record<string, unknown>[] = [{}];
  let sourceColumns: string[] = [];

  if (p.matchWord('FROM')) {
    const tableName = p.parseIdent();
    if (p.matchWord('AS')) p.parseIdent();
    else {
      const maybeAlias = p.peek();
      if (
        maybeAlias &&
        maybeAlias.kind === 'word' &&
        !['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET'].includes(maybeAlias.upper)
      ) {
        p.next();
      }
    }

    if (tableName.toLowerCase() === 'sqlite_master' || tableName.toLowerCase() === 'sqlite_schema') {
      sourceColumns = ['type', 'name', 'tbl_name', 'sql'];
      sourceRows = Object.values(state.tables).map((t) => ({
        type: 'table',
        name: t.name,
        tbl_name: t.name,
        sql: t.sql,
      }));
    } else {
      const tbl = resolveTable(state, tableName);
      sourceColumns = tbl.columns.map((c) => c.name);
      sourceRows = tbl.rows.map((r) => ({ ...r }));
    }
  }

  const whereExpr = p.matchWord('WHERE') ? parseExpression(p) : null;
  if (whereExpr) {
    sourceRows = sourceRows.filter((row) => isTruthy(evalExpr(whereExpr, row)));
  }

  const groupByExprs: ExprNode[] = [];
  if (p.matchWord('GROUP')) {
    p.expectWord('BY');
    do {
      groupByExprs.push(parseExpression(p));
    } while (p.matchPunct(','));
  }

  const orderByItems: Array<{ expr: ExprNode; desc: boolean }> = [];
  if (p.matchWord('ORDER')) {
    p.expectWord('BY');
    do {
      const expr = parseExpression(p);
      let desc = false;
      if (p.matchWord('DESC')) desc = true;
      else p.matchWord('ASC');
      orderByItems.push({ expr, desc });
    } while (p.matchPunct(','));
  }

  let limitVal: number | null = null;
  let offsetVal = 0;
  if (p.matchWord('LIMIT')) {
    limitVal = Math.max(0, Number(evalExpr(parseExpression(p), {})) || 0);
    if (p.matchWord('OFFSET')) {
      offsetVal = Math.max(0, Number(evalExpr(parseExpression(p), {})) || 0);
    } else if (p.matchPunct(',')) {
      offsetVal = limitVal;
      limitVal = Math.max(0, Number(evalExpr(parseExpression(p), {})) || 0);
    }
  } else if (p.matchWord('OFFSET')) {
    offsetVal = Math.max(0, Number(evalExpr(parseExpression(p), {})) || 0);
  }

  const hasAgg = selectItems.some((item) => exprContainsAggregate(item.expr));
  let projected: Record<string, unknown>[] = [];

  const projectOne = (row: Record<string, unknown>, groupRows?: Record<string, unknown>[]) => {
    const out: Record<string, unknown> = {};
    for (const item of selectItems) {
      if (item.expr.type === 'star') {
        const keys = sourceColumns.length > 0 ? sourceColumns : Object.keys(row);
        for (const k of keys) {
          out[k] = row[k] ?? null;
        }
        continue;
      }
      const key = item.alias || defaultExprLabel(item.expr);
      out[key] = evalExpr(item.expr, row, groupRows);
    }
    return out;
  };

  if (groupByExprs.length > 0) {
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const r of sourceRows) {
      const groupKey = JSON.stringify(groupByExprs.map((ge) => evalExpr(ge, r)));
      const arr = groups.get(groupKey);
      if (arr) arr.push(r);
      else groups.set(groupKey, [r]);
    }
    for (const grp of groups.values()) {
      projected.push(projectOne(grp[0], grp));
    }
  } else if (hasAgg) {
    projected.push(projectOne(sourceRows[0] ?? {}, sourceRows));
  } else {
    projected = sourceRows.map((r) => projectOne(r));
  }

  if (distinct) {
    const seen = new Set<string>();
    projected = projected.filter((r) => {
      const k = JSON.stringify(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  if (orderByItems.length > 0) {
    projected.sort((a, b) => {
      for (const item of orderByItems) {
        const va = evalExpr(item.expr, a);
        const vb = evalExpr(item.expr, b);
        const cmp = compareSqlValues(va, vb);
        if (cmp !== 0) return item.desc ? -cmp : cmp;
      }
      return 0;
    });
  }

  if (offsetVal > 0 || limitVal !== null) {
    const end = limitVal !== null ? offsetVal + limitVal : undefined;
    projected = projected.slice(offsetVal, end);
  }

  return { rows: projected, rowsAffected: 0, insertId: 0 };
}

function executePragma(p: SqlParser, state: PersistedDbState): ExecuteSqlResult {
  const name = p.parseIdent().toLowerCase();
  if (name === 'table_info') {
    p.expectPunct('(');
    const tblName = p.parseIdent();
    p.expectPunct(')');
    const key = hasTable(state, tblName);
    if (!key) return { rows: [], rowsAffected: 0, insertId: 0 };
    const tbl = state.tables[key];
    return {
      rows: tbl.columns.map((c, idx) => ({
        cid: idx,
        name: c.name,
        type: c.isIntegerType ? 'INTEGER' : 'TEXT',
        notnull: c.notNull ? 1 : 0,
        dflt_value: c.hasDefault ? c.defaultValue : null,
        pk: c.primaryKey ? 1 : 0,
      })),
      rowsAffected: 0,
      insertId: 0,
    };
  }
  return { rows: [], rowsAffected: 0, insertId: 0 };
}

/**
 * Executes a single SQL statement against a mini-app's private persistent database in IndexedDB.
 * Concurrent calls for the same `packId` are serialized to preserve transactional consistency.
 */
export async function executeLaylaMiniAppSql(
  packId: string,
  query: string,
  params: unknown[] = []
): Promise<ExecuteSqlResult> {
  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('SQL query must be a non-empty string.');
  }

  return withPackMutex(packId, async () => {
    const state = await loadDbState(packId);
    const tokens = tokenizeSql(query);
    if (tokens.length === 0) {
      return { rows: [], rowsAffected: 0, insertId: 0 };
    }
    const p = new SqlParser(tokens, Array.isArray(params) ? params : []);
    const first = p.peek();
    if (!first || first.kind !== 'word') {
      throw new Error(`Invalid SQL statement near "${first?.value ?? ''}"`);
    }

    let result: ExecuteSqlResult;
    let mutated = false;

    if (p.matchWord('SELECT')) {
      result = executeSelect(p, state);
    } else if (p.matchWord('CREATE')) {
      p.expectWord('TABLE');
      result = executeCreateTable(p, state, query);
      mutated = true;
    } else if (p.matchWord('DROP')) {
      p.expectWord('TABLE');
      result = executeDropTable(p, state);
      mutated = true;
    } else if (p.matchWord('ALTER')) {
      p.expectWord('TABLE');
      result = executeAlterTable(p, state);
      mutated = true;
    } else if (p.matchWord('INSERT')) {
      result = executeInsert(p, state);
      mutated = true;
    } else if (p.matchWord('UPDATE')) {
      result = executeUpdate(p, state);
      mutated = true;
    } else if (p.matchWord('DELETE')) {
      result = executeDelete(p, state);
      mutated = true;
    } else if (p.matchWord('PRAGMA')) {
      result = executePragma(p, state);
    } else if (
      p.matchWord('BEGIN') ||
      p.matchWord('COMMIT') ||
      p.matchWord('END') ||
      p.matchWord('ROLLBACK')
    ) {
      result = { rows: [], rowsAffected: 0, insertId: 0 };
    } else {
      throw new Error(`Unsupported SQL command: ${first.value}`);
    }

    while (p.matchPunct(';')) {
      // Allow trailing semicolons
    }
    if (!p.atEnd()) {
      throw new Error(`Unexpected trailing SQL token: "${p.peek()?.value}"`);
    }

    if (mutated) {
      await persistDbState(packId, state);
    }
    return result;
  });
}
