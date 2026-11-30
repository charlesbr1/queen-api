function abortReason(signal, fallback) {
  return signal.reason ?? new DOMException(fallback, "AbortError");
}

/**
 * Coalesce concurrent work for the same cache key without making one caller's
 * lifetime own the shared operation. The operation is cancelled only after
 * every current subscriber has left.
 */
export class KeyedSingleflight {
  #entries = new Map();

  run(key, signal, operation) {
    signal.throwIfAborted();

    let entry = this.#entries.get(key);
    if (entry === undefined) {
      const controller = new AbortController();
      entry = {
        controller,
        promise: null,
        subscribers: 0,
        settled: false,
      };
      entry.promise = Promise.resolve().then(() => operation(controller.signal));
      this.#entries.set(key, entry);
      const settle = () => {
        entry.settled = true;
        if (this.#entries.get(key) === entry) this.#entries.delete(key);
      };
      entry.promise.then(settle, settle);
    }

    entry.subscribers += 1;
    return new Promise((resolve, reject) => {
      let finished = false;
      const finish = (callback, value) => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", onAbort);
        entry.subscribers -= 1;
        if (entry.subscribers === 0 && !entry.settled) {
          if (this.#entries.get(key) === entry) this.#entries.delete(key);
          entry.controller.abort(
            abortReason(signal, "Shared operation has no remaining subscriber"),
          );
        }
        callback(value);
      };
      const onAbort = () => finish(reject, abortReason(signal, "Request aborted"));
      signal.addEventListener("abort", onAbort, { once: true });
      entry.promise.then(
        (value) => finish(resolve, value),
        (error) => finish(reject, error),
      );
    });
  }

  abortAll(reason = new DOMException("Shared operations stopped", "AbortError")) {
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    for (const entry of entries) entry.controller.abort(reason);
  }
}
