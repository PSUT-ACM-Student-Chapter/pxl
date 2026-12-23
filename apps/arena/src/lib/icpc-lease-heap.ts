// Indexed binary Min-Heap for active judge-job lease & deadline tracking.
// - O(1) peek of earliest expiring job (drives a single exact-deadline setTimeout — 0 idle polling!)
// - O(log J) in-place upsert (renewal/extension without duplicate entries or lazy-delete tombstones)
// - O(log J) removal on job completion / cancellation
// - O(k log J) popExpired(nowMs) for exact-millisecond stale/zombie reclamation

export type LeaseHeapEntry<TMeta = { epoch: number }> = {
  jobId: string;
  deadlineMs: number;
  meta: TMeta;
};

export class LeaseExpirationMinHeap<TMeta = { epoch: number }> {
  private readonly heap: LeaseHeapEntry<TMeta>[] = [];
  private readonly indexByJobId = new Map<string, number>();

  get size(): number {
    return this.heap.length;
  }

  has(jobId: string): boolean {
    return this.indexByJobId.has(jobId);
  }

  get(jobId: string): LeaseHeapEntry<TMeta> | undefined {
    const idx = this.indexByJobId.get(jobId);
    return idx === undefined ? undefined : this.heap[idx];
  }

  /** O(1) peek at the earliest-expiring lease entry. */
  peek(): LeaseHeapEntry<TMeta> | undefined {
    return this.heap[0];
  }

  /**
   * O(log J) insert or in-place deadline update for `jobId`.
   * Returns true if the root (earliest deadline) changed so callers know to re-arm their timer.
   */
  upsert(jobId: string, deadlineMs: number, meta: TMeta): boolean {
    const prevRoot = this.heap[0];
    const prevRootId = prevRoot?.jobId;
    const prevRootDeadline = prevRoot?.deadlineMs;

    const existingIdx = this.indexByJobId.get(jobId);
    if (existingIdx !== undefined) {
      const prevDeadline = this.heap[existingIdx]!.deadlineMs;
      this.heap[existingIdx] = { jobId, deadlineMs, meta };
      if (deadlineMs < prevDeadline) {
        this.siftUp(existingIdx);
      } else if (deadlineMs > prevDeadline) {
        this.siftDown(existingIdx);
      }
    } else {
      const idx = this.heap.length;
      this.heap.push({ jobId, deadlineMs, meta });
      this.indexByJobId.set(jobId, idx);
      this.siftUp(idx);
    }

    const nextRoot = this.heap[0];
    return nextRoot?.jobId !== prevRootId || nextRoot?.deadlineMs !== prevRootDeadline;
  }

  /**
   * O(log J) removal by `jobId` (e.g., on job completion or revocation).
   * Returns true if the entry existed and was removed.
   */
  remove(jobId: string): boolean {
    const idx = this.indexByJobId.get(jobId);
    if (idx === undefined) return false;
    this.indexByJobId.delete(jobId);

    const lastIdx = this.heap.length - 1;
    const last = this.heap.pop()!;
    if (idx < lastIdx) {
      const removedDeadline = this.heap[idx]!.deadlineMs;
      this.heap[idx] = last;
      this.indexByJobId.set(last.jobId, idx);
      if (last.deadlineMs < removedDeadline) {
        this.siftUp(idx);
      } else {
        this.siftDown(idx);
      }
    }
    return true;
  }

  /** O(k log J) pop all entries with `deadlineMs <= nowMs` in ascending deadline order. */
  popExpired(nowMs: number, maxCount = 256): LeaseHeapEntry<TMeta>[] {
    const expired: LeaseHeapEntry<TMeta>[] = [];
    while (this.heap.length > 0 && expired.length < maxCount) {
      const top = this.heap[0]!;
      if (top.deadlineMs > nowMs) break;
      expired.push(top);
      this.remove(top.jobId);
    }
    return expired;
  }

  clear(): void {
    this.heap.length = 0;
    this.indexByJobId.clear();
  }

  private siftUp(idx: number): void {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.heap[idx]!.deadlineMs >= this.heap[parent]!.deadlineMs) break;
      this.swap(idx, parent);
      idx = parent;
    }
  }

  private siftDown(idx: number): void {
    const n = this.heap.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < n && this.heap[left]!.deadlineMs < this.heap[smallest]!.deadlineMs) {
        smallest = left;
      }
      if (right < n && this.heap[right]!.deadlineMs < this.heap[smallest]!.deadlineMs) {
        smallest = right;
      }
      if (smallest === idx) break;
      this.swap(idx, smallest);
      idx = smallest;
    }
  }

  private swap(i: number, j: number): void {
    const a = this.heap[i]!;
    const b = this.heap[j]!;
    this.heap[i] = b;
    this.heap[j] = a;
    this.indexByJobId.set(b.jobId, i);
    this.indexByJobId.set(a.jobId, j);
  }
}
