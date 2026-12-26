/** Undo and redo. A state is the whole song as text; steps are told apart by their key. */

const LIMIT = 100;

interface State {
  text: string;
  key: string;
}

/** The state without what is no change: how far the pattern editor is scrolled. */
const stateOf = (song: unknown): State => ({
  text: JSON.stringify(song),
  key: JSON.stringify(song, (name, value) => (name === "view_low" ? undefined : value)),
});

export class History {
  private past: State[] = [];
  private future: State[] = [];
  private now: State | null = null;

  record(song: unknown) {
    const state = stateOf(song);
    if (this.now && this.now.key !== state.key) {
      this.past.push(this.now);
      this.past.splice(0, this.past.length - LIMIT);
      this.future = [];
    }
    this.now = state;
  }

  /** The state to go back to, or null. A change not recorded yet is undone first. */
  undo(song: unknown): string | null {
    return this.step(song, "past", "future");
  }

  redo(song: unknown): string | null {
    return this.step(song, "future", "past");
  }

  private step(song: unknown, from: "past" | "future", to: "past" | "future"): string | null {
    this.record(song);
    const state = this[from].pop();
    if (!state) return null;
    this[to].push(this.now!);
    this.now = state;
    return state.text;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }
}
