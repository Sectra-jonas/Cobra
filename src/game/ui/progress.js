// Saved progress: how far the player got, the best result per level and the hi-score table.
// Storage may be blocked or corrupt; progress then lasts for the session.
const KEY = 'cobra.progress', SCORES = 'cobra.scores';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } };

const GRADES = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
const gradeValue = (g) => { const i = GRADES.indexOf(String(g || '').replace(/[^A-Z]/gi, '').toUpperCase()); return i * 3 + (/\+/.test(g) ? 1 : /-/.test(g) ? -1 : 0); };

// the default table nods to the original's creators and the film's cast
const DEFAULT_SCORES = [
  ['ZACH', 50000], ['KAREN', 40000], ['JOFFA', 30000], ['MARTIN', 25000], ['STALLONE', 20000],
  ['GONZALES', 15000], ['INGRID', 10000], ['NIGHT', 7500], ['SLASHER', 5000], ['COBRETTI', 2500],
];
export const NAME_LENGTH = 8;

class Progress {
  constructor() {
    const p = read(KEY) || {};
    this.reached = Number.isInteger(p.reached) && p.reached > 0 ? p.reached : 0; // highest level index entered
    this.done = !!p.done;                                                       // the story was finished once
    this.played = !!p.played || this.reached > 0;
    this.name = typeof p.name === 'string' ? p.name.slice(0, NAME_LENGTH) : '';
    this.best = p.best && typeof p.best === 'object' ? p.best : {};              // level id -> { grade, score, time }
    const s = read(SCORES);
    const ok = Array.isArray(s) && s.length && s.every((r) => Array.isArray(r) && typeof r[0] === 'string' && Number.isFinite(r[1]));
    this.scores = ok ? s : DEFAULT_SCORES.map((r) => [...r]);
  }

  save() { write(KEY, { reached: this.reached, done: this.done, played: this.played, name: this.name, best: this.best }); }

  /** A level was entered: it can be continued from now on. */
  reach(index) {
    if (this.played && index <= this.reached) return;
    this.played = true;
    this.reached = Math.max(this.reached, index);
    this.save();
  }

  finish() { this.done = true; this.save(); }

  /** Records a cleared level. Returns what improved: { score, grade } booleans. */
  record(id, { grade = null, score = 0, time = 0 }) {
    const b = this.best[id] || {};
    const up = { score: score > (b.score || 0), grade: !!grade && (!b.grade || gradeValue(grade) > gradeValue(b.grade)) };
    this.best[id] = { grade: up.grade ? grade : b.grade || null, score: up.score ? score : b.score || 0, time: time && (!b.time || time < b.time) ? Math.round(time) : b.time || 0 };
    this.save();
    return { ...up, first: !b.score };
  }

  qualifies(score) { return score > this.scores[this.scores.length - 1][1]; }

  /** Adds a hi-score and returns its row. */
  addScore(name, score) {
    name = (name.trim() || 'COBRA').slice(0, NAME_LENGTH);
    this.name = name;
    const row = [name, score];
    this.scores.push(row);
    this.scores.sort((a, b) => b[1] - a[1]);
    this.scores = this.scores.slice(0, 10);
    write(SCORES, this.scores);
    this.save();
    return this.scores.indexOf(row);
  }
}

export const progress = new Progress();
