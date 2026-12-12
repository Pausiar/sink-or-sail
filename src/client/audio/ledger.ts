// Contabilidad de nodos de WebAudio (PLAN.md M12.1): cada nodo creado pasa por aquí para contar los vivos y poder
// liberarlo. Sin esto, los crujidos y los filtros acumularían nodos y el motor perdería memoria.

export type Own = <T extends AudioNode>(n: T) => T;

export class NodeLedger {
  private readonly live = new Set<AudioNode>();

  /** Registra un nodo recién creado. */
  readonly own: Own = <T extends AudioNode>(n: T): T => {
    this.live.add(n);
    return n;
  };

  /** Desconecta y olvida un nodo. Seguro si ya se liberó. */
  free(n: AudioNode): void {
    if (!this.live.delete(n)) return;
    try {
      n.disconnect();
    } catch {
      // Ya desconectado.
    }
  }

  /** Nodos vivos ahora. */
  count(): number {
    return this.live.size;
  }

  /** Libera todos los nodos (al cerrar el motor). */
  clear(): void {
    for (const n of this.live) this.free(n);
  }
}
