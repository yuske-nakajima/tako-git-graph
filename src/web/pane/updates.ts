export interface UpdateHandlers {
  onUpdate: () => Promise<void>;
  onError: (error: unknown) => void;
  onConnection: (isConnected: boolean) => void;
}

/**
 * リポジトリの変化を受け取る。続けて届いた変化は、まとめて 1 度だけ伝える。
 * つなぐたびに 1 度は届くので、切れていた間の変化も取りこぼさない。
 */
export class Updates {
  #events: EventSource | null = null;
  #repository: string | null = null;
  #lost = false;
  #running = false;
  #again = false;

  constructor(private readonly handlers: UpdateHandlers) {
    // 同じ場所への接続は 6 本までなので、見えていない画面で使い続けない
    document.addEventListener("visibilitychange", () => this.#connect());
  }

  watch(repository: string): void {
    this.#repository = repository;
    this.#connect();
  }

  #connect(): void {
    this.#events?.close();
    this.#events = null;
    const repository = this.#repository;
    if (repository === null || document.visibilityState === "hidden") return;
    const events = new EventSource(
      `/events?${new URLSearchParams({ repository })}`,
    );
    this.#events = events;
    events.addEventListener("message", () => this.request());
    events.addEventListener("error", () => {
      if (this.#events !== events) return;
      this.#lost = true;
      this.handlers.onConnection(false);
    });
    events.addEventListener("open", () => {
      if (this.#events !== events || !this.#lost) return;
      this.#lost = false;
      this.handlers.onConnection(true);
    });
  }

  request(): void {
    this.#again = true;
    if (!this.#running) void this.#run();
  }

  async #run(): Promise<void> {
    this.#running = true;
    try {
      while (this.#again) {
        this.#again = false;
        await this.handlers.onUpdate();
      }
    } catch (error) {
      this.handlers.onError(error);
    } finally {
      this.#running = false;
    }
  }
}
