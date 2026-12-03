/**
 * Lê a saída de `pw-dump --monitor` e diz quando algo que importa ao console mudou.
 *
 * O `pw-dump --monitor` fica aberto e escreve uma lista JSON (um array) a cada mudança no PipeWire:
 * a primeira com tudo, as seguintes só com o que mudou. Um objeto removido vem como
 * { "id": N, "info": null } (sem o tipo, que guardamos da primeira vez que ele apareceu).
 *
 * Importa: saídas de som e aparelhos (nós e devices) e a saída padrão (metadata).
 * Não importa: conexões de programas (clients), portas e ligações, que mudam o tempo todo, inclusive
 * com as próprias leituras do daemon (pw-dump e wpctl também se conectam ao PipeWire).
 */
const RELEVANT = new Set(['PipeWire:Interface:Node', 'PipeWire:Interface:Device', 'PipeWire:Interface:Metadata']);

export class PwMonitorParser {
  private buffer = '';
  private depth = 0;
  private inString = false;
  private escaped = false;
  private start = -1;
  private readonly types = new Map<number, string>();

  /** Recebe um pedaço da saída. Devolve true se alguma lista completa trouxe mudança relevante. */
  push(chunk: string): boolean {
    let relevant = false;
    for (const doc of this.split(chunk)) {
      let items: unknown;
      try {
        items = JSON.parse(doc);
      } catch {
        relevant = true; // formato inesperado: melhor olhar de novo do que perder uma mudança
        continue;
      }
      if (!Array.isArray(items)) continue;
      for (const item of items as { id?: unknown; type?: unknown; info?: unknown }[]) {
        if (typeof item?.id !== 'number') continue;
        if (typeof item.type === 'string') this.types.set(item.id, item.type);
        const type = this.types.get(item.id);
        // Removido sem tipo conhecido: pode ter sido uma saída de som. Olha de novo.
        if (type === undefined || RELEVANT.has(type)) relevant = true;
        if (item.info === null && item.type === undefined) this.types.delete(item.id);
      }
    }
    return relevant;
  }

  /** Separa os arrays JSON completos (o texto chega em pedaços quebrados em qualquer lugar). */
  private split(chunk: string): string[] {
    const out: string[] = [];
    const base = this.buffer.length;
    this.buffer += chunk;
    for (let i = base; i < this.buffer.length; i++) {
      const c = this.buffer[i];
      if (this.inString) {
        if (this.escaped) this.escaped = false;
        else if (c === '\\') this.escaped = true;
        else if (c === '"') this.inString = false;
        continue;
      }
      if (c === '"') this.inString = true;
      else if (c === '[' || c === '{') {
        if (this.depth === 0) this.start = i;
        this.depth++;
      } else if (c === ']' || c === '}') {
        this.depth--;
        if (this.depth === 0 && this.start >= 0) {
          out.push(this.buffer.slice(this.start, i + 1));
          this.start = -1;
        }
      }
    }
    // Guarda só o pedaço ainda incompleto.
    if (this.depth === 0) {
      this.buffer = '';
    } else if (this.start > 0) {
      this.buffer = this.buffer.slice(this.start);
      this.start = 0;
    }
    return out;
  }
}
